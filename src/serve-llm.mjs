// 我（agent）当"内置 LLM"：本地 /infer 端点，回答离线库里没有收录的组合。
//
// 页面侧的协议是既有的（need_llm → POST endpoint → validateLLMOutput → 徽章「AI 推演 · 需核对」），
// 这里只负责"给一个像样的答案"，不发明新通道：
//   POST /infer  {task, substances:[{id,name,...}], instruments, action, phenomena:[封闭词表]}
//   → {tags[], substance_ids[], safety:{level:"safe"}, state_change, basis, confidence, visual?}
//
// visual 是本轮新增的**可选**字段：现象说不清的地方用画面补。
// 全部取值走封闭枚举 / 十六进制色值，页面侧 world-visual.js 会再校验一遍才渲染。
//
// 用法：node serve-llm.mjs [--port=8799] [--artwork=<目录>]
//   --artwork 目录下放 <key>.png（key 为物质 id 排序后用 + 连接），存在就随响应带图（base64 内嵌）。
import { createServer } from "node:http";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";

const PORT = Number((process.argv.find(a => a.startsWith("--port=")) || "").split("=")[1] || 8799);
const ART = join(process.cwd(), (process.argv.find(a => a.startsWith("--artwork=")) || "").split("=")[1] || "visual-artwork");

/* ---- 我写的现象知识（保守版：只放我有把握的、初高中教材成立的组合） ----
   每条都是"现象 + 依据 + 置信度 + 可选的画面参数"，不写配比、不写操作步骤。 */
const KNOWLEDGE = {
  "fe2o3+hcl": {
    tags: ["dissolve", "color_change"],
    state_change: "红棕色粉末逐渐溶解，溶液由无色变成棕黄色；没有气泡产生。",
    basis: "Fe₂O₃ + 6HCl → 2FeCl₃ + 3H₂O。氧化铁是碱性氧化物，Fe³⁺ 在水溶液中呈棕黄色。",
    confidence: 0.92,
    visual: {
      liquid: { color: "#b8763a", level: 46 },
      solid: "vanish",
      bubbles: "none",
      heat: false,
      note: "固体消失、液体转黄是同时发生的；颜色从液面往下渐深。"
    }
  },
  "cuso4_solution+naoh": {
    /* 现象词已改为颜色中性（「生成沉淀 / 变浑浊」），蓝色沉淀不再与标签冲突；
       这里保留 color_blue + color_deepen，是因为这两条还负责画面着色，
       沉淀颜色另由 state_change 写清 */
    tags: ["color_blue", "color_deepen"],
    state_change: "立即出现蓝色絮状沉淀，振荡后不消失；上层溶液的蓝色明显变浅。",
    basis: "Cu²⁺ + 2OH⁻ → Cu(OH)₂↓。Cu(OH)₂ 是蓝色难溶物，不溶于过量氢氧化钠（与氢氧化铝不同）。",
    confidence: 0.93,
    visual: {
      liquid: { color: "#c9ddf0", level: 44 },
      precipitate: { color: "#3d8bd1" },
      solid: "keep",
      bubbles: "none"
    }
  },
  "fe_powder+hcl": {
    tags: ["bubbles", "color_change"],
    state_change: "铁粉表面持续产生无色气泡，溶液由无色逐渐转为浅绿色。",
    basis: "Fe + 2HCl → FeCl₂ + H₂↑。Fe²⁺ 在水溶液中呈浅绿色。",
    confidence: 0.9,
    visual: {
      liquid: { color: "#b9d3b4", level: 44 },
      bubbles: "some",
      solid: "fade"
    }
  },
  "cuso4_solution+zn": {
    tags: ["solid_red", "color_change"],
    state_change: "锌粒表面逐渐覆盖一层红色固体，蓝色溶液慢慢变浅，温度略有升高。",
    basis: "Zn + CuSO₄ → ZnSO₄ + Cu。活动性 Zn > Cu，锌把铜置换出来；该反应放热。",
    confidence: 0.9,
    visual: {
      liquid: { color: "#c9dae8", level: 44 },
      solid: "surface_coat",
      coat: { color: "#a8552f" },
      bubbles: "none",
      heat: true
    }
  },
  "hcl+na2co3": {
    tags: ["bubbles_many"],
    state_change: "立刻产生大量气泡，溶液翻腾；若用的是碳酸钠固体，固体会很快消失。",
    basis: "Na₂CO₃ + 2HCl → 2NaCl + H₂O + CO₂↑。生成的气体使澄清石灰水变浑浊。",
    confidence: 0.95,
    visual: { bubbles: "many", solid: "vanish", liquid: { color: "#eef2f6", level: 44 } }
  },
  "cuo+hcl": {
    tags: ["dissolve", "color_change"],
    state_change: "黑色粉末溶解，溶液变成蓝绿色。",
    basis: "CuO + 2HCl → CuCl₂ + H₂O。Cu²⁺ 浓时偏绿、稀时偏蓝，所以看到的是蓝绿。",
    confidence: 0.9,
    visual: { liquid: { color: "#2f8f7d", level: 44 }, solid: "vanish", bubbles: "none" }
  },
  "agno3_solution+nacl": {
    tags: ["precipitate"],
    state_change: "立即生成白色沉淀，振荡后不溶解；久置见光会逐渐变暗。",
    basis: "Ag⁺ + Cl⁻ → AgCl↓。AgCl 不溶于稀硝酸，见光分解变黑，这两点可用于检验 Cl⁻。",
    confidence: 0.94,
    visual: { precipitate: { color: "#f2f2ee" }, liquid: { color: "#eef1f4", level: 46 }, solid: "keep" }
  }
};

