import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { procedures } from "./procedures.mjs";

const defaultFile = fileURLToPath(new URL("./phenomena.sqlite3", import.meta.url));
const valueFields=new Set(["bubbles","depositedCopper","burning","evaporated","stirring","warm","protected","powered","shaded"]);
const groups=new Set(["contents","gas","electrodeGas","residue","surface"]);
/* 现象库里可以写哪些「世界操作」。与 preview-src/contracts.js 的 EFFECT_OPS、
   world-engine 的 effects 实现三方对表（lint R13）：
   写得出来但引擎没实现的，构建期就该失败，而不是等学生点到那条实验。 */
export const EFFECT_OPS = ["douse", "oxide_surface", "hydrolyze"];

function checkField(field) {
  if (valueFields.has(field)) return;
  const [group,key,...extra]=field.split(".");
  if (groups.has(group) && /^[A-Za-z][A-Za-z0-9]*$/.test(key || "") && !extra.length) return;
  throw new Error("未知的模型状态字段 " + field);
}

function checkOperation(operation, vesselCount) {
  const [kind, source, target, fraction] = operation;
  const vessel = index => Number.isInteger(index) && index >= 0 && index < vesselCount;
  if (kind === "wait" && Number.isFinite(source) && source > 0 && source <= 60) return;
  if (vessel(source)) {
    if (kind === "stop") return;
    if (kind === "toggle" && ["stirring","warm","powered","shaded","burning","protected"].includes(target)) return;
    if (kind === "measure" && ["scale","ph","circuit","splint"].includes(target)) return;
    if (vessel(target) && source !== target) {
      if (["link","bubble","filter"].includes(kind)) return;
      if (["pour","dropper"].includes(kind) && Number.isFinite(fraction) && fraction > 0 && fraction <= 1) return;
    }
  }
  throw new Error("案例操作无效 " + JSON.stringify(operation));
}

