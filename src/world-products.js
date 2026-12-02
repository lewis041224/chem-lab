/* 产物材质表：模型算得出、台面也要画得出的东西。

   为什么单独一张表：
   引擎把反应结果记成"产物"（neutralSalt / ethanol / rust……），台面（DOM 与
   资产）只认原生材质名。`PRODUCT_IDS` 负责「模型 → 台面」这一向，但产物里有
   五样在物质库里没有条目：中和生成的盐、乙醇、碳酸钙沉淀、可溶钙盐、碳酸氢盐。
   没有条目 → `toNative` 找不到原生 id → 这个产物被**静默丢掉**。

   实测（引擎直接跑，不经界面）：
     铁片泡在水里 200 个单位 → 台面只剩"水"，模型里还有 1.00 单位的铁锈
     酯 + 碱水解           → 台面只剩"水"，模型里还有盐和乙醇各 1.00 单位
   模型说管里有三样东西，台面说只有一样。

   这张表补的就是这五样：名字、相态、颜色。它们**不进货架**——产物是反应的
   结果，不是可以拿来取用的试剂，所以 `install()` 只是给 `LAB_CORE.byId`
   接一层"本地物质库查不到就问产物表"，不往 `SUBSTANCES` 里塞东西。
   货架不变，规则判定用的选项也不变。

   一条边界：这里的颜色是"呈现"，不是"知识"。无色溶液给一层几乎透明的青灰，
   沉淀给米白，只为让人看出"管里多了一样东西"，不冒充真实光谱；真正的颜色
   结论仍在现象库的规则标签里。 */
const WorldProducts = (() => {
  "use strict";

  /* model：引擎里的产物 id（必须与 world-engine 的 products 表对得上，R15 校验）
     id   ：台面上的原生材质名（必须与 contracts.PRODUCT_IDS 对得上，R15 校验）
     phase：只认"液/固/气"三种字面量，`liquidColor` 按这个决定画液面还是固体层 */
  const list = [
    { model: "neutralSalt", id: "neutral_salt", name: "中和生成的盐", formula: "可溶盐(aq)",
      phase: "液", color: "#eef4f4", colorName: "无色溶液", state: "溶液", cat: "产物",
      desc: "酸碱中和生成的盐，可溶、无色。模型只记「生成了一种可溶盐」，不区分是氯化钠还是硫酸钠。" },
    { model: "ethanol", id: "ethanol", name: "乙醇", formula: "C₂H₅OH",
      phase: "液", color: "#f2f6f8", colorName: "无色液体", state: "液体", cat: "产物",
      desc: "酯水解生成的醇，与水互溶，不另成一层。" },
    { model: "precipitate", id: "caco3_precipitate", name: "碳酸钙沉淀", formula: "CaCO₃",
      phase: "固", color: "#f4f2ea", colorName: "白色沉淀", state: "固体", cat: "产物",
      desc: "石灰水吸收二氧化碳后析出的白色沉淀；继续通气会转成可溶的碳酸氢盐。" },
    { model: "calciumSalt", id: "calcium_salt", name: "可溶钙盐", formula: "Ca²⁺(aq)",
      phase: "液", color: "#eef4f3", colorName: "无色溶液", state: "溶液", cat: "产物",
      desc: "石灰石与酸反应生成的可溶钙盐，模型不区分阴离子。" },
    { model: "bicarbonate", id: "bicarbonate", name: "碳酸氢盐", formula: "HCO₃⁻(aq)",
      phase: "液", color: "#eef5f4", colorName: "无色溶液", state: "溶液", cat: "产物",
      desc: "沉淀继续吸收二氧化碳后转为可溶的碳酸氢盐，所以浑浊会先变深再变清。" }
  ];

  const byNative = new Map(list.map(item => [item.id, item]));
  const byModel = new Map(list.map(item => [item.model, item]));
  const byId = id => byNative.get(id) || null;

  /* 给 LAB_CORE.byId 接一层查表。只接一次；物体类表若被冻结就安静放弃——
     宁可产物显示成原始 id，也不要为了显示去改别人的契约对象。 */
  let installed = false;
  function install(lab) {
    if (installed) return true;
    if (!lab || typeof lab.byId !== "function" || Object.isFrozen(lab)) return false;
    const base = lab.byId;
    lab.byId = id => byNative.get(id) || base(id);
    installed = true;
    return true;
  }

  return { list, ids: list.map(item => item.id), byId, byModel, install };
})();