const clamp01 = n => Math.max(0, Math.min(1, Number(n) || 0));
const keyOf = ids => [...ids].sort().join("+");

function imageFor(key) {
  for (const ext of ["png", "jpg", "webp", "svg"]) {
    const file = join(ART, key + "." + ext);
    if (!existsSync(file)) continue;
    const buffer = readFileSync(file);
    if (buffer.length > 300_000) return null;
    const mime = ext === "jpg" ? "jpeg" : ext === "svg" ? "svg+xml" : ext;
    return {
      data: "data:image/" + mime + ";base64," + buffer.toString("base64"),
      caption: "现象示意（未按比例）",
      bytes: buffer.length
    };
  }
  return null;
}

function answer(payload) {
  const substances = Array.isArray(payload.substances) ? payload.substances : [];
  const ids = substances.map(s => s.id);
  const hit = KNOWLEDGE[keyOf(ids)];
  if (!hit) {
    return {
      tags: ["unknown"],
      substance_ids: ids,
      safety: { level: "safe" },
      state_change: "这个组合我没有可靠依据，不做猜测。可以换一种更常见的方式，或先查教材里同类反应。",
      basis: "端点没有收录该组合，按不编造处理。",
      confidence: 0.15
    };
  }
  const visual = { ...hit.visual };
  const image = imageFor(keyOf(ids));
  if (image) visual.image = image;
  return {
    tags: hit.tags,
    substance_ids: ids,
    safety: { level: "safe" },
    state_change: hit.state_change,
    basis: hit.basis,
    confidence: clamp01(hit.confidence),
    visual,
    model: "local-knowledge-v1",
    need_check: true
  };
}

/* 键必须已经是排序后的形态：手写 "na2co3+hcl" 这种顺序永远命中不了（同名的坑踩过一次）。
   启动即校验，错了直接退出，而不是等到用户点执行才发现返回 unknown。 */
for (const key of Object.keys(KNOWLEDGE)) {
  const sorted = key.split("+").sort().join("+");
  if (key !== sorted) throw new Error("知识表键未排序：" + key + " → 应为 " + sorted);
}

/* ---- 实验库：页面「保存这个实验」真正打的是 <onlineBase>/api/experiments ----
   这个路由以前没人实现，所以保存一直停在「实验库不可用：HTTP 404」：
   弹窗开着、按钮点得动，就是存不进去。存在一个 JSON 文件里，
   够一个本机实验台用；要换成真库只替换下面四个读写函数。 */
const STORE = join(process.cwd(), ".data", "experiments.json");

function loadAll() {
  if (!existsSync(STORE)) return [];
  try { return JSON.parse(readFileSync(STORE, "utf8")) || []; } catch {
    /* 文件被手工改坏时不能让整个服务起不来：当成空库，原文件保留待查 */
    console.warn("实验库文件解析失败，按空库启动：" + STORE);
    return [];
  }
}
function saveAll(list) {
  mkdirSync(dirname(STORE), { recursive: true });
  writeFileSync(STORE, JSON.stringify(list, null, 1));
}
function newId() {
  return "exp_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function brief(item) {
  /* provenance 与 notes 一起返回：列表要在每条记录下写「过程：投料 2 次…」，
     只给 selection 的话，列表只能说出「用了什么」，说不出「怎么做的」。 */
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    /* 列表按 rec.updated_at || rec.created_at 取时间，只给驼峰会显示「时间未记录」 */
    created_at: item.created_at || item.createdAt,
    updated_at: item.updated_at || item.updatedAt,
    selection: item.selection,
    notes: item.notes || "",
    provenance: item.provenance || null
  };
}

/* 页面存下来的 selection 是「按容器分组」的（vessels[].substances），
   而列表是读顶层 selection.substances 来显示「物质：…」。
   顶层那份是空的，于是存进去明明有东西，列表却写「（无）」——数据没丢，
   是两处口径不一致。写入时按并集补一份顶层的，两个读法都能对上。 */
