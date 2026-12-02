/* 有机反应算子族：官能团的特征反应。
 *
 * 为什么单开一个文件，而不是往 substance-layer.js 里再加五个函数：
 *   现有十个算子全是无机口径（酸碱盐、置换、氧化物、燃烧），没有一条认识官能团。
 *   混在一起会把两类错误摆进同一串 if 里，而它们的代价不一样——
 *   无机推粗了顶多「说法不到位」，有机推错了是把一个不存在的反应教给学生。
 *   有机反应对条件极敏感：少一个「加热」、少一个「浓硫酸」，就是另一个反应。
 *
 * 所以这一族只做三件事，且每条都守住：
 *   1) 只讲看得见的现象，不讲官能团理论；
 *   2) 条件不许省：酯化不加热就不给结论；
 *   3) 配不平就不写方程式：显色反应生成的是配合物，硬写一个配平式就是编。
 *
 * 依赖方向：layer 提供 internals（表与助手）和一个算子挂载点，本文件只往里加，
 * 不改 layer 一行。没有本文件，判定层照常工作（沙箱里只加载 layer 也能跑）。
 */
(function () {
  "use strict";

  const L = window.SubstanceLayer;
  if (!L || !L.internals) throw new Error("substance-organic 需要先加载 substance-layer");
  if (!L.registerOperators) throw new Error("substance-layer 没有开放算子挂载点");
  const { nm, mk, pick, isWet, fm } = L.internals;

  /* 与无机那十个算子同一套操作口径：混合 / 滴加 / 加热都算「放在一起」 */
  const MIX = ["mix", "drop", "heat"];

  /* 1. 炔烃 + 溴水 → 溴水褪色（加成）
     注意这里只写乙炔：乙烯 + 溴水已经有规则 R25 了，而且写得比推断更具体
     （带结构简式 CH₂=CH₂）。「已写的规则优先」是这一层的硬约束，
     在推断里再补一条，就等于同一件事有了两套说法，改一处另一处不会跟着变。
     学生最容易混的是「褪色」有两个来源：加成是化学变化，萃取是物理过程。
     两种都让水层变浅，现象一样、结论不一样，所以条件说明里必须分开。 */
  const UNSAT = {
    acetylene: {name: "乙炔", formula: "C₂H₂", product: "C₂H₂Br₂",
      note: "溴过量时会继续加成，最终生成四溴乙烷"}
  };
  function additionBromine(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, id => Boolean(UNSAT[id]));
    if (!p) return null;
    const [unsat, other] = p;
    if (other !== "bromine_water") return null;
    const u = UNSAT[unsat];
    return mk([a, b], {
      title: u.name + "使溴水褪色（加成反应）",
      text: "把" + u.name + "通入溴水中，溴水的橙黄色很快褪去——" + u.name
        + "与溴发生了加成反应，不饱和的碳碳键被打开，接上了两个溴原子。",
      equation: u.formula + " + Br₂ → " + u.product,
      basis: "不饱和碳碳键与溴单质加成，把溶液里的溴消耗掉",
      tags: ["liquid_fade"],
      caveat: "看到「溴水褪色」不要直接下结论：把溴水滴进四氯化碳这类有机溶剂里，"
        + "溴会被萃取过去，水层同样变浅，但那是物理过程，没有发生反应。" + u.note + "。",
      inferredBy: "不饱和烃 + 溴水"
    });
  }

  /* 2. 苯酚 + 溴水 → 白色沉淀（取代）
     和上一条同样是「溴水褪色」，机理完全不同：这里溴是被接到了苯环上。 */
  function phenolBromine(a, b, action) {
    if (!MIX.includes(action)) return null;
    if (!((a === "phenol" && b === "bromine_water") || (a === "bromine_water" && b === "phenol"))) return null;
    return mk([a, b], {
      title: "苯酚与溴水反应（取代反应）",
      text: "向苯酚中滴加溴水，立即出现白色沉淀（2,4,6-三溴苯酚），溴水的橙黄色也随之褪去。"
        + "这是溴取代苯环上氢原子的反应，和烯烃的加成不是一回事。",
      equation: "C₆H₅OH + 3Br₂ → C₆H₂Br₃OH↓ + 3HBr",
      basis: "溴取代苯环上羟基邻位、对位的氢，生成难溶的三溴苯酚",
      tags: ["precipitate"],
      caveat: "这一条和乙烯使溴水褪色不是一回事：苯酚这里是取代，溴被接到了苯环上。"
        + "另外苯酚要先配成稀溶液再滴溴水，直接拿固体做，沉淀会裹在固体表面看不清。",
      inferredBy: "苯酚 + 溴水"
    });
  }

  /* 3. 苯酚 + 氯化铁溶液 → 显紫色（显色反应）
     这一条刻意不给方程式：显色生成的是配合物，组成不固定，写一个配平式就是编。 */
  function phenolIron(a, b, action) {
    if (!MIX.includes(action)) return null;
    if (!((a === "phenol" && b === "fecl3") || (a === "fecl3" && b === "phenol"))) return null;
    return mk([a, b], {
      title: "苯酚遇氯化铁溶液显紫色（显色反应）",
      text: "向苯酚中滴加氯化铁溶液，溶液显紫色。这是苯酚的特征反应，可以用来检验苯酚的存在。",
      basis: "苯酚与铁离子生成紫色的配合物",
      tags: ["color_change"],
      caveat: "显色反应生成的是配合物，组成不固定，所以这里不给化学方程式——"
        + "写一个「配平」的式子是编的。中学阶段只需要记住「苯酚遇铁离子显紫色」。",
      inferredBy: "苯酚 + 铁离子"
    });
  }

  /* 4. 苯酚的弱酸性：只跟强碱、碳酸钠反应，不跟碳酸氢钠反应
     上轮这一条是刻意留白的（宁可说不知道，也不许硬凑一个「酸碱中和」）。这轮建，
     因为它是「酸性强弱」在中学阶段唯一的实验证据，缺了这一段，苯酚那一族只剩显色。
     三条自我约束：
       · 它不是 cls==="acid"，走不到无机那条 acidBase，所以只能单独一条算子；
       · 不给电离方程式：C₆H₅OH ⇌ C₆H₅O⁻ + H⁺ 是平衡，写进方程式栏就会被当成反应式背；
       · 都要在水里。苯酚固体与氢氧化钠固体放在一起，什么都不会发生。 */
  const STRONG_BASE = {naoh: true, koh: true};
  const PHENOXIDE = "C₆H₅O";
  function phenolAcid(a, b, action, solvent) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, id => id === "phenol");
    if (!p) return null;
    const [, other] = p;
    const wet = solvent || isWet(other);
    /* 苯酚 + 碳酸钠：酸性比碳酸弱、比碳酸氢根强，只能把 CO₃²⁻ 变成 HCO₃⁻。
       写成「放出二氧化碳」是这条最常见的错，而它错得刚好把顺序说反了。 */
    if (other === "na2co3") {
      if (!wet) return null;
      return mk([a, b], {
        title: "苯酚与" + nm(other) + "反应（弱酸性，按反应类型推断）",
        text: "把" + nm("phenol") + "加入" + nm(other) + "溶液中，浑浊的混合物逐渐变澄清，"
          + "但没有气泡放出——生成的是可溶的苯酚钠和碳酸氢钠。",
        equation: "C₆H₅OH + Na₂CO₃ → " + PHENOXIDE + "Na + NaHCO₃",
        basis: "苯酚的酸性比碳酸弱、比碳酸氢根强，只能把碳酸根中和成碳酸氢根",
        tags: ["dissolve"],
        solventExplained: true,
        caveat: "这条反应是判断酸性强弱的证据：能跟碳酸钠反应、却放不出二氧化碳，"
          + "说明苯酚的酸性比碳酸弱；而它又不与碳酸氢钠反应，说明比碳酸氢根强。"
          + "两样都要先配成溶液（或加水）才反应，固体直接混在一起什么都不会发生。",
        inferredBy: "苯酚 + 碳酸钠（水溶液）"
      });
    }
    /* 苯酚 + 强碱：只对一价强碱开口。氢氧化钡是二价，方程式要配 2 个苯酚，
       这一条不是教材重点，写进来只会多一个配平坑。 */
    if (!STRONG_BASE[other] || !wet) return null;
    const cation = L.internals.CATION[L.internals.TABLE[other].cat];
    const product = "苯酚" + cation.cn;
    return mk([a, b], {
      title: "苯酚与" + nm(other) + "反应（弱酸性，按反应类型推断）",
      text: "把" + nm("phenol") + "加入" + nm(other) + "中，固体逐渐溶解，浑浊消失，"
        + "得到澄清溶液——苯酚与碱反应生成了可溶的" + product + "。",
      equation: "C₆H₅OH + " + fm(other) + " → " + PHENOXIDE + cation.s + " + H₂O",
      basis: "苯酚显弱酸性，能与强碱发生中和反应生成可溶的" + product,
      tags: ["dissolve"],
      caveat: "苯酚是弱酸，酸性比碳酸还弱：它只与氢氧化钠这类强碱反应，换成碳酸氢钠就不反应。"
        + "这里不给电离方程式——C₆H₅OH ⇌ C₆H₅O⁻ + H⁺ 是电离平衡，不是反应式。",
      inferredBy: "苯酚 + 强碱"
    });
  }

  /* 5. 淀粉 + 碘 → 变蓝
     干燥的淀粉和碘几乎不显色：显色要有水。所以这一条必须分两种情形说。
     一句「淀粉遇碘变蓝」盖过去，学生拿两撮固体混一下是看不到蓝色的，
     然后他会以为结论错了——错的是那句话，不是他。 */
  function starchIodine(a, b, action, solvent) {
    if (!MIX.includes(action)) return null;
    const has = id => a === id || b === id;
    if (!(has("starch") && has("iodine"))) return null;
    if (solvent || isWet("starch") || isWet("iodine")) {
      return mk([a, b], {
        title: "淀粉遇碘变蓝",
        text: "加水后，淀粉与碘生成深蓝色的物质，混合物明显变蓝。"
          + "这是检验淀粉（或碘）最常用的方法。",
        basis: "碘分子进入淀粉的螺旋结构，形成显蓝色的包合物",
        tags: ["color_blue"],
        /* 这里的水不是溶剂，也不存在「溶解出来的离子」。把通用那句溶剂说明
           压掉，换成这一条真正的原因（由 infer 读取后删除，不进结果）。 */
        solventExplained: true,
        caveat: "这里的水不是溶剂，而是显色所必需的：碘要先溶在水里，"
          + "才能钻进淀粉的螺旋结构。干燥的固体之间几乎看不到蓝色。",
        inferredBy: "淀粉 + 碘（有水）"
      });
    }
    return mk([a, b], {
      title: "干燥的淀粉与碘不显蓝色",
      text: "把干燥的淀粉和碘直接混合，看不到明显变化。碘使淀粉变蓝需要水的参加，"
        + "干燥的固体之间几乎不显色。",
      basis: "显色依赖水的参与，无水时形不成显蓝色的包合物",
      tags: ["no_change"],
      caveat: "往这只试管里加少量水（或改用淀粉溶液、碘水），就会立刻变蓝。",
      inferredBy: "淀粉 + 碘（无水）"
    });
  }

  /* 6. 羧酸 + 醇 → 酯（酯化，必须加热，实验室还要浓硫酸）
     不加热就 return null：这是本轮最容易被「顺手放宽」的一条。
     酯化在常温下几乎不动，给一个不加热也成立的结论，等于教错条件。 */
  const ESTER = {
    "acetic_acid+alcohol": {name: "乙酸乙酯", formula: "CH₃COOC₂H₅", alcohol: "乙醇"},
    "acetic_acid+methanol": {name: "乙酸甲酯", formula: "CH₃COOCH₃", alcohol: "甲醇"}
  };
  function esterify(a, b, action) {
    if (action !== "heat") return null;
    const key = [a, b].slice().sort().join("+");
    const e = ESTER[key];
    if (!e) return null;
    return mk([a, b], {
      title: "醋酸与" + e.alcohol + "酯化生成" + e.name + "（需要加热）",
      text: "把" + nm("acetic_acid") + "与" + e.alcohol + "混合后加热，生成有果香味的"
        + e.name + "。它不溶于水，浮在水面上形成一层油状液体。",
      equation: "CH₃COOH + C₂H₅OH ⇌ " + e.formula + " + H₂O（条件：浓硫酸、加热）",
      basis: "羧酸与醇在酸催化下脱去一分子水，生成酯",
      caveat: "实验室里这一步要加浓硫酸：它既做催化剂，又把生成的水吸走，反应才能往右走。"
        + "只加热不加浓硫酸，反应很慢，几乎看不出变化。"
        + "另外这是可逆反应，产率到不了 100%。",
      inferredBy: "羧酸 + 醇（加热）"
    });
  }

  const OPS = [additionBromine, phenolBromine, phenolIron, phenolAcid, starchIodine, esterify];
  L.registerOperators(OPS);

  window.SubstanceOrganic = {
    operators: OPS.length,
    /* 只读自查：这几条是「必须加热才成立」的，断言用它确认条件没被放宽 */
    heatOnly: ["acetic_acid+alcohol", "acetic_acid+methanol"]
  };
})();
