/* L0 · 契约层（Contract）
   ------------------------------------------------------------------
   全项目唯一的常量真相源：结果等级、数据来源、存储键、事件名、
   模型/原生 id 映射、数量默认值、领域对象字段归属。

   约束（由 lint-conventions.mjs 检查）：
   1. 只读且冻结，禁止运行期改写；
   2. 不依赖任何其它模块，不碰 DOM、不碰 localStorage、不产生副作用；
   3. 其它模块禁止在本地复制同义字面量（R2 裸魔法串），要读就从此处读。

   为什么单独一层：此前 "process"、"chemWorld.workspace.v1"、"__gas__"、
   "bench-hosed" 这类字面量散在 world-ui.js 与 build.mjs 的注入串里，
   改一个字要全仓搜索，还容易和规则库里的同名字段混淆。 */
const CONTRACTS = (() => {
  "use strict";

  function deepFreeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const key of Object.keys(value)) deepFreeze(value[key]);
    }
    return value;
  }

  /* ---- 结果等级 ----------------------------------------------------
     一次判定的结局只有这七种，别的字符串不算等级。
     rule     命中本地规则库
     llm      在线模型推演
     hazard   命中危险后果拦截
     blocked  条件不足被拦下
     fallback 规则库未收录，交给用户判断
     need_llm 需要在线增强才能给结论
     process  过程判定（导气对照这类跨容器过程，规则库表达不了） */
  const LEVEL = {
    rule: "rule", llm: "llm", hazard: "hazard", blocked: "blocked",
    fallback: "fallback", needLlm: "need_llm", process: "process"
  };
  const LEVELS = Object.values(LEVEL);

  const LEVEL_BADGE = {
    rule: "本地规则", llm: "在线推演", hazard: "危险后果", blocked: "条件不足",
    fallback: "规则库未收录", need_llm: "需要在线增强", process: "过程判定"
  };

  /* ---- 数据来源（记录里的 provenance.kind）-------------------------
     与 LEVEL 不是一一对应：blocked 不产生记录，manual 只用于用户手动保存。 */
  const PROVENANCE = {
    rule: "本地规则", llm: "在线推演", hazard: "危险后果",
    process: "过程判定", manual: "手动保存"
  };

  /* ---- 存储 --------------------------------------------------------
     schema 是记录结构版本。改结构必须 +1，并在 world-persist 里写迁移；
     读到更高版本的数据一律丢弃重来，不猜测字段含义。
     v3：撤销栈由"每层完整快照"改为"链头 + 差分链"，快照新增 vesselUi 分组。
     v4：台面快照新增 scene 分组（装置布景 + 现象标记），撤销能回退画面。
     v5：撤销差分里数组增删按 id 记（新增 a/r 两种操作）；船只新增
         surface（氧化膜）与 layers（有机层）两组领域状态。
     旧版本数据仍可读：缺 scene 按空布景、缺 surface/layers 按零处理，
     不猜测字段。反过来（新数据被旧版本读到）由 schema 号挡住，直接丢弃。 */
  const STORAGE = {
    profiles: "chemWorld.states.v1",
    workspace: "chemWorld.workspace.v1",
    taskRecords: "chemBenchTaskRecords.v1",
    sessionPicker: "chemLabTaskPicker",
    curriculumTopic: "chemCurriculum.topic",
    learningRounds: "chemLearning.rounds.v1",
    /* 实验库连不上时保存到本机的副本（world-trace 的离线兜底） */
    localLibrary: "chemLabLocalLibrary",
    schema: 5
  };

  /* ---- 事件（跨模块解耦只靠这几个名字，不靠函数引用）---------------- */
  const EVENT = {
    hoseAdded: "bench-hosed",
    hoseRemoved: "bench-hose-removed",
    tubesChanged: "bench-tubes-change"
  };

  /* ---- 逻辑作用域 ------------------------------------------------
     "__gas__" 不是容器 key，是"导气对照"这个虚拟作用域的占位 key，
     保存记录与结果卡靠它区分"单容器结论"和"跨容器过程"。 */
  const SCOPE = { gas: "__gas__", gasLabel: "导气对照" };

  /* ---- 模型 id ↔ 原生 id -------------------------------------------
     模型侧（引擎/规则库）用小写语义名，台面侧（DOM/资产）用原生材质名。
     两张表必须互逆，lint R6 会校验。 */
  const MODEL_TYPES = { beaker: "cup", test_tube: "tube", tube: "tube", gas_jar: "jar", jar: "jar", evaporating_dish: "dish" };
  const NATIVE_TYPES = { cup: "beaker", tube: "test_tube", jar: "gas_jar", dish: "evaporating_dish" };

  const MATERIAL_IDS = {
    water: "water", salt: "nacl", sand: "sio2", iron: "fe_wire", copper: "cu_sheet",
    copperSalt: "cuso4_solution", dryCopperSalt: "cuso4_anhydrous", limewater: "limewater",
    limestone: "caco3", acid: "hcl", base: "naoh", peroxide: "h2o2", catalyst: "mno2",
    wax: "candle", litmus: "litmus", co2: "co2", nitrogen: "n2", oxygen: "o2",
    ethylAcetate: "ethyl_acetate"
  };
  /* 产物 id ↔ 原生材质 id。
     与 MATERIAL_IDS 的区别：这些是"反应算出来的"，不是货架上的试剂。
     以前只登记了四样，剩下的产物（盐、乙醇、沉淀、钙盐、碳酸氢盐、铁锈）
     toNative 查不到原生名，就**静默丢掉了**——模型说管里有三样，台面只剩水。
     现在十样产物全部有着落：能对上已有材质的（铁锈 = 氧化铁、已溶解食盐 = 食盐）
     复用，对不上的进 world-products.js 的产物材质表。 */
  const PRODUCT_IDS = {
    dissolvedSalt: "nacl", hydratedSalt: "cuso4_crystal", hydrogen: "h2", ironSalt: "feso4",
    rust: "fe2o3", precipitate: "caco3_precipitate", neutralSalt: "neutral_salt",
    ethanol: "ethanol", calciumSalt: "calcium_salt", bicarbonate: "bicarbonate"
  };
  /* 与试剂共用原生材质：已溶解的食盐在台面上就是「食盐 + 水」那几张卡片，
     反查回 salt（模型会自己再溶一次）。共用必须在这里写明，R6 按这张表豁免
     互逆检查，但也要求被共用的原生 id 真的存在。 */
  const PRODUCT_SHARED = { dissolvedSalt: "nacl" };
  /* 明确"台面没有表示"的产物。空表 = 每个产物都有说法。
     以后引擎加了产物却不给材质，R15 会当场拦下，不用等到画面上少一样东西
     才发现（这一轮修的就是这种"少了一样东西"）。 */
  const UNMAPPED_PRODUCTS = {};

  /* 反向表：原生 id → 模型 id。
     产物也要在里面，否则 publish 把产物写到台面之后，下一次 pullNative
     读到这些原生名会当成"模型不认识的东西"，整只容器被标成 unsupported。
     共用材质的产物（已溶解食盐）不参与反查：nacl 反查回 salt。 */
  const MODEL_IDS = Object.assign(
    Object.fromEntries(Object.entries(MATERIAL_IDS).map(([model, native]) => [native, model])),
    Object.fromEntries(Object.entries(PRODUCT_IDS)
      .filter(([model]) => !PRODUCT_SHARED[model])
      .map(([model, native]) => [native, model])),
    { fe_powder: "iron", cuso4_crystal: "hydratedSalt", h2: "hydrogen", feso4: "ironSalt" }
  );

  const NATIVE_TOOLS = { glass_rod: "rod", funnel: "filter", alcohol_lamp: "warmer", dropper: "dropper" };

  /* 默认投放量：水与盐按克，其余按相对量。 */
  const QUANTITY = { water: 20, salt: 3, sand: 3, litmus: 1 };

  /* 气体材料：进 vessel.gas 而不是 vessel.contents。 */
  const GASES = ["co2", "nitrogen", "oxygen", "hydrogen"];

  /* ---- 领域对象字段归属 --------------------------------------------
     引擎出的 vessel 是"领域对象"，UI 又往上挂了 4 个字段（key/mirrored/
     unsupported/explicitWater）——它们是"台面槽位 ↔ 容器"的映射，不是化学状态。
     快照时这 4 个字段会被剥离到 snapshot.vesselUi，恢复时按 vessel.id 挂回，
     所以落盘与撤销栈里的世界本体是纯领域状态。（见 world-ui 的 splitVesselUi） */
  const VESSEL_FIELDS = {
    identity: ["id", "type"],
    composition: ["contents", "gas", "residue", "electrodeGas"],
    tools: ["tools"],
    condition: ["stirring", "warm", "powered", "shaded", "burning", "protected"],
    /* 表面与分层：不是"装了什么"，是"表面/界面长成什么样"。
       surface.film 是氧化膜覆盖率，layers.organic 是浮在上面的有机层。
       这两样以前只存在于布景标记里（画面对了、模型没有），现在归领域状态。 */
    structure: ["surface", "layers"],
    process: ["outlet", "gasThrough", "oxygenReserve", "bubbles", "inletBubbles",
      "electrodeBubbles", "depositedCopper", "evaporated", "extinguished", "collected", "carbonic",
      /* 放气痕迹：累计放出量与峰值速率。是"已经发生的过程"，不是"装了什么"，
         所以归 process，跟着快照一起恢复，撤销后读数才和画面对得上。 */
      "gasMade", "gasPeak"],
    ui: ["key", "mirrored", "unsupported", "explicitWater"]
  };

  /* ---- 撤销快照的字段归属 ------------------------------------------
     snapshot() 把一整套现场结构化克隆下来，既是撤销栈的一层，
     也是工作区落盘的内容。分三组：

     state     决定实验走向，必须存，恢复后行为必须一致
     view      只管呈现：台面布局（bench）、容器槽位映射（vesselUi）
     ephemeral 能由 state 重算：observation 只存壳（标题/时刻），
               rows 由 readRows(world) 在恢复时重算，不落盘 */
  const SNAPSHOT = {
    state: ["world", "measurements", "key", "observing", "preparedCase", "recent",
      "roundStart", "ruleId", "guideIndex", "guideDone", "ruleRows", "ruleDirty", "explorationPlan"],
    view: ["bench", "vesselUi"],
    ephemeral: ["observation"]
  };

  /* ---- 台面现象标记 ------------------------------------------------
     标记分两类，处理方式不同：

     derived  引擎算得出（熄灭 / 开始集气 / 石蕊变红 / 表面氧化 / 油层消失）。
              每次 publish 整体同步：世界说没熄灭就撤掉标记，否则撤销之后蜡烛
              永远点不着——"只加不减"正是修过的缺陷。
     其余     执行规则时由现象标签写入（沉淀颜色、气味、放热……），世界模型
              表达不了，只能加、只能随台面快照回退。
              没有登记进 derived 的一律按这一类。 */
  const EFFECTS = { derived: ["extinguish", "gas_collect", "color_red", "color_blue", "black_solid", "color_deepen", "layer_dissolve"] };

  /* ---- 现象 → 世界操作 -----------------------------------------------
     现象库 phenomenon.model_op 只能取这几个值，三处必须一致（lint R13）：
       这里（契约）/ phenomena-db/pack.mjs（构建期校验）/ world-engine 的 effects（实现）。
     规则执行完按这张表把结论写回世界，画面再从世界派生——写回与派生同一句话。 */
  const EFFECT_OPS = ["douse", "oxide_surface", "hydrolyze"];

  /* ---- 布景状态的字段归属 ------------------------------------------
     "这一刻画面上有什么"：哪只容器烧着、烧黑了、油层化没化、导管连没连、
     接收瓶是哪一只。它和世界状态不同源——规则的现象标签（烧黑、油层消失）
     根本进不了世界模型——所以既不能由引擎重算，也不能丢：丢了撤销之后
     蜡烛点不着、整套装置凭空消失。

     clearRuleScene() 会把这些字段清空，所以"被清空的必须被拍下"，
     lint R12 校验这张表与 clearRuleScene 的清空清单一致。 */
  const SCENE_STATE = ["ruleTools", "ruleVessel", "ruleLiquid", "ruleDrip", "ruleLit",
    "ruleWire", "ruleOrganic", "ruleHose", "ruleInverted", "ruleReceiverKey", "ruleLampX", "ruleStandX", "hoseOff"];

  /* 撤销栈深度与台面容器上限：两个"业务上限"，散在代码里最难对齐。 */
  const LIMITS = { undoDepth: 30, maxVessels: 6, gasPreviewSeconds: 3 };

  return deepFreeze({
    LEVEL, LEVELS, LEVEL_BADGE, PROVENANCE, STORAGE, EVENT, SCOPE,
    MODEL_TYPES, NATIVE_TYPES, MATERIAL_IDS, PRODUCT_IDS, PRODUCT_SHARED, UNMAPPED_PRODUCTS,
    MODEL_IDS, NATIVE_TOOLS,
    QUANTITY, GASES, VESSEL_FIELDS, SNAPSHOT, SCENE_STATE, EFFECTS, EFFECT_OPS, LIMITS
  });
})();
