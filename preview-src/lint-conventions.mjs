#!/usr/bin/env node
/* 编程规范检查器（Conventions Linter）
   ------------------------------------------------------------------
   把"规范"从文档变成可执行的门槛。没有依赖，直接 node 跑：

     node lint-conventions.mjs              # 检查，新增违规退出码 1
     node lint-conventions.mjs --verbose    # 连已登记的存量债一起列
     node lint-conventions.mjs --update-baseline   # 把当前违规登记为存量

   规则（R1–R16）对应《架构解耦：规范与数据分类》里的"编程规范"一节。
   新增违规要当场修；确实要留的，用 --update-baseline 登记，并在文档
   的债台账里写清偿还计划——登记不等于合法，只是"已知且记账"。 */

import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

const DIR = new URL("./", import.meta.url);
const read = file => readFileSync(new URL(file, DIR), "utf8").replace(/^\uFEFF/, "");
const BASELINE_FILE = new URL("./lint-baseline.json", DIR);

/* 源码在根目录，抽出来的补丁片段在 patches/ 下；两者都要守同一套规范，
   否则"搬进 patches 就没人查"会成为新的漏洞。 */
const patchDir = new URL("./patches/", DIR);
const patchFiles = existsSync(patchDir)
  ? readdirSync(patchDir).filter(name => name.endsWith(".js")).map(name => "patches/" + name)
  : [];
const files = [
  ...readdirSync(DIR).filter(name => /\.(js|mjs|css|html)$/.test(name)),
  ...patchFiles
]
  .filter(name => name !== "lint-conventions.mjs") /* 检查器自身不算产物，避免自匹配 */
  .sort();
const sources = new Map(files.map(name => [name, read(name)]));

/* 注释不是代码。扫描前把注释替换成等长空白，行号保持不变，
   这样注释里提到 "localStorage"、"try {} catch {}" 不会误报。 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, block => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, (line, prefix) => prefix + " ".repeat(line.length - prefix.length));
}
const clean = new Map([...sources].map(([name, text]) => [name, stripComments(text)]));

const findings = [];
const record = (rule, file, line, message, snippet, level = "error") =>
  findings.push({ rule, file, line, message, snippet: (snippet || "").trim().slice(0, 120), level });

const lineOf = (text, index) => text.slice(0, index).split("\n").length;
const atLine = (file, line) => (sources.get(file) || "").split("\n")[line - 1] || "";

/* ---- 分层依赖表（R1）--------------------------------------------
   数字越小越底层，只允许依赖"同层或更低层"的符号。
   这里用最小可行的黑名单检查：低层文件里出现上层符号就报错。 */
const LAYERS = {
  "contracts.js": 0,
  "world-engine.js": 1,
  /* 产物材质表：纯数据 + 一个不碰 DOM 的查表函数，比引擎还低（引擎不依赖它） */
  "world-products.js": 1,
  /* 历史层只有纯函数（差分/重放），比引擎还"死"：不认识领域对象，只认普通对象 */
  "world-history.js": 1.5,
  "world-persist.js": 2,
  "world-apparatus.js": 2,
  "world-ui.js": 3,
  "world-tubing.js": 3,
  "integration.js": 3,
  "exploration.js": 3,
  "bench-tasks.js": 3,
  "experiment-directory.js": 3,
  /* UI 外壳：只重排 DOM 位置与呈现，不读业务状态、不写存储 */
  /* 物质表：物质层拆出来的数据面。它必须比判定层更低——只许被读，
     不许反过来调用 SubstanceLayer（拆文件时最容易犯的错，就是两边互相引用，
     然后「谁先加载」变成隐性契约）。 */
  "substance-tables.js": 1.6,
  "ui-shell.js": 3,
  "build.mjs": 4
};
const FORBIDDEN_BY_LAYER = {
  0: [/\bdocument\./, /\blocalStorage\b/, /\bwindow\./, /\bWorldEngine\b/],
  1: [/\blocalStorage\b/, /\bwindow\./, /__SCENE__/, /__CHEM_LAB__/, /\bworldLab\b/],
  /* 历史层允许挂 window（它是自包含模块），但不许碰存储、DOM、领域模型 */
  1.5: [/\blocalStorage\b/, /\bsessionStorage\b/, /\bdocument\./, /\bWorldEngine\b/, /\bCONTRACTS\./],
  /* 数据面：不许碰 DOM 与存储，也不许读判定的导出——依赖只能是 tables → layer */
  1.6: [/\bSubstanceLayer\b/, /\bdocument\./, /\blocalStorage\b/, /\bsessionStorage\b/]
};

