import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

/* 2026-11-28 消融测试报告后的规则修正。
   两个入口都调用同一个 adjustDatabase：
     1) init.mjs 建库后立即修正，保证重建出来的库与新规则一致；
     2) node phenomena-db/adjust.mjs [库路径] 对现有库就地修正。
   每条修正都可重复执行（先删后插，幂等）。

   修正依据：
   - R04 / R05 把「组装」当成反应条件，一次组装就给出气泡或排水集气；
   - R28 只加热就给出木条复燃，跳过了收集与检验；
   - R29 把四种试剂一次装罐、一次加热就给出砖红色检验结论；
   - R21 把玻璃棒当作溶解的必要条件，与过程模型（只影响快慢）矛盾；
   - R02 / R12 / R13 / R14 把滴管当作反应条件，撤掉滴管「混合」就不再命中；
   - 规则只核对全台器材列表，空着的指定容器可以替样品容器；
   - 蒸干后只报「固体盐晶体」，不再报液面下降。 */

/* 规则示例里盛放试剂的那只容器，按 ruleSetup 的取法推得：
   先取规则器材里第一件可承载物质的容器，没有再取规则布景的容器形态。 */
const RULE_CONTAINERS = {
  R01: "cold_beaker", R02: "beaker", R03: "test_tube", R04: "test_tube", R05: "test_tube",
  R06: "gas_jar", R07: "test_tube", R08: "test_tube", R09: "test_tube", R10: "test_tube",
  R11: "test_tube", R12: "beaker", R13: "beaker", R14: "beaker", R35: "beaker",
  R16: "gas_jar", R17: "gas_jar", R18: "gas_jar", R19: "gas_jar", R20: "gas_jar",
  R21: "beaker", R24: "gas_jar", R25: "beaker",
  R26: "test_tube", R27: "test_tube", R28: "test_tube", R29: "test_tube", R30: "test_tube"
};

const R29_DESCRIPTION = {
  title: "淀粉水解（稀硫酸催化）",
  text: "淀粉在稀硫酸催化并加热的条件下水解，生成葡萄糖。这一步在台面上看不出明显变化，"
    + "要证明生成了葡萄糖，需要另取水解液，先用氢氧化钠中和至碱性，再加入新制氢氧化铜并加热，出现砖红色沉淀。",
  equation: "(C₆H₁₀O₅)ₙ + nH₂O —H₂SO₄/Δ→ nC₆H₁₂O₆（检验另做：葡萄糖 + 2Cu(OH)₂ —Δ→ Cu₂O↓ + …）",
  basis: "多糖在酸催化下水解为单糖；单糖的检验要用新制氢氧化铜在碱性条件下另做",
  note: "水解和检验是两步。本规则只判定水解这一步，不再把氢氧化铜检验压进同一次加热。"
};

function readRule(db, id) {
  const row = db.prepare("SELECT description FROM experiment_rule WHERE id=?").get(id);
  return row ? JSON.parse(row.description) : null;
}

function writeRule(db, id, description) {
  db.prepare("UPDATE experiment_rule SET description=? WHERE id=?").run(JSON.stringify(description), id);
}

function forget(db, table, column, ruleId, value) {
  db.prepare(`DELETE FROM ${table} WHERE rule_id=? AND ${column}=?`).run(ruleId, value);
}

