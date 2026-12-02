import { readFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { installProcedures } from "./procedures.mjs";
import { adjustDatabase } from "./adjust.mjs";
import { addCo2Rules } from "./add-co2-rules.mjs";

const read = url => readFileSync(url, "utf8");
const local = name => new URL(name, import.meta.url);
const target = process.argv[2] || fileURLToPath(local("./phenomena.sqlite3"));
if (existsSync(target)) throw new Error("数据库已存在，请编辑现有数据库或另指定一个新路径。");
const baseline = read(process.argv[3] || "D:/PROGRAM/workbuddy/html/chem-lab-standalone.html");
const core = baseline.match(/<script id="core">([\s\S]*?)<\/script>/)?.[1];
if (!core) throw new Error("旧版缺少规则库");
const raw = runInNewContext(core + "\n;({SUBSTANCES,INSTRUMENTS,ACTIONS,PHENOMENA,RULES})");
const starts = runInNewContext(read(local("../preview-src/world-catalog.js")) + "\n;WORLD_STARTS");
const world = runInNewContext(read(local("../preview-src/world-engine.js")) + "\n;WorldEngine");

const db = new DatabaseSync(target);
try {
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("BEGIN");
  db.exec(read(local("./schema.sql")));
  db.exec(read(local("./model-signals.sql")));
  function insert(table, columns) {
    return db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(()=>"?").join(",")})`);
  }
  function addNames(table, list) {
    const add=insert(table,["id","name"]);
    for (const [id,name] of list) add.run(id,name);
  }
  addNames("material",raw.SUBSTANCES.map(({id,name})=>[id,name]));
  addNames("instrument",raw.INSTRUMENTS.map(({id,name})=>[id,name]));
  addNames("action",raw.ACTIONS.map(({id,name})=>[id,name]));
  addNames("model_material",Object.entries(world.materials).map(([id,[name]])=>[id,name]));
  addNames("model_container",Object.entries(world.containers).map(([id,[name]])=>[id,name]));
  addNames("model_tool",Object.entries(world.tools));
  const addPhenomenon=insert("phenomenon",["id","label","effect"]);
  for (const [id, {label,fx}] of Object.entries(raw.PHENOMENA)) addPhenomenon.run(id,label,fx);
  const addRule=insert("experiment_rule",["id","ordinal","description"]);
  const addLinks=[
    insert("rule_material",["rule_id","ordinal","material_id"]),
    insert("rule_instrument",["rule_id","ordinal","instrument_id"]),
    insert("rule_action",["rule_id","ordinal","action_id"]),
    insert("rule_phenomenon",["rule_id","ordinal","phenomenon_id"])
  ];
  raw.RULES.forEach(({id,substances,instruments,actions,tags,...description},index)=>{
    addRule.run(id,index,JSON.stringify(description));
    [substances,instruments,actions,tags].forEach((entries,kind)=>{
      entries.forEach((value,ordinal)=>addLinks[kind].run(id,ordinal,value));
    });
  });
  const addCase=insert("model_case",["id","next_step"]);
  const addContainer=insert("case_container",["case_id","ordinal","type"]);
  const addMaterial=insert("case_material",["case_id","container_ordinal","ordinal","material_id","quantity"]);
  const addTool=insert("case_tool",["case_id","container_ordinal","ordinal","tool_id"]);
  for (const [id, setup] of Object.entries(starts)) {
    addCase.run(id,setup.next);
    setup.vessels.forEach(([type,contents,tools=[]],index)=>{
      addContainer.run(id,index,type);
      Object.entries(contents).forEach(([material,quantity],ordinal)=>addMaterial.run(id,index,ordinal,material,quantity));
      tools.forEach((tool,ordinal)=>addTool.run(id,index,ordinal,tool));
    });
  }
  installProcedures(db);
  db.exec(read(local("./rates.sql")));
  db.exec("COMMIT");
  adjustDatabase(db);
  /* 14 / 26 两条教材活动原来只有图解，规则走库里的补录脚本，重建库也要带上 */
  addCo2Rules(db);
  const ruleCount=db.prepare("SELECT count(*) AS c FROM experiment_rule").get().c;
  console.log(JSON.stringify({file:target,rules:ruleCount,phenomena:Object.keys(raw.PHENOMENA).length,modelCases:Object.keys(starts).length}));
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}