for (const [file, layer] of Object.entries(LAYERS)) {
  const text = clean.get(file);
  if (!text) continue;
  for (const pattern of FORBIDDEN_BY_LAYER[layer] || []) {
    const match = text.match(pattern);
    if (match) {
      record("R1-分层越界", file, lineOf(text, match.index), `第 ${layer} 层出现上层符号 ${match[0]}`, match[0]);
    }
  }
}

/* ---- R2 结果等级裸字面量 ----------------------------------------
   等级只允许从 CONTRACTS.LEVEL.* 读。contracts.js 是定义处，豁免。

   例外：build.mjs 的 replaceOnce 第二参数是"基线原文锚点"，必须与
   chem-lab-standalone.html 逐字一致，改一个字符就匹配不上。锚点里的
   字面量不算违规，但要单列出来，让人知道"这块改不了，别白费劲"。 */
function anchorSpans(text) {
  const spans = [];
  const re = /replaceOnce\(/g;
  let m;
  while ((m = re.exec(text))) {
    let i = m.index + "replaceOnce(".length;
    let depth = 1, q = null;
    const callStart = i;
    for (; i < text.length; i++) {
      const c = text[i], p = text[i - 1];
      if (q) { if (c === q && p !== "\\") q = null; continue; }
      if (c === "'" || c === '"' || c === "`") { q = c; continue; }
      if (c === "(") depth++;
      if (c === ")") { depth--; if (depth === 0) break; }
    }
    const body = text.slice(callStart, i);
    /* 切出第二参数（锚点）的区间 */
    let depth2 = 0, q2 = null, start = 0, index = 0;
    for (let k = 0; k < body.length; k++) {
      const c = body[k], p = body[k - 1];
      if (q2) { if (c === q2 && p !== "\\") q2 = null; continue; }
      if (c === "'" || c === '"' || c === "`") { if (depth2 === 0 && !body.slice(start, k).trim()) start = k; q2 = c; continue; }
      if (c === "(" || c === "[" || c === "{") depth2++;
      if (c === ")" || c === "]" || c === "}") depth2--;
      if (c === "," && depth2 === 0) {
        index++;
        /* 第二次逗号收尾时，start 正好指向第二参数（锚点）的起点 */
        if (index === 2) spans.push([callStart + start, callStart + k]);
        start = k + 1;
      }
    }
  }
  return spans;
}

const LEVEL_PATTERN = /(?:level\s*[:=]=?\s*|===?\s*|!==?\s*)["'](rule|llm|hazard|blocked|fallback|need_llm|process)["']/g;
const buildAnchors = anchorSpans(clean.get("build.mjs") || "");
let anchorSkipped = 0;
for (const [file, text] of clean) {
  if (file === "contracts.js") continue;
  for (const match of text.matchAll(LEVEL_PATTERN)) {
    if (file === "build.mjs" && buildAnchors.some(([a, b]) => match.index >= a && match.index < b)) {
      anchorSkipped++;
      continue;
    }
    record("R2-等级裸字面量", file, lineOf(text, match.index), `等级写成字面量 ${match[0].trim()}，应读 CONTRACTS.LEVEL`,
      match[0], "error");
  }
}

/* ---- R3 空 catch -------------------------------------------------
   允许空 catch，但同一行或上一行必须有注释说明为什么可以吞。 */
for (const [file, text] of clean) {
  if (!/\.(js|mjs)$/.test(file)) continue;
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (!/catch\s*(\([^)]*\))?\s*\{\s*\}/.test(line)) return;
    /* 理由可以写在上一行注释，或与 catch 同行的注释 */
    const rawLines = sources.get(file).split("\n");
    const explained = /\/\*|\/\//.test((rawLines[index - 1] || "").trim()) || /\/\*|\/\//.test(rawLines[index] || "");
    if (!explained) record("R3-静默吞异常", file, index + 1, "空 catch 没有说明理由，失败原因会凭空消失", atLine(file, index + 1));
  });
}

