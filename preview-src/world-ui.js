(() => {
  const $ = id => document.getElementById(id);
  const workspace = $("chemFreeWorkspace");
  if (!workspace) return;
  const scene = window.__SCENE__;
  const lab = window.__CHEM_LAB__;
  const engine = WorldEngine;
  /* 产物也要能上台面：给 byId 接一层产物材质表，必须在第一次 publish /
     第一次着色之前完成，否则水解出来的盐和乙醇当帧就被画成"没有"。
     接不上（表被冻结）也不报错：产物会显示成原始 id，比为了显示去改别人的
     契约对象安全。 */
  WorldProducts.install(LAB_CORE);
  const shelfPanel = $("worldShelfPanel");
  const controlsPanel = $("worldOperationPanel");
  const notesPanel = $("worldNotesPanel");
  const liveResult = $("worldLiveResult");
  const stage = $("scene");
  const apparatus = createWorldApparatus(stage,key=>scene.fxTargets(key));
  const benchStep = $("worldBenchStep");
  const benchAction = $("worldBenchAction");
  const standardRun = $("btnRun");
  workspace.querySelector(".shelf").append(shelfPanel);
  stage.closest(".zone").before($("worldTitlePanel"),$("worldExplorationPlan"));
  stage.before(benchStep);
  stage.after($("worldBenchEvidence"),$("worldBenchFeedback"),$("demoFailure"));
  $("selection").before(controlsPanel);
  $("benchLearning").append(notesPanel);

  /* 映射表与存储键统一从 L0 契约读，本地只留别名，不再复制字面量。
     presetPositions 是布景坐标（K 类资产），不属于契约。 */
  const modelTypes = CONTRACTS.MODEL_TYPES;
  const nativeTypes = CONTRACTS.NATIVE_TYPES;
  const presetPositions = {
    co2:[[13,67],[62,67],[37,67],[86,67]],oxygen:[[13,67],[62,67],[36,67],[85,67]],
    carbon:[[19,67],[50,67],[80,67]],filter:[[27,57],[70,70]],metal:[[23,70],[76,70],[50,46]],
    water:[[19,59],[50,67],[81,67]],electrolysis:[[50,66]],solution:[[50,67]]
  };
  const materialIds = CONTRACTS.MATERIAL_IDS;
  const productIds = CONTRACTS.PRODUCT_IDS;
  const modelIds = CONTRACTS.MODEL_IDS;
  const nativeTools = CONTRACTS.NATIVE_TOOLS;
  const quantities = CONTRACTS.QUANTITY;
  const gas = new Set(CONTRACTS.GASES);
  const blankNotes = () => ({ events:[], note:"", submitted:false, rounds:[] });
  /* 撤销/重做由 L2.5 历史层承担：对外仍是 push/pop/length 三个动作，
     内部只存差分，落盘与内存的代价从"30 份完整世界"降到"1 份 + 30 条差分"。 */
  const history = {
    undo: WorldHistory.stack(CONTRACTS.LIMITS.undoDepth),
    redo: WorldHistory.stack(CONTRACTS.LIMITS.undoDepth)
  };
  let profiles = {}, priorRecords = {};
  {
    /* 读取失败分四类（空/损坏/不可用/版本），这里只关心"有没有可用数据"，
       具体原因留给 resume() 提示，不再用空 catch 吞掉。 */
    const stored = WorldPersist.loadProfiles();
    if (stored.ok) profiles = stored.data;
    priorRecords = WorldPersist.loadTaskRecords();
  }
  let world = engine.createWorld();
  let key = "";
  let task;
  let notes = profiles.free ||= blankNotes();
  let measurements = {};
  let shelf = "materials";
  let material = "";
  let publishing = false;
  let joined = true;
  let observing = false;
  let observation = null;
  let preparedCase;
  /* 演示态：播放演示时模型改动发生在副本上，台面真实世界不动。
     收在一个对象里，而不是两个模块级 let——演示态是一个整体，
     分成两份最容易出现「世界换了副本、标志没复位」这种半挂状态
     （上一轮就因此把演示模式永久挂在页面上，症状出现在很远的地方）。 */
  const demo = { world: null, temporary: false };
  let lastBench;
  let updatingBench = false;
  let recent = [];
  let roundStart;
  let ruleGuide;
  let guideIndex = 0;
  let guideDone = [];
  let ruleRows = [];
  let ruleDirty = false;
  let lastIssue = "";
  let explorationPlan;

  const amount = engine.amount;
  const label = vessel => scene.containerLabel(vessel.key);
  const active = () => world.vessels.find(vessel => vessel.key === lab.state.activeContainer);
  const status = text => { $("worldStatus").textContent = text; };
  const signature = values => [...values].sort().join("|");
  /* 快照字段分组见 CONTRACTS.SNAPSHOT：state 必存、view 随快照、ephemeral 只存壳。
     这里多做两件"分类"的事，都是为了把领域状态和呈现状态分开：
     1. vessel 上的 key/mirrored/unsupported/explicitWater 属于渲染映射（V），
        从世界本体剥离到 state.vesselUi，恢复时按 vessel.id 挂回；
     2. observation.rows 是 readRows(world) 的结果（E 证据），不落盘，
        恢复时重算——它随世界变，存下来只会和真实状态不一致。 */
  const UI_VESSEL_FIELDS = CONTRACTS.VESSEL_FIELDS.ui;

  function splitVesselUi(root) {
    const table = {};
    const walk = (node, path) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node.vessels)) {
        table[path] = node.vessels.map(vessel => {
          const entry = { id: vessel.id };
          for (const field of UI_VESSEL_FIELDS) {
            if (Object.hasOwn(vessel, field)) { entry[field] = vessel[field]; delete vessel[field]; }
          }
          return entry;
        });
      }
      for (const [key, value] of Object.entries(node)) {
        if (Array.isArray(value) || !value || typeof value !== "object") continue;
        walk(value, path ? path + "." + key : key);
      }
    };
    walk(root, "");
    return table;
  }

  function mergeVesselUi(root, table) {
    if (!table || typeof table !== "object") return root;
    for (const [path, list] of Object.entries(table)) {
      if (!Array.isArray(list) || !list.length) continue;
      const node = path ? path.split(".").reduce((node, key) => node?.[key], root) : root;
      if (!node || !Array.isArray(node.vessels)) continue;
      /* 按 id 而非下标挂回：worldNewRound 这类"用旧起始条件换掉当前世界"的操作
         会让容器数对不上，按 id 匹配时对不上的直接跳过，不会把 key 安到别的容器上。 */
      const byId = new Map(list.map(entry => [entry.id, entry]));
      for (const vessel of node.vessels) {
        const entry = byId.get(vessel.id);
        if (!entry) continue;
        for (const field of UI_VESSEL_FIELDS) {
          /* 只补被剥离过的字段：世界自带 UI 字段时（旧数据、轮次起始条件）
             以世界为准，别用当前台面的映射去覆盖它。 */
          if (Object.hasOwn(entry, field) && !Object.hasOwn(vessel, field)) {
            vessel[field] = entry[field];
          }
        }
      }
    }
    return root;
  }

  const observationShell = () => observation
    ? { title: observation.title, detail: observation.detail, task: observation.task, time: observation.time }
    : null;

  const snapshot = (bench = scene.captureBench()) => {
    const state = structuredClone({
      world, measurements, bench,
      observation: observationShell(),
      key, observing, preparedCase, recent, roundStart,
      ruleId: ruleGuide?.id, guideIndex, guideDone, ruleRows, ruleDirty, explorationPlan
    });
    state.vesselUi = splitVesselUi(state);
    return state;
  };

  /* ---- 时间 ---------------------------------------------------------------
     台面上没有「时间推进」这个动作了：实验现象是几张可看的画面，学生点
     「推进 10」看到的还是同一张图，只在时钟数字上换来换去——那不是操作，
     是噪声。时间仍在内部走，由 settle() 在每次台面改动后自动结算到反应
     该停的地方；要一帧一帧看反应过程，走「慢放演示」，那里回退的是帧。
     所以这里不再有 world-timeline / world-frames 两层，只剩慢放自己的帧。 */

  /* snapshot 的反向操作：把剥离出去的东西挂回来，并补上派生字段。
     所有"要拿快照当现场用"的地方都必须先经过它（applyWorkspace 已内置）。 */
  function hydrate(state) {
    if (!state || typeof state !== "object") return state;
    if (state.vesselUi) mergeVesselUi(state, state.vesselUi);
    /* 表面与分层是后加的两组领域状态：旧快照里没有，补零即"没有氧化膜、
       没有油层"。不做推断——旧数据里没有的东西不能凭空长出来。 */
    for (const vessel of state.world?.vessels || []) {
      vessel.surface ??= { film: 0 };
      vessel.layers ??= { organic: 0, peak: 0 };
    }
    if (state.observation && !state.observation.rows) {
      state.observation.rows = readRows(state.world);
    }
    return state;
  }
  const persistenceError = () => {
    $("worldStorageStatus").hidden = false;
  };
  const save = () => {
    if (!WorldPersist.saveProfiles(profiles).ok) persistenceError();
  };
  function saveWorkspace(bench = scene.captureBench()) {
    if (demo.temporary) return;
    lastBench = bench;
    if (!WorldPersist.saveWorkspace(snapshot(bench), history).ok) persistenceError();
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, action, className) {
    const node = element("button", text, className);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }

  function attempt(action,describeIssue) {
    /* 演示中动手就是接管，不是违规。以前这里直接 return，于是演示态下
       点任何台面操作都"没反应"；现在先把演示收掉（收尾会把布景还原成
       交给他之前的样子），再照常执行他刚要做的动作。 */
    if (document.documentElement.dataset.demoActive) scene.stopDemo();
    lastIssue = "";
    try { action(); }
    catch (error) {
      lastIssue = describeIssue ? describeIssue(error.message) : error.message;
      status(error.message);
    }
    renderBenchFeedback();
  }

  function useContainer(vessel = active()) {
    if (!vessel) throw Error("请先在当前台面点选烧杯、试管、集气瓶或蒸发皿。");
    if (vessel.unsupported) throw Error("这只容器还有计时模型未覆盖的材料，可用台面的规则执行或另选容器。");
    return vessel;
  }

  function removeInput(vessel, id) {
    if (gas.has(id)) delete vessel.gas[id];
    else delete vessel.contents[id];
    if (id === "salt") delete vessel.contents.dissolvedSalt;
    if (id === "water") vessel.explicitWater = false;
  }

  function pullNative() {
    let revised = false;
    const containers = new Map(scene.containerKeys()
      .map(key => [key, modelTypes[scene.containerInst(key)]]).filter(([, type]) => type));
    const kept = world.vessels.filter(vessel => containers.get(vessel.key) === vessel.type);
    revised = kept.length !== world.vessels.length;
    world.vessels = kept;

    for (const [key, type] of containers) {
      const ids = scene.subsOf(key);
      let vessel = world.vessels.find(entry => entry.key === key);
      if (!vessel) {
        if (world.vessels.length >= CONTRACTS.LIMITS.maxVessels) continue;
        vessel = engine.find(world, engine.vessel(world,type));
        vessel.key = key;
        vessel.mirrored = [];
        revised = true;
      }
      if (signature(vessel.mirrored) === signature(ids)) continue;
      revised = true;
      const previous = new Set(vessel.mirrored.map(id => modelIds[id]));
      const incoming = new Set(ids.map(id => modelIds[id]));
      for (const id of previous) if (id && !incoming.has(id)) removeInput(vessel,id);
      vessel.unsupported = incoming.has(undefined) || (vessel.type !== "jar" && [...incoming].some(id => gas.has(id)));
      for (const id of incoming) {
        if (!id || previous.has(id)) continue;
        const contents = gas.has(id) ? vessel.gas : vessel.contents;
        if (id === "water") vessel.explicitWater = true;
        if (amount(contents,id) > 0) continue;
        try {
          if (engine.materials[id]) engine.add(vessel,id,quantities[id] || 1);
          else contents[id] = 1;
        } catch { vessel.unsupported = true; }
      }
      vessel.mirrored = ids;
    }

    const live = new Set(world.vessels.map(vessel => vessel.id));
    for (const vessel of world.vessels) {
      if (!live.has(vessel.outlet)) vessel.outlet = null;
      if (!live.has(vessel.gasThrough)) engine.stopGas(vessel);
    }
    if (world.manualTubes) {
      const placed = new Set(scene.containerKeys().filter(key=>scene.containerInst(key)));
      world.manualTubes = world.manualTubes.filter(tube=>placed.has(tube.source) && placed.has(tube.target));
      syncDrawnTubes();
    }
    if (revised) {
      if (demo.world) scene.stopDemo();
      measurements = {};
      observation = null;
    }
  }

  function toNative(vessel) {
    if (vessel.unsupported) return vessel.mirrored;
    const states = { ...vessel.contents, ...vessel.gas };
    if (!vessel.explicitWater && Object.keys(vessel.contents).some(id => id !== "water" && engine.materials[id]?.[2] === "reagent")) {
      delete states.water;
    }
    const ids = new Set();
    for (const [id,value] of Object.entries(states)) {
      if (value < .00001) continue;
      const fallback = materialIds[id] || productIds[id];
      const original = vessel.mirrored.find(native => modelIds[native] === id);
      if (original || fallback) ids.add(original || fallback);
    }
    return [...ids];
  }

  function publish() {
    const entries = [];
    for (const vessel of world.vessels) {
      const ids = toNative(vessel);
      if (signature(ids) === signature(vessel.mirrored)) continue;
      vessel.mirrored = ids;
      entries.push([vessel.key,ids]);
    }
    if (entries.length) publishEntries(entries);
    publishEffects();
    refreshControls();
    saveWorkspace();
  }

  /* 台面只认「物质在哪个容器」，不认用量：瓶里还剩多少水，引擎知道、台面不知道。
     所以收集量不往台面传数字，只传「这只瓶开始收集了」——台面据此把水位降下来。
     这也是自由摆放的集气瓶能跟着收集量降水位的原因。

     注意这里是**全表同步**而不是逐条累加：世界状态是可以倒退的（撤销、换一轮、
     反应停下来），而"标记只加不减"会让画面上留着已经不成立的结论。
     曾经的表现就是执行后蜡烛熄灭、撤销之后蜡烛回不到点燃态。 */
  function publishEffects() {
    const derived = [];
    for (const vessel of world.vessels) {
      if (!vessel.key) continue;
      const tags = [];
      if (vessel.collected > .02) tags.push("gas_collect");
      if (vessel.extinguished) tags.push("extinguish");
      /* 指示剂显色：酸性染红、碱性染蓝。判据是引擎的 indicatorOf，
         所以「检测器说碱性、画面却是红水」这种矛盾不会出现。
         以前只有 litmusRed 一条，碱性和酚酞都落不到画面上。 */
      const dye = engine.indicatorOf ? engine.indicatorOf(vessel) : null;
      if (dye && dye.tone === "acid") tags.push("color_red");
      else if (dye && dye.tone === "base") tags.push("color_blue");
      /* 表面氧化与油层消失以前是布景自己记的标记，现在由世界状态给出：
         膜越厚越黑，油层没了但曾经有过——两句话都能从同一份状态读出来。 */
      const film = engine.filmOf(vessel);
      if (film > .2) tags.push("color_deepen");
      if (film > .6) tags.push("black_solid");
      if (engine.organicPeak(vessel) > .02 && engine.organicOf(vessel) <= .001) tags.push("layer_dissolve");
      if (tags.length) derived.push([vessel.key, tags]);
    }
    scene.syncBenchEffects?.(derived);
  }

  /* 规则的结论要落进世界，而不是只落在台面上。
     以前「熄灭 / 表面变黑 / 油层消失」只是画面上的一条标记：世界没变，推进
     一个时间单位蜡烛自己又着起来，撤销也退不回去。
     现在按现象库声明的 model_op 把结论写回世界，publish 再从世界派生画面，
     写回与派生用同一句话。写回走 change()，所以这一步可以撤销。 */
  function applyRuleEffects(rows) {
    const wanted = [];
    for (const { scope, res } of rows || []) {
      const rule = res?.rule;
      if (!rule || !scope?.key) continue;
      for (const tag of rule.tags || []) {
        const op = LAB_CORE.PHENOMENA[tag]?.op;
        if (op && engine.effects[op]) wanted.push([scope.key, op]);
      }
    }
    if (!wanted.length) return 0;
    let applied = 0;
    attempt(() => change(() => {
      for (const [key, op] of wanted) {
        const vessel = world.vessels.find(entry => entry.key === key);
        /* 台面没有这只容器（规则结论落在没摆出来的容器上）就跳过，不编造 */
        if (!vessel) continue;
        if (engine.effects[op](vessel) !== false) applied += 1;
      }
    }), message => message);
    return applied;
  }

  function publishEntries(entries) {
    publishing = true;
    try { lab.updateBenchContents(entries); }
    finally { publishing = false; }
  }

  function showHistory() {
    $("worldUndo").disabled = !history.undo.length;
    $("worldRedo").disabled = !history.redo.length;
  }

  function remember(before) {
    /* 裁剪交给历史层（它知道链头怎么合并），这里只负责"记一步、清分支"。 */
    history.undo.push(before);
    history.redo.clear();
  }

  function change(action, record = true, previousBench) {
    if (demo.world) scene.stopDemo();
    pullNative();
    const before = snapshot(previousBench);
    if (record) beginRoundOperation();
    const clock = world.elapsed;
    try { action(); measurements = {}; }
    catch (error) {
      /* 回滚要把剥离的呈现字段挂回来，否则容器会失去 key，台面直接散架 */
      const restored = hydrate(before);
      ({world,measurements,roundStart} = restored);
      throw error;
    }
    /* 只改了台面、没走时间的那一步（加料、加热、通电、倒入）：把反应结算
       到该停的地方。两处不结算——有实验单时步骤自己带「等待」步，由
       「完成这一步」推；推进类改动 elapsed 已经涨过，同段反应不能跑两遍。 */
    if (world.elapsed === clock && !task && !ruleGuide) settle();
    remember(before);
    publish();
    return before;
  }

  function restore(from,to) {
    if (demo.world) scene.stopDemo();
    pullNative();
    const state = history[from].pop();
    if (!state) { showHistory(); return; }
    history[to].push(snapshot());
    const selected = lab.state.activeContainer;
    if (selected === "main" || state.bench.holders.some(holder=>holder.key===selected)) state.bench.active = selected;
    applyWorkspace(state);
    const title = from === "undo" ? "已撤销上一步" : "已重做上一步";
    status(title + "。");
    if (observing) reportObservation(title);
  }

  function applyWorkspace(state) {
    state = hydrate(state);
    updatingBench = true;
    try {
      ({world,preparedCase} = state);
      measurements = state.measurements ?? (state.measurement ? {[state.measurement.id]:state.measurement} : {});
      if (state.key !== key) {
        if (state.key) show(state.key);
        else leave();
      }
      if (!state.key && state.ruleId) showRule(state.ruleId);
      else if (!state.key && ruleGuide) leave();
      ({guideIndex = 0,guideDone = [],ruleRows = [],ruleDirty = false,observation,recent = [],roundStart,explorationPlan} = state);
      lab.restoreBench(state.bench);
      setRunMode(state.observing);
      if (!observing && ruleRows.length) lab.restoreRuleResults(ruleRows);
      publish();
    } finally {
      updatingBench = false;
    }
    saveWorkspace();
  }

  function formatContents(contents) {
    return Object.entries(contents).map(([id,value]) =>
      engine.name(id) + " " + engine.fmt(value) + (["water","salt","dissolvedSalt","sand"].includes(id) ? " g" : " 相对量")).join("，");
  }

  function readRows(observedWorld = world) {
    return observedWorld.vessels.filter(vessel => !vessel.unsupported).map(vessel => {
      const c = vessel.contents;
      const evidence = [];
      if (amount(c,"water")) evidence.push("水 " + engine.fmt(amount(c,"water")) + " g");
      if (amount(c,"salt") || amount(c,"dissolvedSalt")) {
        evidence.push("未溶盐 " + engine.fmt(amount(c,"salt")) + " g，已溶盐 " + engine.fmt(amount(c,"dissolvedSalt")) + " g");
      }
      if (Object.keys(vessel.residue).length) evidence.push("滤纸截留 " + formatContents(vessel.residue));
      if (amount(c,"precipitate") > .00001) evidence.push("生成碳酸钙沉淀");
      /* 指示剂显色要进观察记录：否则「看不出变化」时，学生不知道液体其实已经变色。
         四种指示剂共用 engine.indicatorOf，文案和 describe 里那句完全一致，不另写一套。 */
      const dye = engine.indicatorOf ? engine.indicatorOf(vessel) : null;
      if (dye && dye.text) evidence.push(dye.text);
      if ((vessel.carbonic || 0) > .02 && !amount(c,"limewater")) {
        evidence.push("溶解的二氧化碳使液体显弱酸性");
      }
      if (Object.keys(vessel.gas).length) evidence.push("瓶内 " + formatContents(vessel.gas));
      if (Object.keys(vessel.electrodeGas).length) {
        evidence.push("电极两侧 " + formatContents(vessel.electrodeGas));
        const h = amount(vessel.electrodeGas,"hydrogen"), o = amount(vessel.electrodeGas,"oxygen");
        if (o) evidence.push("氢气与氧气的相对量比 " + engine.fmt(h/o) + "∶1");
      }
      const reading = measurements[vessel.id];
      if (observedWorld === world && reading?.time === world.elapsed) evidence.push(reading.text);
      return {label:label(vessel), appearance:engine.describe(vessel), evidence:evidence.join("；")};
    });
  }

  function reportObservation(title, detail = "", observedWorld = world) {
    observation = {title, detail, task:task?.title, time:engine.fmt(observedWorld.elapsed), rows:readRows(observedWorld)};
    setRunMode(true);
    if (!demo.world) {
      rememberObservation([observation.time,title,detail].filter(Boolean).join(" · "));
      saveWorkspace();
      renderStudy();
    }
  }

  function renderObservation() {
    liveResult.hidden = !observing;
    $("result").hidden = observing;
    $("worldStaleResult").hidden = observing || !ruleDirty;
    if (!observing) return;
    const view = [element("h3","本次观察")];
    if (!observation) {
      view.push(element("p","推进时间、转移或测量后，这里会显示台面上刚发生的变化。"));
    } else {
      view.push(element("p",[observation.task,observation.title,"时钟 "+observation.time].filter(Boolean).join(" · "),"world-observation-context"));
      if (observation.detail) view.push(element("p",observation.detail,"world-observation-detail"));
      if (observation.rows.length) {
        const list=element("ul",undefined,"world-observation-rows");
        for (const row of observation.rows) {
          const item=element("li");
          item.append(element("strong",row.label),element("p",row.appearance));
          if (row.evidence) item.append(element("p",row.evidence,"world-observation-context"));
          list.append(item);
        }
        view.push(list);
      }
    }
    liveResult.replaceChildren(...view);
  }

  function setRunMode(mode) {
    if (!mode && demo.world) scene.stopDemo();
    const previous=observing;
    observing=mode;
    if (previous !== mode) paint();
    renderObservation();
    renderStudy();
  }

  function paint() {
    const model = demo.world || world;
    const showProcess = observing || model.elapsed > 0 || Boolean(model.transfer) || model.vessels.some(vessel=>
      vessel.stirring || vessel.warm || vessel.burning || vessel.powered || vessel.gasThrough != null || vessel.outlet != null);
    /* 时钟读数只剩读屏与存档校验在用，界面上不占行（.sr-only）。 */
    $("worldTime").textContent = "模拟时钟 " + engine.fmt(model.elapsed);
    stage.toggleAttribute("data-process-active",showProcess);
    const root=$("sceneWorld");
    root.querySelectorAll(".case-particle,.case-reading").forEach(node => node.remove());
    root.querySelectorAll(".case-wet,.case-no-crystals").forEach(node => node.classList.remove("case-wet","case-no-crystals"));
    root.querySelectorAll("[data-phenomena]").forEach(node=>delete node.dataset.phenomena);
    apparatus.update(showProcess || model.manualTubes?.length ? model : null,demo.world ? demo.world.measurements : measurements);
    if (!showProcess) return;
    const ruleTargets = new Set(!observing && !ruleDirty ? ruleRows.map(row=>row.key) : []);
    for (const current of demo.temporary && demo.world ? demo.world.vessels : world.vessels) {
      const vessel = (demo.world && engine.find(demo.world,current.id)) || current;
      const targets=scene.fxTargets(vessel.key);
      const target = targets?.vessel;
      if (!target) continue;
      if (vessel.unsupported) continue;
      target.parentElement.dataset.rigVessel = vessel.type;
      if (ruleTargets.has(vessel.key)) continue;
      const c = vessel.contents;
      const signals=WorldPhenomena.match(vessel);
      const visuals=new Set(signals.map(signal=>signal.visual).filter(Boolean));
      target.dataset.phenomena=signals.map(signal=>signal.id).join(" ");
      const water=amount(c,"water");
      if (water > .001 && targets.liquid) {
        target.classList.add("case-wet");
        /* 液面高度：以前是「水量 × 2.2%」，一剂 4 g 只画到 9%，在 80 px 高的杯壁上
           就是杯底一条 7 px 的色带，加了指示剂也看不出「整杯变蓝」。改成最低 22%、
           按水量线性升到 74%：一剂溶液约 36%，两剂约 50%，看着像半杯液体，
           又不会在少量时薄成一条线。 */
        target.style.setProperty("--case-water",Math.min(74,Math.max(22,14+water*2.8))+"%");
        /* 指示剂显色优先于样品本身的颜色：加了石蕊的稀盐酸要先看起来是红的，
           不然「液体清澈」四个字和画面都对不上。判据仍是引擎的 indicatorOf。 */
        const dye=engine.indicatorOf ? engine.indicatorOf(vessel) : null;
        const tint=dye && dye.tone==="acid" ? "#d95b6a"
          : dye && dye.tone==="base" ? "#2f7fd1"
          : visuals.has("cloudy") ? "#edf1e9" : amount(c,"copperSalt") ? "#83bad9" : "#bae4e9";
        target.style.setProperty("--case-tint",tint);
      }
      if (amount(c,"dissolvedSalt") && !amount(c,"salt") && !amount(c,"sand")) target.classList.add("case-no-crystals");
      for (const visual of visuals) {
        const particle=element("span",undefined,"case-particle "+visual);
        particle.setAttribute("aria-hidden","true");
        if (visual==="bubbles" && vessel.powered) {
          for (const [side,count] of [["hydrogen",4],["oxygen",2]]) {
            const cloud = element("span",undefined,"electrode-bubbles "+side);
            for (let i=0;i<count;i++) cloud.append(element("i"));
            particle.append(cloud);
          }
        } else if (visual==="bubbles") {
          /* 气泡多少跟着当前产气量走：剧烈反应密集，慢到看不见就不画。
             原来用 Math.max(1,...) 保底一个泡，于是常温几乎不分解的那支
             也永远挂着一个气泡，加上催化剂的试管反而静止，看起来像反的。
             倍率跟着 peroxide 基准速率一起调（.1 → 180），气泡密度不变。 */
          const count=Math.min(6,Math.round((vessel.bubbles||0)*180));
          if (!count) continue;
          for (let i=0;i<count;i++) {
            const bubble=element("i");
            bubble.style.left=(18+i*64/Math.max(1,count-1))+"%";
            bubble.style.animationDelay=(-i*.35).toFixed(2)+"s";
            particle.append(bubble);
          }
        }
        target.append(particle);
      }
      const reading = engine.describe(vessel);
      if (reading !== "无明显变化") {
        const token = element("span",undefined,"case-reading");
        const product = amount(c,"precipitate") > .00001 ? "碳酸钙沉淀" : "";
        token.textContent = [reading,product].filter(Boolean).join(" · ");
        token.title = token.textContent;
        target.parentElement.append(token);
      }
    }
  }

  function renderShelf() {
    /* 每次发布都会重排试剂架：如果焦点正落在某个试剂上（引导步骤会把它推到
       键盘前面），重排后要把焦点放回同一个试剂，否则光标掉回 body，
       键盘操作的人就找不到刚才那一步了。 */
    const focused = shelfPanel.contains(document.activeElement) ? document.activeElement.dataset.item : "";
    const choices = { containers:engine.containers, materials:engine.materials, tools:engine.tools };
    shelfPanel.querySelectorAll("[data-shelf]").forEach(tab => tab.setAttribute("aria-pressed",String(tab.dataset.shelf === shelf)));
    /* 题面里的清单可能把容器写成「材料」：只列这一栏真有的东西，
       否则试剂架里会出现一个点了没反应的「烧杯」 */
    const ids = [...new Set([...(task?.[shelf] || []),...Object.keys(choices[shelf])])]
      .filter(id => Object.hasOwn(choices[shelf],id));
    const nodes = ids.map(id => {
      const choice = choices[shelf][id];
      const name = Array.isArray(choice) ? choice[0] : choice;
      const control = button(name, () => attempt(() => {
        if (shelf === "containers") {
          const target = scene.addHolder(nativeTypes[id]);
          scene.setActive(target);
          status("已在共用台面放置" + scene.containerLabel(target) + "。");
        } else if (shelf === "materials") {
          material = id;
          $("worldQuantity").value = quantities[id] || 1;
          renderShelf();
          $("worldQuantity").focus({preventScroll:true});
        } else {
          const vessel = useContainer();
          const mounted = vessel.tools.includes(id);
          change(() => mounted ? engine.detach(vessel,id) : engine.attach(vessel,id),false);
          status((mounted ? "已移除" : "已安装") + name + " · " + label(vessel));
        }
      }),"world-shelf-item");
      control.dataset.item = id;
      if (shelf === "materials") control.setAttribute("aria-pressed",String(id === material));
      return control;
    });
    if (!nodes.length) nodes.push(element("p","本题用台面上的容器和试剂即可。"));
    $("worldShelf").replaceChildren(...nodes);
    /* 位置在重排后复原；item 已经不在这批试剂里就自然不复位 */
    if (focused) $("worldShelf").querySelector(`[data-item="${focused}"]`)?.focus({preventScroll:true});
    refreshToolShelf();
    $("worldDose").hidden = shelf !== "materials" || !material;
    if (material) $("worldDoseLabel").textContent = engine.name(material) + (Object.hasOwn(quantities,material) ? "质量（g）" : "用量（相对量）");
  }

  function refreshToolShelf() {
    if (shelf !== "tools") return;
    const selected = active();
    for (const control of $("worldShelf").querySelectorAll("[data-item]")) {
      const id=control.dataset.item;
      if (!Object.hasOwn(engine.tools,id)) continue;
      const attached = Boolean(selected?.tools.includes(id));
      control.textContent = (attached ? "移除" : "安装") + engine.tools[id];
      control.setAttribute("aria-pressed",String(attached));
    }
  }

  function renderControls() {
    const selected = active();
    $("worldControls").hidden = !selected || Boolean(selected.unsupported);
    if (!selected || selected.unsupported) return;
    $("worldActive").textContent = label(selected);
    $("worldTools").textContent = selected.tools.map(id=>engine.tools[id]).join("、") || "未放置专用工具";
    const actions = [];
    const operations = {
      stirring:["rod","开始搅拌","停止搅拌"], warm:["warmer","开始加热蒸发","停止加热"],
      powered:["electrodes","接通虚拟电路","断开电路"], shaded:["cover","盖上罩子","移开罩子"],
      burning:[null,"点燃蜡烛","熄灭火焰"], protected:[null,"加保护层","移除保护层"]
    };
    for (const [id,[tool,start,stop]] of Object.entries(operations)) {
      if (tool ? !selected.tools.includes(tool) : !amount(selected.contents,id === "burning" ? "wax" : "iron")) continue;
      const action = button(selected[id] ? stop : start, () => attempt(() => {
        change(() => engine.toggle(useContainer(),id));
        const description=active()[id] ? start : stop;
        status(description + "。");
        if (active()[id]) markGuide(["toggle",selected.id,id]);
        reportObservation(description);
      }));
      action.dataset.operation = id;
      actions.push(action);
    }
    for (const [id,title] of Object.entries({scale:"读取称量",ph:"检测酸碱性",circuit:"检查导电性",splint:"用带火星木条检验"})) {
      if (!selected.tools.includes(id)) continue;
      const action = button(title, () => attempt(() => {
        if (demo.world) scene.stopDemo();
        const vessel = useContainer();
        const reading = engine.measure(vessel,id);
        beginRoundOperation();
        measurements[vessel.id] = {text:reading,time:world.elapsed};
        status(reading);
        markGuide(["measure",vessel.id,id]);
        reportObservation(title, label(vessel) + "：" + reading);
      }));
      action.dataset.measure = id;
      actions.push(action);
    }
    if (selected.gasThrough !== null) {
      const stop = button("停止通气",() => attempt(() => {
        const drawn = world.manualTubes?.find(tube=>tube.target===selected.key && tubeVessels(tube)[0]?.id===selected.gasThrough);
        if (drawn) { removeDrawnTube(drawn.source,drawn.target); return; }
        change(() => engine.stopGas(useContainer()));
        markGuide(["stop",selected.id]);
        reportObservation("停止通气");
      }));
      stop.dataset.stopGas = "";
      actions.push(stop);
    }
    $("worldActions").replaceChildren(...actions);
    const destination = $("worldDestination");
    const previous = destination.value;
    const others = world.vessels.filter(vessel => vessel !== selected && !vessel.unsupported);
    destination.replaceChildren(new Option("请选择",""),...others.map(vessel=>new Option(label(vessel),vessel.id)));
    destination.value = others.some(vessel=>vessel.id === Number(previous)) ? previous : "";
    controlsPanel.querySelectorAll("[data-transfer]").forEach(entry => { entry.disabled = !others.length; });

    const present = content => formatContents(content) || "空";
    const samples = ["容器内：" + present(selected.contents), "瓶内气体：" + present(selected.gas), "滤纸截留：" + present(selected.residue)];
    if (Object.keys(selected.electrodeGas || {}).length) samples.push("电极两侧：" + present(selected.electrodeGas));
    $("worldContents").textContent = samples.join("\n");
  }

  function renderNotes() {
    $("worldEvents").replaceChildren(...notes.events.map(item=>element("li",item)));
    $("worldRecordEmpty").hidden = Boolean(notes.events.length);
    $("worldExplain").hidden = !notes.events.length;
    $("worldNote").value = notes.note;
    $("worldReference").hidden = !notes.submitted;
    $("worldReference").textContent = notes.submitted ? task?.reference || "已保存你的解释。" : "";
  }

  function refreshControls() {
    paint();
    refreshToolShelf();
    if (controlsPanel.open || task) renderControls();
    showHistory();
    renderStudy();
    stage.dispatchEvent(new Event("bench-tubes-change"));
  }

  function syncFromBench() {
    if (publishing || updatingBench || demo.temporary || !joined) return;
    const bench = scene.captureBench();
    const signatureOf = ({active,camera,...data}) => JSON.stringify(data);
    /* 「台面变了」有两种：换了器材/试剂，和把器材挪了个位置。
       以前两种都算接管演示，于是拖一下器材演示就没了——用户说的
       「拖动会退出」就是这条：拖动松手会调 syncFromBench，这里无条件
       stopDemo。挪位置是看清装置，不是改实验，不该打断演示；
       换器材、加试剂才是真的接管，那时才停。 */
    const conditions = bench => {
      const {subPlace,substances,instruments,action,mainInst,holders} = bench;
      return JSON.stringify([subPlace,substances,instruments,action,mainInst,
        holders.map(({key,inst})=>[key,inst]),scene.benchToolKeys(bench).sort()]);
    };
    if (lastBench && signatureOf(lastBench) !== signatureOf(bench)) {
      const edited = conditions(lastBench) !== conditions(bench);
      if (demo.world && edited) scene.stopDemo();
      remember(snapshot(lastBench));
      if (edited) preparedCase = undefined;
      if (ruleRows.length && edited) ruleDirty = true;
      recent = [...recent.slice(-9), edited ? "调整了台面器材或试剂" : "挪动了台面上的器材位置"];
    }
    pullNative();
    if (task && (!preparedCase || !preparedCase.start.vessels.every(vessel=>engine.find(world,vessel.id)))) {
      const roles = matchRoles(world.vessels);
      if (roles.length && roles.every(Boolean)) {
        const vessels = structuredClone(roles);
        WORLD_STARTS[key].vessels.forEach(([, , tools],index) => {
          vessels[index].tools = [...new Set([...vessels[index].tools,...tools])];
        });
        preparedCase = {key,start:{...structuredClone(world),vessels}};
      }
    }
    refreshControls();
    if (observing && !observation) renderObservation();
    saveWorkspace(bench);
  }

  function step(duration) {
    if (!world.vessels.some(vessel=>!vessel.unsupported)) throw Error("请先在共用台面放好实验所需的容器。");
    engine.tick(world,duration,world.manualTubes?.length ? syncDrawnTubes : undefined);
    measurements = {};
  }

  /* 操作完把反应结算到该停的地方。
     台面上没有「推进」按钮了：加完试剂就得自己出结果，不能再等学生去拨
     时钟——那正是「点了没反应」的来源。这里逐步 tick，直到台面描述一整秒
     不再变化（盐溶完、气泡停了、锈长满），最多 60 个时间单位：上限就是
     原来那颗「推进 60」的量，免得铁在空气里一路锈到底、把一次操作拖成
     几十秒。只在「这次改动本身没推进时间」时调用，所以 advanceObservation
     不会被再套一层（否则一次执行实验会把同段反应跑两遍）。 */
  const SETTLE_LIMIT = 60;
  /* 签名要认「量」不认「话」：describe 只在跨过阈值时换词，食盐从 5 g 溶到
     4.81 g 它还是一个样——拿它当稳定判据，第一次 tick 就停了。 */
  const round3 = bag => Object.fromEntries(Object.entries(bag || {})
    .map(([id, value]) => [id, Number(value.toFixed(3))]));
  const settleHint = () => JSON.stringify(world.vessels.map(vessel => vessel.unsupported ? 0 : [
    round3(vessel.contents), round3(vessel.gas),
    vessel.burning ? 1 : 0, vessel.extinguished ? 1 : 0,
    Number((vessel.surface?.film || 0).toFixed(2)),
    Number((vessel.layers?.organic || 0).toFixed(2)),
    Number((vessel.collected || 0).toFixed(2))
  ]));
  const hasContent = () => world.vessels.some(vessel => !vessel.unsupported
    && (Object.keys(vessel.contents).length || Object.keys(vessel.gas).length));
  function settle() {
    if (demo.world || !hasContent()) return;
    let last = settleHint();
    for (let t = 0; t < SETTLE_LIMIT; t++) {
      engine.tick(world,1,world.manualTubes?.length ? syncDrawnTubes : undefined);
      const now = settleHint();
      if (now === last) break;
      last = now;
    }
    measurements = {};
  }

  function advanceObservation(duration) {
    if (!world.vessels.some(vessel=>!vessel.unsupported)) {
      const message="先在台面放一个容器，再加入试剂。";
      status(message);
      $("runState").textContent=message;
      reportObservation("准备实验",message);
      return;
    }
    attempt(() => {
      change(() => step(duration));
      const description=active() && !active().unsupported ? label(active())+"："+engine.describe(active()) : "已推进台面时间。";
      status(description);
      markGuide(["wait",duration]);
      reportObservation("推进 "+duration+" 个时间单位");
      $("runState").textContent=description;
    });
  }

  function beginFreeExecution() {
    if (observing) setRunMode(false);
  }

  function tubeVessels(tube) {
    return [tube.source,tube.target].map(key=>world.vessels.find(vessel=>vessel.key===key));
  }

  function disconnectDrawnTube(tube) {
    const [source,target] = tubeVessels(tube);
    if (!source || !target) return;
    if (source.outlet===target.id) source.outlet = null;
    if (target.gasThrough===source.id) engine.stopGas(target);
  }

  function tubeOperation(source,target) {
    if (!source || !target || source.unsupported || target.unsupported) return "";
    if (target.type==="jar" && source.type!=="jar") return "link";
    if (source.type==="jar" && ["cup","tube"].includes(target.type)) return "bubble";
    return "";
  }

  function syncDrawnTubes() {
    for (const tube of world.manualTubes || []) {
      const [source,target] = tubeVessels(tube);
      const operation = tubeOperation(source,target);
      if (operation==="link") engine.linkGas(source,target);
      else if (operation==="bubble" && amount(target.contents,"water") &&
        Object.entries(source.gas).some(([id,qty])=>id!=="hydrogen" && qty>0)) {
        if (target.gasThrough!==source.id) {
          engine.stopGas(target);
          engine.bubble(source,target);
        }
      } else disconnectDrawnTube(tube);
    }
  }

  function connectDrawnTube(source,target,points) {
    /* 演示中画导管不再是错误：先结束演示、把布景还原，再把线接上去。
       原来这里 throw「停止演示后可以连接导管」，用户看到的是一个红字，
       而不是他想要的那根管子。 */
    if (document.documentElement.dataset.demoActive) scene.stopDemo();
    const keys = scene.containerKeys();
    if (source===target || ![source,target].every(key=>keys.includes(key) && scene.containerInst(key))) {
      throw Error("请选择两只不同的容器。");
    }
    if (!Array.isArray(points) || !points.every(point=>Array.isArray(point) && point.length===2 && point.every(Number.isFinite))) {
      throw Error("这段导管的转折点无效，请重新画线。");
    }
    const tube = {source,target,points:structuredClone(points)};
    const previous = (world.manualTubes || []).find(item=>item.source===source && item.target===target);
    if ((world.manualTubes || []).some(item=>item!==previous && (item.source===source || item.target===target))) {
      throw Error("这个管口已有导管，请先拆除原导管。");
    }
    change(()=>{
      world.manualTubes = (world.manualTubes || []).filter(item=>item!==previous);
      world.manualTubes.push(tube);
      syncDrawnTubes();
    });
    scene.renderBenchObjects();
    scene.renderBenchHoses();
    scene.renderBenchTrough();
    const [from,to] = tubeVessels(tube);
    const operation = tubeOperation(from,to);
    if (![source,target].includes(lab.state.activeContainer)) scene.setActive(operation ? target : source);
    if (operation) markGuide([operation,from.id,to.id]);
    if (operation && (from.outlet===to.id || to.gasThrough===from.id)) {
      reportObservation("已接导管",label(from)+" → "+label(to));
      return "已接通。推进时间观察气体流动。";
    }
    return operation ? "导管已接好。加好气体和接收液后推进时间。" : "已画好导管。本组容器用于装置示意。";
  }

  function removeDrawnTube(source,target) {
    const tube = (world.manualTubes || []).find(item=>item.source===source && item.target===target);
    if (!tube) return;
    change(()=>{
      const [from,to] = tubeVessels(tube);
      const stopped = from && to && to.gasThrough===from.id;
      disconnectDrawnTube(tube);
      world.manualTubes = world.manualTubes.filter(item=>item!==tube);
      if (stopped) markGuide(["stop",to.id]);
    });
    scene.renderBenchObjects();
    scene.renderBenchHoses();
    scene.renderBenchTrough();
    if (observing) reportObservation("已拆除导管");
  }

  /* 自动接上的导管（规则装置自带的，或「单孔塞与导管 + 装了水的集气瓶」）没有画线记录，
     拆不拆由布景层决定；这里只把世界层的连接一并断开——画面拔了管子、模型还连着通气，
     那是更糟的错。 */
  function detachBenchHose(sourceKey,targetKey,previousBench) {
    const from = world.vessels.find(vessel=>vessel.key===sourceKey);
    const to = world.vessels.find(vessel=>vessel.key===targetKey);
    if (!from || !to) return "";
    /* 自由摆放的自动导管本来就没进世界层的连接，也得记一笔历史：
       否则撤销撤掉的是更早的操作，台面会跳到别的状态去 */
    change(()=>{
      const stopped = to.gasThrough===from.id;
      disconnectDrawnTube({source:sourceKey,target:targetKey});
      if (stopped) markGuide(["stop",to.id]);
    }, true, previousBench);
    if (observing) reportObservation("已拆除导管");
    return "已拆除导管";
  }

  function drawnHosePlan() {
    if (!world.manualTubes || demo.world || demo.temporary) return undefined;
    const tube = world.manualTubes.find(item=>["gas_jar","jar"].includes(scene.containerInst(item.target))) || world.manualTubes[0];
    if (!tube) return null;
    const [,receiver] = tubeVessels(tube);
    const inverted = ["gas_jar","jar"].includes(scene.containerInst(tube.target)) &&
      (scene.subsOf(tube.target).includes("water") || receiver?.collected>0);
    return {src:tube.source,dst:tube.target,inverted:Boolean(inverted),drawn:true};
  }

  function previewBench(items,action="mix",instruments=[]) {
    const original = scene.captureBench();
    const camera = scene.panState();
    const holders = [], subPlace = {};
    for (const [index,item] of items.entries()) {
      const inst = item.inst;
      const vesselKey = inst ? "preview-"+(index+1) : "main";
      if (item.vessel) item.vessel.key = vesselKey;
      if (inst) {
        /* 摆位是可见区百分比（见 view-coords.mjs），槽位表本来就是这个口径，不再预换算 */
        const [x,y] = locationFor(key,index,items.length);
        holders.push({key:vesselKey,inst,pos:{x,y}});
      }
      for (const id of item.materials) (subPlace[id] ||= []).push(vesselKey);
    }
    demo.temporary = true;
    lab.restoreBench({
      ...original,holders,holderSeq:0,subPlace,substances:Object.keys(subPlace),
      action,instruments:[...new Set([...instruments,...holders.map(holder=>holder.inst)])],
      mainInst:"",mainInstTouched:false,active:holders[0]?.key || "main",placements:{},vesselOffset:{x:0,y:0},
      camera:{...original.camera,pan:{x:camera.centerX,y:camera.centerY}}
    },false);
    return () => {
      try { lab.restoreBench(original,false); }
      finally { demo.temporary = false; }
    };
  }

  function runGuidedDemo(auto = true) {
    if (task || (!ruleGuide && observing)) return runDemonstration(auto);
    if (!ruleGuide) return false;
    const current = LAB_CORE.resolve({
      substances:scene.subsOf(lab.state.activeContainer || "main"),
      vessel:scene.containerInst(lab.state.activeContainer || "main"),
      instruments:[...lab.state.instruments],action:lab.state.action
    });
    if (current.rule?.id === ruleGuide.id) return false;
    const rule = ruleGuide;
    const inst = rule.instruments.find(id=>scene.holdables().includes(id));
    scene.stopDemo();
    const restoreResult = lab.captureResultView();
    const restoreBench = previewBench([{inst,materials:rule.substances}],rule.actions[0],rule.instruments);
    lab.playRulePreview(rule,auto,() => {
      restoreBench();
      if (ruleRows.length && !ruleDirty) lab.restoreRuleResults(ruleRows);
      restoreResult();
      renderStudy();
    });
    return true;
  }

  function runDemonstration(auto) {
    pullNative();
    if (!task && !world.vessels.some(vessel => !vessel.unsupported)) {
      lastIssue = "先在台面放好容器，再慢放。";
      renderBenchFeedback();
      $("worldBenchFeedback").scrollIntoView({block:"nearest",behavior:"instant"});
      return true;
    }

    scene.stopDemo();
    const previousObservation = observation;
    const previousMode = observing;
    const ready = preparedCase?.key === key && preparedCase.start.vessels.every(start =>
      engine.find(world,start.id)?.key === start.key);
    let draft = structuredClone(ready ? preparedCase.start : world);
    const matched = ready ? draft.vessels : matchRoles(draft.vessels,true);
    let manualRoles = matched.every(Boolean) ? matched : [];
    let restoreBench;
    /* 台面上连容器都没有时，演示临时摆一套标准装置，播完还原；
       台面上已经有装置时，只按这套装置演（缺料就停下说明，见 demoGap）。 */
    if (task && !manualRoles.length && !world.vessels.some(vessel => !vessel.unsupported)) {
      draft = createCaseWorld(WORLD_STARTS[key]);
      manualRoles = draft.vessels;
      restoreBench = previewBench(manualRoles.map(vessel => ({
        vessel,inst:nativeTypes[vessel.type],materials:toNative(vessel)
      })));
    }
    /* 演示只演示这台装置里真实存在的材料：台面被改过、材料被撤掉时，
       宁可说清楚缺什么，也不拿「完整配方」在空杯上演出正常现象。 */
    const gap = demoGap(draft);
    if (gap) {
      lastIssue = "慢放需要完整装置：" + gap.text + "补齐后再播放，本次没有播放。";
      renderBenchFeedback();
      $("worldBenchFeedback").scrollIntoView({block:"nearest",behavior:"instant"});
      /* 没有独立的演示条了：进度和"没播成"都写在同一行状态里。 */
      $("runState").textContent = lastIssue;
      return true;
    }
    const steps = manualRoles.length ? WORLD_STARTS[key].steps
      : [{title:"推进当前台面 1",operations:[["wait",1]]},{title:"推进当前台面 3",operations:[["wait",3]]}];
    const frames = [{title:"装置就位",operations:[]},...steps];
    const readings = [];
    lab.playDemoStages(frames.map((frame,index) => ({
      cap:"第 " + (index + 1) + " 步　" + frame.title,
      d:index === 0 ? 750 : 1900,
      act:() => {
        demo.world = structuredClone(draft);
        const roles = manualRoles.map(vessel => engine.find(demo.world,vessel.id));
        readings.length = 0;
        for (const {operations} of frames.slice(0,index + 1)) {
          readings.length = 0;
          for (const operation of operations) {
            const reading = applyProcedureOperation(demo.world,roles,operation);
            if (reading) readings.push(reading);
          }
        }
        paint();
        reportObservation("演示 · " + frame.title,readings.join(" · ") || frame.hint || "",demo.world);
      }
    })),"演示结束。可以重播或继续操作原台面。",() => {
      demo.world = null;
      restoreBench?.();
      observation = previousObservation;
      setRunMode(previousMode);
      paint();
    },{auto,replayPrefix:false});
    /* 慢放的控件就在台面上，滚到「慢放执行」就够了。
       以前滚到的是独立演示条；现在没有那条东西了。 */
    $("btnDemo").scrollIntoView({block:"nearest",behavior:"instant"});
    return true;
  }

  /* 演示前核对当前台面：哪一只容器缺什么材料、缺什么器材，直接说清楚。
     缺料时宁可不播放，也不拿标准配方在空杯上演出正常现象。 */
  function demoGap(draft = world) {
    const setup = WORLD_STARTS[key];
    if (!setup) return null;
    /* 空台面：允许演示自带装置；台面上有容器却缺料，就不再替学生补齐 */
    if (!draft.vessels.some(vessel => !vessel.unsupported)) return null;
    const roles = matchRoles(draft.vessels,true);
    if (roles.every(Boolean)) return null;
    const index = roles.findIndex(role => !role);
    const entry = setup.vessels[index];
    if (!entry) return {text:"台面装置与本题要求不一致。"};
    const [type,contents,tools] = entry;
    const candidates = draft.vessels.filter(vessel => !vessel.unsupported && !roles.includes(vessel));
    const typed = candidates.filter(vessel => vessel.type === type);
    if (!typed.length) return {text:"演示需要"+engine.containers[type]+"，台面上还没有。"};
    const target = typed.find(vessel => vessel === active()) || typed[0];
    const missing = Object.keys(contents).find(id => !amount(gas.has(id) ? target.gas : target.contents,id));
    if (missing) return {text:label(target)+"里还缺"+engine.name(missing)+"。"};
    const tool = tools.find(id => !target.tools.includes(id));
    if (tool) return {text:label(target)+"还没有装上"+engine.tools[tool]+"。"};
    return {text:"台面装置与本题要求不一致。"};
  }

  function matchRoles(vessels, requireTools = false) {
    const setup = WORLD_STARTS[key];
    if (!setup) return [];
    const available = vessels.filter(vessel => !vessel.unsupported);
    return setup.vessels.map(([type, contents, tools]) => {
      const required = Object.keys(contents);
      const index = available.findIndex(vessel => vessel.type === type
        && (required.length ? required.every(id=>amount(gas.has(id) ? vessel.gas : vessel.contents,id) > 0
          || id === "salt" && amount(vessel.contents,"dissolvedSalt") > 0)
          : !Object.keys(vessel.contents).length && !Object.keys(vessel.gas).length)
        && (!requireTools || tools.every(tool=>vessel.tools.includes(tool))));
      return index < 0 ? null : available.splice(index,1)[0];
    });
  }

  function roundSetup() {
    return structuredClone({bench:scene.captureBench(),world,preparedCase,guideIndex,guideDone});
  }

  function beginRoundOperation() {
    if (roundStart && !roundStart.locked) roundStart = {...roundSetup(),locked:true,operations:[],note:roundStart.note};
  }

  function rememberObservation(entry) {
    recent = [...recent.slice(-9),entry];
    if (roundStart?.locked) (roundStart.operations ||= []).push(entry);
  }

  function describeSetup(setup) {
    const {bench} = setup;
    const containers = new Map([["main",bench.mainInst],...bench.holders.map(holder=>[holder.key,holder.inst])]);
    const lines = setup.world.vessels.map(vessel => {
      const name = LAB_CORE.instName(containers.get(vessel.key));
      const ingredients = vessel.unsupported
        ? vessel.mirrored.map(id=>LAB_CORE.byId(id).name).join("、")
        : formatContents({...vessel.contents,...vessel.gas});
      const tools = vessel.tools.map(id=>engine.tools[id]).join("、");
      return [name,ingredients || "空",tools].filter(Boolean).join(" · ");
    });
    const described = new Set(setup.world.vessels.map(vessel=>vessel.key));
    for (const [container,inst] of containers) {
      if (described.has(container)) continue;
      const contents = Object.entries(bench.subPlace).filter(([,keys])=>keys.includes(container))
        .map(([id])=>LAB_CORE.byId(id).name);
      if (inst || contents.length) lines.push([LAB_CORE.instName(inst) || "台面", contents.join("、")].join(" · "));
    }
    if (bench.instruments.length) lines.push("选用器材　"+bench.instruments.map(LAB_CORE.instName).join("、"));
    return lines;
  }

  let displayedRounds;
  function renderRounds() {
    const rounds = notes.rounds ||= [];
    $("worldRoundCount").textContent = rounds.length ? rounds.length+" 轮" : "";
    $("worldNewRound").hidden = !rounds.length;
    $("worldRoundNoteField").hidden = !roundStart;
    const note = roundStart?.note || "";
    if ($("worldRoundNote").value !== note) $("worldRoundNote").value = note;
    if (displayedRounds === rounds && $("worldRoundComparison").dataset.count === String(rounds.length)) return;
    displayedRounds = rounds;
    const root = $("worldRoundComparison");
    root.dataset.count = rounds.length;
    renderRoundPair(root,rounds);
  }

  function renderRoundPair(root,rounds) {
    root.replaceChildren();
    if (!rounds.length) return;
    const selectedRounds = [rounds[Math.max(0,rounds.length-2)].id,rounds.at(-1).id];
    const tables = element("div",undefined,"bench-round-pair");
    const clock = element("p",undefined,"bench-round-clock");
    function renderPair() {
      const pair = selectedRounds.slice(0,Math.min(2,rounds.length)).map(id=>rounds.find(round=>round.id===id));
      clock.textContent = pair.length === 2 && pair[0]?.elapsed !== pair[1]?.elapsed
        ? "两轮的经过时间不同。比较快慢时，先记录相同时间点的数据。"
        : pair.length === 2 ? "两轮均在经过 "+pair[0].elapsed+" 个时间单位时记录。" : "";
    }
    for (let index=0; index<Math.min(2,rounds.length); index++) {
      const side = element("section",undefined,"bench-round");
      const selector = element("select");
      selector.setAttribute("aria-label",index ? "右侧对照轮次" : "左侧对照轮次");
      selector.replaceChildren(...rounds.map((round,i)=>new Option("第 "+(i+1)+" 轮　时钟 "+round.clock,round.id)));
      selector.value = selectedRounds[index];
      const content = element("div");
      function populate() {
        const round = rounds.find(entry=>entry.id===selector.value);
        selectedRounds[index] = round.id;
        const setup = element("ul");
        setup.append(...round.conditions.map(item=>element("li",item)));
        const observations = element("ul");
        observations.append(...round.rows.map(row=>element("li",[row.label,row.appearance,row.evidence].filter(Boolean).join("　"))));
        content.replaceChildren(element("h4","起始条件"),setup,element("h4","同一时刻的观察"),observations);
        if (round.start.operations?.length) {
          const actions = element("details");
          const log = element("ol");
          log.append(...round.start.operations.map(item=>element("li",item)));
          actions.append(element("summary","查看本轮操作"),log);
          content.append(actions);
        }
        if (round.note) content.append(element("h4","我的解释"),element("p",round.note));
        renderPair();
      }
      selector.addEventListener("change",populate);
      side.append(selector,content);
      tables.append(side);
      populate();
    }
    root.append(clock,tables);
  }

  function renderSavedRounds() {
    const container = $("savedRoundList");
    const populated = Object.entries(profiles).filter(([,profile])=>profile.rounds?.length);
    $("savedRoundTotal").textContent = populated.length ? populated.length + " 项" : "";
    container.replaceChildren();
    for (const [id,profile] of populated) {
      const title = WORLD_CASES[id]?.title || LAB_CORE.RULES.find(rule=>"rule:"+rule.id === id)?.title || "自由实验";
      const entry = button(title + "　" + profile.rounds.length + " 轮",() => {
        const view = element("section",undefined,"bench-saved-round");
        const comparison = element("div");
        renderRoundPair(comparison,profile.rounds);
        view.append(element("h3",title),comparison);
        container.querySelector(".bench-saved-round")?.remove();
        container.append(view);
        view.scrollIntoView({block:"nearest"});
      },"btn");
      container.append(entry);
    }
    if (!populated.length) container.append(element("p","保存一轮实验观察后，可以在这里回看。"));
  }

  $("worldStartRound").addEventListener("click",() => {
    if (demo.world) scene.stopDemo();
    roundStart = roundSetup();
    $("worldRoundStatus").textContent = "已记下起始条件。做完操作后，保存此轮观察。";
    renderRounds();
    saveWorkspace();
  });
  $("worldRoundNote").addEventListener("input",event => {
    if (!roundStart) return;
    roundStart.note = event.target.value;
    saveWorkspace();
  });
  $("worldSaveRound").addEventListener("click",() => {
    if (demo.world) scene.stopDemo();
    if (!roundStart) {
      $("worldRoundStatus").textContent = "先记下起始条件，再完成操作并保存观察。";
      return;
    }
    const rows = observing ? readRows() : ruleRows;
    const progressed = observing && world.elapsed !== roundStart.world.elapsed;
    if (!roundStart.locked || !rows.length || (!progressed && !(observing ? observation : ruleRows.length))) {
      $("worldRoundStatus").textContent = "先执行一次操作或测量，再保存观察。";
      return;
    }
    (notes.rounds ||= []).push({
      id:crypto.randomUUID(),clock:engine.fmt(world.elapsed),elapsed:engine.fmt(world.elapsed-roundStart.world.elapsed),
      database:PHENOMENA_DB_VERSION,conditions:describeSetup(roundStart),rows,
      note:(roundStart.note || "").trim(),start:structuredClone(roundStart)
    });
    roundStart = undefined;
    $("worldRoundStatus").textContent = "已保存，可在下方切换轮次比较。";
    renderRounds(); save(); saveWorkspace();
    if ($("savedRounds").open) renderSavedRounds();
  });
  $("worldNewRound").addEventListener("click",() => {
    const last = notes.rounds?.at(-1);
    if (!last) return;
    if (demo.world) scene.stopDemo();
    remember(snapshot());
    applyWorkspace({...snapshot(),...structuredClone(last.start),observation:null,measurements:{},ruleRows:[],recent:[],
      roundStart:{...structuredClone(last.start),locked:false,note:""}});
    $("worldRoundStatus").textContent = "已恢复起始条件。改一项条件，再观察同一时刻。";
    saveWorkspace();
  });

  function applyProcedureOperation(targetWorld, roles, [kind, source, target, fraction = 1]) {
    if (kind === "wait") { engine.tick(targetWorld,source); return; }
    const from = roles[source];
    if (kind === "measure") {
      const text = engine.measure(from,target);
      (targetWorld.measurements ||= {})[from.id] = {text,time:targetWorld.elapsed};
      return label(from) + "　" + text;
    }
    if (kind === "toggle") { if (!from[target]) engine.toggle(from,target); return; }
    if (kind === "stop") { engine.stopGas(from); return; }
    const to = roles[target];
    if (kind === "bubble") { if (to.gasThrough === null) engine.bubble(from,to); return; }
    if (kind === "link") { engine.linkGas(from,to); return; }
    engine.pour(from,to,fraction,kind === "filter",kind === "dropper");
    targetWorld.transfer = {kind,source:from.id,target:to.id,at:targetWorld.elapsed};
  }

  function guideSteps() {
    if (task) return WORLD_STARTS[key].steps;
    if (!ruleGuide) return [];
    const ingredients = ruleGuide.substances.map(id=>LAB_CORE.byId(id).name).join("、");
    const tools = ruleGuide.instruments.map(id=>LAB_CORE.instName(id)).join("、");
    const action = LAB_CORE.ACTIONS.find(item=>item.id===ruleGuide.actions[0])?.name;
    return [
      {title:"核对试剂和器材",hint:ingredients+"。器材用 "+(tools || "台面上已选的容器")+"。",operations:[]},
      {title:"执行实验",hint:"选中盛放本组试剂的容器，选择「"+action+"」，然后执行实验。",operations:[]},
      {title:"记录观察",hint:"先说出变化发生在哪里，再把结果保存到对照记录。",operations:[]}
    ];
  }

  function guideRoles() {
    if (preparedCase?.key === key) {
      const roles = preparedCase.start.vessels.map(vessel=>engine.find(world,vessel.id));
      if (roles.every(Boolean)) return roles;
    }
    return matchRoles(world.vessels);
  }

  function markGuide(actual) {
    const operations = guideSteps()[guideIndex]?.operations;
    if (!operations?.length) return;
    const roles = guideRoles();
    if (actual[0] === "wait" && missingSetup(actual,roles)) return;
    const index = operations.findIndex(([kind,from,to],i) => {
      if (guideDone[i] === true || kind !== actual[0]) return false;
      if (kind === "wait") return operations.slice(0,i).every((_,j)=>guideDone[j] === true);
      if (roles[from] && roles[from].id !== actual[1]) return false;
      return typeof to === "number" ? !roles[to] || roles[to].id === actual[2] : !to || actual[2] === to;
    });
    if (index < 0) return;
    if (actual[0] === "wait") {
      const total = (guideDone[index] || 0) + actual[1];
      guideDone[index] = total >= operations[index][1] ? true : total;
    } else guideDone[index] = true;
    if (operations.every((_,i)=>guideDone[i] === true) && guideIndex + 1 < guideSteps().length) {
      guideIndex++;
      guideDone = [];
    }
  }

  function currentStep() {
    const steps = guideSteps();
    const step = steps[guideIndex];
    const pending = step?.operations.findIndex((_,i)=>guideDone[i] !== true);
    const operation = step?.operations[pending];
    return {step,operation,remaining:operation?.[0] === "wait" ? operation[1] - (guideDone[pending] || 0) : 0,
      done:Boolean(step?.operations.length && guideIndex === steps.length - 1 && pending === -1)};
  }

  const transferActions = {bubble:"通气",link:"接通集气瓶",filter:"过滤",pour:"倒入",dropper:"滴加"};
  const vesselActionText = {stirring:"搅拌",warm:"加热",powered:"接通电路",burning:"点燃虚拟蜡烛",shaded:"盖罩",
    protected:"加保护层",ph:"测酸碱性",scale:"称量",circuit:"测导电性",splint:"检验收集的气体"};
  const actionTools = {stirring:"rod",warm:"warmer",powered:"electrodes",shaded:"cover"};

  function neededRole(index,roles) {
    const entry = WORLD_STARTS[key]?.vessels[index];
    if (!entry) return null;
    const [type,contents] = entry;
    const candidates = world.vessels.filter(vessel=>!vessel.unsupported && vessel.type===type && !roles.includes(vessel));
    const candidate = candidates.find(vessel=>vessel===active()) || candidates[0];
    const materials = Object.keys(contents);
    if (!candidate || !materials.length) {
      return {kind:"containers",id:type,text:"请准备"+engine.containers[type]+"。",button:"取用"+engine.containers[type]};
    }
    const material = materials.find(id=>!amount(gas.has(id) ? candidate.gas : candidate.contents,id));
    return material ? {kind:"materials",id:material,vessel:candidate,quantity:contents[material],
      text:"给"+label(candidate)+"补充"+engine.name(material)+"。",button:"取用"+engine.name(material)} : null;
  }

  function missingSetup(operation, roles) {
    if (!task) return null;
    const electrolysisVessel = key === "electrolysis" ? roles[0] : null;
    if (electrolysisVessel && amount(electrolysisVessel.contents,"water") < 2 &&
      (guideIndex === 0 || operation?.[0] === "toggle" && operation[2] === "powered")) {
      return {kind:"materials",id:"water",vessel:electrolysisVessel,quantity:20,
        text:"先给"+label(electrolysisVessel)+"加入蒸馏水。",button:"取用蒸馏水"};
    }
    if (!operation || operation[0] === "wait") {
      const absent=roles.findIndex(role=>!role || role.unsupported);
      return absent<0 ? null : neededRole(absent,roles);
    }
    const [kind,source,target] = operation;
    const selected = roles[source];
    if (!selected || selected.unsupported) return neededRole(source,roles);
    if (typeof target === "number" && (!roles[target] || roles[target].unsupported)) return neededRole(target,roles);
    const tool = kind === "measure" ? target : kind === "toggle" ? actionTools[target]
      : (kind === "filter" || kind === "dropper") ? kind : null;
    return tool && !selected.tools.includes(tool) ? {kind:"tools",id:tool,vessel:selected,
      text:"给"+label(selected)+"装上"+engine.tools[tool]+"。",button:"取用"+engine.tools[tool]} : null;
  }

  function existingAction(operation,roles) {
    const [kind,source,target] = operation || [];
    const vessel = roles[source];
    const receiver = typeof target === "number" ? roles[target] : null;
    if (!vessel) return "";
    if (kind === "toggle" && vessel[target]) return "已"+vesselActionText[target];
    if (kind === "link" && receiver && vessel.outlet === receiver.id) return "导管已接通";
    if (kind === "bubble" && receiver?.gasThrough === vessel.id) return "已在通气";
    if (kind === "stop" && vessel.gasThrough === null) return "已停止通气";
    return "";
  }

  function openRequiredSupply(chosen) {
    if (chosen.vessel) scene.setActive(chosen.vessel.key);
    shelf = chosen.kind;
    material = shelf === "materials" ? chosen.id : "";
    if (material) $("worldQuantity").value = chosen.quantity || quantities[material] || 1;
    renderShelf();
    shelfPanel.open = true;
    shelfPanel.scrollIntoView({block:"start",behavior:"instant"});
    const control = material ? $("worldQuantity") : shelfPanel.querySelector('[data-item="'+chosen.id+'"]');
    (control || shelfPanel.querySelector("summary")).focus({preventScroll:true});
  }

  function configureBenchAction(reveal = false) {
    const {operation} = currentStep();
    const [kind,source,target,fraction] = operation || [];
    const roles = guideRoles();
    if (!roles[source] || roles[source].unsupported || (typeof target === "number" && !roles[target])) return null;
    if (kind !== "wait" && lab.state.activeContainer !== roles[source].key) scene.setActive(roles[source].key);
    if (reveal) controlsPanel.open = true;
    renderControls();
    if (Object.hasOwn(transferActions,kind)) {
      $("worldTransfer").open = true;
      $("worldDestination").value = String(roles[target].id);
      $("worldFraction").value = String(fraction || 1).replace(/^0\./,".");
      return controlsPanel.querySelector('[data-transfer="'+kind+'"]');
    }
    if (kind === "stop") return controlsPanel.querySelector("[data-stop-gas]");
    const attribute = kind === "toggle" ? "operation" : "measure";
    return controlsPanel.querySelector('[data-'+attribute+'="'+target+'"]');
  }

  function neededSetup() {
    const items = WORLD_STARTS[key]?.vessels || [];
    return items.map(([type,contents,tools]) => {
      const materials = Object.keys(contents).map(engine.name);
      return [engine.containers[type],materials.length ? materials.join("、") : "留空接收",...tools.map(id=>engine.tools[id])]
        .filter(Boolean).join(" · ");
    }).join("　｜　");
  }

  function useBenchAction() {
    /* 演示中点「做这一步」= 我要自己来：结束演示，把台面交还，再按他点的走。 */
    if (document.documentElement.dataset.demoActive) scene.stopDemo();
    const {step,operation,remaining,done} = currentStep();
    if (done) {
      liveResult.scrollIntoView({block:"start",behavior:"instant"});
      liveResult.setAttribute("tabindex","-1");
      liveResult.focus({preventScroll:true});
      return;
    }
    const roles = guideRoles();
    const missing = missingSetup(operation,roles);
    if (missing) {
      lastIssue = missing.text;
      openRequiredSupply(missing);
      renderBenchFeedback();
      return;
    }
    if (remaining) { advanceObservation(remaining); return; }
    if (operation) {
      const completed = existingAction(operation,roles);
      if (completed) {
        const [kind,source,target] = operation;
        lastIssue = "";
        markGuide([kind,roles[source].id,typeof target === "number" ? roles[target].id : target]);
        status(completed+"。");
        reportObservation(completed);
        return;
      }
      const control = configureBenchAction();
      if (control && !control.disabled) control.click();
      else {
        lastIssue = "当前容器缺少执行这一步所需的器材或连接。";
        renderBenchFeedback();
      }
      return;
    }
    if (step && !step.operations.length && guideIndex + 1 < guideSteps().length) {
      guideIndex++;
      guideDone = [];
      renderStudy();
      saveWorkspace();
      return;
    }
    advanceObservation(1);
  }

  /* 快速栏「执行实验」对过程模型条目走这里：点一次 = 把当前这一步做完。
     有的步骤是「装置就位」这类没有操作的核对步，`useBenchAction` 只会把
     步骤往后挪一格，台面上什么都不变——学生会以为按钮没反应。所以最多补点
     三次，直到页面真的多出一条观察、或者反馈栏说清楚还缺什么为止。 */
  function runBenchStep() {
    const feedback = $("worldBenchFeedback");
    const view = () => (liveResult.textContent || "") + "|" + $("worldTime").textContent;
    const before = view();
    useBenchAction();
    for (let i = 0; i < 3; i++) {
      if (!feedback.hidden) break;
      if (view() !== before) break;
      useBenchAction();
    }
  }

  /* 「执行实验」在过程模型条目上判不出结论时（规则库里没有这条组合、导气对照
     也配不成一对），退回按过程模型推进一步。为什么不在点击前就改道：co2 那种
     「分装气瓶 + 石灰水」本来就会被 run() 判成「过程判定」，提前改道会把这条
     结论弄丢。所以只在结果确实是「无法推演」时补一步。 */
  /* 台面自己的布局读数：灯与各盛装容器的世界坐标，外加三件「关系件」——
     铁架台、石棉网、导管各自的实时矩形。
     判定要问「夹住没有 / 垫上没有 / 接上没有」，就不该让判定自己翻 DOM：
     这里量一次，交给器材表算，位置判据只活在一处。
     贴图没摆上台面时（`.tool` 没有 show）不量：否则隐藏的架子也会被当成
     「正好夹着容器」，把那句提示永远压成「已到位」。 */
  function benchLayout() {
    const world = $("sceneWorld"), lamp = $("lamp");
    if (!world) return null;
    const wr = world.getBoundingClientRect();
    if (!wr.width || !wr.height) return null;
    const rect = el => {
      const r = el.getBoundingClientRect();
      return {x: r.left - wr.left, y: r.top - wr.top, w: r.width, h: r.height};
    };
    const placed = sel => {
      const el = world.querySelector(sel);
      if (!el || !el.classList.contains("show")) return null;
      const r = el.getBoundingClientRect();
      return r.width && r.height ? rect(el) : null;
    };
    const vessels = [...world.querySelectorAll("#holders .holder")]
      .map(h => h.querySelector(".hbox") || h)
      .filter(el => el.getBoundingClientRect().width > 0)
      .map(rect);
    let hose = null;
    try { hose = scene && scene.hoseGeometry ? scene.hoseGeometry() : null; }
    catch (e) { hose = null; }
    return {
      lamp: lamp && !lamp.hidden ? rect(lamp) : null, vessels,
      stand: placed('.tool[data-tool="iron_stand"]'),
      gauze: placed('.tool[data-tool="wire_gauze"]'),
      hose
    };
  }

  /* 加热但灯够不着容器：不给结论。
     位置以前只影响画面——学生把试管拖到台面角落，照样拿到「加热失水」，
     看着像模型不认识台面。这条在 run() 之前拦，免得先渲染出结论再改口。 */
  function heatingBlocked() {
    const st = lab && lab.state;
    if (!st || st.action !== "heat") return false;
    const layout = benchLayout();
    if (!layout || !layout.lamp || !layout.vessels.length) return false;
    const route = window.ApparatusRoles && window.ApparatusRoles.route(st, layout);
    if (!route || route.heatPlaced !== false) return false;
    $("runState").textContent = "未加热 · 酒精灯不在容器下方";
    const body = element("div", undefined, "result-body");
    body.append(element("h3", "加热源不在容器下方"),
      element("p", "台面上有酒精灯，但它没对着任何一只盛装容器：这一次没有发生加热，所以不给结论。"),
      element("p", "把盛装容器拖回酒精灯上方（灯口朝上、贴着容器底），再点「执行实验」。"));
    const card = $("result");
    card.replaceChildren(element("span", "未加热", "badge fallback"), body);
    card.hidden = false;
    return true;
  }

  function benchAfterRun() {
    if (!key) return false;
    if (!/无法推演/.test($("runState").textContent || "")) return false;
    /* 台面本来就是「气瓶 + 接收液」装置、只是缺了一边时，run() 已经把缺的是
       哪一边写在卡片上了（还差接收液 / 还差气源）。这时再推一步世界模型，只会
       用「缺器材」盖掉那句更准的话。 */
    if (gasPreview(3)) return false;
    const before = observation;
    runBenchStep();
    /* run() 已经把「已执行 · 无法推演」写进状态行了。这一步推出了新观察就按
       观察标题改写，缺器材就照反馈栏说，别让状态行停在「无法推演」。 */
    const feedback = $("worldBenchFeedback");
    const progressed = Boolean(observation) && observation !== before;
    if (progressed) {
      $("runState").textContent = "已执行 · " + observation.title;
      return true;
    }
    if (!feedback.hidden) {
      $("runState").textContent = "已执行 · 这一步还缺器材，按提示补齐";
      /* 结果卡还挂着 run() 写的「无法推演 · 本地规则未收录这个组合」，和状态行
         「缺器材」互相打脸，还把学生推去开在线模型。这一步真正卡住的是器材，
         卡片就照实写缺什么（反馈栏那句），并给出补器材的入口。 */
      const badge = element("span", "待补齐", "badge fallback");
      const body = element("div", undefined, "result-body");
      body.append(element("h3", "这一步还缺器材"), element("p", feedback.textContent));
      body.append(element("p", "需要整条实验的容器和试剂：打开「实验目录」，找到本活动，点「载入到台面」。"));
      const card = $("result");
      card.replaceChildren(badge, body);
      card.hidden = false;
      return true;
    }
    $("runState").textContent = "已执行 · 这一步已经做完，没有新变化";
    return true;
  }

  function renderBenchFeedback() {
    const panel = $("worldBenchFeedback");
    panel.hidden = !lastIssue || Boolean(demo.world);
    panel.textContent = lastIssue;
    $("worldStaleResult").hidden = observing || !ruleDirty;
    renderHelp();
  }

  function renderBenchEvidence() {
    const panel = $("worldBenchEvidence");
    const sample = demo.world || world;
    const rows = observing || (task && observation) ? readRows(sample).filter(row =>
      !["无明显变化","液体清澈","瓶内有气体"].includes(row.appearance) || observation?.title.includes("推进")) : [];
    const cue = demo.world ? "演示现象" : observing ? "台面观察" : "上次过程观察";
    const stable = !observing && observation ? observation.rows : rows;
    panel.hidden = !stable.length;
    panel.replaceChildren(...(stable.length ? [element("strong",cue+"　"+engine.fmt(sample.elapsed)),
      ...stable.map(row=>element("span",row.label+"　"+row.appearance))] : []));
  }

  function renderHelp() {
    const {step} = currentStep();
    const selected = active();
    const local = selected ? label(selected)+"目前显示"+engine.describe(selected)+"。" : "";
    const last = recent.at(-1);
    $("worldHelpLocal").textContent = [
      lastIssue ? "刚才没有完成操作。"+lastIssue : "",
      selected?.unsupported ? "当前容器含有计时模型未覆盖的材料。可用自由操作检查这一组。" : local,
      !lastIssue && last ? "最近操作为"+last+"。" : "",
      step?.hint || (selected ? "先核对试剂是否在同一只容器，再选择要做的操作。" : "先在取用架选择器材和试剂，再选中操作对象。")
    ].filter(Boolean).join(" ");
  }

  function renderStudy() {
    const plan = $("worldExplorationPlan");
    plan.hidden = !explorationPlan;
    $("worldExplorationTitle").textContent = explorationPlan?.title || "";
    $("worldExplorationObservation").textContent = explorationPlan?.observe || "";
    $("worldExplorationChange").textContent = explorationPlan?.change || "";
    const groups = $("worldExplorationGroups");
    const groupKeys = explorationPlan?.keys?.filter(key=>scene.containerKeys().includes(key)) || [];
    if (groups.dataset.keys !== groupKeys.join("|")) {
      groups.dataset.keys = groupKeys.join("|");
      groups.replaceChildren(...(groupKeys.length > 1 ? groupKeys.map((key,index)=>{
        const entry = button("第 " + (index+1) + " 组",()=>scene.setActive(key),"btn");
        entry.dataset.exploreVessel = key;
        return entry;
      }) : []));
    }
    for (const entry of groups.children) entry.setAttribute("aria-pressed",String(entry.dataset.exploreVessel===lab.state.activeContainer));
    const steps = guideSteps();
    const {step,operation,remaining,done} = currentStep();
    const nav = $("worldSteps");
    const navKey = [key,ruleGuide?.id,guideIndex].join("/");
    if (nav.dataset.stepKey !== navKey) {
      nav.dataset.stepKey = navKey;
      nav.replaceChildren(...steps.map(({title},index) => {
        const entry = button((index+1)+". "+title, () => {
          guideIndex = index;
          guideDone = [];
          renderStudy();
          nav.children[index]?.focus();
          saveWorkspace();
        });
        if (index === guideIndex) entry.setAttribute("aria-current","step");
        return entry;
      }));
    }
    $("worldStepHint").textContent = step?.hint || "";
    for (const item of document.querySelectorAll("[data-guide-target]")) delete item.dataset.guideTarget;
    const [kind,src,dst] = operation || [];
    const roles = guideRoles();
    const missing = done ? null : missingSetup(operation,roles);
    const ready = !missing;
    const pair = [roles[src], typeof dst === "number" ? roles[dst] : null].filter(Boolean).map(label).join(" → ");
    if (task && !demo.world && typeof dst === "number") {
      const target = roles[dst] && scene.fxTargets(roles[dst].key)?.vessel;
      if (target && roles[src]?.key === lab.state.activeContainer) target.dataset.guideTarget = "receiver";
    }
    benchStep.hidden = !task;
    $("worldBenchStepTitle").textContent = !ready ? "准备本题装置" : step?.title || "台面观察";
    $("worldBenchStepDetail").textContent = !ready ? missing.text+" "+neededSetup() : pair || step?.hint || "";
    const completed=existingAction(operation,roles);
    /* 按钮就是「把当前这一步做完」：等待类步骤括号里标出还差多少时间，
       不再出现「推进 N」——台面上已经没有可以单独拨的时间了。 */
    benchAction.textContent = !ready ? missing.button
      : remaining ? "完成这一步（" + remaining + "）"
      : done ? "查看本次观察"
      : completed ? completed+"，继续"
      : kind === "stop" ? "停止通气"
      : operation ? transferActions[kind] || vesselActionText[dst]
      : step && !step.operations.length && guideIndex + 1 < steps.length ? "核对后继续" : "完成这一步";
    $("worldLocateStep").textContent = ruleGuide ? "查看自由操作" : !ready ? "查看所需器材" : "到台面操作";
    renderBenchFeedback();
    renderBenchEvidence();
    renderRounds();
  }

  $("worldLocateStep").addEventListener("click",() => {
    const {operation} = currentStep();
    if (operation && operation[0] !== "wait") configureBenchAction(true);
    if (ruleGuide) {
      const picker = $("benchActions");
      picker.open = true;
      picker.scrollIntoView({block:"center",behavior:"instant"});
      (picker.querySelector(".act.go") || standardRun).focus({preventScroll:true});
    } else {
      benchStep.scrollIntoView({block:"start",behavior:"instant"});
      benchAction.focus({preventScroll:true});
    }
  });
  benchAction.addEventListener("click",useBenchAction);
  $("worldGuideDemo").addEventListener("click",lab.runRuleDemonstration);
  $("savedRounds").addEventListener("toggle",() => {
    if ($("savedRounds").open) renderSavedRounds();
  });
  $("worldCompareLink").addEventListener("click",() => {
    notesPanel.hidden = false;
    $("worldCompare").open = true;
  });
  function explorationContext() {
    pullNative();
    const selected = active();
    const native = lab.taskBench.selectedVessel();
    const ruleResult = !ruleDirty && ruleRows.find(row=>row.key===native.key)?.appearance;
    return {
      experiment: task?.title || ruleGuide?.title || explorationPlan?.title || "自由实验",
      database: PHENOMENA_DB_VERSION,
      clock: engine.fmt(world.elapsed),
      step: currentStep().step?.title,
      vessel: scene.containerInst(native.key) ? {
        name:scene.containerLabel(native.key),
        contents:selected && !selected.unsupported ? formatContents(selected.contents) : native.substances.map(id=>LAB_CORE.byId(id)?.name||id).join("、"),
        observation:observing && selected && !selected.unsupported ? engine.describe(selected) : ruleResult || lab.inferenceFor(native.key)
      } : undefined,
      operations:recent.slice(-5)
    };
  }
  $("worldHelpForm").addEventListener("submit",async event => {
    event.preventDefault();
    const question = $("worldHelpQuestion").value.trim();
    if (!question) return;
    const response = $("worldHelpReply");
    const submit = event.submitter || event.currentTarget.querySelector("button");
    response.hidden = false;
    response.textContent = "正在询问。可以继续查看本地操作提示。";
    submit.disabled = true;
    try {
      response.textContent = "在线参考　" + await lab.askAboutBench(question,explorationContext());
    } catch (error) {
      response.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  [shelfPanel,controlsPanel].forEach(panel => panel.addEventListener("toggle",() => {
    if (!panel.open) return;
    joined = true;
    syncFromBench();
    if (panel === controlsPanel) { notesPanel.hidden = false; renderNotes(); }
  }));
  shelfPanel.querySelectorAll("[data-shelf]").forEach(tab=>tab.addEventListener("click",() => {
    shelf = tab.dataset.shelf;
    renderShelf();
  }));
  $("worldAdd").addEventListener("click",() => attempt(() => {
    change(() => {
      const vessel = useContainer();
      engine.add(vessel,material,Number($("worldQuantity").value));
      if (material === "water") vessel.explicitWater = true;
    },false);
    status("已将" + engine.name(material) + "加入" + label(active()) + "。");
  }));
  /* 时间按钮与「上一帧」「连续运行」在非慢放时整条不显示（见 world.css），
     点击由 demo-timeline 在捕获阶段接手——它就是慢放的播放器，这里不再
     绑第二套监听：两处都接，一次点击会走两遍。 */
  controlsPanel.querySelectorAll("[data-transfer]").forEach(entry=>entry.addEventListener("click",() => attempt(() => {
    const kind = entry.dataset.transfer;
    const start = useContainer();
    const receiver = engine.find(world, Number($("worldDestination").value));
    if (!receiver) throw Error("请选择接收容器。");
    change(() => {
      const source = useContainer();
      const target = engine.find(world, receiver.id);
      if (!target) throw Error("请选择接收容器。");
      useContainer(target);
      if (kind === "link") engine.linkGas(source,target);
      else if (kind === "bubble") engine.bubble(source,target);
      else {
        engine.pour(source,target,Number($("worldFraction").value),kind === "filter",kind === "dropper");
        world.transfer = {kind,source:source.id,target:target.id,at:world.elapsed};
      }
    });
    status(kind === "bubble" || kind === "link" ? "通路已连接。推进时间观察气体流动。" : "转移到同一台面的接收容器。");
    markGuide([kind,start.id,receiver.id]);
    reportObservation(entry.textContent, label(start) + " → " + label(receiver));
  }, message => {
    const receiver = engine.find(world,Number($("worldDestination").value));
    const [kind,,targetIndex] = currentStep().operation || [];
    const expected = typeof targetIndex === "number" ? guideRoles()[targetIndex] : null;
    const selected = receiver ? "选中的接收容器是"+label(receiver)+"。" : "";
    const help = expected && receiver?.id !== expected.id
      ? "请把接收容器改为"+label(expected)+"。"
      : kind === "bubble" ? "接收容器里要有能检验的液体（澄清石灰水、紫色石蕊试液或水），再接通导管。" : "";
    return selected + message + help;
  })));
  $("worldRecord").addEventListener("click",() => attempt(() => {
    if (demo.world) scene.stopDemo();
    const vessel = useContainer();
    const sample = measurements[vessel.id];
    const reading = sample?.time === world.elapsed ? " · " + sample.text : "";
    notes.events.push("时钟 " + engine.fmt(world.elapsed) + " · " + label(vessel) + " · " + engine.describe(vessel) + reading);
    if (notes.events.length > 24) notes.events.shift();
    notesPanel.hidden = false;
    save(); renderNotes();
    status("已记下当前容器的现象。");
  }));
  $("worldNote").addEventListener("input",event=>{notes.note=event.target.value; save();});
  $("worldExplain").addEventListener("submit",event=>{
    event.preventDefault();
    if (!notes.note.trim()) { status("先写一句自己的解释。"); return; }
    notes.submitted = true;
    save(); renderNotes();
  });
  $("worldUndo").addEventListener("click",()=>restore("undo","redo"));
  $("worldRedo").addEventListener("click",()=>restore("redo","undo"));
  $("worldDismissExploration").addEventListener("click",()=>{
    explorationPlan = undefined;
    renderStudy();
    saveWorkspace();
    $("labExplore").focus({preventScroll:true});
  });
  $("btnClear").addEventListener("click",() => {
    scene.stopDemo();
    world = engine.createWorld();
    world = engine.createWorld();
    measurements = {};
    observation = null;
    preparedCase = null;
    explorationPlan = undefined;
    roundStart = undefined;
    recent = [];
    ruleRows = [];
    ruleDirty = false;
    lastIssue = "";
    guideIndex = 0;
    guideDone = [];
    updatingBench = false;
    refreshControls();
    renderObservation();
    saveWorkspace();
  });

  function beforeClear() {
    if (lastBench) remember(snapshot(lastBench));
    updatingBench = true;
  }

  function createCaseWorld(setup) {
    const draft = engine.createWorld();
    for (const [type,contents,tools=[]] of setup.vessels) {
      const vessel = engine.find(draft,engine.vessel(draft,type));
      vessel.mirrored = [];
      for (const [id,quantity] of Object.entries(contents)) engine.add(vessel,id,quantity);
      vessel.explicitWater = Object.hasOwn(contents,"water");
      for (const tool of tools) engine.attach(vessel,tool);
    }
    return draft;
  }

  function locationFor(next,index,count) {
    return presetPositions[next]?.[index] || [(index+1)*100/(count+1),67];
  }

  function prepare(next) {
    scene.stopDemo();
    const setup = WORLD_STARTS[next];
    const count = scene.containerKeys().filter(key => scene.containerInst(key)).length;
    if (count + setup.vessels.length > 6) {
      return { error: "本实验需要 " + setup.vessels.length + " 只容器。台面已放 " + count + " 只，请先移出一部分容器。" };
    }

    const draft = createCaseWorld(setup);

    pullNative();
    remember(snapshot());
    measurements = {};
    if (!count) scene.resetPan();
    updatingBench = true;
    try {
      draft.vessels.forEach((vessel, index) => {
        const slot = locationFor(next,index,draft.vessels.length);
        /* 槽位本来就是可见区百分比，与存档同口径；换算只发生在写 style 时 */
        const [x, y] = count ? [] : slot;
        vessel.key = scene.addHolder(nativeTypes[vessel.type], x, y);
        vessel.id = world.nextId++;
        world.vessels.push(vessel);
      });
    } finally { updatingBench = false; }
    preparedCase = {key:next,start:structuredClone(draft)};
    roundStart = undefined;
    publish();
    scene.setActive(draft.vessels[0].key);
    return { message: "已载入 " + draft.vessels.length + " 只容器和本题试剂。" + setup.next };
  }

  function prepareRule(id) {
    scene.stopDemo();
    const rule = LAB_CORE.RULES.find(entry=>entry.id===id);
    /* 布景里的对象（燃着的蜡烛、铁丝、酯层、接收瓶）只影响显示，判定仍按规则库 */
    if (rule && lab.applyRuleScene) lab.applyRuleScene(rule,false);
    const setup = lab.ruleSetup(id);
    const count = scene.containerKeys().filter(key=>scene.containerInst(key)).length;
    if (setup.vessels[0].vessel && count >= 6) return {error:"台面已有 6 只容器。请先移出一只，再加入示例器材。"};
    const keys = addNativeSetup(setup);
    if (setup.receiver >= 0 && keys && keys[setup.receiver]) lab.setRuleReceiver?.(keys[setup.receiver]);
    else lab.setRuleReceiver?.("");
    return {message:"已加入本实验需要的试剂和器材，可以调整配料或操作后再执行。"};
  }

  function addNativeSetup(setup) {
    scene.stopDemo();
    pullNative();
    const before = snapshot();
    updatingBench = true;
    try {
      const keys = lab.applyExplorationSetup(setup);
      pullNative();
      measurements = {};
      observation = null;
      roundStart = undefined;
      if (ruleRows.length) ruleDirty = true;
      remember(before);
      return keys;
    } catch (error) {
      applyWorkspace(before);
      throw error;
    } finally { updatingBench = false; }
  }

  function prepareExploration({setup,title,change,observe}) {
    const count = scene.containerKeys().filter(key => scene.containerInst(key)).length;
    if (count + setup.vessels.length > 6) throw Error("这份方案还需要 " + setup.vessels.length + " 只容器。请先移出一些器材腾出位置。");
    const keys = addNativeSetup(setup);
    leave();
    window.chemBenchTasks.switchTo("");
    explorationPlan = {title,change,observe,keys};
    $("worldExplorationPlan").querySelector("details").open = false;
    setRunMode(false);
    publish();
    renderStudy();
    $("runState").textContent = "已放好新器材和试剂。执行前可以继续修改台面。";
  }

  function show(next, newPreset) {
    if (!Object.hasOwn(WORLD_CASES,next)) return;
    scene.stopDemo();
    key = next;
    explorationPlan = undefined;
    if (newPreset === false || preparedCase?.key !== next) preparedCase = undefined;
    ruleGuide = undefined;
    task = WORLD_CASES[next];
    guideIndex = 0;
    guideDone = [];
    lastIssue = "";
    notes = profiles[next] ||= blankNotes();
    $("worldTitlePanel").hidden = false;
    $("worldTitle").textContent = task.title;
    $("worldLessonDetails").open = false;
    $("worldExampleFeedback").hidden = true;
    $("worldPrompt").textContent = task.prompt;
    $("worldHint").open = $("worldAnswer").open = false;
    $("worldHintText").textContent = task.hint;
    $("worldAnswerText").textContent = task.reference;
    const previous = priorRecords[next];
    $("worldArchived").hidden = !previous?.trials?.length && !previous?.notes;
    $("worldArchivedText").textContent = [
      ...(previous?.trials || []).map(row => row.label + " · " + (row.observation || "")),
      previous?.notes
    ].filter(Boolean).join("\n");
    shelf = "materials";
    material = "";
    notesPanel.hidden = false;
    joined = true;
    if (newPreset === true) {
      observation = null;
      setRunMode(true);
    }
    renderShelf(); renderNotes(); syncFromBench();
    renderStudy();
    if (!updatingBench) saveWorkspace();
    status("本题使用当前台面，可继续选原试剂和仪器。");
  }

  function leave() {
    if (document.documentElement.dataset.demoActive) scene.stopDemo();
    if (!key && !ruleGuide) return;
    key = "";
    task = null;
    preparedCase = undefined;
    ruleGuide = undefined;
    lastIssue = "";
    guideIndex = 0;
    guideDone = [];
    roundStart = undefined;
    notes = profiles.free ||= blankNotes();
    $("worldTitlePanel").hidden = true;
    $("worldArchived").hidden = true;
    renderShelf(); renderNotes();
    renderStudy();
    status("已收起题目提示，可在当前台面继续操作。");
    if (!updatingBench) saveWorkspace();
  }

  function showRule(id, newPreset) {
    const rule = LAB_CORE.RULES.find(entry=>entry.id===id);
    if (!rule) return;
    scene.stopDemo();
    key = "";
    explorationPlan = undefined;
    task = null;
    preparedCase = undefined;
    ruleGuide = rule;
    guideIndex = 0;
    guideDone = [];
    lastIssue = "";
    roundStart = undefined;
    notes = profiles["rule:"+id] ||= blankNotes();
    notesPanel.hidden = false;
    $("worldTitlePanel").hidden = false;
    $("worldTitle").textContent = rule.title;
    $("worldLessonDetails").open = false;
    $("worldExampleFeedback").hidden = true;
    $("worldPrompt").textContent = "在当前台面核对条件，执行后记录现象。";
    $("worldHint").open = $("worldAnswer").open = false;
    $("worldHintText").textContent = guideSteps()[0].hint;
    $("worldAnswerText").textContent = rule.text;
    $("worldArchived").hidden = true;
    if (newPreset) {
      setRunMode(false);
      publish();
    }
    renderNotes(); renderStudy();
    if (!updatingBench) saveWorkspace();
  }

  function recordRules(results) {
    ruleDirty = false;
    lastIssue = "";
    ruleRows = results.map(({scope,res}) => ({
      key:scope.key,
      ruleId:res.rule?.id,
      label:scope.label,
      appearance:res.rule ? res.rule.tags.map(tag=>LAB_CORE.PHENOMENA[tag]?.label || tag).join("、")
        + (res.slowed ? "（条件不足，反应变慢）" : "") : "",
      evidence:res.rule?.text || ""
    })).filter(row=>row.appearance);
    if (ruleRows.length) {
      beginRoundOperation();
      if (ruleRows.some(row=>row.ruleId===ruleGuide?.id)) guideIndex = 2;
      rememberObservation("执行了台面的规则实验");
    }
    renderStudy();
    if (!updatingBench) saveWorkspace();
  }

  /* 导气对照：台面把「几种气体」和「几份待检液体」分开摆时，单容器规则
     永远凑不成一条（CO₂ 在瓶里、石灰水在管里），「执行实验」只能报未收录。
     这类装置本来就是跨容器过程：在世界模型的副本上按同一段时间真通一次气，
     按每只接收容器给出结论。真实世界不动，画面由调用方按返回的 pairs 去画。
     接收液只判三种：澄清石灰水（浑浊）、紫色石蕊（变红）、水（只能靠 pH）。
     配不成对时不编造结论，但要说清缺的是哪一边——「无法推演」帮不了用户。 */
  function gasPreview(seconds = 3) {
    if (!joined) return { pairs:[], seconds, reason:"no-world" };
    if (world.manualTubes) return null;
    const usable = world.vessels.filter(vessel => !vessel.unsupported);
    if (!usable.length) return null;
    const sources = usable.filter(vessel => vessel.type === "jar"
      && Object.entries(vessel.gas).some(([id, qty]) => id !== "hydrogen" && qty > 0));
    /* 水是最常见的溶剂，不能因为台上有杯水就弹导气提示：
       只有同时存在气源时，水才算「接收液」。石灰水与石蕊本身就是检验液。 */
    const receivers = usable.filter(vessel => {
      const kind = engine.receiverOf(vessel);
      return kind && (kind !== "water" || sources.length);
    });
    const sourceSummary = () => sources.map(vessel => {
      const gas = Object.entries(vessel.gas).filter(([id, qty]) => id !== "hydrogen" && qty > 0)
        .sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      return { key:vessel.key, label:label(vessel), gas, gasName:engine.name(gas) };
    });
    const receiverSummary = () => receivers.map(vessel => ({
      key:vessel.key, label:label(vessel), kind:engine.receiverOf(vessel)
    }));
    if (!receivers.length && !sources.length) return null;
    if (!receivers.length) {
      /* 瓶里只有氧气 / 氮气时，这里根本不是「通气检验」装置：
         硫在氧气里燃烧、铁丝在氧气里燃烧都用了集气瓶，它们不需要接收液。
         以前一律报「还差接收液」，把燃烧判成了导气实验。 */
      const CHECKABLE = new Set(["co2", "so2", "hcl", "nh3", "no2"]);
      const checkable = sources.some(vessel => Object.entries(vessel.gas)
        .some(([id, qty]) => CHECKABLE.has(id) && qty > 0));
      if (!checkable) return null;
      return { pairs:[], seconds, reason:"no-receiver", sources:sourceSummary() };
    }
    if (!sources.length) {
      return { pairs:[], seconds, reason:"no-source", receivers:receiverSummary() };
    }
    const leftOf = vessel => {
      const element = scene.fxTargets(vessel.key)?.vessel;
      return element ? element.getBoundingClientRect().left : 0;
    };
    const byLeft = (a, b) => leftOf(a) - leftOf(b);
    const orderedSources = sources.slice().sort(byLeft);
    const orderedReceivers = receivers.slice().sort(byLeft);
    const pairs = [];
    orderedReceivers.forEach((receiver, index) => {
      const source = orderedSources[index % orderedSources.length];
      /* 每组一份独立副本：两组同时通气时，气源和接收容器互不争用 */
      const copy = structuredClone(world);
      const target = copy.vessels.find(vessel => vessel.id === receiver.id);
      const tank = copy.vessels.find(vessel => vessel.id === source.id);
      if (!target || !tank) return;
      const gasId = Object.entries(tank.gas).filter(([id, qty]) => id !== "hydrogen" && qty > 0)
        .sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      const before = amount(target.contents, "precipitate");
      const bubblesBefore = target.bubbles;
      const carbonicBefore = target.carbonic || 0;
      target.gasThrough = tank.id;
      engine.tick(copy, seconds);
      target.gasThrough = null;
      pairs.push({
        srcKey: source.key, srcLabel: label(source), srcGas: gasId, srcGasName: engine.name(gasId),
        dstKey: receiver.key, dstLabel: label(receiver), receiver: engine.receiverOf(receiver),
        bubbles: target.bubbles > bubblesBefore,
        precipitate: Math.max(0, amount(target.contents, "precipitate") - before),
        carbonic: Math.max(0, (target.carbonic || 0) - carbonicBefore),
        litmusRed: engine.litmusRed(target),
        carbonicLeft: target.carbonic || 0,
        limewaterLeft: amount(target.contents, "limewater")
      });
    });
    return pairs.length ? { pairs, seconds } : { pairs:[], seconds, reason:"no-pair",
      sources:sourceSummary(), receivers:receiverSummary() };
  }

  const escapeHtml = text => String(text ?? "").replace(/[&<>"]/g,
    ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[ch]));
  const RECEIVER_NAME = { limewater:"澄清石灰水", litmus:"紫色石蕊试液", water:"水" };
  function pairLine(pair) {
    const bubbles = pair.bubbles ? "通气时有气泡" : "通气时未见明显气泡";
    if (pair.receiver === "limewater") {
      return bubbles + "；石灰水" + (pair.precipitate > .02
        ? "由澄清变浑浊，生成白色沉淀。" : "保持澄清，没有生成沉淀。");
    }
    if (pair.receiver === "litmus") {
      return bubbles + "；紫色石蕊" + (pair.litmusRed
        ? "变红（二氧化碳溶于水生成碳酸）。" : "仍为紫色。");
    }
    if (pair.receiver === "water") {
      return bubbles + (pair.carbonic > .02
        ? "；液体没有可见变化，但二氧化碳已溶入水中（显弱酸性，可用酸碱检测读出）。"
        : "；液体没有可见变化。");
    }
    return bubbles + "；液体没有可见变化。";
  }
  /* 结果卡由世界层自己拼：它比页面更清楚每种接收液该看什么。
     只返回卡片正文，徽章与保存按钮仍由页面统一决定。 */
  function gasCard(res) {
    const pairs = Array.isArray(res?.pairs) ? res.pairs : [];
    const seconds = Number.isFinite(res?.seconds) ? res.seconds : 3;
    if (!pairs.length) {
      const sources = Array.isArray(res?.sources) ? res.sources : [];
      const receivers = Array.isArray(res?.receivers) ? res.receivers : [];
      const sourceText = sources.map(s => `${s.label}：${s.gasName || "气体"}`).join("；");
      const receiverText = receivers.map(r => `${r.label}：${RECEIVER_NAME[r.kind] || "液体"}`).join("；");
      if (res?.reason === "no-world") {
        return '<div class="result-body"><h3>导气对照：台面还没接上过程模型</h3>'
          + '<p>这只台面当前只做了显示，容器里的物质没有同步到过程模型，所以判定不了气体通进液体后去了哪里。</p>'
          + '<div class="field"><span class="lab">下一步</span>从「支持哪些实验」里重新把这套装置载入到台面，再点「执行实验」。</div></div>';
      }
      if (res?.reason === "no-receiver") {
        return '<div class="result-body"><h3>导气对照：还差接收液</h3>'
          + `<p>台面上有 ${sources.length} 只装气体的集气瓶，但没有能接受气体的液体，现在给不出对照结论。</p>`
          + (sourceText ? `<div class="field"><span class="lab">台面上的气体</span>${escapeHtml(sourceText)}</div>` : "")
          + '<div class="field hintbox"><span class="lab">下一步</span>放一支试管，加入澄清石灰水（也可以用紫色石蕊试液或水），再点「执行实验」。</div>'
          + '<div class="field"><span class="lab">为什么不能直接判</span>气体在瓶里、检验液在另一只容器里，单容器规则凑不出「通入」这一步；有接收液才能在世界模型里真通一次。</div></div>';
      }
      if (res?.reason === "no-source") {
        return '<div class="result-body"><h3>导气对照：还差气源</h3>'
          + `<p>台面上有 ${receivers.length} 份接收液，但没有装气体的集气瓶，所以没有可以通进去的气体。</p>`
          + (receiverText ? `<div class="field"><span class="lab">台面上的接收液</span>${escapeHtml(receiverText)}</div>` : "")
          + '<div class="field hintbox"><span class="lab">下一步</span>先用发生装置制取气体并把气体收集到集气瓶，再用导管通入接收液；也可以在集气瓶里直接加入气体样品。</div></div>';
      }
      return '<div class="result-body"><h3>导气对照：没有配成一组</h3>'
        + '<p>台面上有气体也有液体，但两边没有配成可以比较的一组。</p>'
        + (sourceText ? `<div class="field"><span class="lab">气源</span>${escapeHtml(sourceText)}</div>` : "")
        + (receiverText ? `<div class="field"><span class="lab">接收液</span>${escapeHtml(receiverText)}</div>` : "")
        + '<div class="field hintbox"><span class="lab">下一步</span>确认接收容器里确实装着澄清石灰水、石蕊试液或水，再点「执行实验」。</div></div>';
    }
    const kinds = new Set(pairs.map(pair => pair.receiver));
    const titles = [...kinds].map(kind => RECEIVER_NAME[kind] || "液体");
    const co2 = pairs.filter(pair => pair.srcGas === "co2");
    const others = [...new Set(pairs.filter(pair => pair.srcGas !== "co2")
      .map(pair => pair.srcGasName || pair.srcGas).filter(Boolean))];
    const basis = [];
    if (co2.some(pair => pair.receiver === "limewater")) {
      basis.push("CO₂ + Ca(OH)₂ → CaCO₃↓ + H₂O（生成难溶碳酸钙，所以变浑浊）");
    }
    if (co2.some(pair => pair.receiver === "litmus" || pair.receiver === "water")) {
      const noted = [];
      if (kinds.has("litmus")) noted.push("碳酸使石蕊变红");
      if (kinds.has("water")) noted.push("使水显弱酸性");
      basis.push("CO₂ + H₂O → H₂CO₃" + (noted.length ? "（" + noted.join("、") + "）" : ""));
    }
    if (others.length) {
      /* 换接收液后「石灰水保持澄清」就不成立了：按台面上真有的接收液写 */
      const unchanged = [];
      if (kinds.has("limewater")) unchanged.push("石灰水保持澄清");
      if (kinds.has("litmus")) unchanged.push("石蕊不变色");
      if (kinds.has("water")) unchanged.push("水仍无明显变化");
      basis.push(others.join("、") + "不溶于水、也不显酸性，" + (unchanged.join("、") || "接收液不变"));
    }
    const tips = [(pairs.length > 1 ? "两组" : "这一组") + "通气都会有气泡，气泡本身不能区分气体"];
    if (kinds.has("limewater")) tips.push("石灰水要看浑浊，不是看气泡");
    if (kinds.has("litmus")) tips.push("石蕊要看颜色，变红才说明气体溶于水后生成了酸");
    if (kinds.has("water")) tips.push("水里的变化肉眼看不出来，必须用酸碱检测读 pH");
    let html = '<div class="result-body"><h3>导气对照：把气体分别通入' + escapeHtml(titles.join("、")) + '</h3>'
      + `<p>台面把气体和接收液分开装，单容器规则判不了这种装置。这里在世界模型上按 ${escapeHtml(String(seconds))} 个时间单位真通一次气，逐个接收容器给结论。</p>`;
    for (const pair of pairs) {
      html += '<div class="field"><span class="lab">' + escapeHtml(pair.srcLabel || "气源")
        + "（" + escapeHtml(pair.srcGasName || pair.srcGas || "气体") + "）→ "
        + escapeHtml(pair.dstLabel || "接收容器")
        + (pair.receiver && RECEIVER_NAME[pair.receiver] ? "（" + RECEIVER_NAME[pair.receiver] + "）" : "")
        + "</span>" + escapeHtml(pairLine(pair)) + "</div>";
    }
    if (basis.length) html += '<div class="field"><span class="lab">依据</span>' + escapeHtml(basis.join("；")) + "</div>";
    html += '<div class="field hintbox"><span class="lab">判断要点</span>' + escapeHtml(tips.join("；")) + "。</div>";
    html += '<div class="field"><span class="lab">模型边界</span>这里只判定澄清石灰水、紫色石蕊试液和水三种接收液。'
      + "溴水、酚酞等其他液体没有建模，换接收液请用「通气 + 推进时间」自己对照。</div></div>";
    return html;
  }

  /* 一句话摘要：日志行、状态栏、实验库列表共用，避免三处各写一套判据。 */
  function gasSummary(res) {
    const pairs = Array.isArray(res?.pairs) ? res.pairs : [];
    if (!pairs.length) {
      const missing = { "no-receiver":"接收液", "no-source":"气源", "no-world":"接上过程模型" }[res?.reason] || "一组条件";
      return "导气对照：还差" + missing;
    }
    return "导气对照：" + pairs.map(pair => {
      const verdict = pair.receiver === "limewater" ? (pair.precipitate > .02 ? "变浑浊" : "保持澄清")
        : pair.receiver === "litmus" ? (pair.litmusRed ? "石蕊变红" : "石蕊不变色")
        : (pair.carbonic > .02 ? "水显弱酸性" : "无明显变化");
      return (pair.srcGasName || pair.srcGas) + "→" + (pair.dstLabel || "接收容器") + " " + verdict;
    }).join("；");
  }

  function nativeTool(id,on,key=lab.state.activeContainer) {
    const tool = nativeTools[id];
    const vessel = world.vessels.find(entry=>entry.key===key);
    if (!joined || !tool || !vessel || vessel.unsupported) return;
    const has = vessel.tools.includes(tool);
    if (on === has) return;
    attempt(() => change(() => {
      const target = useContainer(world.vessels.find(entry=>entry.key===key));
      if (on) engine.attach(target,tool);
      else engine.detach(target,tool);
    },false,lastBench));
  }

  function nativeToolRemoved(id,hose,previousBench) {
    if (!joined) return;
    const tool = nativeTools[id];
    const attached = tool ? world.vessels.filter(vessel=>vessel.tools.includes(tool)) : [];
    if (!attached.length && !hose) return;
    change(() => {
      for (const vessel of attached) engine.detach(vessel,tool);
      if (hose) disconnectDrawnTube({source:hose.src,target:hose.dst});
      preparedCase = undefined;
      if (ruleRows.length) ruleDirty = true;
    },false,previousBench);
  }

  $("leaveWorldTask").addEventListener("click",()=>{
    leave();
    standardRun.focus({preventScroll:true});
  });
  renderShelf();
  window.worldLab = {show, showRule, recordRules, applyRuleEffects, prepare, prepareRule, prepareExploration, explorationContext, leave, syncFromBench, nativeTool, nativeToolRemoved, beginFreeExecution, runGuidedDemo, gasPreview, gasCard, gasSummary, beforeClear,
    /* 快速栏「执行实验」对过程模型条目走这里：完成当前这一小步（推时间、
       做本步操作、缺料就说缺什么），和台面上「执行本步」是同一条路。 */
    benchStep:runBenchStep, benchAfterRun, benchLayout, heatingBlocked,
    /* 台面不再有「推进 N」按钮，时间推进只走这一个内部入口：
       执行实验的等待步、导气演示、以及验收脚本要造时序时都用它。 */
    advance:(duration)=>advanceObservation(duration),
    connectDrawnTube, removeDrawnTube, detachBenchHose, drawnHosePlan, drawnTubes:()=>world.manualTubes || [],
    previewTube:apparatus.previewTube,
    runDrawnTubes:()=>{
      const activeKey = lab.state.activeContainer;
      if (!(world.manualTubes || []).some(tube=>[tube.source,tube.target].includes(activeKey) && tubeOperation(...tubeVessels(tube)))) return false;
      advanceObservation(3);
      return true;
    },
    resume:() => {
      const stored = WorldPersist.loadWorkspace();
      if (stored.ok) {
        const { current, history: restored } = stored;
        /* 领域校验留在调用方：持久层只保证"结构合法"，不管 key 是否还存在。 */
        if (current.bench && current.world?.vessels && (!current.key || Object.hasOwn(WORLD_CASES, current.key))) {
          /* 历史层自己解包：它认旧格式（裸数组），也认损坏数据（返回空栈）。 */
          history.undo.load(restored.undo);
          history.redo.load(restored.redo);
          applyWorkspace(current);
          return true;
        }
      }
      syncFromBench();
      return false;
    },
    activity:() => key || ruleGuide?.id
  };
})();
