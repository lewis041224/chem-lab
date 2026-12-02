/* 否定判据：哪几类组合「混合时不发生反应」。
 *
 * 单独一个模块，理由是两条：
 *   1) 它是新增能力，按项目规矩不进存量文件（认定与推断已拆成
 *      substance-tables.js + substance-layer.js 两个文件，这里仍是第三个）；
 *   2) 它和肯定推断的出错代价不一样——肯定结论说错了顶多少一条现象，
 *      否定结论说错了会让学生记住一个错的「不反应」，所以要单独看得见、
 *      单独审、单独消融。
 *
 * 内部的表与判据助手从 SubstanceLayer.internals 取，不复制第二份物质表：
 * 复制一份就意味着下次加物质要改两处，迟早对不上。
 *
 * 三条硬约束：
 *   · 只判「确定不发生」的组合，判据要能落回教材的一句话；
 *   · 拿不准（溶解性未知、微溶、结晶水、非混合操作、气体、熔融态）一律返回 null；
 *   · 结论带 verdict:/negative/ 与 inferred 标记，卡片写「按类型判不反应」，
 *     绝不与「已发生反应」共用同一个等级说明。
 */
(function () {
  "use strict";

  const L = window.SubstanceLayer;
  if (!L || !L.internals) throw new Error("substance-negatives 需要先加载 substance-layer");
  const {TABLE, CATION, ACT, PRECIP, saltFormula, saltName, soluble, pick,
    isAcid, isMetal, isSalt, isBase, isWet, inSolution, isMolten,
    hasCrystalWater, rowOf, nm, hasVessel} = L.internals;

  /* ---- 否定判据：这几类组合混合时不发生反应 -------------------------
     为什么单列一段：以前「铜 + 稀盐酸」和「氯化钠 + 葡萄糖」在卡片上是同一句话
     ——「无法推演 · 本地规则未收录」。前一句对学生是错的（铜不与稀盐酸反应是
     教材明写的结论），后一句才是我们真的不知道。混成一句，学生只能猜。

     所以这里只收「按类别判据能确定不发生」的组合，判据必须能落回教材的一句话：
       · 活动性顺序：金属与稀酸、金属与盐溶液、碱与金属；
       · 复分解反应的条件：沉淀、气体、水，三个都不满足就不反应；
       · 酸与酸、碱与碱、金属与金属、两种固体盐：没有可交换的成分或没有水。
     宁可漏判，不许错判：溶解性拿不准（null）、微溶（false）、带结晶水、
     操作不是混合——任何一种都退回「不知道」。 */
  const NEG_NOTE = "按反应类型判断：这两类物质混合时不发生反应。依据是类别判据，"
    + "不是这一组做过实验的记录；改变条件（加热、浓度或用量）时结论可能不同。";
  const nk = (a, b, fields) => Object.assign({
    substances: [a, b].slice().sort(), instruments: [], actions: ["mix", "drop"],
    tags: ["no_change"], verdict: "negative", inferred: true, inferredBy: "",
    note: NEG_NOTE, source: "按反应类型判断 · 非教材单条"
  }, fields);

  /* 只有这些酸进「金属不反应」的判据：硝酸与浓硫酸有氧化性（能溶解铜），
     氯化氢气体不是水溶液，都不属于「稀酸放氢」这一类。 */
  const DILUTE_ACID = {hcl: true, h2so4_dilute: true, acetic_acid: true, phosphoric_acid: true};

  /* N1. 金属排在氢后 + 稀酸 → 不反应（铜、银放不进稀盐酸） */
  function metalAcidNone(a, b) {
    const p = pick(a, b, isMetal);
    if (!p) return null;
    const [m, other] = p;
    if (!DILUTE_ACID[other]) return null;
    if (TABLE[m].act < ACT.H) return null;
    return nk(a, b, {
      title: nm(m) + "与" + nm(other) + "不反应（按反应类型判断）",
      text: "把" + nm(m) + "放入" + nm(other) + "中，金属表面没有气泡，溶液颜色也不改变——"
        + nm(m) + "的活动性排在氢后面，不能把酸里的氢置换出来。",
      basis: "活动性顺序中排在氢后面的金属不与稀酸反应",
      inferredBy: "金属 + 稀酸（氢后）"
    });
  }

  /* 离子名不等于金属名：CATION.Fe2.cn 是「亚铁」（拼盐名用），
     说「金属表面没有亚铁析出」是病句，析出的是铁。 */
  const METAL_CN = {Na: "钠", K: "钾", Ca: "钙", Mg: "镁", Ba: "钡",
    Zn: "锌", Cu: "铜", Fe2: "铁", Fe3: "铁", Al: "铝", Ag: "银"};

  /* N2. 金属 + 可溶盐溶液，金属不如对方活泼 → 不反应（铜浸进硫酸亚铁） */
  const symOf = ion => (CATION[ion] || {}).s || "";
  function metalSaltNone(a, b, env) {
    const p = pick(a, b, isMetal);
    if (!p) return null;
    const [m, other] = p;
    if (!isSalt(other) || isMolten(m) || hasCrystalWater(other)) return null;
    const e = TABLE[other];
    if (soluble(e.cat, e.an) !== true) return null;
    if (!inSolution(other, env || [a, b])) return null;
    /* 三价铁盐是氧化剂，不是「等着被置换的盐溶液」：
       2Fe³⁺ + Cu → 2Fe²⁺ + Cu²⁺、Fe + 2Fe³⁺ → 3Fe²⁺ 都会发生，不能判不反应。 */
    if (e.cat === "Fe3") return null;
    const target = ACT[e.cat];
    if (!target) return null;
    /* 同种元素留在同种元素的盐溶液里（铜 + 硫酸铜、铁 + 氯化亚铁）：
       「活动性不如自己」是句废话，不当结论给 */
    if (symOf(TABLE[m].ion) && symOf(TABLE[m].ion) === symOf(e.cat)) return null;
    if (TABLE[m].act < target) return null;
    const cn = METAL_CN[e.cat] || (CATION[e.cat] ? CATION[e.cat].cn : "");
    return nk(a, b, {
      title: nm(m) + "与" + nm(other) + "不反应（按反应类型判断）",
      text: "把" + nm(m) + "浸入" + nm(other) + "中，金属表面没有" + cn
        + "析出，溶液颜色也不改变——" + nm(m) + "的活动性不如" + cn
        + "，不能把它从盐溶液里置换出来。",
      basis: "活动性强的金属才能把活动性弱的金属从其盐溶液中置换出来",
      inferredBy: "金属 + 盐溶液（活动性不足）"
    });
  }

  /* N3. 可溶碱 + 排在氢后的金属 → 不反应（铜放进氢氧化钠溶液） */
  function baseMetalNone(a, b) {
    const p = pick(a, b, isBase);
    if (!p) return null;
    const [bs, other] = p;
    if (!isMetal(other)) return null;
    if (soluble(TABLE[bs].cat, "OH") !== true) return null;
    /* 铝、锌能与强碱反应放出氢气，不能一概而论，所以只判氢后的金属 */
    if (TABLE[other].act < ACT.H) return null;
    return nk(a, b, {
      title: nm(other) + "与" + nm(bs) + "不反应（按反应类型判断）",
      text: "把" + nm(other) + "放入" + nm(bs) + "中，金属表面没有气泡，溶液颜色也不改变。",
      basis: "排在氢后面的金属既不与稀酸反应，也不与碱溶液反应",
      inferredBy: "金属 + 可溶碱（氢后）"
    });
  }

  /* N4. 酸 + 酸 → 不反应（混合只是稀释） */
  function acidAcidNone(a, b) {
    if (!isAcid(a) || !isAcid(b)) return null;
    if (a === "hcl_gas" || b === "hcl_gas") return null;
    return nk(a, b, {
      title: nm(a) + "与" + nm(b) + "不反应（按反应类型判断）",
      text: "把" + nm(a) + "与" + nm(b) + "混合，只发生混合与稀释，没有气泡、沉淀或颜色变化。",
      basis: "酸与酸之间没有可交换的成分，也不生成沉淀、气体或水",
      inferredBy: "酸 + 酸"
    });
  }

  /* N5. 碱 + 碱 → 不反应（两种碱液混合只改变碱性） */
  function baseBaseNone(a, b) {
    if (!isBase(a) || !isBase(b)) return null;
    if (soluble(TABLE[a].cat, "OH") !== true || soluble(TABLE[b].cat, "OH") !== true) return null;
    return nk(a, b, {
      title: nm(a) + "与" + nm(b) + "不反应（按反应类型判断）",
      text: "把" + nm(a) + "与" + nm(b) + "混合，只改变溶液的碱性强弱，不生成新物质；"
        + "没有沉淀、气泡或颜色变化。",
      basis: "碱与碱之间不发生反应",
      inferredBy: "碱 + 碱"
    });
  }

  /* N6. 两种可溶盐，交换出来的盐都确定可溶 → 不反应。
     这是把复分解反应的正面判据反过来用：没有沉淀、没有气体、没有水，就不发生。
     风险不在阳离子而在酸根，所以只放这三类酸根进来：
       · 弱酸根（CO₃²⁻、HCO₃⁻、CH₃COO⁻、SO₃²⁻、PO₄³⁻）会与弱碱阳离子双水解，
         看起来「两种可溶盐」，其实生成沉淀和气体；
       · 氧化性酸根（MnO₄⁻、ClO₃⁻）会与还原性离子发生氧化还原，也不是复分解。
     再加上「两个产物都 soluble()===true」把微溶（false）和查不到（null）挡在外面。 */
  const QUIET_AN = {Cl: true, SO4: true, NO3: true};
  /* 无水硫酸铜一遇水就变蓝，本身就是现象。它混进任何「没有明显变化」的结论
     都是错的，所以两类盐的判据都把它挡在外面。 */
  const hydrates = id => id === "cuso4_anhydrous";
  function saltSaltNone(a, b, env) {
    if (!isSalt(a) || !isSalt(b)) return null;
    if (hasCrystalWater(a) || hasCrystalWater(b)) return null;
    if (hydrates(a) || hydrates(b)) return null;
    const ea = TABLE[a], eb = TABLE[b];
    if (soluble(ea.cat, ea.an) !== true || soluble(eb.cat, eb.an) !== true) return null;
    const ids = env || [a, b];
    if (!inSolution(a, ids) || !inSolution(b, ids)) return null;
    const combos = [[ea.cat, eb.an], [eb.cat, ea.an]];
    for (const [cat, an] of combos) {
      if (soluble(cat, an) !== true) return null;
      if (!QUIET_AN[an]) return null;
    }
    return nk(a, b, {
      title: nm(a) + "与" + nm(b) + "不反应（按反应类型判断）",
      text: "两种溶液混合后仍然澄清：交换成分得到的两种盐都易溶，没有沉淀、没有气体，"
        + "也没有水生成，观察不到明显变化。",
      basis: "复分解反应发生的条件是有沉淀、气体或水生成；这里三个条件都不满足",
      inferredBy: "可溶盐 + 可溶盐（无沉淀）"
    });
  }

  /* N7. 金属 + 金属 → 不反应（不加热时各自安分） */
  function metalMetalNone(a, b) {
    if (!isMetal(a) || !isMetal(b)) return null;
    return nk(a, b, {
      title: nm(a) + "与" + nm(b) + "不反应（按反应类型判断）",
      text: "把" + nm(a) + "与" + nm(b) + "放在一起（不加热），两者都保持原来的性质，"
        + "没有新物质生成。",
      basis: "金属之间不发生置换反应；熔合在一起需要高温或熔融",
      inferredBy: "金属 + 金属"
    });
  }

  /* N8. 两种固体盐直接混合 → 不反应（没有水，离子不能自由移动）。
     这是最容易读错的一条：不是「这两种盐不会反应」，而是「这样放不会反应」。
     所以正文必须点出「分别配成溶液后再混合」，把条件和结论一起说。
     2026-11-30 扩：以前只认「交换后两种产物都易溶」的安静组合（氯化钠 + 硝酸钾），
     于是碳酸钠 + 氯化钡这种最常演示的一对，干混时一句话都没有——学生只看到
     「无法推演」，读成「这两种东西不会反应」。现在按交换产物分两种说法：
       · 都易溶 → 纯粹的不反应（仍只对氯、硫酸根、硝酸根开口）；
       · 有一种难溶 → 「直接混合不反应，配成溶液（或加水）后才会生成某某沉淀」。
     判据还是窄的，靠两件事把话说不住的情形挡住：
       · 产物颜色必须查得到（碳酸镁、硫酸钙、硫酸银都没有颜色，一律不说）；
       · 另一种产物必须明确可溶（微溶同样交回「不知道」）。
     下面这两类现在到不了这里，是因为它们的沉淀都没登记颜色；哪天补了颜色，
     必须先在这里加判据，否则会说出「配成溶液只生成沉淀」这种漏掉气体的半句话：
       · 弱酸根遇铵根、铁离子、铝离子走双水解，产物里有气体；
       · 高锰酸根、氯酸根有氧化性，与还原性物质之间不是复分解。 */

  function drySaltNone(a, b, env, solvent) {
    /* 加了水就不再是「两种固体直接混合」：那种情形交给 saltSaltNone 与正面推断 */
    if (solvent) return null;
    if (!isSalt(a) || !isSalt(b)) return null;
    if (isWet(a) || isWet(b) || hasCrystalWater(a) || hasCrystalWater(b)) return null;
    if (hydrates(a) || hydrates(b)) return null;
    const ea = TABLE[a], eb = TABLE[b];
    if (soluble(ea.cat, ea.an) !== true || soluble(eb.cat, eb.an) !== true) return null;
    /* 交换出来的两种盐都要有明确说法：
       · 都易溶 → 就是纯粹的「放一起不反应」；
       · 有一种难溶 → 只能说「直接混合不反应，配成溶液才会沉淀」，沉淀颜色必须查得到；
       · 微溶或查不到 → 两句话都说不出，交回「不知道」。
       最后这一条是为了不出现「氯化钡 + 硫酸钙」那种半句话。 */
    let precip = "";
    let quiet = true;
    for (const [cat, an] of [[ea.cat, eb.an], [eb.cat, ea.an]]) {
      if (!QUIET_AN[an]) quiet = false;
      const s = soluble(cat, an);
      if (s === true) continue;
      if (s !== false) return null;
      const color = PRECIP[saltFormula(cat, an)];
      if (!color) return null;
      if (precip) return null; /* 两种产物都难溶，一句话说不清 */
      precip = color + "的" + saltName(cat, an);
    }
    /* 没有沉淀时仍只对「安静酸根」开口：碳酸根这类跟水、跟铵根都还有说法，
       笼统说一句「配成溶液也不反应」是另一种错。 */
    if (!precip && !quiet) return null;
    return nk(a, b, {
      title: nm(a) + "与" + nm(b) + "直接混合不反应（按反应类型判断）",
      text: precip
        ? "两种固体直接混合，观察不到反应：没有水，离子不能自由移动。"
          + "把它们分别配成溶液（或直接往容器里加水）后再混合，才会生成" + precip + "沉淀。"
        : "两种固体直接混合，观察不到反应：没有水，离子不能自由移动；"
          + "这两种盐交换成分后也都易溶，配成溶液后再混合同样看不到沉淀。",
      basis: "复分解反应在水溶液中进行，离子需要能自由移动",
      inferredBy: "固体盐 + 固体盐"
    });
  }

  const NEGATIVES = [
    metalAcidNone, metalSaltNone, baseMetalNone, acidAcidNone,
    baseBaseNone, saltSaltNone, metalMetalNone, drySaltNone
  ];

  /* 否定入口：只在「混合」这一种操作上开口。
     加热、点燃会改变结论（受热分解、与氧气反应、铝热、铵盐放氨……），
     一句话概括不了，交回「不知道」比硬判安全——这也正是它跟肯定推断分开的原因：
     肯定结论说错了顶多是少一条，否定结论说错了会让学生记住一个错的「不反应」。 */
  function refute(sel) {
    let ids = (sel && sel.substances) || [];
    /* 「两试剂 + 水」要和推断入口用同一套口径：水是溶剂，不是第三种物质。
       以前这里只认恰好两种，于是氯化钠 + 硝酸钾干混能说「不反应」，
       真按最常做的操作加一杯水，反而退回「无法推演」——同一组物质，
       多做一步反而少一句结论。 */
    let solvent = false;
    if (ids.length > 2) {
      if (ids.length !== 3 || !ids.includes("water")) return null;
      ids = ids.filter(id => id !== "water");
      solvent = true;
    }
    if (ids.length !== 2) return null;
    if (!TABLE[ids[0]] || !TABLE[ids[1]]) return null;
    const action = (sel && sel.action) || "mix";
    if (action !== "mix" && action !== "drop") return null;
    if (ids.some(id => /熔融/.test((rowOf(id) || {}).state || ""))) return null;
    /* 往气体里「放」东西不是这条判据描述的场景：铜放进氨气、酸与氯化氢气体
       这类句子本身就别扭，交回「不知道」比写一句顺口但没意思的话好。 */
    if (ids.some(id => /气体/.test((rowOf(id) || {}).state || ""))) return null;
    if (!hasVessel(sel)) return null;
    const env = solvent ? [ids[0], ids[1], "water"] : ids;
    for (const op of NEGATIVES) {
      const hit = op(ids[0], ids[1], env, solvent);
      if (hit) return hit;
    }
    return null;
  }

  window.SubstanceNegatives = {refute, count: NEGATIVES.length, NOTE: NEG_NOTE};
})();
