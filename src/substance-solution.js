/* 水这一族的算子：溶解、生石灰熟化、稀释、蒸发结晶。
 *
 * 为什么单开一个文件：这是学生最先做的操作，也是最容易被漏掉的一族。
 * 现有十个无机算子全都要求「两种反应物」，而水在多数场景里是溶剂不是反应物，
 * 于是「蔗糖 + 水」「氢氧化钠 + 水」这些最常做的事一律落到「无法推演」。
 * 把它们塞进 substance-layer 会让那个文件同时承担「反应判定」和「溶解性判定」，
 * 所以按项目规矩单开，用 registerOperators 挂进去。
 *
 * 三条口径：
 *   · 溶解是物理变化，卡片必须说出来，不能和化学反应用同一句话；
 *   · 吸热 / 放热按教材点名的写（NaOH 放热、NH₄NO₃ 吸热），其余说「不明显」；
 *   · 不溶就说「不溶」，这是结论，不是「无法推演」。
 *
 * 依赖：layer 的 internals 与挂载点，本文件不改 layer 一行。
 */
(function () {
  "use strict";

  const L = window.SubstanceLayer;
  if (!L || !L.internals) throw new Error("substance-solution 需要先加载 substance-layer");
  if (!L.registerOperators) throw new Error("substance-layer 没有开放算子挂载点");
  const { TABLE, nm, fm, mk, pick, soluble, isWet, saltName } = L.internals;

  const MIX = ["mix", "drop", "heat"];
  const B = window.ChemBalance;
  const eq = (left, right) => (B ? B.soft(left, right) : left + " → " + right);

  const isWater = id => id === "water" || id === "ice" || id === "steam";
  /* 有机物没有离子，溶解性只能按教材逐条记。true = 易溶，false = 难溶，字符串 = 微溶。 */
  const ORGANIC_SOLUBLE = {
    sucrose: true, glucose: true, fructose: true, urea: true, glycerol: true,
    methanol: true, alcohol: true, acetic_acid: true, acetaldehyde: true, acetone: true,
    formaldehyde: true, soap: "可溶，形成胶体溶液",
    starch: false, cellulose: false, fat: false, protein: false,
    benzene: false, ccl4: false, chloroform: false, ether: false,
    ethyl_acetate: false, bromoethane: false, phenol: "微溶", benzoic_acid: "微溶"
  };
  /* 教材点名的溶解热效应：只写这两个方向的代表，其余一律「不明显」。 */
  const HEAT_UP = { naoh: true, koh: true };
  const HEAT_DOWN = { nh4no3: true, nh4cl: true, kno3: true };
  const TINT = {
    kmno4: ["紫红色", "颜色来自高锰酸根离子 MnO₄⁻"],
    fecl3: ["黄色", ""], feso4: ["浅绿色", ""], cucl2: ["蓝绿色", ""]
  };

  /* 溶解卡要说清四件事：溶不溶、什么颜色、温度变不变、是不是化学变化 */
  function dissolveCard(id, extra) {
    const tint = TINT[id];
    const warm = HEAT_UP[id] ? "溶液温度明显升高（溶解放热）。" : "";
    const cold = HEAT_DOWN[id] ? "杯壁温度明显下降（溶解吸热）——这是「溶解吸热」的典型例子。" : "";
    const plain = !warm && !cold ? "溶液温度没有明显变化。" : "";
    const bits = [
      nm(id) + "加入水中，固体逐渐消失，形成" + (tint ? tint[0] : "无色透明") + "溶液。",
      tint && tint[1] ? tint[1] + "。" : "",
      warm + cold + plain,
      "这是物理变化：溶质以分子或离子分散到水里，没有生成新物质。"
    ].filter(Boolean);
    return mk(["water", id], {
      title: nm(id) + "溶于水（按类型推断）",
      text: bits.join(""),
      tags: ["dissolve"].concat(tint ? ["color_change"] : []),
      basis: "可溶性固体分散到水中形成溶液，属于物理变化",
      caveat: extra || "",
      inferredBy: "水 + 可溶固体"
    });
  }

  /* 不溶：这也是结论。学生需要知道「它沉在底下」不是「仪器坏了」。 */
  function insolubleCard(id, why) {
    return mk(["water", id], {
      title: nm(id) + "不溶于水（按类型推断）",
      text: "把" + nm(id) + "加入水中搅拌，固体不溶解，沉在水底（或浮在水面）；"
        + "静置后仍是固体与水两相。" + (why || ""),
      tags: ["no_change"],
      basis: "该物质在水中的溶解度很小，不能形成溶液",
      inferredBy: "水 + 难溶物质"
    });
  }

  /* 已经是溶液 / 液体，再加水只是稀释。
     但「溶解吸放热」是初中重点，不能因为库里装的是溶液就整条丢掉：
     补一句「若用固体」，把知识点留在卡片上。 */
  const SOLID_FORM = { naoh: "氢氧化钠", koh: "氢氧化钾", nh4no3: "硝酸铵", nh4cl: "氯化铵" };
  function diluteCard(id) {
    const solid = SOLID_FORM[id];
    const effect = solid
      ? "若改用固体" + solid + "，溶解时" + (HEAT_UP[id] ? "会明显放热，溶液温度升高" : "会吸热，杯壁温度下降") + "。"
      : "";
    return mk(["water", id], {
      title: "稀释" + nm(id) + "（按类型推断）",
      text: "向" + nm(id) + "中加水，溶液变稀；溶质没有变，只是浓度变小了。"
        + "没有明显外观变化（有色溶液的颜色会变浅）。" + effect,
      tags: ["no_change"],
      basis: "加水稀释只改变浓度，不生成新物质",
      inferredBy: "水 + 溶液"
    });
  }

  /* 1. 溶解 / 不溶 / 稀释 / 显色 ----------------------------------------- */
  function dissolution(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, isWater);
    if (!p) return null;
    const other = p[1];
    if (isWater(other)) return null;
    const t = TABLE[other];
    if (!t) return null;

    /* 浓硫酸稀释是安全条目，必须排在「已经是液体 → 稀释」之前：
       它是液体，但下一步不是「变稀了」，而是「顺序错了会伤人」。 */
    if (other === "h2so4_conc") {
      return mk(["water", other], {
        title: "稀释浓硫酸（按类型推断）",
        text: "浓硫酸溶于水会放出大量热。正确做法是把浓硫酸沿器壁缓缓倒入水中，并不断搅拌；"
          + "不能把水倒进浓硫酸里——水浮在上层局部沸腾，会让酸液飞溅。",
        tags: ["temp_rise"],
        basis: "浓硫酸稀释放出大量热，且硫酸密度大于水",
        caveat: "这是安全操作口径，不是可选项：顺序反了会伤人。",
        inferredBy: "水 + 浓硫酸"
      });
    }
    /* 生石灰熟化、石灰水微溶都单独讲，不在这里下「溶解 / 不溶」的结论 */
    if (other === "cao" || other === "caoh2") return null;
    if (isWet(other)) return diluteCard(other);

    if (t.cls === "oxide") {
      if (other === "co2" || other === "dry_ice" || other === "so2_gas") return null;
      /* 只对碱性（金属）氧化物说「不溶」；酸性氧化物与不成盐氧化物这里不开口——
         二氧化硅、一氧化碳的水溶性各说各话，宁可留给模型或「无法推演」。 */
      if (t.kind === "metal") return insolubleCard(other, "金属氧化物（如氧化铜、氧化铁）不溶于水。");
      return null;
    }
    if (t.cls === "metal") {
      return insolubleCard(other, "金属单质不溶于水（钠、钾除外，它们会与水剧烈反应，本库未收录）。");
    }
    if (t.cls === "nonmetal") {
      if (other === "iodine") {
        return mk(["water", other], {
          title: "碘微溶于水（按类型推断）",
          text: "碘单质在水中溶解度很小，只得到很浅的黄褐色溶液；碘易溶于四氯化碳等有机溶剂，"
            + "所以萃取时用四氯化碳把碘从水层里提出来。",
          tags: ["no_change"], basis: "碘在水中的溶解度很小，易溶于有机溶剂",
          inferredBy: "水 + 非金属单质"
        });
      }
      return insolubleCard(other, "该非金属单质不溶于水。");
    }
    if (t.cls === "salt") {
      const ok = soluble(t.cat, t.an);
      if (ok === null) return null;
      if (!ok) return insolubleCard(other, "碳酸钙、硫酸钡、氯化银这类难溶盐不能配成溶液。");
      return dissolveCard(other, /·/.test(fm(other)) ? "晶体里的结晶水随晶体一起进入溶液。" : "");
    }
    if (t.cls === "base") {
      if (soluble(t.cat, "OH")) return dissolveCard(other, "氢氧化钠、氢氧化钾有强腐蚀性，操作时要戴护目镜。");
      return insolubleCard(other, "氢氧化铜、氢氧化铁这类难溶碱不溶于水。");
    }
    if (t.cls === "acid") return diluteCard(other);
    if (t.cls === "organic") {
      const ok = ORGANIC_SOLUBLE[other];
      if (ok === undefined) return null;
      if (ok === false) {
        return insolubleCard(other, "油脂、淀粉、苯、四氯化碳这类物质不溶于水；苯与四氯化碳还会与水明显分层。");
      }
      if (typeof ok === "string") {
        return mk(["water", other], {
          title: nm(other) + "在水中的溶解情况（按类型推断）",
          text: "常温下" + nm(other) + "在水中" + ok + "；改变温度或加电解质时，溶解情况会变化。",
          tags: ["dissolve"], basis: "该物质在水中的溶解度有限",
          inferredBy: "水 + 有机物"
        });
      }
      return dissolveCard(other, "");
    }
    if (t.cls === "indicator") {
      if (other === "phenolphthalein") {
        return mk(["water", other], {
          title: "酚酞不溶于水（按类型推断）",
          text: "酚酞难溶于水，实验室是把酚酞溶于酒精配成酚酞试液；"
            + "所以往水里滴酚酞，看到的是酒精溶液分散开，不是酚酞溶解。",
          tags: ["no_change"], basis: "酚酞难溶于水、易溶于酒精",
          inferredBy: "水 + 指示剂"
        });
      }
      return mk(["water", other], {
        title: nm(other) + "配成溶液（按类型推断）",
        text: "把" + nm(other) + "溶于水，配成检验用的试液；本身没有颜色变化。",
        tags: ["dissolve"], basis: "指示剂配成溶液后使用",
        inferredBy: "水 + 指示剂"
      });
    }
    return null;
  }

  /* 2. 生石灰熟化：CaO + H₂O → Ca(OH)₂，放热 --------------------------- */
  function slakeLime(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, id => id === "cao");
    if (!p) return null;
    if (!isWater(p[1])) return null;
    return mk(["cao", "water"], {
      title: "氧化钙与水反应（生石灰熟化）",
      text: "把水加到氧化钙上，块状固体迅速裂开、变成白色粉末，同时放出大量热，"
        + "水会沸腾、冒出白雾。生成物是氢氧化钙（熟石灰）。",
      equation: eq("CaO + H₂O", "Ca(OH)₂"),
      tags: ["temp_rise", "white_smoke"],
      basis: "氧化钙与水化合生成氢氧化钙，是化合反应，放出大量热",
      caveat: "这是初中「放热反应」最典型的演示；放出的热足以让水沸腾，操作时不要用手直接接触容器。",
      inferredBy: "金属氧化物 + 水"
    });
  }

  /* 3. 氢氧化钙 + 水：微溶，上层清液就是澄清石灰水 ---------------------- */
  function limewater(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, id => id === "caoh2");
    if (!p) return null;
    if (!isWater(p[1])) return null;
    return mk(["caoh2", "water"], {
      title: "氢氧化钙溶于水（按类型推断）",
      text: "氢氧化钙微溶于水：充分搅拌后静置，上层清液就是澄清石灰水，"
        + "底部还有未溶解的固体。它的溶解度随温度升高反而减小，所以冬天配的石灰水更浓。",
      tags: ["dissolve"],
      basis: "氢氧化钙微溶于水，溶解度随温度升高而减小",
      caveat: "「澄清石灰水」是它的饱和稀溶液；石灰水变浑浊，就是生成了难溶的碳酸钙。",
      inferredBy: "水 + 微溶碱"
    });
  }

  /* 4. 二氧化碳 / 二氧化硫溶于水：生成酸，不是「溶解」那么简单 --------- */
  function acidicOxideWater(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, isWater);
    if (!p) return null;
    const gas = p[1];
    const table = { co2: ["碳酸", "H₂CO₃"], dry_ice: ["碳酸", "H₂CO₃"], so2_gas: ["亚硫酸", "H₂SO₃"] };
    const hit = table[gas];
    if (!hit) return null;
    return mk(["water", gas], {
      title: nm(gas) + "溶于水（按类型推断）",
      text: nm(gas) + "溶于水，与水化合生成" + hit[0] + "，溶液显酸性："
        + "滴入紫色石蕊试液会变红。" + (gas === "so2_gas" ? "亚硫酸不稳定，容易分解回二氧化硫。" : ""),
      equation: eq(fm(gas) + " + H₂O", hit[1]),
      tags: ["color_red"],
      basis: "酸性氧化物与水化合生成对应的酸",
      caveat: "生成的" + hit[0] + "只存在于溶液中，写成化学式时不能加「↓」；加热时它会分解。",
      inferredBy: "酸性氧化物 + 水"
    });
  }

  /* 5. 蒸发结晶：盐水放在蒸发皿里加热 ----------------------------------- */
  function evaporate(a, b, action, solvent, sel) {
    if (action !== "heat") return null;
    const ids = [a, b];
    if (!ids.some(isWater)) return null;
    const other = ids.find(id => !isWater(id));
    const t = TABLE[other];
    if (!t) return null;
    const okSalt = t.cls === "salt" && soluble(t.cat, t.an) === true;
    const okBase = t.cls === "base" && soluble(t.cat, "OH") === true;
    if (!okSalt && !okBase) return null;
    const hasDish = Boolean(sel && Array.isArray(sel.instruments) && sel.instruments.includes("evaporating_dish"));
    const colored = t.cat === "Cu" || t.cat === "Fe2" || t.cat === "Fe3" || t.an === "MnO4";
    const crystal = colored ? "有色晶体" : "白色晶体";
    /* 「蒸发硫酸铜晶体溶液」读起来像在蒸发晶体本身：按盐名说「硫酸铜溶液」。 */
    const plain = t.cls === "salt" ? saltName(t.cat, t.an) : nm(other);
    if (!hasDish) {
      return mk([a, b], {
        title: "蒸发" + plain + "溶液需要蒸发皿",
        text: "加热" + plain + "溶液，水分会不断蒸发、溶液逐渐变浓。"
          + "要把晶体蒸出来，需要把溶液移到蒸发皿里，用酒精灯加热，并用玻璃棒不断搅拌。",
        actions: ["heat"],
        basis: "蒸发结晶要在蒸发皿中进行：直接加热烧杯受热不均，容易破裂",
        caveat: "还缺仪器：蒸发皿。把它放到台面上，再点「执行实验」。",
        inferredBy: "水 + 可溶固体 + 加热"
      });
    }
    return mk([a, b], {
      title: "蒸发" + plain + "溶液（蒸发结晶）",
      text: "把" + plain + "溶液放在蒸发皿里加热，水分不断蒸发，溶液逐渐变浓，"
        + "最后析出" + crystal + "。加热时要不断用玻璃棒搅拌，防止局部过热造成液滴飞溅；"
        + "出现较多固体时就停止加热，用余热蒸干。",
      actions: ["heat"],
      basis: "溶剂水受热蒸发，溶质从饱和溶液中析出晶体",
      note: "蒸发结晶是物理变化：溶质只是从溶液里析出，没有生成新物质。",
      inferredBy: "水 + 可溶固体 + 加热"
    });
  }

  /* 蒸发排在溶解之前：盐水加热该给「蒸发结晶」，不是「固体溶解」。
     它只认「水 + 可溶固体 + 加热」，其余一律返回 null 让后面的算子接手。 */
  L.registerOperators([slakeLime, limewater, acidicOxideWater, evaporate, dissolution]);
})();