/* ---- R4 全局挂载白名单 -------------------------------------------
   页面是单文件多脚本共享同一全局，挂 window 等于公开 API。
   白名单之外的一律报错，逼着新能力先想清楚归属。 */
const WINDOW_ALLOW = new Set([
  "worldLab", "__SCENE__", "__CHEM_LAB__", "__CONTRACTS__", "WorldHistory", "WorldPersist", "CONTRACTS",
  "chemBenchTasks", "chemLoadExperimentCase", "chemRefreshBenchFocus",
  "chemMarkReacted" /* 结果留痕钩子：与上面两个同类，页面级回调，由 world-ui 在出结论后调用 */,
  "chemClearReacted" /* 撤销/重做/清台时撤掉「已反应」标记，同上，页面级回调 */,
  "chemBenchFit" /* 台面自适应缩放的重算入口：载入 / 改档 / 测试时显式对齐一次，幂等 */,
  "chemShelfLevel" /* 试剂架的学段筛选：state 字段在底版闭包里，补丁只能挂一个读写钩子；
                      过滤条件与点击分支都读它，别在物质对象上再抄一份 level */,
  "chemHoldNote" /* 放入试剂时的状态行：把「这件器材是干什么用的」和试剂状态一起说。
                    文案只在 ui-optimize 里一份，底版通过这个钩子取，避免两处各写一套 */,
  "chemBlockedVerb" /* 缺热源拦截的可见反馈：状态行 + 结果卡 + 徽章。
                        拆出 ui-shell 是为了守住 600 行，职责单一：把「为什么没开始」说清楚 */,
  "chemPickTool" /* 器材命中判定：透明底 PNG 的空白处不该吃掉下面那件的点击。
                    读像素的代码在补丁（闭包里），底版的 pointerdown 只能通过这个钩子问一句
                    「这一下点的是谁」；没有它 GlassRod 点不动（菜单会报压在上面的药匙） */,
  "SubstanceNegatives" /* 否定判据：与肯定推断分开审、分开消融，卡片徽章也不同 */,
  "ApparatusRoles" /* 器材语义表：判据与结果卡共用同一份只读结构，只此一处，不再散 id 白名单 */,
  "SubstanceCoverage" /* 覆盖边界：物质库与规则的差集，卡片与断言共用一份实时统计，不写死数字 */,
  "SubstanceLayer" /* 物质层：学段 + 类别 + 反应算子，判定与卡片共用同一份表 */,
  "SubstanceTables" /* 物质表：物质层拆出来的只读数据面（学段/类别/离子/溶解性/沉淀颜色），
                       只许 tables 写、layer 读，依赖单向 */,
  "SubstanceOrganic" /* 有机算子族：官能团特征反应，与无机口径分开审、分开消融 */,
  "ChemBalance" /* 方程式配平：化学式解析 + 整数系数，推断层与卡片共用一份，
                   不许在算子文件里手写系数——那正是上一版 14 处「未配平」的来源 */,
  "addEventListener", "dispatchEvent", "scrollTo", "history", "location",
  "innerHeight", "innerWidth", "matchMedia", "getComputedStyle", "requestAnimationFrame",
  "fetch" /* 验证脚本要拦住 POST 检查 payload，属测试替身 */
]);
for (const [file, text] of clean) {
  if (!/\.(js|mjs)$/.test(file) || file === "contracts.js") continue;
  for (const match of text.matchAll(/window\.([A-Za-z_$][\w$]*)/g)) {
    if (WINDOW_ALLOW.has(match[1])) continue;
    if (match[1].startsWith("__")) continue; /* __ 前缀是测试/调试专用，不进产物契约 */
    record("R4-全局越权", file, lineOf(text, match.index), `window.${match[1]} 不在白名单，需登记后才能挂`, match[0]);
  }
}

/* ---- R5 文件规模 -------------------------------------------------
   单文件职责超载最直接的信号就是行数。UI 层放宽到 2400，其余 600。 */
const SIZE_LIMIT = { ui: 2400, normal: 600 };
const UI_FILES = new Set(["world-ui.js", "verify-load.mjs", "build.mjs", "integration.css", "world.css"]);
for (const [file, text] of sources) {
  const lines = text.split("\n").length;
  const limit = UI_FILES.has(file) ? SIZE_LIMIT.ui : SIZE_LIMIT.normal;
  if (lines > limit) {
    record("R5-文件超载", file, 1, `${lines} 行超过 ${limit} 行上限，应拆分职责`, `${lines} 行`, "warn");
  }
}