function normalizeSelection(sel) {
  if (!sel || typeof sel !== "object") return sel;
  const out = { ...sel };
  if (Array.isArray(sel.vessels)) {
    const flat = [];
    for (const v of sel.vessels) {
      for (const id of (v && Array.isArray(v.substances) ? v.substances : [])) {
        if (id && !flat.includes(id)) flat.push(id);
      }
    }
    if (!Array.isArray(out.substances) || out.substances.length === 0) out.substances = flat;
  }
  return out;
}
function jsonOf(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(obj));
}

function handleExperiments(req, res, url) {
  const all = loadAll().filter(x => !x.withdrawn);
  const rest = url.pathname.replace(/^\/api\/experiments\/?/, "");

  if (req.method === "GET" && rest === "lookup") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const items = all
      .filter(x => !q || String(x.title || "").toLowerCase().includes(q))
      .map(brief);
    return jsonOf(res, 200, { ok: true, items, total: items.length });
  }
  if (req.method === "GET" && rest) {
    const item = all.find(x => x.id === rest);
    if (!item) return jsonOf(res, 404, { ok: false, error: "not_found" });
    return jsonOf(res, 200, { ok: true, item });
  }
  if (req.method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const status = (url.searchParams.get("status") || "").trim();
    const items = all
      .filter(x => !q || String(x.title || "").toLowerCase().includes(q) || String(x.notes || "").toLowerCase().includes(q))
      .filter(x => !status || x.status === status)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(brief);
    return jsonOf(res, 200, { ok: true, items, total: items.length });
  }
  if (req.method === "DELETE" && rest) {
    const list = loadAll();
    const hit = list.find(x => x.id === rest);
    if (!hit) return jsonOf(res, 404, { ok: false, error: "not_found" });
    hit.withdrawn = true;
    hit.withdrawnAt = new Date().toISOString();
    saveAll(list);
    return jsonOf(res, 200, { ok: true, id: rest });
  }
  if (req.method === "POST") {
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      let p = {};
      try { p = JSON.parse(body || "{}"); } catch {
        return jsonOf(res, 400, { ok: false, error: "bad_json" });
      }
      /* 页面契约：selection 是必填项；没有它存下来的记录无法复现台面 */
      if (!p.selection) return jsonOf(res, 400, { ok: false, error: "missing_selection" });
      const now = new Date().toISOString();
      const item = {
        id: newId(),
        title: String(p.title || "").trim() || "未命名实验",
        notes: p.notes == null ? "" : String(p.notes),
        status: p.status === "verified" ? "verified" : "candidate",
        selection: normalizeSelection(p.selection),
        result: p.result == null ? null : p.result,
        provenance: p.provenance == null ? null : p.provenance,
        createdAt: now,
        updatedAt: now,
        /* 页面列表读的是下划线字段（fmtTime(rec.updated_at || rec.created_at)），
           只给驼峰会显示「时间未记录」——两套都给，免得再踩一次口径不一致。 */
        created_at: now,
        updated_at: now
      };
      const list = loadAll();
      list.unshift(item);
      saveAll(list);
      console.log("存入实验库：" + item.title + " (" + item.id + ")");
      return jsonOf(res, 200, { ok: true, item, id: item.id });
    });
    return;
  }
  return jsonOf(res, 405, { ok: false, error: "method_not_allowed" });
}

const server = createServer((req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("access-control-allow-methods", "GET,POST,DELETE,OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname.startsWith("/api/experiments")) return handleExperiments(req, res, url);
  /* 页面「测试连接」探的是 /api/health，给它一个明确的活着信号，别让它以为代理挂了 */
  if (req.url.includes("/health")) { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, mode: "local-knowledge" })); return; }
  if (!req.url.startsWith("/infer") && !req.url.includes("/infer")) { res.writeHead(404).end("not found"); return; }
  let body = "";
  req.on("data", chunk => { body += chunk; });
  req.on("end", () => {
    let payload = {};
    try { payload = JSON.parse(body || "{}"); } catch {
      /* 页面只会发 JSON；解析失败按空请求返回 unknown，不抛 500 让页面看到空白 */
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "bad json" }));
      return;
    }
    const result = answer(payload);
    console.log("→ " + (payload.substances || []).map(s => s.name || s.id).join(" + ") +
      " ⇒ " + result.tags.join(",") + (result.visual?.image ? " +图" : ""));
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(result));
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("LLM 端点 http://127.0.0.1:" + PORT + "/infer  知识条目 " + Object.keys(KNOWLEDGE).length + " 条，配图目录 " + ART);
});
