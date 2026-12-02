/* ---------- 呈现层优化：试剂卡分组 / 搜索示例 / 高危角标 ----------------------
   只改「怎么找、怎么扫」，不碰判定、不碰几何常量：
   1) 搜索框写可搜的示例词，别再写字段名（「名称 / 化学式 / 别名」等于没说）；
   2) 118 张卡按形态分组，标题在滚动容器里粘顶；
   3) 「高危」原本混在 meta 文字里，和「固 / 液」标签同权重；提成右上角角标，
      扫视时先看到危险，再看到形态。
   renderSubstances 每次都重建 innerHTML，所以用 MutationObserver 重贴，不改模板。 */
(function () {
  const list = document.getElementById("substances");
  if (!list) return;

  /* 1. 搜索示例词：空着的时候告诉学生这里能按俗名搜 */
  const search = document.getElementById("search");
  if (search && !search.dataset.exampleHint) {
    search.dataset.exampleHint = "1";
    search.placeholder = "试试：酚酞、石蕊、石灰水";
  }

  const PHASE_ORDER = ["液", "固", "气", "熔"];
  const GROUP_MIN = 12;               /* 少于 12 张不分段：分成两段反而更碎 */
  let busy = false;

  /* 4. 学段筛选与计数行：插在列表上方，**不放折叠区**。
     #phases 被 integration.js 搬进了默认折叠的 #reagentFilters，学段按钮如果
     跟着放进去，学生不展开就看不到——筛选器位置比排序更重要。
     按钮只把 state.level 交给底版的点击委托，真正的过滤在 renderSubstances 的
     filter 里；这里负责画按钮、同步选中态、报数量。 */
  const LEVELS = [["全部", "全部学段"], ["初中", "初中"], ["高中", "高中"]];
  /* 学段状态放在补丁里，底版只读 window.chemShelfLevel：
     塞进底版 state 字面量要多占一处字符串补丁，而 R14 对补丁处数有上限。 */
  let level = "全部";
  const levelRow = document.createElement("div");
  levelRow.className = "chips level-chips";
  levelRow.id = "levelFilters";
  levelRow.setAttribute("aria-label", "按学段筛选");
  levelRow.innerHTML = LEVELS.map(([value, label]) =>
    `<button type="button" class="chip" data-level="${value}" aria-pressed="${value === "全部"}">${label}</button>`).join("");
  const countRow = document.createElement("p");
  countRow.className = "subs-count";
  countRow.id = "subsCount";
  list.parentNode.insertBefore(levelRow, list);
  list.parentNode.insertBefore(countRow, list);

  function shelfTotal() {
    /* 库的总数：优先问底版的物质表，补丁脚本拿不到时退回学段表的条目数 */
    if (typeof LAB_CORE !== "undefined" && LAB_CORE.SUBSTANCES) return LAB_CORE.SUBSTANCES.length;
    return Object.keys(window.SubstanceTables?.TABLE || {}).length;
  }

  function paintLevel() {
    for (const btn of levelRow.querySelectorAll("button[data-level]")) {
      const on = btn.dataset.level === level;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  }

  function writeCount() {
    const total = shelfTotal();
    const shown = list.querySelectorAll(".card").length;
    /* 没筛选就只说总数：两处都报「118」会让人以为漏了筛选状态 */
    countRow.textContent = shown === total ? "共 " + total + " 种" : "共 " + total + " 种 · 当前 " + shown + " 种";
  }

  /* 底版只认这一个钩子：filter 与点击分支都问它「现在是哪个学段」。 */
  window.chemShelfLevel = {
    level: () => level,
    set(value) { level = value; paintLevel(); },
    paint: paintLevel
  };

  /* 3. 高危：从 meta 文字里摘出来，做成角标 */
  function decorateCard(card) {
    if (card.dataset.decorated) return;
    card.dataset.decorated = "1";
    const meta = card.querySelector(".meta");
    if (!meta || !/高危/.test(meta.textContent)) return;
    meta.textContent = meta.textContent.replace(/\s*·\s*高危/, "").trim();
    const flag = document.createElement("span");
    flag.className = "hz";
    flag.textContent = "高危";
    flag.title = "高危物质：按教材安全要求取用";
    card.classList.add("is-hazard");
    card.append(flag);
  }

  /* 2. 分组：按形态把卡片重新排成几段，段首插标题 */
  function groupCards() {
    const cards = [...list.children].filter(el => el.classList.contains("card"));
    if (cards.length < GROUP_MIN) return;
    const buckets = new Map();
    for (const card of cards) {
      const phase = (card.querySelector(".tag") || {}).dataset?.p || "其他";
      if (!buckets.has(phase)) buckets.set(phase, []);
      buckets.get(phase).push(card);
    }
    if (buckets.size < 2) return;
    const order = [...PHASE_ORDER.filter(p => buckets.has(p)),
      ...[...buckets.keys()].filter(p => !PHASE_ORDER.includes(p))];
    const top = list.scrollTop;
    const frag = document.createDocumentFragment();
    for (const phase of order) {
      const title = document.createElement("div");
      title.className = "subs-title";
      title.dataset.phase = phase;
      title.innerHTML = "<span>" + phase + "态</span>"
        + '<span class="n">' + buckets.get(phase).length + " 种</span>";
      frag.append(title);
      buckets.get(phase).forEach(card => frag.append(card));
    }
    list.replaceChildren(frag);
    list.scrollTop = top;             /* 重排不该把学生甩回列表顶部 */
  }

  function decorate() {
    if (busy) return;
    busy = true;
    try {
      [...list.querySelectorAll(".card")].forEach(decorateCard);
      /* 已经分过段就不再动：否则每次重绘都会重排一遍，滚动位置会跳 */
      if (!list.querySelector(".subs-title")) groupCards();
      /* 分组与计数都跟着这一次渲染走：卡片数是权威，别另算一遍库 */
      paintLevel();
      writeCount();
    } finally { busy = false; }
  }

  decorate();
  new MutationObserver(() => decorate()).observe(list, { childList: true });
})();

/* ---------- 反应留痕：容器上的「已反应」标记 --------------------------------
   判定层只管出结论，不知道画面上哪只容器该留痕；这里按「哪个容器出了本地规则
   结论」在容器上加一枚小标记，并把当时的内容签名记下来：
   - 容器内容一变（换物质、倒掉、清台），签名对不上，标记自动消失；
   - 容器渲染会重写 innerHTML，标记被冲掉，再由 MutationObserver 按签名重贴；
   - 标记 pointer-events:none，不挡点击，也不参与「有没有反应」的判定。 */
(function () {
  const reacted = new Map();          /* 容器 key → 出结论时的内容签名 */

  const api = () => window.__CHEM_LAB__;
  const signature = key => ((api()?.subsOf?.(key) || []).slice().sort().join("+"));

  function containerEl(key) {
    if (key === "main") return document.getElementById("vesselCol");
    return document.querySelector('#holders > [data-holder="' + key + '"]');
  }

  function drop(key, el) {
    reacted.delete(key);
    if (el) el.querySelectorAll(".reacted-chip").forEach(node => node.remove());
  }

  /* 标记贴在容器名后面（「试管 已反应」），不放进内容清单那一列——
     放下面会被读成「又多放了一种物质」。 */
  function labelFor(el) {
    return el.querySelector(".hlabel > b") || el.querySelector("#vesselLabel b");
  }

  function paint() {
    for (const [key, sig] of [...reacted]) {
      const el = containerEl(key);
      if (!el) { reacted.delete(key); continue; }
      const now = signature(key);
      if (!now || now !== sig) { drop(key, el); continue; }
      if (el.querySelector(".reacted-chip")) continue;
      const chip = document.createElement("span");
      chip.className = "reacted-chip";
      chip.textContent = "已反应";
      chip.title = "这只容器已经出过本地规则结论；换物质或清台后标记消失";
      const label = labelFor(el);
      if (label) label.append(chip);      else { chip.classList.add("floating"); el.append(chip); }
    }
  }

  window.chemMarkReacted = results => {
    for (const row of results || []) {
      if (row?.res?.level !== CONTRACTS.LEVEL.rule) continue;
      const key = row.scope?.key;
      if (!key || key === "__gas__") continue;
      const sig = signature(key);
      if (sig) reacted.set(key, sig);
    }
    paint();
  };

  /* 撤销 / 重做 / 清台之后，「已反应」就不成立了：容器内容可能没变（撤销把同样的
     物质放回来），签名照样对得上，标记会赖在画面上不走。而这恰恰是把画面退回
     去的那一步——留着标记等于告诉学生「刚才反应过」，与退回去的状态矛盾。
     这里按动作清空，不用签名判据去猜。 */
  function clearAll() {
    for (const key of [...reacted.keys()]) drop(key, containerEl(key));
  }
  window.chemClearReacted = clearAll;
  document.addEventListener("click", event => {
    const btn = event.target instanceof Element ? event.target.closest("button") : null;
    if (!btn) return;
    if (btn.id === "btnClear" || /undo|redo/i.test(btn.id || "") ||
        /^(撤销|重做|清台|全部撤销)$/.test(btn.textContent.trim())) clearAll();
  }, true);

  const watch = () => {
    const holders = document.getElementById("holders");
    if (holders) new MutationObserver(paint).observe(holders, { childList: true, subtree: true });
    const main = document.getElementById("vesselCol");
    if (main) new MutationObserver(paint).observe(main, { childList: true, subtree: true });
  };
  watch();
})();

/* ---------- 浅口器皿：只写文字状态，不画液面（阶段 28）------------------------
   用户原话：「仪器的实际用处和试剂状态要对上。我把蒸馏水放在表面皿上，
   可以只显示文字，不要求贴图。」

   表面皿是浅口皿，液体在里头是「摊开的一层」，没有液面高度；画成烧杯那样
   42% 高、平顶的色带，等于说「这个皿装了半皿水」，还横贯皿沿。所以：
     · 浅口皿（表面皿、燃烧匙）不放液面条带，状态改用一行文字：`蒸馏水 · 液膜`；
     · 标签的 title 写清这件器材是干什么用的（不是量器、不能当反应容器），
       学生悬停就能读到，放入那一刻的状态行也照这个说。
   判定链不受影响：物质照旧进 state，只是「怎么画、怎么说」换了。 */
(function () {
  const S = () => window.__SCENE__;
  /* 浅口 / 平面 / 太小，画不出「液面」的器皿 */
  const FLAT = new Set(["watch_glass", "cover_glass", "combustion_spoon"]);
  /* 用途一句话：悬停读、放入时也读这一份，不另写一套文案 */
  const USE = {
    watch_glass: "浅口皿，液体在皿里摊成薄层；用来盖住烧杯口、蒸发少量液体或观察结晶，不是量器，读不出体积",
    cover_glass: "平放的一片玻璃，托住一滴液体或少量固体做观察，也能盖在烧杯口；它不盛装、不计量，读不出体积",
    combustion_spoon: "夹少量固体伸进集气瓶里燃烧用；浅口，固体摊在匙里",
    evaporating_dish: "可以直接加热，液体在这里蒸发浓缩",
    crucible: "高温灼烧固体用，不是量器",
    graduated_cylinder: "量取液体体积，刻度就是读数依据；加热、配溶液通常用烧杯",
    water_trough: "水封或排水集气用",
    separatory_funnel: "分层后分离两种不相溶液体",
    gas_jar: "收集气体用，瓶口大小决定能不能用排水法",
    cold_beaker: "干冷烧杯用来检验水蒸气凝成的水雾",
    round_flask: "圆底，受热均匀，常配铁架台加热",
    conical_flask: "锥形瓶，振荡方便，常作反应容器",
    test_tube: "少量试剂的反应容器，可直接加热",
    beaker: "配制溶液、溶解、加热都常用，加热要垫石棉网"
  };

  function instOf(el) {
    const scene = S();
    const key = el.dataset.holder;
    if (!scene || !key || !scene.containerInst) return "";
    return scene.containerInst(key) || "";
  }

  /* 附加容器：液面条带藏起来，改一行文字。
     注意别把液体元素删掉——删了之后下一轮就拿不到试剂名，文字会跟着消失；
     这里只把它藏起来，名字仍从它的 title 取，所以「藏起来」这件事是幂等的。 */
  function fixHolder(el) {
    const inst = instOf(el);
    const label = el.querySelector(".hlabel");
    if (!label) return;
    const box = el.querySelector(".hbox");
    const liq = box ? box.querySelector(".liquid") : null;
    const state = label.querySelector(".hstate");
    if (!FLAT.has(inst)) {
      if (state) state.remove();
      /* 只撤自己藏的那一次：倒扣瓶等场景也会把液面 display:none，别替它撤回来 */
      if (liq && liq.dataset.flatHidden) { liq.style.removeProperty("display"); delete liq.dataset.flatHidden; }
      return;
    }
    if (!liq) { if (state) state.remove(); return; }
    if (liq.style.display !== "none") { liq.style.display = "none"; liq.dataset.flatHidden = "1"; }
    const name = liq.getAttribute("title") || "";
    if (!name) { if (state) state.remove(); return; }
    if (!state) {
      const node = document.createElement("b");
      node.className = "hstate";
      label.appendChild(node);
    }
    const out = label.querySelector(".hstate");
    /* 名字已经由上面的芯片写着了，这里只说「它在皿里是什么形态」 */
    out.textContent = "液膜 · 摊成一层";
    out.title = USE[inst] || "";
  }
  function fixAll() {
    for (const el of document.querySelectorAll("#holders .holder")) fixHolder(el);
    /* 主容器也照同一条口径：浅口皿当主容器时不画液面（物质仍由下面的芯片写出名字） */
    const col = document.getElementById("vesselCol");
    const scene = S();
    if (col && scene && scene.containerInst) {
      const inst = scene.containerInst("main") || "";
      const liquid = document.getElementById("liquid");
      if (liquid && FLAT.has(inst)) { liquid.style.display = "none"; liquid.dataset.flatHidden = "1"; }
      else if (liquid && liquid.dataset.flatHidden) { liquid.style.removeProperty("display"); delete liquid.dataset.flatHidden; }
    }
    /* 用途写进标签：所有能盛装的器材都挂一条，悬停就读得到 */
    for (const el of document.querySelectorAll("#holders .holder")) {
      const label = el.querySelector(".hlabel");
      const inst = instOf(el);
      if (!label || !USE[inst]) continue;
      const title = (scene && scene.containerLabel ? scene.containerLabel(el.dataset.holder) : "") + "：" + USE[inst];
      if (label.title !== title) label.title = title;
    }
  }

  /* 放入试剂那一刻的状态行：器材用途 + 试剂状态一起说，不能只报「已放入」 */
  window.chemHoldNote = function (subName, key) {
    const scene = S();
    if (!scene || !scene.containerInst) return "";
    const inst = scene.containerInst(key) || "";
    const use = USE[inst];
    if (!use) return "";
    const label = scene.containerLabel ? scene.containerLabel(key) : key;
    return "已把「" + subName + "」放进" + label + "：" + use + "。";
  };

  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fixAll(); });
  }
  for (const id of ["holders", "vesselCol"]) {
    const root = document.getElementById(id);
    if (root) new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
  }
  schedule();
})();
