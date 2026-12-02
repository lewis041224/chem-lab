/* 物质表：学段、类别、离子、活动性、溶解性、沉淀颜色——只读数据，不含任何判定。
 *
 * 为什么单独一个文件：这些东西加一种物质就要动一行，是整层里唯一会持续增长的
 * 「数据面」；算子（哪两类相遇会发生什么）几乎不随物质增加而变。混在一起时，
 * 每加一种物质都在改一个 594 行的文件，读代码的人得先翻过 118 行数据才看到逻辑。
 *
 * 拆开之后依赖是单向的：tables → layer → negatives。这里不 import 任何判定逻辑，
 * 也不认识 infer；改了它，算子文件一个字都不用动。
 */
(function () {
  "use strict";

  const J = "初中", G = "高中", X = "超纲";

  /* ---- 离子表：只用来拼产物化学式与名字 ---------------------------- */
  const CATION = {
    Na: {n: 1, s: "Na", cn: "钠"}, K: {n: 1, s: "K", cn: "钾"},
    NH4: {n: 1, s: "NH₄", cn: "铵", poly: true}, Ca: {n: 2, s: "Ca", cn: "钙"},
    Mg: {n: 2, s: "Mg", cn: "镁"}, Ba: {n: 2, s: "Ba", cn: "钡"},
    Zn: {n: 2, s: "Zn", cn: "锌"}, Cu: {n: 2, s: "Cu", cn: "铜"},
    Fe2: {n: 2, s: "Fe", cn: "亚铁"}, Fe3: {n: 3, s: "Fe", cn: "铁"},
    Al: {n: 3, s: "Al", cn: "铝"}, Ag: {n: 1, s: "Ag", cn: "银"}
  };
  const ANION = {
    Cl: {n: 1, s: "Cl", an: "氯化"}, SO4: {n: 2, s: "SO₄", an: "硫酸", poly: true},
    SO3: {n: 2, s: "SO₃", an: "亚硫酸", poly: true},
    NO3: {n: 1, s: "NO₃", an: "硝酸", poly: true}, CO3: {n: 2, s: "CO₃", an: "碳酸", poly: true},
    HCO3: {n: 1, s: "HCO₃", an: "碳酸氢", poly: true}, OH: {n: 1, s: "OH", an: "氢氧化", poly: true},
    CH3COO: {n: 1, s: "CH₃COO", an: "醋酸", poly: true, tail: true}, MnO4: {n: 1, s: "MnO₄", an: "高锰酸", poly: true},
    ClO3: {n: 1, s: "ClO₃", an: "氯酸", poly: true}, PO4: {n: 3, s: "PO₄", an: "磷酸", poly: true}
  };
  /* 金属活动性：数字越小越活泼；H 记 10，排在氢后面就不与稀酸反应 */
  const ACT = {K: 1, Ca: 2, Na: 3, Mg: 4, Al: 5, Zn: 6, Fe2: 7, Fe3: 7, Cu: 11, Ag: 13, H: 10};

  const DIG = "₀₁₂₃₄₅₆₇₈₉";
  const sub = n => String(n).split("").map(d => DIG[Number(d)]).join("");
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);

  /* 由阴阳离子拼化学式：Ca + Cl → CaCl₂，Al + SO₄ → Al₂(SO₄)₃。
     只有多原子离子才加括号——Na 是两个字符但它是单个元素符号，写成 (Na)₂ 就错了。 */
  function saltFormula(cat, an) {
    const c = CATION[cat], a = ANION[an];
    if (!c || !a) return "";
    const g = gcd(c.n, a.n), nc = a.n / g, na = c.n / g;
    const wrap = (ion, k) => (k === 1 ? ion.s : (ion.poly ? "(" + ion.s + ")" : ion.s) + sub(k));
    /* 醋酸根这类有机酸根按教材写作 CH₃COONa；只有单价、一个酸根时才把它放前面，
       多价仍然 Ca(CH₃COO)₂——把 (CH₃COO)₂Ca 写出去是另一种别扭。 */
    if (a.tail && na === 1) return a.s + wrap(c, nc);
    return wrap(c, nc) + wrap(a, na);
  }
  const saltName = (cat, an) => {
    const c = CATION[cat], a = ANION[an];
    return c && a ? a.an + c.cn : "";
  };

  /* 溶解性表（初中口径）：钾钠铵盐全溶，硝酸盐全溶，盐酸盐除氯化银，
     硫酸盐除硫酸钡（钙、银按微溶算作难溶），碳酸盐只溶钾钠铵，碱只溶钾钠钡。
     亚硫酸盐、磷酸盐同碳酸盐；高锰酸盐、氯酸盐在中学范围内按可溶处理
     （氯酸钾 20℃ 约 7 g/100 g 水，够得上「可溶」这个说法）。
     未列出的阴离子仍返回 null——null 是「不知道」，不是「不溶」，
     算子见到 null 一律不推断。 */
  function soluble(cat, an) {
    if (cat === "K" || cat === "Na" || cat === "NH4") return true;
    if (an === "NO3" || an === "CH3COO" || an === "HCO3") return true;
    if (an === "Cl") return cat !== "Ag";
    if (an === "SO4") return cat !== "Ba" && cat !== "Ca" && cat !== "Ag";
    if (an === "CO3" || an === "SO3" || an === "PO4") return false;
    if (an === "MnO4" || an === "ClO3") return true;
    if (an === "OH") return cat === "Ba";
    return null;
  }
  /* 沉淀颜色：只写有把握的，没写的按白色算之前要先补表 */
  const PRECIP = {
    "AgCl": "白色", "BaSO₄": "白色", "CaCO₃": "白色", "BaCO₃": "白色",
    "Mg(OH)₂": "白色", "Al(OH)₃": "白色", "Cu(OH)₂": "蓝色", "Fe(OH)₃": "红褐色",
    "Ag₂CO₃": "淡黄色", "CuCO₃": "蓝绿色",
    /* 2026-11-30 补：这三条以前取不到颜色，整条推导直接 return null，
       于是氢氧化钠 + 硫酸亚铁、氨水 + 硫酸锌、硝酸银 + 碱都「没有结论」——
       而这三组都是教材正文里写着的。补颜色只是让算子跑起来，说法另见 baseSalt。 */
    "Fe(OH)₂": "白色", "Zn(OH)₂": "白色", "Ag₂O": "棕色"
  };

  /* ---- 表：118 种物质，一一对应 LAB_CORE.SUBSTANCES ---------------- */
  const salt = (lv, cat, an) => ({level: lv, cls: "salt", cat, an});
  const metal = (lv, sym, ion, act) => ({level: lv, cls: "metal", sym, ion, act});
  const oxide = (lv, kind, m, basic) => ({level: lv, cls: "oxide", kind, m, basic: Boolean(basic)});
  const acid = (lv, an) => ({level: lv, cls: "acid", an});
  const base = (lv, cat) => ({level: lv, cls: "base", cat});
  const organic = lv => ({level: lv, cls: "organic"});
  const inert = lv => ({level: lv, cls: "other"});

  const TABLE = {
    water: {level: J, cls: "water"}, ice: {level: J, cls: "water"}, steam: {level: J, cls: "water"},
    cuso4_anhydrous: salt(J, "Cu", "SO4"), cuso4_crystal: salt(J, "Cu", "SO4"),
    cuso4_solution: salt(J, "Cu", "SO4"), kmno4: salt(J, "K", "MnO4"),
    k2mno4: salt(J, "K", "MnO4"), kclo3: salt(J, "K", "ClO3"), kno3: salt(J, "K", "NO3"),
    nacl: salt(J, "Na", "Cl"), na2so4: salt(J, "Na", "SO4"), na2co3: salt(J, "Na", "CO3"),
    nahco3: salt(J, "Na", "HCO3"), bacl2: salt(J, "Ba", "Cl"), baso4: salt(J, "Ba", "SO4"),
    agno3: salt(J, "Ag", "NO3"), agno3_solution: salt(G, "Ag", "NO3"),
    mgso4: salt(J, "Mg", "SO4"), mgcl2: salt(J, "Mg", "Cl"), nh4cl: salt(J, "NH4", "Cl"),
    nh4no3: salt(J, "NH4", "NO3"), nh4hco3: salt(J, "NH4", "HCO3"),
    caco3: salt(J, "Ca", "CO3"), cano32: salt(G, "Ca", "NO3"),
    feso4: salt(J, "Fe2", "SO4"), fecl3: salt(G, "Fe3", "Cl"), fecl2_solution: salt(G, "Fe2", "Cl"),
    znso4: salt(G, "Zn", "SO4"), al2so4: salt(G, "Al", "SO4"), ch3coona: salt(G, "Na", "CH3COO"),
    molten_nacl: salt(X, "Na", "Cl"), molten_kno3: salt(X, "K", "NO3"),

    zn: metal(J, "Zn", "Zn", 6), fe_powder: metal(J, "Fe", "Fe2", 7), fe_wire: metal(J, "Fe", "Fe2", 7),
    mg_ribbon: metal(J, "Mg", "Mg", 4), al_foil: metal(J, "Al", "Al", 5), cu_sheet: metal(J, "Cu", "Cu", 11),
    molten_iron: metal(X, "Fe", "Fe2", 7), molten_al: metal(X, "Al", "Al", 5),

    /* basic 只标「真能跟稀酸反应生成盐和水」的碱性氧化物。
       二氧化锰不算：它不溶于稀盐酸，跟浓盐酸反应放的是氯气，不属于这一类。 */
    mno2: oxide(J, "metal", "Mn"), cuo: oxide(J, "metal", "Cu", true), cao: oxide(J, "metal", "Ca", true),
    fe2o3: oxide(J, "metal", "Fe3", true), fe3o4: oxide(J, "metal", "Fe3", true),
    mgo: oxide(J, "metal", "Mg", true), al2o3: oxide(G, "metal", "Al", true),
    sio2: oxide(G, "acidic"),
    co2: oxide(J, "acidic"), dry_ice: oxide(J, "acidic"), so2_gas: oxide(G, "acidic"),
    no2_gas: oxide(G, "acidic"), co_gas: oxide(J, "neutral"), no_gas: oxide(G, "neutral"),

    hcl: acid(J, "Cl"), h2so4_dilute: acid(J, "SO4"), h2so4_conc: acid(J, "SO4"),
    hno3: acid(G, "NO3"), acetic_acid: acid(J, "CH3COO"), phosphoric_acid: acid(G, "PO4"),
    hcl_gas: acid(G, "Cl"),

    naoh: base(J, "Na"), caoh2: base(J, "Ca"), cuoh2: base(J, "Cu"), ammonia: base(G, "NH4"),
    koh: base(G, "K"), baoh2: base(G, "Ba"), feoh3: base(G, "Fe3"), molten_naoh: base(X, "Na"),
    nh3_gas: base(G, "NH4"),

    o2: {level: J, cls: "nonmetal", sym: "O"}, h2: {level: J, cls: "nonmetal", sym: "H"},
    n2: {level: J, cls: "nonmetal", sym: "N"}, iodine: {level: J, cls: "nonmetal", sym: "I"},
    liquid_o2: {level: G, cls: "nonmetal", sym: "O"}, liquid_n2: {level: G, cls: "nonmetal", sym: "N"},
    red_p: {level: J, cls: "nonmetal", sym: "P", combustible: true},
    sulfur: {level: J, cls: "nonmetal", sym: "S", combustible: true},
    carbon: {level: J, cls: "nonmetal", sym: "C", combustible: true, reducing: true},

    candle: {level: J, cls: "other", combustible: true}, splint: {level: J, cls: "other", combustible: true},
    cotton: {level: J, cls: "other", combustible: true}, h2o2: inert(J), bromine_water: inert(G),
    h2s_gas: inert(G),

    glucose: organic(J), sucrose: organic(J), starch: organic(J), cellulose: organic(J),
    fat: organic(J), protein: organic(J), soap: organic(J),
    alcohol: {level: J, cls: "organic", combustible: true}, methane: {level: J, cls: "organic", combustible: true},
    ethane: {level: G, cls: "organic", combustible: true}, ethylene: {level: G, cls: "organic", combustible: true},
    acetylene: {level: G, cls: "organic", combustible: true}, benzene: {level: G, cls: "organic", combustible: true},
    methanol: {level: G, cls: "organic", combustible: true}, ethyl_acetate: organic(G), acetone: organic(G),
    formaldehyde: organic(G), acetaldehyde: organic(G), phenol: organic(G), benzoic_acid: organic(G),
    ether: organic(G), chloroform: organic(G), ccl4: organic(G), bromoethane: organic(G),
    fructose: organic(G), urea: organic(G), glycerol: organic(G),

    phenolphthalein: {level: J, cls: "indicator"}, litmus: {level: J, cls: "indicator"},
    litmus_paper: {level: J, cls: "indicator"}, ph_paper: {level: J, cls: "indicator"},
    limewater: base(J, "Ca")
  };
  window.SubstanceTables = {
    J, G, X, CATION, ANION, ACT, saltFormula, saltName, soluble, PRECIP, TABLE
  };
})();