/* ---- R6 映射互逆 -------------------------------------------------
   MODEL_TYPES ↔ NATIVE_TYPES 必须互逆，否则台面放上去的容器引擎认不出。
   直接求值 contracts.js（它无依赖、无副作用），不靠正则猜。 */
try {
  const CONTRACTS = new Function(read("contracts.js") + "\nreturn CONTRACTS;")();
  const problems = [];
  for (const [native, model] of Object.entries(CONTRACTS.NATIVE_TYPES)) {
    if (CONTRACTS.MODEL_TYPES[model] !== native) {
      problems.push(`${model} → ${native}，但 MODEL_TYPES.${model} = ${CONTRACTS.MODEL_TYPES[model]}`);
    }
  }
  for (const [model, native] of Object.entries(CONTRACTS.MATERIAL_IDS)) {
    if (CONTRACTS.MODEL_IDS[native] !== model) {
      problems.push(`MATERIAL_IDS.${model} = ${native}，但 MODEL_IDS.${native} = ${CONTRACTS.MODEL_IDS[native]}`);
    }
  }
  /* 产物同样要双向：publish 把产物写到台面后，下一次 pullNative 要靠
     反向表认回来；认不回来就会把整只容器标成 unsupported。
     共用材质的（已溶解食盐 = 食盐）按 PRODUCT_SHARED 豁免，
     但被共用的原生 id 必须真的在反向表里。 */
  for (const [model, native] of Object.entries(CONTRACTS.PRODUCT_IDS)) {
    const back = CONTRACTS.MODEL_IDS[native];
    if (CONTRACTS.PRODUCT_SHARED[model]) {
      if (back === undefined) problems.push(`PRODUCT_SHARED.${model} = ${native}，但 MODEL_IDS 里没有 ${native}`);
      continue;
    }
    if (back !== model) {
      problems.push(`PRODUCT_IDS.${model} = ${native}，但 MODEL_IDS.${native} = ${back}`);
    }
  }
  for (const problem of problems) record("R6-映射不互逆", "contracts.js", 1, problem, problem);
  /* 顺带体检：契约必须真的冻结，否则"唯一真相源"会被某处悄悄改写。 */
  if (!Object.isFrozen(CONTRACTS) || !Object.isFrozen(CONTRACTS.LEVEL)) {
    record("R6-映射不互逆", "contracts.js", 1, "CONTRACTS 未被冻结", "Object.isFrozen = false");
  }
} catch (error) {
  record("R6-映射不互逆", "contracts.js", 1, "contracts.js 无法求值：" + error.message, error.message);
}

/* ---- R7 存储访问集中 ---------------------------------------------
   localStorage 只能在持久层出现。散落各处会让"数据从哪来"无法回答。
   豁免只有持久层自己与验证脚本（后者要预置存储状态）。
   lesson.js 曾以"独立页私有存储"为由豁免，实测该页不存在，已归档到
   .backup-20261128/orphans/，豁免一并撤掉——不留没有依据的口子。 */
const STORAGE_EXEMPT = new Set(["world-persist.js", "verify-load.mjs",
  /* verify-tools 要先把上一次拖出来的摆位清掉，否则「全部器材上台」测的是残留 */
  "verify-tools.mjs"]);
for (const [file, text] of clean) {
  if (STORAGE_EXEMPT.has(file)) continue;
  for (const match of text.matchAll(/(?:local|session)Storage\.(getItem|setItem|removeItem)/g)) {
    record("R7-存储越界", file, lineOf(text, match.index), "直接读写 Storage，应走 WorldPersist", match[0]);
  }
}

