/* world-visual.js —— 把「AI 推演」的文字结论补成看得见的画面。
   分工：
     · 数据层（端点 / validateLLMOutput）只多给一个可选字段 visual；
     · 本模块只做"呈现"：读 visual → 改容器层（液色 / 液面 / 固体 / 气泡 / 沉淀 / 放热）→ 结果卡插图。
   三条硬约束：
     1. 字段全部白名单 + 值域校验，非法值直接丢弃（不整条拒收，降级成纯文字）；
     2. 只碰 DOM，不写世界状态、不落盘（撤销 / 清台后由页面自己重画，本模块不拦）；
     3. 幂等：同一个结果只应用一次，换结果或退出推演时把自己加的东西全部收回。 */
(function () {
  const SOLID_MODES = ["keep", "fade", "vanish", "surface_coat"];
  const BUBBLE_COUNT = { none: 0, some: 5, many: 12 };
  const HEX = /^#[0-9a-fA-F]{6}$/;
  const IMG = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/;
  const MAX_IMAGE = 400000;      /* ≈300 KB，超过就不嵌，避免结果卡卡死 */
  const MAX_CAPTION = 60;

  const state = { stash: null, applied: null, originals: new Map(), injected: [] };

  const clampLevel = n => {
    const v = Number(n);
    return Number.isFinite(v) ? Math.max(8, Math.min(92, Math.round(v))) : null;
  };

  /* ---- 白名单清洗：只认认识的字段，认错就丢掉这一个字段 ---- */
  function cleanVisual(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const out = {};
    const liquid = raw.liquid;
    if (liquid && typeof liquid === "object") {
      const next = {};
      if (HEX.test(String(liquid.color || ""))) next.color = liquid.color;
      const level = clampLevel(liquid.level);
      if (level !== null) next.level = level;
      if (Object.keys(next).length) out.liquid = next;
    }
    if (Object.prototype.hasOwnProperty.call(BUBBLE_COUNT, raw.bubbles)) out.bubbles = raw.bubbles;
    if (SOLID_MODES.includes(raw.solid)) out.solid = raw.solid;
    if (raw.precipitate && typeof raw.precipitate === "object" && HEX.test(String(raw.precipitate.color || ""))) {
      out.precipitate = { color: raw.precipitate.color };
    }
    if (raw.coat && typeof raw.coat === "object" && HEX.test(String(raw.coat.color || ""))) {
      out.coat = { color: raw.coat.color };
    }
    if (raw.heat === true) out.heat = true;
    const image = raw.image;
    if (image && typeof image === "object") {
      const data = String(image.data || "");
      if (IMG.test(data) && data.length <= MAX_IMAGE) {
        out.image = {
          data,
          caption: String(image.caption || "示意图").replace(/\s+/g, " ").slice(0, MAX_CAPTION)
        };
      }
    }
    return Object.keys(out).length ? out : null;
  }

  /* 响应可能是裸对象，也可能是 OpenAI 兼容的 choices[0].message.content */
  function peekVisual(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (raw.choices && raw.choices[0] && raw.choices[0].message) {
      try { return cleanVisual(JSON.parse(raw.choices[0].message.content).visual); } catch { return null; }
    }
    return cleanVisual(raw.visual);
  }

  /* ---- 挂钩：只看不改判定，原有校验结果一个字不动 ---- */
  function hook(core) {
    const original = core.validateLLMOutput;
    if (typeof original !== "function" || original.__visualHooked) return false;
    const wrapped = function (raw) {
      const result = original.apply(this, arguments);
      const visual = peekVisual(raw);
      if (result && result.ok && visual) {
        result.out.visual = visual;
        state.stash = visual;
      }
      return result;
    };
    wrapped.__visualHooked = true;
    core.validateLLMOutput = wrapped;
    return true;
  }

  /* ---- 呈现 ---- */
  const holder = () => document.querySelector("#holders .holder.active") || document.querySelector("#holders .holder");

  function layer(box, selector) {
    return box ? box.querySelector(selector) : null;
  }

  function remember(node, prop) {
    let map = state.originals.get(node);
    if (!map) { map = {}; state.originals.set(node, map); }
    if (!(prop in map)) map[prop] = node.style[prop];
  }

  function restore() {
    for (const node of state.injected) node.remove();
    state.injected = [];
    document.querySelectorAll("#result .ai-figure").forEach(node => node.remove());
    const box = holder()?.querySelector(".hbox");
    if (box) box.classList.remove("ai-heat");
    for (const [node, map] of state.originals.entries()) {
      for (const prop of Object.keys(map)) node.style[prop] = map[prop];
      node.classList.remove("ai-gone", "ai-solid-fade");
    }
    state.originals = new Map();
    state.applied = null;
  }

  function apply(v) {
    restore();
    const h = holder();
    const box = h && h.querySelector(".hbox");
    const liquid = layer(box, "i.liquid, .liquid");
    const solid = layer(box, "i.solid, .solid");
    const fx = layer(box, ".fx");

    if (liquid && v.liquid) {
      if (v.liquid.color) { remember(liquid, "backgroundColor"); liquid.style.backgroundColor = v.liquid.color; }
      if (v.liquid.level) { remember(liquid, "height"); liquid.style.height = v.liquid.level + "%"; }
    }
    if (solid && v.solid) {
      if (v.solid === "vanish") { remember(solid, "opacity"); solid.style.opacity = "0"; }
      if (v.solid === "fade") { remember(solid, "opacity"); solid.style.opacity = "0.45"; }
      /* 固体靠 background-color 透出颗粒纹理，不能整条覆盖 background */
      if (v.solid === "surface_coat" && v.coat) { remember(solid, "backgroundColor"); solid.style.backgroundColor = v.coat.color; }
    }
    if (fx && v.bubbles && BUBBLE_COUNT[v.bubbles]) {
      const count = BUBBLE_COUNT[v.bubbles];
      for (let i = 0; i < count; i++) {
        const bub = document.createElement("span");
        bub.className = "bub";
        bub.style.left = 12 + (i * 61) % 66 + "%";
        bub.style.animationDelay = (i * 0.17).toFixed(2) + "s";
        bub.style.width = bub.style.height = v.bubbles === "many" ? "7px" : "6px";
        fx.append(bub);
        state.injected.push(bub);
      }
    }
    if (box && v.precipitate) {
      const sedi = document.createElement("i");
      sedi.className = "ai-sedi";
      sedi.style.background = "radial-gradient(circle at 50% 100%," + v.precipitate.color + " 0 58%,transparent 72%)";
      box.insertBefore(sedi, fx || null);
      state.injected.push(sedi);
    }
    if (box && v.heat) box.classList.add("ai-heat");
    if (v.image) insertFigure(v.image);
    state.applied = v;
  }

  function insertFigure(image) {
    const host = document.querySelector("#result .result-body") || document.querySelector("#result");
    if (!host || host.querySelector(".ai-figure")) return;
    const figure = document.createElement("figure");
    figure.className = "ai-figure";
    const img = document.createElement("img");
    img.src = image.data;
    img.alt = image.caption;
    const caption = document.createElement("figcaption");
    /* 来源标记并进说明行：绝对定位的小角标在 240px 宽的卡里会压住图上的字 */
    caption.textContent = "AI 生成 · 示意图 · " + image.caption;
    figure.append(img, caption);
    host.append(figure);
  }

  /* ---- 触发：结果卡的徽章决定"该不该画"。徽章不是"AI 推演"就把画面收回 ---- */
  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const badge = document.querySelector("#result .badge");
      const isLLM = badge && badge.classList.contains("llm");
      if (isLLM && state.stash) {
        if (state.applied !== state.stash) apply(state.stash);
      } else if (state.applied) {
        restore();
        state.stash = null;
      }
    });
  }

  function boot() {
    /* LAB_CORE 是基线脚本里的顶层 const（跨脚本可见的全局词法绑定），
       不是 window.__CHEM_LAB__ 的属性；后者只挂了 state / runSelfTest 那几样。 */
    const core = typeof LAB_CORE !== "undefined" ? LAB_CORE : null;
    if (!core) { setTimeout(boot, 120); return; }
    hook(core);
    const result = document.querySelector("#result");
    if (result) new MutationObserver(schedule).observe(result, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"] });
    window.__WORLD_VISUAL__ = { apply, restore, cleanVisual, version: "1" };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
