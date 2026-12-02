/* 实验过程记录：把「怎么做的」和结果一起存下来。

   为什么要单独一层：
     ui-shell 是呈现层（R16 明令不许碰网络、存储与世界状态），
     而「过程」本身就是世界状态的一部分——它要跟着实验一起入库、一起取回。
     所以它和 world-history 同级，放在世界层。

   记什么（判据：这一步会不会改变世界）：
     投料（哪种物质、进哪只容器）
     选动作（滴加 / 加热 / 熄灭 …）
     执行
     推进时间（1 / 10 / 60 / 连续运行）
     清台（重置记录）
   不记：展开折叠、切标签、鼠标移动——那些不改世界，记下来是噪音。

   存哪：
     包装 EXPERIMENTS.save，把 steps 塞进 payload.provenance。
     页面契约本来就允许 provenance（save 里显式透传），所以不需要改它一行代码。
     保存成功后清空，避免下一次保存把上一轮的过程一起带走。 */
(() => {
  const MAX_STEPS = 240;
  const steps = [];
  let hooked = false;
  /* 实验库基址：第一次保存时从请求 URL 里认出来，列表补注要用它 */
  let apiBase = "";

  const textOf = (node, fallback) => {
    const raw = node && node.textContent ? node.textContent.trim() : "";
    return raw || fallback || "";
  };

  function push(step) {
    steps.push({ ...step, at: Date.now() });
    if (steps.length > MAX_STEPS) steps.shift();
  }

  /* 把步骤压成一句话。列表里只有一行位置，所以只留「做了什么」的骨架。 */
  function summarize() {
    if (!steps.length) return "";
    const adds = steps.filter(s => s.kind === "add");
    const acts = [];
    for (const s of steps) if (s.kind === "act" && s.name && !acts.includes(s.name)) acts.push(s.name);
    const waits = steps.filter(s => s.kind === "wait").map(s => String(s.label || "").replace(/^推进\s*/, ""));
    const runs = steps.filter(s => s.kind === "run").length;
    const vessels = [];
    for (const s of adds) if (s.vessel && !vessels.includes(s.vessel)) vessels.push(s.vessel);

    const parts = [];
    if (adds.length) {
      const names = [];
      for (const a of adds) if (a.name && !names.includes(a.name)) names.push(a.name);
      parts.push("投料 " + adds.length + " 次（" + names.join("、") + "）");
    }
    if (vessels.length) parts.push("容器：" + vessels.join("、"));
    if (acts.length) parts.push("动作：" + acts.join("、"));
    if (waits.length) parts.push("推进：" + waits.join("、"));
    if (runs) parts.push("执行 " + runs + " 次");
    return parts.join("；");
  }

  function currentVessel() {
    const select = document.getElementById("activeVessel");
    if (!select || select.selectedIndex < 0) return "";
    const option = select.options[select.selectedIndex];
    return option ? option.textContent.trim() : "";
  }

  function recordClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    /* 清台先判：它会同时命中「执行行」的兄弟按钮，放在后面会被别的分支吃掉 */
    if (target.closest("#btnClear")) { steps.length = 0; return; }

    const card = target.closest("#substances .card, #substances [data-sub]");
    if (card) {
      const id = card.dataset.sub || "";
      if (id) {
        const name = textOf(card.querySelector(".nm"), id);
        push({ kind: "add", sub: id, name, vessel: currentVessel() });
      }
      return;
    }

    const act = target.closest("#actions .act");
    if (act) {
      const name = textOf(act, "");
      if (name) push({ kind: "act", name });
      return;
    }

    if (target.closest("#btnRun")) { push({ kind: "run" }); return; }

    const clock = target.closest("#worldOperationPanel button");
    if (clock) {
      const label = textOf(clock, "");
      if (/推进|运行/.test(label)) push({ kind: "wait", label });
      return;
    }
  }

  /* ---------- 本机实验库：服务没起时不让「保存」变成死路 ----------
     单文件双击打开时没有 127.0.0.1:8799，POST 直接 Failed to fetch，
     弹窗里只写「实验库不可用：…」，看起来就是"保存失灵"。
     这里把 /api/experiments 这一组请求接上本机兜底：服务在 → 走服务；
     服务不在 → 写 localStorage，并按同一套 JSON 形状回答读请求，
     列表 / 详情 / 撤回都复用页面原来的渲染，底版一行不用改。 */
  const LOCAL_KEY = (typeof CONTRACTS !== "undefined" && CONTRACTS.STORAGE && CONTRACTS.STORAGE.localLibrary)
    || "chemLabLocalLibrary";
  /* 走持久层，不自己碰 Storage：失败原因（配额 / 隐私模式 / 坏 JSON）
     由 WorldPersist 分类，调用方只管"有没有存上"。 */
  const readLocal = () => {
    if (typeof WorldPersist === "undefined") return [];
    const got = WorldPersist.read(LOCAL_KEY);
    return got.ok && Array.isArray(got.data) ? got.data : [];
  };
  const writeLocal = list => {
    if (typeof WorldPersist === "undefined") return false;
    return WorldPersist.write(LOCAL_KEY, list.slice(-200)).ok;
  };
  const localId = () => "local_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const jsonOf = (obj, status = 200) => new Response(JSON.stringify(obj), {
    status, headers: { "content-type": "application/json" }
  });
  const briefOf = item => ({
    id: item.id, title: item.title, status: item.status,
    createdAt: item.createdAt, updatedAt: item.updatedAt,
    created_at: item.createdAt, updated_at: item.updatedAt,
    selection: item.selection, notes: item.notes || "",
    /* 列表行点「详情」时，底版先在已渲染的记录里找，找到就直接用这条 brief；
       服务端靠再发一次 GET 补 result，本机没有第二次机会，所以这里带上。 */
    result: item.result || null,
    provenance: item.provenance || null, local: true
  });
  const localList = () => {
    const items = readLocal().filter(x => !x.withdrawn);
    return jsonOf({ items: items.map(briefOf), total: items.length });
  };
  const localDetail = id => {
    const item = readLocal().find(x => x.id === id);
    return item ? jsonOf(item) : jsonOf({ error: "本机没有这条记录" }, 404);
  };
  /* 页面存的 selection 是按容器分组的（vessels[].substances），列表读的是顶层那份；
     服务端的 normalizeSelection 会补，本机兜底也得补，否则列表写「物质：（无）」。 */
  const normalizeSel = sel => {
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
  };
  const localCreate = body => {
    const item = {
      id: localId(), title: body.title || "未命名实验", notes: body.notes || "",
      status: body.status || "candidate", selection: normalizeSel(body.selection) || null,
      result: body.result || null, provenance: body.provenance || null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), local: true
    };
    const list = readLocal(); list.push(item);
    if (!writeLocal(list)) return null;
    steps.length = 0;
    return jsonOf({ ok: true, id: item.id, local: true });
  };
  const localWithdraw = id => {
    const list = readLocal(), hit = list.find(x => x.id === id);
    if (!hit) return jsonOf({ error: "本机没有这条记录" }, 404);
    hit.withdrawn = true; hit.updatedAt = new Date().toISOString(); writeLocal(list);
    return jsonOf({ ok: true, already_withdrawn: false });
  };
  /* 存到本机时把话说清楚：弹窗与状态行都要改，别让「已保存到实验库」变成假话 */
  function markLocalSaved() {
    setTimeout(() => {
      const box = document.getElementById("saveExpState");
      if (box) box.textContent = "已存到本机（实验库未连接）；连上服务后可再存一次同步到库";
      const run = document.getElementById("runState");
      if (run && /已保存到实验库/.test(run.textContent)) run.textContent = "已存到本机（实验库未连接，刷新不丢）";
    }, 40);
  }
  /* 服务不可达才兜底；服务回了 4xx/5xx 是它自己的问题，照原样报错更诚实 */
  const unreachable = res => !res || res.status === 0 || res.status >= 500;

  function hookSave() {
    if (hooked) return true;
    /* 页面里 EXPERIMENTS 封在 IIFE 内（实测 typeof === "undefined"），拿不到对象；
       但它每次发请求都会重新取 globalThis.fetch（request 里是 getFetch()(...)），
       所以包在 fetch 上一样能改到保存请求体，而且只动这一条。 */
    const native = typeof window !== "undefined" ? window.fetch : null;
    if (typeof native !== "function") return false;

    window.fetch = function (input, init) {
      const raw = typeof input === "string" ? input : (input && input.url) || "";
      let url = null;
      try { url = new URL(raw, location.href); } catch { /* 相对路径都解析失败就走原 fetch */ }
      const path = url ? url.pathname : "";
      const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
      if (!/\/api\/experiments(\/|$)/.test(path)) return native.apply(this, arguments);

      /* 顺手记住实验库基址：列表补注要自己发一次读请求，靠它拼 URL */
      apiBase = url ? url.origin + path.replace(/\/api\/experiments\/?.*$/, "") : "";
      const idPart = path.replace(/^.*\/api\/experiments\/?/, "").replace(/\/+$/, "");

      /* 本机条目不必打扰网络：读详情 / 撤回都直接在本机解决 */
      if (idPart.startsWith("local_")) {
        if (method === "DELETE") return Promise.resolve(localWithdraw(decodeURIComponent(idPart)));
        if (method === "GET") return Promise.resolve(localDetail(decodeURIComponent(idPart)));
      }

      if (method === "POST" && !idPart) {
        if (!init || typeof init.body !== "string") return native.apply(this, arguments);
        let body = null;
        try { body = JSON.parse(init.body); } catch {
          /* 不是 JSON 就不是保存请求体的形态，原样放过去 */
          return native.apply(this, arguments);
        }
        const prev = body.provenance && typeof body.provenance === "object" ? body.provenance : {};
        const next = {
          ...init,
          body: JSON.stringify({ ...body, provenance: { ...prev, steps: steps.slice(), summary: summarize() } })
        };
        const fallback = () => {
          const saved = localCreate(JSON.parse(next.body));
          if (!saved) return null;
          markLocalSaved();
          return saved;
        };
        return native.call(this, input, next).then(res => {
          /* 只在服务端确认收下之后清空：失败时留着，改完标题还能再存一次 */
          if (res && res.ok) { steps.length = 0; return res; }
          if (!unreachable(res)) return res;
          return fallback() || res;
        }).catch(() => {
          const saved = fallback();
          if (saved) return saved;
          throw new Error("实验库连不上，本机也存不进去（浏览器禁止了本地存储）");
        });
      }

      if (method === "GET" && !idPart) {
        return native.apply(this, arguments)
          .then(res => (res && res.ok) ? res : localList())
          .catch(() => localList());
      }
      if (method === "GET" && idPart) {
        return native.apply(this, arguments)
          .then(res => (res && res.ok) ? res : localDetail(decodeURIComponent(idPart)))
          .catch(() => localDetail(decodeURIComponent(idPart)));
      }
      if (method === "DELETE" && idPart) {
        return native.apply(this, arguments)
          .then(res => (res && res.ok) ? res : localWithdraw(decodeURIComponent(idPart)))
          .catch(() => localWithdraw(decodeURIComponent(idPart)));
      }
      return native.apply(this, arguments);
    };
    hooked = true;
    return true;
  }

  /* 列表补一行「过程」。页面自己的 rowHtml 不认 provenance，这里做后处理，
     不改它的渲染代码：找到已渲染的记录行，按 id 把摘要贴上去。 */
  function decorateList() {
    const host = document.getElementById("libraryList");
    if (!host) return;
    /* 基址优先用保存时认出的那个；还没保存过就从页面状态里取
       （首次打开就点「我的实验」时，用户要能看到以前存的过程）。 */
    const state = window.__CHEM_LAB__ && window.__CHEM_LAB__.state;
    const base = apiBase || String((state && (state.onlineBase || state.endpoint)) || "").trim().replace(/\/+$/, "");
    if (!base) return;
    const rows = [...host.querySelectorAll("article[data-exp-row]")];
    if (!rows.length) return;
    fetch(base + "/api/experiments", { credentials: "omit", headers: { Accept: "application/json" } })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        const items = data && Array.isArray(data.items) ? data.items : [];
        if (!items.length) return;
        const byId = new Map(items.map(item => [item.id, item]));
        for (const row of rows) {
          const item = byId.get(row.dataset.expRow);
          const summary = item && item.provenance && item.provenance.summary;
          if (!summary || row.dataset.traceDone === summary) continue;
          let line = row.querySelector(".ui-trace");
          if (!line) {
            line = document.createElement("p");
            line.className = "ui-trace";
            (row.querySelector(".meta") || row).append(line);
          }
          line.textContent = "过程：" + summary;
          row.dataset.traceDone = summary;
        }
      })
      .catch(() => {
        /* 列表补注是锦上添花，读库失败不该冒泡去干扰保存流程 */
      });
  }

  /* 保存弹窗：让用户在按下去之前就知道「会一并存下什么」。
     另外基线那句「不保存配比、用量或操作步骤」现在不成立了——
     过程已经存进 provenance，这句话必须跟着改，否则是假的。 */
  function hookSaveDialog() {
    const mask = document.getElementById("saveMask");
    if (!mask) return;
    const state = mask.querySelector("#saveExpState");
    const note = document.createElement("p");
    note.className = "ui-save-trace";
    note.hidden = true;
    if (state) state.before(note);

    const sync = () => {
      if (mask.hidden) return;
      const summary = summarize();
      note.textContent = summary ? "将一并保存：" + summary : "";
      note.hidden = !summary;
      if (state && /不保存/.test(state.textContent)) {
        state.textContent = "保存这次台面选择、结果，以及刚才的操作过程。";
      }
    };
    new MutationObserver(sync).observe(mask, { attributes: true, attributeFilter: ["hidden"] });
  }

  function boot() {
    document.addEventListener("click", recordClick, true);

    /* 换容器也是过程的一部分：同一种物质进了哪只试管，决定后面能不能复现 */
    document.addEventListener("change", event => {
      const target = event.target;
      if (!(target instanceof Element) || target.id !== "activeVessel") return;
      const name = currentVessel();
      if (name) push({ kind: "vessel", name });
    }, true);

    /* EXPERIMENTS 在基线脚本里已构造，但本脚本可能先于它执行；重试到拿得到为止 */
    let tries = 0;
    const waitLib = () => {
      if (hookSave()) return;
      if (++tries > 200) return;
      setTimeout(waitLib, 40);
    };
    waitLib();

    hookSaveDialog();

    const host = document.getElementById("libraryList");
    if (host) {
      let timer = 0;
      new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(decorateList, 120);
      }).observe(host, { childList: true, subtree: true });
    }

    window.__WORLD_TRACE__ = {
      steps,
      summary: summarize,
      reset: () => { steps.length = 0; },
      /* 供验收读：确认记录器真的在跟手，而不是只有一份空壳 */
      snapshot: () => ({ count: steps.length, summary: summarize() })
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