/* ---- R8 构建补丁纪律 ---------------------------------------------
   注入必须走 replaceOnce（带唯一性断言）。裸 html.replace 会静默改错位置。 */
{
  const text = clean.get("build.mjs") || "";
  for (const match of text.matchAll(/html\s*=\s*html\.replace\(/g)) {
    record("R8-裸替换", "build.mjs", lineOf(text, match.index), "用 html.replace 打补丁，改不到或改多处都不会报错", match[0]);
  }
}

/* ---- R9 领域字段未登记 -------------------------------------------
   数据分类表（VESSEL_FIELDS）必须覆盖引擎真实产出的每个字段。
   新加一个字段却忘了归类，等于又造了一个"不知道属于哪层"的野字段。
   这里直接跑引擎造一个容器，拿真实 key 对表。 */
try {
  const CONTRACTS = new Function(read("contracts.js") + "\nreturn CONTRACTS;")();
  const WorldEngine = new Function(read("world-engine.js") + "\nreturn WorldEngine;")();
  const world = WorldEngine.createWorld();
  WorldEngine.vessel(world, "cup");
  const actual = Object.keys(world.vessels[0]);
  const declared = new Set(Object.values(CONTRACTS.VESSEL_FIELDS).flat());
  for (const field of actual) {
    if (!declared.has(field)) {
      record("R9-字段未归类", "contracts.js", 1, `引擎字段 ${field} 没有登记到 VESSEL_FIELDS`, field);
    }
  }
  /* 登记为领域字段却不存在，说明分类表过期了；ui 组允许不存在（由 UI 后挂） */
  const domainFields = Object.entries(CONTRACTS.VESSEL_FIELDS)
    .filter(([group]) => group !== "ui").flatMap(([, list]) => list);
  for (const field of domainFields) {
    if (!actual.includes(field)) {
      record("R9-字段未归类", "contracts.js", 1, `VESSEL_FIELDS 登记的 ${field} 引擎已不再产出`, field, "warn");
    }
  }
} catch (error) {
  record("R9-字段未归类", "contracts.js", 1, "无法运行引擎核对字段：" + error.message, error.message);
}

/* ---- R10 快照字段未归类 -------------------------------------------
   snapshot() 同时进了"撤销栈"和"落盘包"，是最重的一坨数据。
   往里加一个键而没在 CONTRACTS.SNAPSHOT 登记，就等于又造了一个
   "不知道能不能存、丢了会不会错"的字段。这里解析真实代码对象键去对表。 */
try {
  const CONTRACTS = new Function(read("contracts.js") + "\nreturn CONTRACTS;")();
  const ui = clean.get("world-ui.js") || "";
  /* snapshot() 现在分两步：先 structuredClone 一个字面量，再补派生分组
     （state.vesselUi = splitVesselUi(state)）。两部分都要算进"快照字段"。 */
  const fn = ui.match(/const snapshot[\s\S]*?\n  \};/);
  const block = fn ? fn[0] : "";
  if (!block) {
    record("R10-快照未归类", "world-ui.js", 1, "找不到 snapshot() 的实现，规则无法核对", "snapshot");
  } else {
    const literal = block.match(/structuredClone\(\{([\s\S]*?)\}\)/);
    const literalKeys = literal ? literal[1].split(",")
      .map(part => part.trim().split(":")[0].trim())
      .filter(key => /^[A-Za-z_$][\w$]*$/.test(key)) : [];
    const assigned = [...block.matchAll(/\bstate\.([A-Za-z_$][\w$]*)\s*=/g)].map(match => match[1]);
    const keys = [...new Set([...literalKeys, ...assigned])];
    const declared = new Set([...CONTRACTS.SNAPSHOT.state, ...CONTRACTS.SNAPSHOT.view, ...CONTRACTS.SNAPSHOT.ephemeral]);
    for (const key of keys) {
      if (!declared.has(key)) record("R10-快照未归类", "world-ui.js", 1, `快照字段 ${key} 没有在 SNAPSHOT 登记`, key);
    }
    for (const key of declared) {
      if (!keys.includes(key)) record("R10-快照未归类", "contracts.js", 1, `SNAPSHOT 登记的 ${key} 已不在 snapshot() 里`, key, "warn");
    }
  }
} catch (error) {
  record("R10-快照未归类", "contracts.js", 1, "无法核对快照字段：" + error.message, error.message);
}

/* ---- R11 撤销栈只由历史层维护 -------------------------------------
   撤销栈最容易被"顺手"改回去：一句 history.undo = restored.undo 或
   history.undo = [] 就把增量链换成了裸数组，功能照跑、代价悄悄翻 30 倍。
   这里禁止整体赋值，只允许 push / pop / load / clear。 */
for (const [file, text] of clean) {
  if (!/\.(js|mjs)$/.test(file) || file === "world-history.js") continue;
  for (const match of text.matchAll(/\bhistory\.(?:undo|redo)\s*=(?!=)/g)) {
    record("R11-撤销栈裸赋值", file, lineOf(text, match.index),
      "撤销栈被整体赋值，应走 WorldHistory 的 load/clear，否则增量链会退化回全量快照", match[0]);
  }
}