export function adjustDatabase(db) {
  db.exec("BEGIN");
  try {
    /* 现象词不该替具体物质决定颜色。同一个「有沉淀」：氢氧化铜蓝色、氢氧化铁红褐色、
       碳酸钙才白色。挂同一个标签时，推断卡片上会出现「蓝色的氢氧化铜沉淀」配
       「生成白色沉淀」，同一张卡片自相矛盾。词表只说「有沉淀」，颜色由正文说。 */
    db.prepare("UPDATE phenomenon SET label=? WHERE id='precipitate'")
      .run("生成沉淀 / 变浑浊");

    /* 组装装置不等于发生反应 */
    for (const id of ["R04", "R05"]) forget(db, "rule_action", "action_id", id, "assemble");

    /* 只加热不收集、不检验，就不给木条复燃 */
    forget(db, "rule_phenomenon", "phenomenon_id", "R28", "reignite");

    /* 淀粉水解只判定水解，检验留给「葡萄糖与新制氢氧化铜」 */
    forget(db, "rule_material", "material_id", "R29", "cuoh2");
    forget(db, "rule_material", "material_id", "R29", "naoh");
    forget(db, "rule_phenomenon", "phenomenon_id", "R29", "solid_red");
    forget(db, "rule_phenomenon", "phenomenon_id", "R29", "color_change");
    db.prepare("INSERT OR IGNORE INTO rule_phenomenon (rule_id,ordinal,phenomenon_id) VALUES (?,?,?)")
      .run("R29", 0, "no_change");
    const starch = readRule(db, "R29");
    if (starch) writeRule(db, "R29", { ...starch, ...R29_DESCRIPTION });

    /* 玻璃棒只影响溶解快慢，不是溶解的条件 */
    forget(db, "rule_instrument", "instrument_id", "R21", "glass_rod");

    /* 滴管是「滴加」的用具，不是反应条件：混合时不再要求滴管 */
    for (const id of ["R02", "R12", "R13", "R14", "R35"]) {
      const description = readRule(db, id);
      if (description) writeRule(db, id, { ...description, requiresByAction: { drop: ["dropper"], mix: [] } });
    }

    /* 试剂必须在该规则的容器里，空着的同名容器不能顶替 */
    for (const [id, container] of Object.entries(RULE_CONTAINERS)) {
      const description = readRule(db, id);
      if (description) writeRule(db, id, { ...description, container });
    }

    /* 已经蒸干时仍要报液面下降，否则只剩「固体盐晶体」 */
    db.prepare("DELETE FROM model_condition WHERE signal_id=? AND ordinal=?").run("falling_level", 2);

    /* 速率条件表：旧库补建，内容以 rates.sql 为准（纯静态配置，整表重灌保持幂等）。
       DDL 从 schema.sql 取，避免两处定义漂移。 */
    const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
    for (const name of ["rate_factor", "process_rule"]) {
      const ddl = schema.match(new RegExp(`CREATE TABLE ${name} \\([\\s\\S]*?\\) STRICT;`));
      if (!ddl) throw new Error("schema.sql 缺少 " + name + " 定义");
      db.exec(ddl[0].replace(`CREATE TABLE ${name}`, `CREATE TABLE IF NOT EXISTS ${name}`));
    }
    db.exec("DELETE FROM rate_factor");
    db.exec("DELETE FROM process_rule");
    db.exec(readFileSync(new URL("./rates.sql", import.meta.url), "utf8"));

    /* 现象与世界模型的对应关系（v3）。
       旧库没有这一列：补建后整表重灌，取值只写在 effects.sql。 */
    const columns = db.prepare("PRAGMA table_info(phenomenon)").all().map(row => row.name);
    if (!columns.includes("model_op")) {
      db.exec("ALTER TABLE phenomenon ADD COLUMN model_op TEXT NOT NULL DEFAULT ''");
    }
    db.exec(readFileSync(new URL("./effects.sql", import.meta.url), "utf8"));

    /* 模型材料/器材/容器表是引擎的投影：引擎加了新材料（石蕊、乙酸乙酯），
       旧库的表还是老的，pack 校验速率条件时就会说「台面没有这个物质」。
       这里按引擎重新同步一遍名字，幂等。 */
    const engine = runInNewContext(readFileSync(new URL("../preview-src/world-engine.js", import.meta.url), "utf8")
      + "\n;WorldEngine");
    const syncNames = (table, entries) => {
      const upsert = db.prepare(`INSERT INTO ${table} (id,name) VALUES (?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name`);
      for (const [id, name] of entries) upsert.run(id, name);
    };
    syncNames("model_material", Object.entries(engine.materials).map(([id, [name]]) => [id, name]));
    syncNames("model_tool", Object.entries(engine.tools).map(([id, name]) => [id, name]));
    syncNames("model_container", Object.entries(engine.containers).map(([id, [name]]) => [id, name]));
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
  db.exec("PRAGMA user_version = 3");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2] || fileURLToPath(new URL("./phenomena.sqlite3", import.meta.url));
  const db = new DatabaseSync(file);
  try {
    adjustDatabase(db);
    const count = db.prepare("SELECT COUNT(*) AS n FROM experiment_rule").get().n;
    console.log(JSON.stringify({ file, rules: count, adjusted: true }));
  } finally {
    db.close();
  }
}