export function loadPhenomenaDatabase(file = process.env.CHEM_PHENOMENA_DB || defaultFile) {
  const db = new DatabaseSync(file,{readOnly:true});
  try {
    db.exec("BEGIN");
    if (db.prepare("PRAGMA user_version").get().user_version!==3) throw new Error("不支持该现象数据库版本");
    const integrity=db.prepare("PRAGMA quick_check").get();
    if (Object.values(integrity)[0]!=="ok" || db.prepare("PRAGMA foreign_key_check").all().length) {
      throw new Error("现象数据库完整性检查失败");
    }
    /* 引擎实现了哪些世界操作：现象库写了引擎没有的操作，构建期就报错。 */
    const engine = runInNewContext(readFileSync(new URL("../preview-src/world-engine.js", import.meta.url),"utf8")
      + "\n;WorldEngine");
    const implemented = new Set(Object.keys(engine.effects || {}));
    for (const op of EFFECT_OPS) {
      if (!implemented.has(op)) throw new Error("现象库声明了引擎没有的世界操作 " + op);
    }
    const phenomena = Object.fromEntries(db.prepare("SELECT id,label,effect,model_op FROM phenomenon ORDER BY id").all()
      .map(({id,label,effect,model_op})=>{
        if (model_op && !EFFECT_OPS.includes(model_op)) {
          throw new Error("现象的 model_op 不在允许列表里 " + id + " · " + model_op);
        }
        return [id,{label,fx:effect,op:model_op||""}];
      }));
    /* 会写回世界的现象，必须同时登记为"派生标记"：否则布景仍按"只画不算"
       的方式把它记在自己那份标记里，撤销之后画面和模型又会各说各话。 */
    const contracts = runInNewContext(readFileSync(new URL("../preview-src/contracts.js", import.meta.url),"utf8")
      + "\n;CONTRACTS");
    for (const [id, item] of Object.entries(phenomena)) {
      if (item.op && !contracts.EFFECTS.derived.includes(id)) {
        throw new Error("现象 " + id + " 会写回世界，却没有登记为派生标记");
      }
    }
    const dataForRule=(table,column)=>db.prepare(`SELECT ${column} AS value FROM ${table} WHERE rule_id=? ORDER BY ordinal`);
    const materials=dataForRule("rule_material","material_id");
    const instruments=dataForRule("rule_instrument","instrument_id");
    const actions=dataForRule("rule_action","action_id");
    const effects=dataForRule("rule_phenomenon","phenomenon_id");
    const values=(query,id)=>query.all(id).map(row=>row.value);
    const rules=db.prepare("SELECT id,description FROM experiment_rule ORDER BY ordinal").all().map(({id,description})=>{
      const rule={
        ...JSON.parse(description), id, substances:values(materials,id), instruments:values(instruments,id),
        actions:values(actions,id), tags:values(effects,id)
      };
      if (!rule.substances.length || !rule.actions.length || !rule.tags.length) {
        throw new Error("规则缺少材料、操作或现象 " + id);
      }
      return rule;
    });
    /* 速率条件：一条反应的「必需」与「只影响快慢」必须说清楚，
       否则模型在缓慢进行、规则却报缺料，两边对不上。
       有过程的反应只写一份，规则侧按 process_rule 取同一份定义。 */
    const modelMaterials = new Set(db.prepare("SELECT id FROM model_material").all().map(row => row.id));
    const modelTools = new Set(db.prepare("SELECT id FROM model_tool").all().map(row => row.id));
    const processOfRule = Object.fromEntries(db.prepare("SELECT process_id,rule_id FROM process_rule").all()
      .map(row => [row.rule_id, row.process_id]));
    const rates = { byProcess: Object.create(null), byRule: Object.create(null) };
    const checkRate = (row, rule) => {
      const modelSpace = row.kind === "material" ? modelMaterials : row.kind === "tool" ? modelTools : null;
      if (modelSpace && !modelSpace.has(row.model_ref)) {
        throw new Error("速率条件用了台面没有的" + (row.kind === "material" ? "物质 " : "器材 ") + row.model_ref);
      }
      const ruleSpace = row.kind === "material" ? rule.substances : row.kind === "tool" ? rule.instruments : null;
      if (ruleSpace && !ruleSpace.includes(row.rule_ref)) throw new Error("速率条件不在规则条件里 " + rule.id + " · " + row.rule_ref);
      let tags;
      try { tags = JSON.parse(row.tags); } catch { throw new Error("速率条件的现象标签不是 JSON " + row.subject); }
      tags.forEach(tag => {
        if (!phenomena[tag]) throw new Error("速率条件的降级现象不存在 " + row.subject + " · " + tag);
      });
      return { kind: row.kind, modelRef: row.model_ref, ruleRef: row.rule_ref,
        role: row.role, factor: row.factor, effect: row.effect, tags };
    };
    for (const row of db.prepare("SELECT * FROM rate_factor ORDER BY subject,ordinal").all()) {
      const [scope, key] = row.subject.split(":");
      if (scope === "process") {
        const ruleId = Object.keys(processOfRule).find(id => processOfRule[id] === key) || null;
        const rule = ruleId ? rules.find(entry => entry.id === ruleId) : null;
        if (!rule) throw new Error("速率条件的过程没有对应规则 " + key);
        const entry = checkRate(row, rule);
        (rates.byProcess[key] ||= []).push(entry);
        (rates.byRule[ruleId] ||= []).push(entry);
        continue;
      }
      const rule = rules.find(entry => entry.id === key);
      if (!rule) throw new Error("速率条件指向不存在的规则 " + key);
      (rates.byRule[key] ||= []).push(checkRate(row, rule));
    }
    const condition=db.prepare("SELECT field,comparison,threshold FROM model_condition WHERE signal_id=? ORDER BY ordinal");
    const signals=db.prepare("SELECT id,label,visual FROM model_signal ORDER BY ordinal").all().map(signal=>{
      const predicates=condition.all(signal.id);
      if (!predicates.length) throw new Error("现象缺少触发条件 " + signal.id);
      predicates.forEach(entry=>checkField(entry.field));
      return {...signal,predicates};
    });
    const containers=db.prepare("SELECT ordinal,type FROM case_container WHERE case_id=? ORDER BY ordinal");
    const inputs=db.prepare("SELECT material_id,quantity FROM case_material WHERE case_id=? AND container_ordinal=? ORDER BY ordinal");
    const tools=db.prepare("SELECT tool_id FROM case_tool WHERE case_id=? AND container_ordinal=? ORDER BY ordinal");
    const hasProcedures=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='case_step'").get();
    const stepsFor=hasProcedures && db.prepare("SELECT title,hint,operations FROM case_step WHERE case_id=? ORDER BY ordinal");
    const cases=Object.fromEntries(db.prepare("SELECT id,next_step FROM model_case ORDER BY id").all().map(({id,next_step})=>{
      const vessels=containers.all(id).map(({ordinal,type})=>[type,
        Object.fromEntries(inputs.all(id,ordinal).map(row=>[row.material_id,row.quantity])),
        tools.all(id,ordinal).map(row=>row.tool_id)
      ]);
      if (!vessels.length || vessels.length>6) throw new Error("案例容器数量无效 " + id);
      const entries=stepsFor ? stepsFor.all(id) : (procedures[id] || []).map(([title,hint,operations])=>({title,hint,operations}));
      const steps=entries.map(({title,hint,operations})=>{
        if (typeof operations==="string") operations=JSON.parse(operations);
        operations.forEach(operation=>checkOperation(operation,vessels.length));
        return {title,hint,operations};
      });
      if (!steps.some(step=>step.operations.length)) throw new Error("案例缺少可演示步骤 " + id);
      return [id,{vessels,next:next_step,steps}];
    }));
    const snapshot={phenomena,rules,signals,cases,rates};
    const version=createHash("sha256").update(JSON.stringify(snapshot)).digest("hex").slice(0,12);
    return {...snapshot,version};
  } finally {
    db.close();
  }
}

export const scriptJSON = value => JSON.stringify(value).replaceAll("<","\\u003c");
export function unpackRuleDatabase(source,database) {
  for (const [name,value,end] of [["PHENOMENA",database.phenomena,"}"],["RULES",database.rules,"]"]]) {
    const pattern=new RegExp(`^const ${name} = (?:[^\\r\\n]*;|[\\s\\S]*?^\\${end};)`,"m");
    if (!pattern.test(source)) throw new Error("基础规则库缺少 " + name);
    source=source.replace(pattern,()=> "const "+name+" = "+scriptJSON(value)+";");
  }
  return source;
}
export function worldDatabaseScript(database) {
  return "const WORLD_STARTS = "+scriptJSON(database.cases)+";\n"
    + "const MODEL_SIGNALS = "+scriptJSON(database.signals)+";\n"
    + "const PHENOMENA_DB_VERSION = "+scriptJSON(database.version)+";\n";
}