/* ---- R12 布景状态必须可恢复 ---------------------------------------
   clearRuleScene() 一调用就把一批字段清空。如果这些字段没跟着台面快照拍下来，
   撤销之后蜡烛点不着、整套装置凭空消失——这正是本轮修的缺陷。
   规则拿"被清空的清单"去对 CONTRACTS.SCENE_STATE，两个方向都查：
   清空了却没登记 → 存不下来；登记了却没清空 → 登记表已过期。 */
try {
  const CONTRACTS = new Function(read("contracts.js") + "\nreturn CONTRACTS;")();
  const build = clean.get("build.mjs") || "";
  /* 锚点原文和替换文本里的函数同名，取最后一个才是真正生效的实现 */
  const at = build.lastIndexOf("function clearRuleScene(){");
  if (at < 0) {
    record("R12-布景状态未入快照", "build.mjs", 1, "找不到 clearRuleScene()，规则无法核对", "clearRuleScene");
  } else {
    const tail = build.slice(at, at + 900);
    const end = tail.indexOf("}');");
    const body = end > 0 ? tail.slice(0, end) : tail;
    const cleared = [...new Set([...body.matchAll(/state\.([A-Za-z_$][\w$]*)\s*=/g)].map(match => match[1]))];
    const declared = new Set(CONTRACTS.SCENE_STATE);
    for (const key of cleared) {
      if (!declared.has(key)) {
        record("R12-布景状态未入快照", "build.mjs", lineOf(build, at),
          `clearRuleScene 清空 ${key}，但它没登记在 SCENE_STATE，撤销之后回不来`, key);
      }
    }
    for (const key of declared) {
      if (!cleared.includes(key)) {
        record("R12-布景状态未入快照", "contracts.js", 1,
          `SCENE_STATE 登记的 ${key} 并不被 clearRuleScene 清空，登记可能已过期`, key, "warn");
      }
    }
  }
  /* 快照补丁现在与规则侧合并成 scene-halves.js（R14 封顶 8 处 read）：按内容找，不认文件名 */
  const capture = clean.get("patches/scene-halves.js") || "";
  if (!/SCENE_STATE/.test(capture)) {
    record("R12-布景状态未入快照", "patches/scene-halves.js", 1,
      "台面快照没有读 SCENE_STATE，登记表与实际拍摄的字段已经脱节", "SCENE_STATE");
  }
} catch (error) {
  record("R12-布景状态未入快照", "contracts.js", 1, "无法核对布景状态：" + error.message, error.message);
}

/* ---- R13 现象→世界操作三方对表 -------------------------------------
   现象库 phenomenon.model_op 只能取契约里登记的那几个操作，而每个操作必须
   在引擎里真的有实现，否则「规则结论写回世界」会在某条实验上悄悄变成空操作。
   三处一一对表：contracts.js（声明）/ pack.mjs（构建期校验）/ world-engine（实现）。
   任一处多一个、少一个都报错——这类"三份清单"最容易各改各的。 */
