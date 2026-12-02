/* 物质层：把「这是什么物质」和「这类物质会怎样反应」分开写。
 *
 * 为什么需要它：以前的判定只认规则表，规则表按组合逐条写死。想支持
 * 「碳酸钠 + 稀盐酸」，就得再写一条规则；换个碱、换个酸，又得写一条。
 * 这不是化学问题，是把「类别」写成了「清单」——加一种物质就要加一串规则。
 *
 * 这里只做一件事：用十来个反应算子把「类别」接起来，产出「可预期的现象」。
 * 118 种物质各记的那条「学段 + 类别 + 阴阳离子/活动性」已经搬到
 * substance-tables.js（只读数据面），本文件只读它、不改它。
 *
 * 三条硬约束（都写在断言里）：
 *   · 已写的规则优先，推断只补空档，绝不抢规则结论；
 *   · 推断结论必须带 inferred 标记，卡片上写「按类型推断」，不冒充教材原句；
 *   · 推不出来就返回 null，让它退回「无法推演」——宁可不说，不许编。
 */
(function () {
  "use strict";

  /* ---- 只读表从 substance-tables.js 取：本文件一行数据都没有 ----------------
     拆开前这里躺着 118 行物质表，读算子的人得先翻过去。现在依赖是单向的：
     tables（数据）→ layer（判定）→ negatives（否定判据）。
     缺表就抛，不静默降级——少了这张表，所有算子都会当「这些物质都不认识」，
     症状是「所有组合都推不出来」，比直接报错难查得多。 */
  const T = window.SubstanceTables;
  if (!T || !T.TABLE) throw new Error("substance-layer 需要先加载 substance-tables");
  const { X, CATION, ACT, saltFormula, saltName, soluble, PRECIP, TABLE } = T;

  /* ---- 运行时读物质库：名字与化学式一律不在这里抄第二份 -------------- */
  const lib = () => (typeof LAB_CORE !== "undefined" && LAB_CORE && LAB_CORE.SUBSTANCES) || [];
  const rowOf = id => lib().find(x => x.id === id) || null;
  const nm = id => (rowOf(id) || {name: id}).name;
  const fm = id => (rowOf(id) || {formula: ""}).formula;

  const levelOf = id => (TABLE[id] ? TABLE[id].level : "");
  const clsOf = id => (TABLE[id] ? TABLE[id].cls : "");
  const CLS_NAME = {
    acid: "酸", base: "碱", salt: "盐", oxide: "氧化物", metal: "金属",
    nonmetal: "非金属单质", organic: "有机物", indicator: "指示剂",
    water: "水", other: "其他试剂"
  };
  function describe(id) {
    const e = TABLE[id];
    if (!e) return "";
    const bits = [nm(id), CLS_NAME[e.cls] || e.cls];
    if (e.cls === "salt") bits.push(soluble(e.cat, e.an) ? "可溶" : "难溶");
    if (e.cls === "oxide") bits.push(e.kind === "acidic" ? "酸性氧化物" : e.kind === "metal" ? "金属氧化物" : "不成盐氧化物");
    if (e.level === X) bits.push("超出中学教材范围");
    bits.push(e.level);
    return bits.join(" · ");
  }

  /* ---- 算子：每个只回答「这一类相遇会发生什么」 ---------------------- */
  const NOTE = "按反应类型推断：本地规则库没有单列这一组，结论由类别关系推得，"
    + "不是教材原句，也没有逐条核对过实验现象。";
  const mk = (ids, fields) => Object.assign({
    substances: ids.slice().sort(), instruments: [], actions: ["mix"],
    /* 推断说明单独一个字段：以前它写在 note 里，结果卡把它当「考点/操作提示」
       又渲染一遍，同一段话出现两次。note 留给真正的考点提示（如蒸发是物理变化）。 */
    tags: [], inferred: true, inferredBy: "", inferNote: NOTE,
    source: "按反应类型推断 · 非教材单条"
  }, fields);

  /* 方程式统一交给 balance.js 配平。以前每类算子手写「（未配平）」，
     学生拿到的是一条自己配不平的方程；现在按元素守恒算出系数，
     配不出（混合物、或有多种配平比例）才保留原文并注明，不静默当已配平。 */
  const B = window.ChemBalance;
  const eq = (left, right) => (B ? B.soft(left, right) : left + " → " + right + "（未配平）");

  const isAcid = id => clsOf(id) === "acid";
  const isMetal = id => clsOf(id) === "metal";
  const isSalt = id => clsOf(id) === "salt";
  const isBase = id => clsOf(id) === "base";
  /* 溶液反应必须要溶液：氯化钡固体和硫酸钠固体混在一起不会生成沉淀，
     得先各自配成溶液。物质库里 state 写的就是「溶液 / 固体 / 液体」。
     但学生台面上更常见的是「固体试剂 + 配好的溶液」：把可溶盐倒进溶液里，
     它会溶解，反应照常发生。所以判据按「这一组里有没有溶液」看，
     不是只问这个物质自己是不是液体——两个固体混在一起仍然不算。 */
  const isWet = id => /溶液|液体/.test((rowOf(id) || {}).state || "");
  const solubleSalt = id => {
    const t = TABLE[id];
    return Boolean(t && t.cls === "salt" && soluble(t.cat, t.an) === true);
  };
  const inSolution = (id, ids) => {
    if (isWet(id)) return true;
    if (!solubleSalt(id)) return false;
    return (ids || []).some(other => other !== id && isWet(other));
  };
  /* 学生把两种固体一起倒进水里时，水是溶剂不是反应物：算子拿到的 ids 要带上水，
     inSolution 才看得见「这一组里有液体」。 */
  const envOf = (a, b, solvent) => (solvent ? [a, b, "water"] : [a, b]);
  const pick = (a, b, test) => (test(a) && test(b) ? null : test(a) ? [a, b] : test(b) ? [b, a] : null);
  const MIX = ["mix", "drop", "heat"];

  /* 1. 碳酸盐 / 碳酸氢盐 + 酸 → 二氧化碳 */
  function acidCarbonate(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, isAcid);
    if (!p) return null;
    const [ac, other] = p;
    if (!isSalt(other)) return null;
    const e = TABLE[other];
    if (e.an !== "CO3" && e.an !== "HCO3") return null;
    const prod = saltFormula(e.cat, TABLE[ac].an);
    /* 磷酸遇难溶碳酸盐会「自己把自己停掉」：生成的磷酸钙难溶于水，盖住还没反应的
       固体表面，气泡冒一阵就没了。照抄「产生无色气泡」会让学生以为能一直冒，
       而且换盐酸又确实能一直冒——差别就在产物溶不溶，这一句必须说出来。 */
    const coats = TABLE[ac].an === "PO4"
      && soluble(e.cat, e.an) === false && soluble(e.cat, "PO4") === false;
    if (coats) {
      return mk([a, b], {
        title: nm(other) + "与" + nm(ac) + "反应（按反应类型推断）",
        text: "把" + nm(other) + "加入" + nm(ac) + "中，表面先产生少量气泡，随后生成难溶的"
          + saltName(e.cat, "PO4") + "覆盖在固体表面，反应很快停止，不再持续放出气体。",
        equation: eq(fm(other) + " + " + fm(ac), prod + " + H₂O + CO₂↑"),
        basis: "碳酸盐遇酸放出二氧化碳，但难溶产物会覆盖表面使反应停止",
        tags: ["bubbles"],
        caveat: saltName(e.cat, "PO4") + "难溶于水，盖住了还没反应的" + nm(other)
          + "；换成盐酸则不会停，因为" + saltName(e.cat, "Cl") + "可溶。",
        inferredBy: "碳酸盐 + 酸"
      });
    }
    return mk([a, b], {
      title: nm(other) + "与" + nm(ac) + "反应（按反应类型推断）",
      text: "把" + nm(other) + "加入" + nm(ac) + "中，产生无色气泡；生成的气体通入澄清石灰水会使其变浑浊。",
      equation: eq(fm(other) + " + " + fm(ac), prod + " + H₂O + CO₂↑"),
      basis: "碳酸盐（碳酸氢盐）遇酸放出二氧化碳",
      tags: ["bubbles"], inferredBy: "碳酸盐 + 酸"
    });
  }

  /* 2. 金属 + 稀酸 → 氢气（活动性排在氢前，硝酸与浓硫酸不按这条算） */
  function metalAcid(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, isMetal);
    if (!p) return null;
    const [m, other] = p;
    if (!isAcid(other) || other === "h2so4_conc" || other === "hcl_gas") return null;
    if (TABLE[other].an === "NO3") return null; /* 稀硝酸有氧化性，不放出氢气 */
    if (TABLE[m].act >= ACT.H) return null;
    const prod = saltFormula(TABLE[m].ion, TABLE[other].an);
    return mk([a, b], {
      title: nm(m) + "与" + nm(other) + "反应（按反应类型推断）",
      text: "把" + nm(m) + "放入" + nm(other) + "中，金属表面产生无色气泡，气泡可燃。",
      equation: eq(fm(m) + " + " + fm(other), prod + " + H₂↑"),
      basis: "活动性排在氢前的金属能与稀酸反应放出氢气",
      tags: ["bubbles"], inferredBy: "金属 + 稀酸"
    });
  }

  /* 3. 金属 + 盐溶液 → 置换（更活泼的金属把后面的挤出来） */
  const COLORED = {Cu: true, Fe2: true, Fe3: true};
  /* 熔融金属不是「浸在溶液里的金属」：把铁水倒进硝酸银溶液这句话本身就不成立。
     它们在库里是为了讲电解/炼铁，不该被置换算子捡走。 */
  const isMolten = id => /熔融/.test((rowOf(id) || {}).state || "");
  /* 带结晶水的盐（CuSO₄·5H₂O）不能进沉淀算子：按离子拼出来的方程式会把那 5 个水
     悄悄抹掉，看起来像配平好了，其实丢东西。 */
  const hasCrystalWater = id => /·/.test((rowOf(id) || {}).formula || "");
  function metalSalt(a, b, action, solvent) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, isMetal);
    if (!p) return null;
    const [m, other] = p;
    if (isMolten(m) || hasCrystalWater(other)) return null;
    if (!isSalt(other)) return null;
    const e = TABLE[other];
    if (!soluble(e.cat, e.an) || !inSolution(other, envOf(a, b, solvent))) return null;
    const target = ACT[e.cat];
    if (!target) return null;
    if (TABLE[m].act >= target) return null;
    const tags = COLORED[e.cat] || COLORED[TABLE[m].ion] ? ["color_change"] : [];
    /* 盐是固体时，「浸入硝酸银中」读起来像浸进一撮粉末；
       水把盐溶解了，就该说清是浸进它的水溶液。 */
    const bath = solvent && !isWet(other) ? nm(other) + "的水溶液" : nm(other);
    return mk([a, b], {
      title: nm(m) + "与" + nm(other) + "反应（按反应类型推断）",
      text: "把" + nm(m) + "浸入" + bath + "中，金属表面析出"
        + (CATION[e.cat] ? CATION[e.cat].cn : "") + "，溶液颜色随之改变。",
      equation: eq(fm(m) + " + " + fm(other),
        saltFormula(TABLE[m].ion, e.an) + " + " + (CATION[e.cat] ? CATION[e.cat].s : "")),
      basis: "活动性强的金属能把活动性弱的金属从其盐溶液中置换出来",
      tags, inferredBy: "金属 + 盐溶液"
    });
  }

  /* 4. 酸 + 碱 → 中和（都不带指示剂时看不见现象） */
  function acidBase(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, isAcid);
    if (!p) return null;
    const [ac, other] = p;
    if (!isBase(other)) return null;
    const e = TABLE[other];
    if (!soluble(e.cat, "OH")) return null;
    return mk([a, b], {
      title: nm(ac) + "与" + nm(other) + "反应（按反应类型推断）",
      text: "两者混合发生中和反应，生成盐和水；没有指示剂时看不到明显现象，但溶液温度会升高。",
      equation: eq(fm(ac) + " + " + fm(other), saltFormula(e.cat, TABLE[ac].an) + " + H₂O"),
      basis: "酸与碱作用生成盐和水",
      tags: ["no_change"], inferredBy: "酸 + 碱"
    });
  }

  /* 5. 碱 + 酸性氧化物 → 盐和水（石灰水、钡水会变浑浊）
     只认二氧化硫与二氧化碳：二氧化氮跟碱发生的是歧化，二氧化硅不溶于水也不跟石灰水反应，
     把它们塞进这条只会得出「碳酸钙」这种错结论。 */
  const ACID_OXIDE = {co2: "CO3", dry_ice: "CO3", so2_gas: "SO3"};
  function baseAcidicOxide(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, isBase);
    if (!p) return null;
    const [bs, other] = p;
    if (clsOf(other) !== "oxide" || TABLE[other].kind !== "acidic") return null;
    if (!ACID_OXIDE[other]) return null;
    const e = TABLE[bs];
    const prod = saltFormula(e.cat, ACID_OXIDE[other]);
    const precip = PRECIP[prod];
    return mk([a, b], {
      title: nm(other) + "与" + nm(bs) + "反应（按反应类型推断）",
      text: precip
        ? "把" + nm(other) + "通入" + nm(bs) + "中，溶液变浑浊，生成" + precip + "沉淀。"
        : "把" + nm(other) + "通入" + nm(bs) + "中，气体被吸收，生成盐和水；溶液没有明显外观变化。",
      equation: eq(fm(other) + " + " + fm(bs), prod + " + H₂O"),
      basis: "酸性氧化物与碱反应生成盐和水",
      tags: precip ? ["precipitate"] : ["no_change"], inferredBy: "酸性氧化物 + 碱"
    });
  }

  /* 6. 可溶碱 + 可溶盐 → 难溶碱（蓝色、红褐色沉淀都是这一条）
     氨水要单独说一句：它是这里唯一的弱碱，也是唯一个「加多加少现象不同」的常见碱。
     铜、锌的氢氧化物溶于过量氨水，铁、铝的不溶——
     只说「生成沉淀」，学生会以为氨水加多少都一样，也记不住为什么实验室用氨水。 */
  const AMMINE = {Cu: "深蓝色的铜氨溶液", Zn: "无色的锌氨溶液"};
  /* 沉淀生成后还会变色的，不写出来学生会把「白色」记成终点。 */
  const AGING = {Fe2: "沉淀呈絮状，很快被空气里的氧气氧化成灰绿色，最终变成红褐色。"};
  function baseSalt(a, b, action, solvent) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, isBase);
    if (!p) return null;
    const [bs, other] = p;
    if (!isSalt(other) || hasCrystalWater(other)) return null;
    const eb = TABLE[bs], es = TABLE[other];
    if (!soluble(eb.cat, "OH") || !soluble(es.cat, es.an)) return null;
    if (!inSolution(bs, envOf(a, b, solvent)) || !inSolution(other, envOf(a, b, solvent))) return null;
    /* 银离子遇碱生成的氢氧化银不稳定：常温下立刻分解成氧化银。
       教材通常直接写 Ag₂O，一律写成 AgOH↓ 会让方程式与真实产物都不一样，
       所以产物、方程式、说明三处一起换，只在条件说明里交代这层简化。 */
    const silver = es.cat === "Ag";
    const prod = silver ? "Ag₂O" : saltFormula(es.cat, "OH");
    const color = PRECIP[prod];
    if (!color) return null;
    const weak = eb.cat === "NH4";
    const dissolves = weak && AMMINE[es.cat];
    const ion = (CATION[es.cat] || {}).cn || "";
    const base = silver ? "氧化银" : saltName(es.cat, "OH");
    const detail = [];
    if (dissolves) {
      detail.push("氨水过量时，" + base + "沉淀会继续溶解，生成" + AMMINE[es.cat]
        + "。本原型没有浓度变量，这里按「少量」描述。");
    } else if (weak && !silver) {
      detail.push("氨水过量时沉淀不溶解——实验室用氨水而不是氢氧化钠来沉淀" + ion
        + "离子，就是这个道理。");
    }
    if (es.cat === "Zn" && !weak) {
      detail.push("氢氧化锌是两性氢氧化物：氢氧化钠过量时沉淀也会溶解，生成锌酸钠溶液；"
        + "这里按「恰好完全沉淀」描述。");
    }
    if (silver) {
      detail.push("氢氧化银 AgOH 在常温下不稳定，一生成就分解成棕黑色的氧化银 Ag₂O；"
        + "中学常见的 AgOH↓ 写法是简化。");
      /* 银这里不能说「过量不溶解」，正好相反：过量氨水把它溶成银氨溶液 */
      if (weak) detail.push("氨水过量时，氧化银会溶解，生成无色的银氨溶液（银镜反应用的试剂）。");
    }
    const caveat = detail.join("");
    return mk([a, b], {
      title: nm(bs) + "与" + nm(other) + "反应（按反应类型推断）",
      text: (dissolves
        ? "向" + nm(other) + "中滴加少量" + nm(bs) + "，生成" + color + "的" + base + "沉淀，溶液变浑浊。"
        : "两者混合后生成" + color + "的" + base + "沉淀，溶液变浑浊。") + (AGING[es.cat] || ""),
      equation: silver
        ? eq(fm(other) + " + " + fm(bs), "Ag₂O↓ + " + saltFormula(eb.cat, es.an) + " + H₂O")
        : eq(fm(bs) + " + " + fm(other), prod + "↓ + " + saltFormula(eb.cat, es.an)),
      basis: silver
        ? "银离子与氢氧根生成的氢氧化银不稳定，立即分解成氧化银和水"
        : "可溶碱与可溶盐交换成分，生成难溶的碱",
      tags: ["precipitate"], caveat, inferredBy: "可溶碱 + 可溶盐"
    });
  }

  /* 7. 可溶盐 + 可溶盐 → 沉淀（氯化银、硫酸钡这类） */
  function saltSalt(a, b, action, solvent) {
    if (!MIX.includes(action)) return null;
    if (!isSalt(a) || !isSalt(b)) return null;
    if (hasCrystalWater(a) || hasCrystalWater(b)) return null;
    const ea = TABLE[a], eb = TABLE[b];
    if (!soluble(ea.cat, ea.an) || !soluble(eb.cat, eb.an)) return null;
    if (!inSolution(a, envOf(a, b, solvent)) || !inSolution(b, envOf(a, b, solvent))) return null;
    const combos = [[ea.cat, eb.an], [eb.cat, ea.an]];
    for (const [cat, an] of combos) {
      if (soluble(cat, an) !== false) continue;
      const prod = saltFormula(cat, an);
      const color = PRECIP[prod];
      if (!color) continue;
      const otherCat = cat === ea.cat ? eb.cat : ea.cat;
      const otherAn = an === ea.an ? eb.an : ea.an;
      /* 铜离子遇碳酸根不是简单交换：真实产物是碱式碳酸铜，同时放出二氧化碳。
         写成 CuCO₃ 是常见的简化，代价是学生看不到气泡、也记错产物；
         教材一般不考这条，所以方程式后面把边界说清，别当成必背结论。 */
      if (cat === "Cu" && an === "CO3") {
        return mk([a, b], {
          title: nm(a) + "与" + nm(b) + "反应（按反应类型推断）",
          text: "两种溶液混合后生成蓝绿色沉淀，同时放出无色气泡；沉淀是碱式碳酸铜。",
          equation: eq(fm(a) + " + " + fm(b) + " + H₂O",
            "Cu₂(OH)₂CO₃↓ + " + saltFormula(otherCat, otherAn) + " + CO₂↑"),
          basis: "铜离子与碳酸根在水溶液中生成碱式碳酸铜，并放出二氧化碳",
          tags: ["precipitate", "bubbles"],
          caveat: "实际产物是碱式碳酸铜 Cu₂(OH)₂CO₃，不是简单的碳酸铜 CuCO₃；"
            + "中学教材通常不考这一条，这里按真实产物写。",
          inferredBy: "可溶盐 + 可溶盐"
        });
      }
      return mk([a, b], {
        title: nm(a) + "与" + nm(b) + "反应（按反应类型推断）",
        text: "两种溶液混合后生成" + color + "的" + saltName(cat, an) + "沉淀，溶液变浑浊。",
        equation: eq(fm(a) + " + " + fm(b), prod + "↓ + " + saltFormula(otherCat, otherAn)),
        basis: "两种可溶盐交换成分，生成难溶的盐",
        tags: ["precipitate"], inferredBy: "可溶盐 + 可溶盐"
      });
    }
    return null;
  }

  /* 8. 金属氧化物 + 酸 → 盐和水（黑色氧化铜溶解、溶液变蓝） */
  function oxideAcid(a, b, action) {
    if (!MIX.includes(action)) return null;
    const p = pick(a, b, id => clsOf(id) === "oxide" && TABLE[id].kind === "metal");
    if (!p) return null;
    const [ox, other] = p;
    if (!isAcid(other)) return null;
    if (!TABLE[ox].basic) return null; /* 二氧化锰这类不算碱性氧化物 */
    const e = TABLE[ox];
    return mk([a, b], {
      title: nm(ox) + "与" + nm(other) + "反应（按反应类型推断）",
      text: "把" + nm(ox) + "加入" + nm(other) + "中，固体逐渐溶解，溶液颜色随之改变。",
      equation: eq(fm(ox) + " + " + fm(other), saltFormula(e.m, TABLE[other].an) + " + H₂O"),
      basis: "金属氧化物与酸反应生成盐和水",
      tags: ["dissolve", "color_change"], inferredBy: "金属氧化物 + 酸"
    });
  }

  /* 9. 还原性物质 + 金属氧化物 → 金属（一氧化碳炼铁、氢气还原氧化铜） */
  function reduceOxide(a, b, action) {
    if (action !== "heat") return null;
    const reducers = ["h2", "co_gas", "carbon"];
    const p = pick(a, b, id => reducers.includes(id));
    if (!p) return null;
    const [red, other] = p;
    const e = TABLE[other];
    if (!e || e.cls !== "oxide" || e.kind !== "metal") return null;
    if (other === "fe2o3" || other === "fe3o4" || other === "cuo") {
      const done = other === "cuo" ? "红色" : "黑色";
      const gas = red === "co_gas" ? "CO₂" : red === "carbon" ? "CO₂" : "H₂O";
      return mk([a, b], {
        title: nm(red) + "还原" + nm(other) + "（按反应类型推断）",
        text: "加热条件下，" + nm(red) + "夺取" + nm(other) + "中的氧，" + nm(other)
          + "由原色变为" + done + "，生成" + (other === "cuo" ? "铜" : "铁") + "。",
        equation: eq(fm(other) + " + " + fm(red), (other === "cuo" ? "Cu" : "Fe") + " + " + gas),
        basis: "还原性物质在高温下夺取金属氧化物中的氧",
        tags: [other === "cuo" ? "solid_red" : "black_solid"], actions: ["heat"],
        inferredBy: "还原剂 + 金属氧化物"
      });
    }
    return null;
  }

  /* 10. 可燃物 + 氧气 → 燃烧
     只对「完全燃烧的产物写得出来」的物质开口：写不出产物的（棉花、木条这类混合物）
     不硬凑方程式，留给「无法推演」。 */
  const BURN = {
    h2: "H₂O", co_gas: "CO₂", sulfur: "SO₂", carbon: "CO₂", red_p: "P₂O₅", candle: "CO₂ + H₂O",
    methane: "CO₂ + H₂O", alcohol: "CO₂ + H₂O", ethane: "CO₂ + H₂O", ethylene: "CO₂ + H₂O",
    acetylene: "CO₂ + H₂O", benzene: "CO₂ + H₂O", methanol: "CO₂ + H₂O"
  };
  function combustion(a, b, action) {
    if (action !== "ignite") return null;
    const p = pick(a, b, id => id === "o2");
    if (!p) return null;
    const [ox, other] = p;
    if (!TABLE[other] || !TABLE[other].combustible) return null;
    const product = BURN[other];
    if (!product) return null;
    /* 蜡烛、木条这类混合物写不出化学式：给文字表达式，不硬凑一条配不平的方程。 */
    const WORD = {"CO₂": "二氧化碳", "H₂O": "水", "CO₂ + H₂O": "二氧化碳和水",
      "SO₂": "二氧化硫", "P₂O₅": "五氧化二磷"};
    const formula = (fm(other) && fm(other) !== "—") ? fm(other) : "";
    return mk([a, b], {
      title: nm(other) + "在氧气中燃烧（按反应类型推断）",
      text: "点燃后" + nm(other) + "在氧气中剧烈燃烧，发光放热，生成" + product + "。"
        + "火焰颜色与具体现象以教材对该物质的描述为准。",
      equation: formula
        ? eq(formula + " + O₂", product)
        : nm(other) + " + 氧气 —点燃→ " + (WORD[product] || product) + "（文字表达式）",
      basis: "可燃物在氧气中完全燃烧，发光放热",
      tags: ["flame", "temp_rise"], actions: ["ignite"], inferredBy: "可燃物 + 氧气"
    });
  }

  /* 十个无机算子。有机那一族不认识酸碱盐、只认官能团，按项目规矩单开文件
     （substance-organic.js），加载时通过 registerOperators 挂进来——
     这里给挂载点而不是 import，两个文件谁先加载都不影响，
     没有那个文件时判定层照常工作（沙箱里只加载本文件也能跑）。 */
  const OPERATORS = [
    acidCarbonate, metalAcid, metalSalt, acidBase, baseAcidicOxide,
    baseSalt, saltSalt, oxideAcid, reduceOxide, combustion
  ];
  function registerOperators(list) {
    for (const op of list || []) {
      if (typeof op === "function" && !OPERATORS.includes(op)) OPERATORS.push(op);
    }
  }


  /* 推断入口：只认两种物质的组合，别的交给规则或「无法推演」。
     action 不匹配也算推不出来——不能因为「看起来像」就忽略操作条件。
     还要有能盛装的容器：台面上连一只容器都没有时，结论应该是「还缺仪器」，
     而不是越过去直接说「产生气泡」。燃烧是例外，教材里就没要求容器。 */
  function hasVessel(sel) {
    const A = window.ApparatusRoles;
    if (!A || !A.route) return true;
    try { return A.route(sel).holds.length > 0; } catch (e) { return true; }
  }
  const SOLVENT_NOTE = "这个容器里还有水：水在这里是溶剂，反应发生在溶解出来的离子之间。";
  /* 无水硫酸铜是白色粉末，不是溶液。写成「把铁浸入无水硫酸铜中…溶液颜色改变」，
     学生会问「哪来的溶液」。加了水就得先把这一步说出来。 */
  const ANHYDROUS_NOTE = "无水硫酸铜遇水先变成蓝色的硫酸铜溶液，然后才和另一种试剂反应。";
  function infer(sel) {
    let ids = (sel && sel.substances) || [];
    /* 「把两种固体一起倒进水里」是最常做的操作：水不是反应物，是溶剂。
       以前三物质直接 return null，于是加水的组合比不加水的还少一句话——
       bacl2 + na2so4 至少说「直接混合不反应，配成溶液后会生成白色硫酸钡」，
       学生真去加水，反倒什么都不说了。只在「恰好两种试剂 + 水」时开口。 */
    let solvent = false;
    if (ids.length > 2) {
      if (ids.length !== 3 || !ids.includes("water")) return null;
      ids = ids.filter(id => id !== "water");
      solvent = true;
    }
    if (ids.length !== 2) return null;
    if (!TABLE[ids[0]] || !TABLE[ids[1]]) return null;
    /* 熔融态不参与这些算子：它们是「把东西放进容器里混合/加热」的类型，
       而熔融铁、熔融氢氧化钠属于电解与炼铁语境。把铁水倒进稀盐酸这种结论，
       不是「推得粗」，是根本不成立。留在库里标「未收录」比硬推诚实。 */
    if (ids.some(id => /熔融/.test((rowOf(id) || {}).state || ""))) return null;
    const action = (sel && sel.action) || "mix";
    if (action !== "ignite" && !hasVessel(sel)) return null;
    for (const op of OPERATORS) {
      /* 第 5 个参数是整份 selection：蒸发结晶要问「台面有没有蒸发皿」，
         其余算子用不到，签名保持向后兼容。 */
      const hit = op(ids[0], ids[1], action, solvent, sel);
      if (!hit) continue;
      /* 加了水的结论要把水干了什么说清楚，否则学生看到「两种溶液混合」
         会以为自己配过溶液。只在这一组本来没有液体时才解释——
         把水倒进已经配好的溶液里只是稀释，不值得单独说一句。
         算子自己已经解释过水的（淀粉遇碘要水才显色、水不是溶剂），
         用 solventExplained 挡掉，别让「溶解出来的离子」这句话套上去。 */
      if (solvent && ids.every(id => !isWet(id)) && !hit.solventExplained) {
        const note = ids.includes("cuso4_anhydrous") ? ANHYDROUS_NOTE : "";
        hit.caveat = [hit.caveat, SOLVENT_NOTE, note].filter(Boolean).join("");
      }
      /* 这个字段只为上面这一处判断而存在，不进结果——它会被写进存档与历史 */
      delete hit.solventExplained;
      return hit;
    }
    return null;
  }


  /* 「哪几类混合不反应」在 substance-negatives.js 里，单独一个模块：
     它是新增能力，按项目规矩不进存量文件；它要用的表与判据助手从这里取，
     不复制第二份物质表——复制一份就意味着下次加物质要改两处，迟早对不上。 */
  const internals = {
    TABLE, CATION, ACT, PRECIP, saltFormula, saltName, soluble, pick,
    isAcid, isMetal, isSalt, isBase, isWet, inSolution, isMolten,
    hasCrystalWater, rowOf, nm, hasVessel, mk, fm
  };

  window.SubstanceLayer = {
    TABLE, levelOf, clsOf, describe, infer,
    saltFormula, saltName, soluble, ACT, internals,
    /* 算子数必须现算：写成常量时，有机算子挂进来之后它还停在 10，
       读的人会以为挂载失败了。 */
    operatorCount: () => OPERATORS.length,
    registerOperators
  };
})();
