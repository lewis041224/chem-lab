(() => {
  const $ = id => document.getElementById(id);
  const lab = $("legacyLab");
  const shelf = lab.querySelector(".shelf");
  const bench = lab.querySelector(".bench");
  const record = lab.querySelector(".record");
  const stage = $("scene");
  const app = window.__CHEM_LAB__;
  const scene = window.__SCENE__;
  /* 断点必须与 mobile-views.js / mobile-views.css 的 900 一致。
     原来这里写 860，861–900 之间会出现「三视图按手机切、这一步按桌面判」
     的分裂状态——竖屏层已经把视图切走了，这里却还在滚动，等于滚了个空。
     三处（这里、mobile-views.js 的 matchMedia、CSS 的 max-width）任一改动都要同步。 */
  const mobile = matchMedia("(max-width: 900px)");
  const templates = $("benchInterface").content.cloneNode(true);
  const part = selector => templates.querySelector(selector);
  const header = document.querySelector(".lab-header");
  function measureHeader() {
    const gap = Math.ceil(header.getBoundingClientRect().height) + 7;
    document.documentElement.style.setProperty("--top-gap", gap + "px");
  }
  measureHeader();
  new ResizeObserver(measureHeader).observe(header);
  new ResizeObserver(() => scene.applyPan()).observe(stage);

  /* ---- 台面视图：拖出去以后怎么回来 -------------------------------------
     世界层比取景框大，按住台面空白能平移；但平移位置会被记住，
     把容器拖到画外之后，页面上没有任何线索能把它找回来——实测把一只烧杯
     拖出视野，只剩一片空格子，只能清台重来。

     所以给一个出口，不新增状态：
       · 台面右上角浮一颗「居中」，视图偏离中心才出现；
       · 双击台面空白同样居中（触屏与鼠标都成立）。
     显隐不轮询：盯世界层的 style（平移只改 transform 这一处）。 */
  const worldLayer = $("sceneWorld");
  const recenter = document.createElement("button");
  recenter.type = "button";
  recenter.id = "sceneRecenter";
  recenter.textContent = "⌖";
  recenter.title = "居中：把台面移回中间，并把画外的容器带回来";
  recenter.setAttribute("aria-label", "台面居中，并把画外的容器带回来");
  recenter.hidden = true;
  stage.appendChild(recenter);

  /* 容器摆位是「取景框百分比」（见 view-coords.mjs），所以夹回可见范围只要在取景框里算，
     不用再碰世界层矩形：px = 取景框左边 + vp%，夹完反算回 vp%。只在「居中」之后调用——
     那一刻画布正好居中，取景框就是世界层中间那一块，两种坐标一一对应。
     左右边距按每只容器的实际半宽算（缩放后宽度会变，写死一个数会把标签裁掉）。 */
  const clampHolders = () => {
    try {
      const snap = scene.captureBench();
      if (!snap || !Array.isArray(snap.holders) || !snap.holders.length) return;
      const s = stage.getBoundingClientRect();
      if (!s.width || !s.height) return;
      let moved = false;
      for (const holder of snap.holders) {
        const el = document.querySelector('#holders .holder[data-holder="' + holder.key + '"]');
        const half = el ? el.getBoundingClientRect().width / 2 : 40;
        const px = s.left + holder.pos.x / 100 * s.width;
        const py = s.top + holder.pos.y / 100 * s.height;
        const nx = Math.min(s.right - half - 6, Math.max(s.left + half + 6, px));
        const ny = Math.min(s.bottom - 16, Math.max(s.top + 60, py));
        if (Math.abs(nx - px) < 1 && Math.abs(ny - py) < 1) continue;
        holder.pos.x = (nx - s.left) / s.width * 100;
        holder.pos.y = (ny - s.top) / s.height * 100;
        moved = true;
      }
      if (moved) app.restoreBench(snap);
    } catch {
      /* 读不到台面结构（存档是旧的、页面还没铺开）就不夹：宁可这次不做，
         也不为一次位置修正打断加载。下次打开还会再夹一次。 */
    }
  };

  const syncRecenter = () => {
    let off = false;
    try {
      const p = scene.panState();
      off = Math.abs(p.x - p.centerX) > 4 || Math.abs(p.y - p.centerY) > 4;
    } catch { off = false; }
    recenter.hidden = !off;
  };
  /* 居中不只是挪画面：平移与容器位置是两件事，各走各的之后会出现
     「画面回到中间、杯子还在画外」。两件一起做，点一次就都回来。 */
  const recenterAll = () => {
    scene.resetPan();
    requestAnimationFrame(clampHolders);
  };
  if (worldLayer) new MutationObserver(syncRecenter).observe(worldLayer, { attributes: true, attributeFilter: ["style"] });
  window.addEventListener("resize", syncRecenter);
  recenter.addEventListener("click", recenterAll);
  stage.addEventListener("dblclick", event => {
    if (event.target.closest(".tool, .holder, .vessel, .lamp, button")) return;
    recenterAll();
  });
  syncRecenter();
  /* 首屏不自动复位：clampHolders 走的是 restoreBench，会连带清掉规则布景
     （clearRuleScene），在「刚打开实验」的那几百毫秒里跑，会把正在铺开的
     蜡烛 / 导管一起清掉——--objects 与 --history 就是在这里红的。
     越界的容器留给「居中」这一个显式出口处理，不和加载流程抢时序。 */

  const menu = $("labMenu");
  document.addEventListener("click", event => { if (!menu.contains(event.target)) menu.open = false; });
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape") { menu.open = false; menu.querySelector("summary").focus(); }
  });
  for (const link of [$("labSaved"), $("labOnline")]) {
    link.addEventListener("click", event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      menu.open = false;
      if (location.hash !== link.hash) window.history.pushState(null, "", link.hash);
      const drawer = $(link.hash.slice(1));
      drawer.open = true;
      drawer.scrollIntoView({block: "start", behavior: "instant"});
    });
  }
  header.querySelector('a[href="#labShelf"]')?.addEventListener("click",event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (document.documentElement.dataset.demoActive) scene.stopDemo();
  });

  shelf.id = "labShelf";
  bench.id = "labBench";
  record.id = "labRecord";

  const reagentPanel = part("#labReagents");
  const instrumentPanel = part("#labInstruments");
  const filters = part("#reagentFilters");
  const shelfFooter = part(".shelf-footer");
  const reagentSearch = shelf.querySelector(".shelf-search");
  const reagentHelp = shelf.querySelector(".shelf-help");
  const onlineMaterial = $("btnOpenOnline");
  shelf.querySelector("h2").textContent = "取用架";
  onlineMaterial.textContent = "补全物质";
  shelfFooter.append(reagentSearch.querySelector(".atlas-open"), onlineMaterial, reagentHelp);
  filters.append($("cats"), $("phases"));
  reagentPanel.prepend(reagentSearch);
  reagentPanel.append($("substances"), shelfFooter);
  instrumentPanel.append(bench.querySelector(".inst-head"), $("instruments"));
  shelf.querySelector("h2").after(part(".shelf-switch"), reagentPanel, instrumentPanel);
  /* 底版渲染分类时 quickCats 还没进文档，搬完零件要重渲一次，常用分类才有内容 */
  if (app.renderCats) app.renderCats();

  function showShelf(instruments) {
    reagentPanel.hidden = instruments;
    instrumentPanel.hidden = !instruments;
    $("reagentTab").setAttribute("aria-pressed", String(!instruments));
    $("instrumentTab").setAttribute("aria-pressed", String(instruments));
  }
  $("reagentTab").addEventListener("click", () => showShelf(false));
  $("instrumentTab").addEventListener("click", () => showShelf(true));

  const toolbar = part(".stage-toolbar");
  const stageAdd = toolbar.querySelector(".stage-add");
  const stageSettings = toolbar.querySelector(".stage-settings > div");
  const addHolder = $("btnAddHolder");
  addHolder.textContent = "添加容器";
  stageAdd.append($("holderType"), addHolder);
  stageSettings.append($("btnStageSize"), $("btnAddLamp"), $("btnResetScene"), $("btnSaveLayout"));
  const stageHeader = stage.closest(".zone").querySelector(".zhead");
  const caption = $("fxCaption");
  caption.hidden = true;
  stageHeader.after(toolbar,part("#stageLoadStatus"),part("#tubeStatus"));
  stageHeader.remove();
  stage.setAttribute("tabindex","-1");
  const toolList = part("#benchToolList");
  stage.after(part("#tubeList"),toolList);
  toolList.addEventListener("click",event=>{
    const entry=event.target.closest("button[data-remove-tool]");
    if (!entry) return;
    if (scene.removeBenchTool(entry.dataset.removeTool)) {
      (toolList.querySelector("button") || stage).focus({preventScroll:true});
    }
  });
  bench.querySelector(".bench-head").after(part("#benchExplore"));
  const stageEmpty = part("#stageEmpty");
  stage.append(stageEmpty);
  const tubeIcon = $("instruments").querySelector('[data-inst="test_tube"] img');
  if (tubeIcon?.hasAttribute("src")) stageEmpty.querySelector("img").src = tubeIcon.src;
  else stageEmpty.querySelector("img").hidden = true;
  $("openInstruments").addEventListener("click", () => {
    showShelf(true);
    if (mobile.matches) shelf.scrollIntoView({ block: "start" });
    $("instrumentTab").focus({ preventScroll: true });
  });

  /* 空台面不另建入口：顶部「实验目录」是唯一入口，这里只写一句指路。
     以前这里放过一张「打开实验目录」按钮和三个起点卡，等于同一件事两个说法，
     学生会犹豫点哪个，也让人以为目录有两套。 */

  const activeVessel = $("activeVessel");
  const benchCount = document.createElement("span");
  benchCount.className = "bench-count";
  const loadStatus = $("stageLoadStatus");
  /* 「台面已载入…」是给「刚搬上台面」那一步看的提示。
     学生点了执行，屏幕上已经有结果卡，这条提示不该还挂在台面上方。 */
  document.addEventListener("click", event => {
    if (!event.target.closest || !event.target.closest("#btnRun")) return;
    loadStatus.hidden = true;
    delete loadStatus.dataset.selection;
  }, true);
  const actionHeading = document.createElement("h3");
  actionHeading.className = "action-heading";
  activeVessel.addEventListener("change", () => app.setActive(activeVessel.value));
  window.chemRefreshBenchFocus = () => {
    const keys = app.containerKeys();
    const names = keys.map(key => app.containerLabel(key));
    if (names.slice(1).includes(names[0])) names[0] += "（中央）";
    const options = keys.map((key, index) => [key, names[index]]);
    const signature = JSON.stringify(options);
    if (activeVessel.dataset.options !== signature) {
      activeVessel.replaceChildren(...options.map(([key, name]) => new Option(name, key)));
      activeVessel.dataset.options = signature;
    }
    activeVessel.value = app.state.activeContainer || "main";
    activeVessel.disabled = options.length < 2;
    const vessels = keys.length - 1 + Number(Boolean(scene.containerInst("main")));
    const tools = scene.benchToolKeys();
    const toolSignature = JSON.stringify(tools);
    if (toolList.dataset.tools !== toolSignature) {
      toolList.dataset.tools = toolSignature;
      toolList.hidden = !tools.length;
      if (!tools.length) toolList.open = false;
      toolList.querySelector("summary span").textContent = String(tools.length);
      toolList.querySelector("ul").replaceChildren(...tools.map(key=>{
        const row=document.createElement("li");
        const name=document.createElement("span");
        name.textContent=scene.benchToolLabel(key);
        const remove=document.createElement("button");
        remove.type="button";
        remove.dataset.removeTool=key;
        remove.textContent="移除";
        remove.setAttribute("aria-label","移除 "+name.textContent);
        row.append(name,remove);
        return row;
      }));
    }
    const occupied = vessels || app.state.substances.size || tools.length;
    stageEmpty.hidden = Boolean(occupied);
    const seen = loadStatus.dataset.selection;
    if (seen && seen !== JSON.stringify(scene.selectionSnapshot())) {
      loadStatus.hidden = true;
      delete loadStatus.dataset.selection;
    }
    benchCount.textContent = vessels ? vessels + " 只容器" : "";
    const populated = keys.filter(key => app.subsOf(key).length).length;
    actionHeading.textContent = populated > 1 ? "选择操作 · 有试剂的容器共用此操作" : "选择操作";
  };
  window.chemRefreshBenchFocus();

  const benchHead = bench.querySelector(".bench-head");
  const benchTitle = benchHead.querySelector("h2");
  benchTitle.textContent = "实验台";
  benchHead.replaceChildren(benchTitle, benchCount, caption);
  const inventory = part("#benchInventory");
  const runFooter = $("btnRun").closest(".foot");
  runFooter.classList.add("run-toolbar");
  runFooter.append($("worldUndo").parentElement);
  runFooter.before($("taskAction"));
  const actionList = $("actions");
  const actionPicker = part("#benchActions");
  actionList.before(actionPicker);
  actionPicker.append(actionHeading, actionList);
  const refreshAction = () => {
    const selected = actionList.querySelector(".go");
    $("benchActionName").textContent = selected?.textContent.trim() || "";
  };
  new MutationObserver(refreshAction).observe(actionList, {childList:true,subtree:true,attributes:true,attributeFilter:["class"]});
  refreshAction();
  actionList.addEventListener("click", event => {
    if (event.target.closest("[data-act]")) {
      actionPicker.open = false;
      actionPicker.querySelector("summary").focus({preventScroll:true});
    }
  });
  $("runState").setAttribute("role", "status");
  $("runState").textContent = "取用试剂，选择操作后执行。";
  $("btnDemo").textContent = "演示";
  $("btnClear").textContent = "清台";
  $("selection").before(inventory);
  inventory.append($("selection"));
  /* 演示与清台每次动手都会点，藏在「更多台面工具」里等于要人先展开一次：
     搬成执行实验下面的一行，常驻可见。折叠层里剩下的台面清单已经是独立的
     折叠条，这一层壳不再需要。 */
  const quickbar = document.createElement("div");
  quickbar.className = "bench-quickbar";
  quickbar.append($("btnDemo"), $("btnClear"));
  part("#benchExtras").remove();
  runFooter.after(quickbar, $("worldOperationPanel"));

  record.querySelector("h2").textContent = "观察记录";
  const result = $("result");
  result.setAttribute("aria-live", "polite");
  const emptyResult = result.querySelector(":scope > p.sub:only-child");
  if (emptyResult) emptyResult.textContent = "实验现象和结论会显示在这里。";
  record.querySelector("h2").after($("worldStaleResult"), result, $("worldLiveResult"), $("worldStorageStatus"), $("worldHelp"));
  const history = part("#labHistory");
  $("log").before(history);
  history.append($("log"), record.querySelector(".foot"));
  const count = $("labHistoryCount");
  function refreshHistory() {
    const total = $("log").querySelectorAll(".row").length;
    count.textContent = total ? total + " 条" : "";
  }
  new MutationObserver(refreshHistory).observe($("log"), { childList: true });
  refreshHistory();
  const resultHelp = record.querySelector(".result-help");
  record.append(resultHelp);
  resultHelp.append($("recordStat"));
  const dataVersion=document.createElement("p");
  dataVersion.textContent="现象数据版本 " + PHENOMENA_DB_VERSION;
  resultHelp.append(dataVersion);
  document.documentElement.dataset.phenomenaDb=PHENOMENA_DB_VERSION;
  $("benchLearningTitle").textContent = "实验单";
  $("pickLearningTask").textContent = "选一道实验";
  $("taskEvidence").querySelector("h3").textContent = "我的证据";
  /* 折叠条里没有「计时」了：时间不再由学生拨，面板只装台面操作与慢放帧控件。 */
  document.querySelector("#worldOperationPanel > summary").textContent = "台面操作与转移";
  document.querySelector("#worldShelfPanel > summary").textContent = "定量取用";
  const exercise = document.querySelector(".exercise");
  const exerciseImport = part(".exercise-import");
  exercise.before(exerciseImport);
  exerciseImport.append(exercise);
  exercise.querySelector("h2").hidden = true;
  $("drawers").after(document.querySelector(".lab-safety"));
  $("benchInterface").remove();

  /* 台面上还有东西吗：容器、物质、器材任一样就算占着 */
  function benchOccupied() {
    const vessels = scene.containerKeys().filter(key => scene.containerInst(key)).length;
    return Boolean(vessels || app.state.substances.size || app.state.instruments.size);
  }

  function loadExperimentCase(id, useSetup = false, options = {}) {
    const isProcess = Object.hasOwn(WORLD_CASES,id);
    const rule = !isProcess && LAB_CORE.RULES.find(entry=>entry.id===id);
    if (!isProcess && !rule) return "这个实验暂时没有可载入的台面示例。";
    /* 「载入到台面」是换一套实验做，不是往现有台面上再加东西。台面非空时
       直接按下「清台」同一条路径收干净（清台本身可撤销），不必让人先点清台
       再点一次载入——旧版因为容器上限会把载入挡回来。 */
    let cleared = false;
    if (useSetup && options.reset !== false && benchOccupied()) {
      $("btnClear").click();
      cleared = true;
      const hint = $("sceneHint");
      if (hint) { hint.textContent = "已清空原台面，正在载入实验"; delete hint.dataset.sticky; }
    }
    const setup = useSetup ? (isProcess ? window.worldLab.prepare(id) : window.worldLab.prepareRule(id)) : null;
    if (setup?.error) return setup.error;
    window.chemBenchTasks.switchTo("");
    if (isProcess) window.worldLab.show(id, useSetup);
    else window.worldLab.showRule(id, useSetup);
    if (setup) {
      $("worldStatus").textContent = setup.message;
      $("runState").textContent = setup.message;
      const title = isProcess ? WORLD_CASES[id].title : rule.title;
      loadStatus.textContent = (cleared ? "已清空原台面，" : "") + "已载入「" + title + "」的器材和试剂。";
      /* 清台那一刻挂上的「台面已完全清空」要挂 2.2 秒；紧接着载入新实验的话，
         这两句话会同时压在台面上，学生分不清台面到底空着还是有东西。载入就把它撤掉。
         载入之后台面上已经有装置，那句「选取物质，按需添加器材」也不必再压在上面。 */
      const hint = $("sceneHint");
      if (hint) { delete hint.dataset.sticky; hint.textContent = ""; hint.classList.add("ui-hint-off"); }
      loadStatus.dataset.selection = JSON.stringify(scene.selectionSnapshot());
      loadStatus.hidden = false;
    } else {
      $("worldLessonDetails").open = true;
    }
    const focusAtLoad = document.activeElement;
    requestAnimationFrame(()=>{
      const focused = document.activeElement;
      if (window.worldLab.activity() !== id || (focused !== focusAtLoad && focused !== document.body)) return;
      const target = setup ? stage : $("worldTitle");
      const area = setup ? $("stageLoadStatus") : $("worldTitlePanel");
      area.scrollIntoView({block:"start",behavior:"auto"});
      target.focus({preventScroll:true});
    });
  }

  window.chemLoadExperimentCase = loadExperimentCase;
  $("worldAddExample").addEventListener("click",()=>{
    /* 这个按钮是「往现有台面上加」，不替人清台 */
    const error = loadExperimentCase(window.worldLab.activity(),true,{reset:false});
    const feedback = $("worldExampleFeedback");
    $("worldLessonDetails").open = true;
    feedback.hidden = false;
    feedback.textContent = error || "器材已加到台面。可以直接调整试剂和操作。";
  });

  function followLink() {
    const hash = location.hash.slice(1);
    if (hash === "drawerOnline" || hash === "drawerCatalog" || hash === "drawerLibrary") {
      $(hash).open = true;
      if (hash !== "drawerCatalog") $(hash).scrollIntoView({block: "start", behavior: "instant"});
      return;
    }
    if (hash === "freeLab" || hash === "legacyLab" || hash === "simulate") {
      window.worldLab.leave();
      $("legacyLab").scrollIntoView({ block: "start" });
    }
    if (hash === "learn" || hash === "journal") {
      window.worldLab.leave();
      $("benchLearning").scrollIntoView({ block: "start" });
    }
    const task = hash === "lesson" ? "co2" : /^(?:practice|bench)-(.+)$/.exec(hash)?.[1];
    if (!task) return;
    if (Object.hasOwn(CHEM_TASKS, task)) {
      window.worldLab.leave();
      window.worldLab.beginFreeExecution();
      window.chemBenchTasks.switchTo(task);
      $("benchLearning").scrollIntoView({ block: "start" });
    } else if (Object.hasOwn(WORLD_CASES, task) || LAB_CORE.RULES.some(rule=>rule.id===task)) loadExperimentCase(task);
  }

  window.addEventListener("hashchange", followLink);
  const resumed = window.worldLab.resume();
  const hash = location.hash.slice(1);
  const deepLink = hash === "lesson" ? "co2" : /^(?:practice|bench)-(.+)$/.exec(hash)?.[1];
  if (!resumed || (hash && (!deepLink || deepLink !== window.worldLab.activity()))) followLink();
})();