try {
  const CONTRACTS = new Function(read("contracts.js") + "\nreturn CONTRACTS;")();
  const WorldEngine = new Function(read("world-engine.js") + "\nreturn WorldEngine;")();
  const declared = [...CONTRACTS.EFFECT_OPS].sort();
  const implemented = Object.keys(WorldEngine.effects || {}).sort();
  const pack = read("../phenomena-db/pack.mjs");
  const listed = (pack.match(/export const EFFECT_OPS = \[([^\]]*)\]/)?.[1] || "")
    .split(",").map(part => part.trim().replace(/^["']|["']$/g, "")).filter(Boolean).sort();
  const compare = (name, actual) => {
    const missing = declared.filter(op => !actual.includes(op));
    const extra = actual.filter(op => !declared.includes(op));
    if (missing.length || extra.length) {
      record("R13-操作表不一致", name, 1,
        `与 contracts.EFFECT_OPS 不一致：缺 ${missing.join("、") || "无"}；多 ${extra.join("、") || "无"}`,
        declared.join(","));
    }
  };
  compare("world-engine.js", implemented);
  compare("../phenomena-db/pack.mjs", listed);
  if (!declared.length) record("R13-操作表不一致", "contracts.js", 1, "EFFECT_OPS 是空的，规则结论将无法写回世界", "EFFECT_OPS");
} catch (error) {
  record("R13-操作表不一致", "contracts.js", 1, "无法核对世界操作表：" + error.message, error.message);
}

/* ---- R14 字符串补丁封顶 -------------------------------------------
   build.mjs 用 replaceOnce 往基线里塞一段段字符串补丁，是最脆的一层：
   改一个字就失配，而且补丁里的代码不进类型检查。
   已经还掉最重的 8 块（外置成 patches/*.js），这里把数量钉住：
   只许减不许增。新增业务逻辑应当写成 patches/ 下的文件，或者直接进 L1–L3 模块。 */
{
  const build = clean.get("build.mjs") || "";
  const used = [...build.matchAll(/read\("\.\/patches\//g)].length;
  const LIMIT = 8;
  if (used > LIMIT) {
    record("R14-补丁超限", "build.mjs", lineOf(build, build.search(/read\("\.\/patches\//)),
      `字符串补丁已用到 ${used} 处，上限 ${LIMIT}：新增逻辑请写进 patches/ 文件或分层模块`, String(used));
  }
}

/* ---- R15 产物必须能上台面 -----------------------------------------
   引擎算出来的每一样产物，台面都得有说法：要么 PRODUCT_IDS 里有原生材质，
   要么在 UNMAPPED_PRODUCTS 里写明"没有表示"。
   这条规则是"少了一样东西"的专用拦网：R30 水解出盐和乙醇，台面清单却只剩
   一个"水"，而且不报任何错——映射缺一条，toNative 就静默跳过。
   顺带核两件配套事实：
     · 产物材质表（world-products）里登记的 model 必须和 PRODUCT_IDS 一致；
     · 原生材质名必须真的在页面里注册过（基线 SUBSTANCES），否则台面画出一个
       既没名字也没颜色的灰块（feso4 曾经就是这样）。
   基线文件读不到时只跳过"注册过"这一项，其余两项照查。 */
try {
  const CONTRACTS = new Function(read("contracts.js") + "\nreturn CONTRACTS;")();
  /* 引擎依赖 WorldPhenomena.describe，但只在函数体里用到，给个桩就能求值 */
  const engine = new Function("const WorldPhenomena={describe:()=>''};" + read("world-engine.js")
    + "\nreturn WorldEngine;")();
  const PRODUCTS = new Function(read("world-products.js") + "\nreturn WorldProducts;")();
  const problems = [];
  const mapped = new Set();

  for (const model of Object.keys(engine.products)) {
    const native = CONTRACTS.PRODUCT_IDS[model];
    if (!native) {
      /* 没映射就得有一句明确的"台面没有表示"，不许沉默 */
      if (!CONTRACTS.UNMAPPED_PRODUCTS[model]) {
        problems.push(`产物 ${model} 既没有 PRODUCT_IDS 映射，也没登记进 UNMAPPED_PRODUCTS`);
      }
      continue;
    }
    mapped.add(native);
  }
  for (const [model, native] of Object.entries(CONTRACTS.PRODUCT_IDS)) {
    if (!(model in engine.products)) problems.push(`PRODUCT_IDS.${model} 不是引擎产物（表里有、引擎不会产出）`);
    const row = PRODUCTS.byId(native);
    if (!row) continue;
    if (row.model !== model) problems.push(`产物材质 ${native} 自称属于 ${row.model}，PRODUCT_IDS 写的是 ${model}`);
  }
  /* 多余的映射：产物表里有、PRODUCT_IDS 却没有 → 两处各说一套 */
  for (const row of PRODUCTS.list) {
    if (CONTRACTS.PRODUCT_IDS[row.model] !== row.id) {
      problems.push(`产物材质 ${row.id} 对应的 PRODUCT_IDS.${row.model} = ${CONTRACTS.PRODUCT_IDS[row.model]}`);
    }
  }
  /* 原生名必须在页面里注册过。产物表里的由自己提供，其余去基线里找。 */
  const baseline = process.env.CHEM_BASELINE || "D:/PROGRAM/workbuddy/html/chem-lab-standalone.html";
  if (existsSync(baseline)) {
    const html = readFileSync(baseline, "utf8");
    const registered = new Set([...html.matchAll(/\{id:"([a-z0-9_]+)", name:"/g)].map(match => match[1]));
    for (const native of mapped) {
      if (PRODUCTS.byId(native)) continue;
      if (!registered.has(native)) problems.push(`产物映射到 ${native}，但页面里没有这个原生材质（会画成灰块）`);
    }
  }
  for (const problem of problems) record("R15-产物无着落", "contracts.js", 1, problem, problem);
} catch (error) {
  record("R15-产物无着落", "contracts.js", 1, "无法核对产物表：" + error.message, error.message);
}

/* ---- R16 呈现层不碰数据 --------------------------------------------
   ui-shell.js 只负责「把东西放哪儿」。它一旦开始读状态、写存储、调领域模型，
   就变成了第二个业务入口——界面精简的收益会在下一次改动里全部还回去。 */
const uiShell = clean.get("ui-shell.js");
if (uiShell) {
  const forbidden = [
    [/\blocalStorage\b/, "存储"],
    [/\bsessionStorage\b/, "存储"],
    [/\bWorldEngine\b/, "领域模型"],
    [/\b__CHEM_LAB__\b/, "业务状态"],
    [/\bworldLab\s*\./, "业务调用"],
    [/\bfetch\s*\(/, "网络请求"]
  ];
  for (const [pattern, why] of forbidden) {
    const match = uiShell.match(pattern);
    if (match) {
      record("R16-呈现层越界", "ui-shell.js", lineOf(uiShell, match.index), `UI 外壳不该碰${why}：${match[0]}`, match[0]);
    }
  }
}

/* ---- 基线比对 ---------------------------------------------------- */
const keyOf = finding => finding.rule + "|" + finding.file + "|" +
  createHash("sha1").update(finding.snippet).digest("hex").slice(0, 12);

const current = new Map();
for (const finding of findings) {
  const key = keyOf(finding);
  if (!current.has(key)) current.set(key, { ...finding, count: 0 });
  current.get(key).count += 1;
}

const updating = process.argv.includes("--update-baseline");
if (updating) {
  const snapshot = Object.fromEntries([...current].map(([key, item]) => [key, { rule: item.rule, file: item.file, count: item.count }]));
  writeFileSync(BASELINE_FILE, JSON.stringify({ savedAt: new Date().toISOString(), total: findings.length, violations: snapshot }, null, 2) + "\n", "utf8");
  console.log(`已登记基线：${findings.length} 处存量违规 → lint-baseline.json`);
  process.exit(0);
}

const baseline = existsSync(BASELINE_FILE)
  ? JSON.parse(readFileSync(BASELINE_FILE, "utf8")).violations || {}
  : {};
const fresh = [...current].filter(([key]) => !baseline[key]);
const paid = Object.keys(baseline).filter(key => !current.has(key));

const byRule = {};
for (const finding of findings) byRule[finding.rule] = (byRule[finding.rule] || 0) + 1;

console.log("== 编程规范检查 ==");
console.log(`扫描 ${files.length} 个文件，命中 ${findings.length} 处，其中已登记 ${findings.length - fresh.reduce((n, [, i]) => n + i.count, 0)} 处`);
for (const [rule, count] of Object.entries(byRule).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${rule.padEnd(14)} ${String(count).padStart(4)}`);
}

if (process.argv.includes("--verbose")) {
  console.log("\n-- 存量清单 --");
  for (const [, item] of current) {
    console.log(`  ${item.file}:${item.line} [${item.rule}] ${item.message}${item.count > 1 ? ` ×${item.count}` : ""}`);
  }
}

if (paid.length) {
  console.log(`\n已偿还 ${paid.length} 条存量债（可从基线移除）：`);
  for (const key of paid) console.log("  - " + key.split("|").slice(0, 2).join(" "));
}

if (fresh.length) {
  console.log("\n-- 新增违规（必须修或登记）--");
  for (const [, item] of fresh) {
    console.log(`  ${item.file}:${item.line} [${item.rule}] ${item.message}`);
    console.log(`      ${item.snippet}`);
  }
  const errors = fresh.filter(([, item]) => item.level === "error");
  console.log(`\n新增 ${fresh.length} 条（error ${errors.length} 条）。`);
  process.exit(errors.length ? 1 : 0);
}

console.log("\n没有新增违规。");
