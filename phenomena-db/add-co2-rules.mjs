import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

/* 教材活动 14 与 26 原来只有图解，没有可载入台面的规则：
   14 是「二氧化碳通入水后有什么变化」，26 是「二氧化碳与氢氧化钠溶液反应的证据」。
   两条都是教材明写、现象又确实看得见的内容，缺的不是模型能力，是数据里没有这两条。

   插进库而不是在构建里 push，理由有两条：
     1) 规则/现象的唯一来源是 phenomena.sqlite3，构建只读；在代码里再 push 一份，
        下次重打包就又少一条，两处对不上只是时间问题；
     2) 这两条会被 --ablation 的规则试验、--coverage 的覆盖统计、目录载入一起算，
        走库才有同一份数。

   幂等：先查 ordinal 与描述，已存在就更新描述、补齐关联行，不重复插。 */

const RULES = [
  {
    id: "R36",
    ordinal: 35,
    description: {
      title: "二氧化碳通入水后溶液显酸性",
      text: "向水中通入二氧化碳后，紫色石蕊溶液变红；留着未通气的一杯仍为紫色。"
        + "两杯对照说明：溶入的二氧化碳使水显酸性。",
      equation: "CO₂ + H₂O → H₂CO₃",
      basis: "二氧化碳溶于水生成碳酸，碳酸使石蕊变红",
      note: "碳酸不稳定，受热易分解。颜色变化只说明溶液显酸性，不说明酸性有多强。",
      source: "通用教材内容 · 待核对",
      container: "beaker"
    },
    materials: ["co2", "water", "litmus"],
    instruments: ["beaker"],
    actions: ["mix"],
    phenomena: ["color_red"]
  },
  {
    id: "R37",
    ordinal: 36,
    description: {
      title: "二氧化碳与氢氧化钠溶液反应",
      text: "向氢氧化钠溶液中通入二氧化碳，溶液保持澄清，没有气泡也没有沉淀，"
        + "表面看属于无明显变化；溶液的碱性却明显减弱（pH 下降，仍显碱性），说明二氧化碳被碱吸收了。",
      equation: "CO₂ + 2NaOH → Na₂CO₃ + H₂O",
      basis: "二氧化碳被碱吸收生成碳酸钠，溶液碱性明显减弱",
      note: "两杯都澄清时不能凭「看起来没变」下结论。本原型没有 pH 计、不给 pH 读数，"
        + "碱性强弱按教材结论。要确证反应发生，需另取样品加少量稀盐酸，看是否产生气泡——"
        + "这一步属于课堂实验，本原型不演示。",
      source: "通用教材内容 · 待核对",
      container: "test_tube"
    },
    materials: ["co2", "naoh"],
    instruments: ["test_tube"],
    actions: ["mix"],
    phenomena: ["no_change"]
  }
];

function exists(db, table, id) {
  return Boolean(db.prepare(`SELECT 1 AS x FROM ${table} WHERE id=?`).get(id));
}

export function addCo2Rules(db) {
  db.exec("BEGIN");
  try {
    for (const rule of RULES) {
      /* 外键先查：库里没有的物质/器材写进去只会在 pack 阶段炸，报错要点名是哪一条 */
      for (const id of rule.materials) {
        if (!exists(db, "material", id)) throw new Error(rule.id + " 用到的物质不在库里：" + id);
      }
      for (const id of rule.instruments) {
        if (!exists(db, "instrument", id)) throw new Error(rule.id + " 用到的器材不在库里：" + id);
      }
      for (const id of rule.actions) {
        if (!exists(db, "action", id)) throw new Error(rule.id + " 用到的动作不在库里：" + id);
      }
      for (const id of rule.phenomena) {
        if (!exists(db, "phenomenon", id)) throw new Error(rule.id + " 用到的现象不在库里：" + id);
      }
      const taken = db.prepare("SELECT id FROM experiment_rule WHERE ordinal=?").get(rule.ordinal);
      if (taken && taken.id !== rule.id) {
        throw new Error("序号 " + rule.ordinal + " 已被 " + taken.id + " 占用");
      }
      db.prepare("INSERT OR IGNORE INTO experiment_rule (id,ordinal,description) VALUES (?,?,?)")
        .run(rule.id, rule.ordinal, JSON.stringify(rule.description));
      db.prepare("UPDATE experiment_rule SET description=? WHERE id=?")
        .run(JSON.stringify(rule.description), rule.id);
      const link = (table, column, values) => {
        values.forEach((value, index) => {
          db.prepare(`INSERT OR IGNORE INTO ${table} (rule_id,ordinal,${column}) VALUES (?,?,?)`)
            .run(rule.id, index, value);
        });
      };
      link("rule_material", "material_id", rule.materials);
      link("rule_instrument", "instrument_id", rule.instruments);
      link("rule_action", "action_id", rule.actions);
      link("rule_phenomenon", "phenomenon_id", rule.phenomena);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/* 直接跑：node phenomena-db/add-co2-rules.mjs [库路径] */
if (process.argv[1] && process.argv[1].endsWith("add-co2-rules.mjs")) {
  const file = process.argv[2] || fileURLToPath(new URL("./phenomena.sqlite3", import.meta.url));
  const db = new DatabaseSync(file);
  addCo2Rules(db);
  const count = db.prepare("SELECT count(*) AS c FROM experiment_rule").get().c;
  console.log("规则数", count);
  db.close();
}
