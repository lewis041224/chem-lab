const WorldEngine = (() => {
  "use strict";

  // Water and table salt use grams. The rest of the chemistry uses relative model units.
  const materials = {
    water: ["水", "H₂O", "liquid"], salt: ["食盐", "NaCl", "solid"], sand: ["细砂", "SiO₂", "solid"],
    iron: ["铁片", "Fe", "solid"], copper: ["铜片", "Cu", "solid"], copperSalt: ["硫酸铜溶液", "CuSO₄", "reagent"],
    dryCopperSalt: ["无水硫酸铜", "CuSO₄", "solid"], limewater: ["澄清石灰水", "Ca(OH)₂", "reagent"],
    limestone: ["石灰石", "CaCO₃", "solid"], acid: ["稀酸样品", "H⁺", "reagent"],
    base: ["稀碱样品", "OH⁻", "reagent"], peroxide: ["过氧化氢试样", "H₂O₂", "reagent"],
    catalyst: ["二氧化锰", "MnO₂", "solid"], wax: ["蜡烛", "蜡", "solid"],
    co2: ["二氧化碳", "CO₂", "gas"], nitrogen: ["氮气", "N₂", "gas"], oxygen: ["氧气", "O₂", "gas"],
    litmus: ["紫色石蕊试液", "石蕊", "reagent"],
    /* 指示剂三件:石蕊、酚酞、pH 试纸。都按 reagent 处理——
       实际是蘸取或滴一两滴,模型里折成"往液体里加一份",量极少不影响体积。 */
    phenolphthalein: ["酚酞试液", "酚酞", "reagent"],
    litmusPaper: ["紫色石蕊试纸", "石蕊试纸", "reagent"],
    phPaper: ["pH 试纸", "pH 试纸", "reagent"],
    /* 乙酸乙酯：不溶于水，浮成一层。phase 用 organic 而不是 reagent——
       reagent 会自动配一份溶剂水，酯层却是自己一层液体。 */
    ethylAcetate: ["乙酸乙酯", "C₄H₈O₂", "organic"]
  };
  const containers = {
    cup: ["烧杯", 240], tube: ["试管", 60], dish: ["蒸发皿", 120], jar: ["集气瓶", 200]
  };
  const tools = {
    rod: "玻璃棒", filter: "漏斗和滤纸", warmer: "加热台", ph: "酸碱检测", scale: "电子天平",
    circuit: "导电检测器", electrodes: "水电解示意装置", cover: "隔绝空气罩", dropper: "滴管", splint: "带火星木条（示意）"
  };
  const products = {
    dissolvedSalt: "已溶解食盐", precipitate: "碳酸钙沉淀", hydratedSalt: "蓝色水合盐",
    rust: "铁锈", hydrogen: "氢气", ironSalt: "铁盐", calciumSalt: "可溶钙盐",
    bicarbonate: "碳酸氢盐", neutralSalt: "中和生成的盐", ethanol: "乙醇"
  };
  const name = id => materials[id]?.[0] || products[id] || id;

  const createWorld = () => ({ nextId: 1, vessels: [], elapsed: 0, escaped: {} });
  const amount = (contents, id) => contents[id] || 0;
  function change(contents, id, delta) {
    const next = amount(contents, id) + delta;
    if (next < 1e-9) delete contents[id];
    else contents[id] = next;
  }
  const find = (world, id) => world.vessels.find(vessel => vessel.id === id);
  const hasTool = (vessel, tool) => vessel.tools.includes(tool);
  const waterLoad = vessel => amount(vessel.contents, "water") + amount(vessel.contents, "dissolvedSalt") * .3;
  /* 导气时接收液分三种：澄清石灰水看浑浊，紫色石蕊看颜色，水只能靠 pH。
     三者都在本模型里；其它液体（溴水、酚酞等）不冒充。 */
  function receiverOf(vessel) {
    const c = vessel.contents;
    if (amount(c, "limewater") > 0) return "limewater";
    if (amount(c, "litmus") > 0) return "litmus";
    if (amount(c, "water") > 0) return "water";
    return "";
  }
  /* 酸碱余额:酸减碱,石灰水也算碱,溶解的二氧化碳按碳酸**加**进酸性一侧。
     carbonic 是「溶进去的 CO₂ 量」,它不是碱——写成减号会让通完 CO₂ 的水
     被判成碱性,石蕊也永远不变红。检测器(measure)、石蕊、酚酞、试纸都读这一个函数,
     不会出现「检测器说酸性、石蕊却不变红」这种自相矛盾的画面。 */
  const acidBalance = vessel => {
    const c = vessel.contents;
    return amount(c, "acid") - amount(c, "base") - amount(c, "limewater") + (vessel.carbonic || 0);
  };
  const TONE_EPS = 1e-5;
  /* pH 试纸不靠"红蓝紫"三档,它给人一个区间读数。
     区间按酸碱余额分档,和检测器共用 acidBalance,两者不会打架。
     这是示意的相对分档,不是真实 pH 计算——模型里没有活度常数。 */
  function phPaperReading(vessel) {
    const balance = acidBalance(vessel);
    if (balance >= 1.5) return "pH 约 1–2";
    if (balance >= .4) return "pH 约 3–5";
    if (balance > TONE_EPS) return "pH 约 6";
    if (balance >= -TONE_EPS) return "pH 约 7";
    if (balance > -.4) return "pH 约 8";
    if (balance > -1.5) return "pH 约 9–11";
    return "pH 约 12–13";
  }
  /* 显色:每种指示剂只在自己那行里定色,不在别处另算一套。
     neutral 是"液体本身显中性"时的颜色,空字符串表示这种指示剂在中性下无色。 */
  const indicators = {
    litmus: { name: "紫色石蕊", acid: "变红", base: "变蓝", neutral: "仍为紫色" },
    phenolphthalein: { name: "酚酞", acid: "仍无色", base: "变红", neutral: "仍无色" },
    litmusPaper: { name: "石蕊试纸", acid: "变红", base: "变蓝", neutral: "仍为紫色" }
  };
  /* 返回 {id,tone,label,text};没加指示剂返回 null。
     label 是颜色本身(给渲染层上色),text 是可以直接写进观察记录的一句话。 */
  function indicatorOf(vessel) {
    const c = vessel.contents;
    const balance = acidBalance(vessel);
    const tone = balance > TONE_EPS ? "acid" : balance < -TONE_EPS ? "base" : "neutral";
    if (amount(c, "phPaper") > 0) {
      const reading = phPaperReading(vessel);
      /* 「pH 约 1–2」去掉重复的那个 pH：一句话里出现两次读着别扭 */
      const short = reading.replace(/^pH 约 /, "");
      return { id: "phPaper", tone, label: short, text: "pH 试纸约 " + short };
    }
    for (const [id, tones] of Object.entries(indicators)) {
      if (amount(c, id) <= 0) continue;
      const verb = tones[tone];
      return { id, tone, label: verb, text: tones.name + verb };
    }
    return null;
  }
  /* 碳酸使石蕊变红:判据是「液体本身呈酸性」而不是「通过某种气」——
     N₂、O₂ 通多久都不会变红,稀盐酸则会。 */
  const litmusRed = vessel => {
    const reading = indicatorOf(vessel);
    return reading !== null && (reading.id === "litmus" || reading.id === "litmusPaper") && reading.tone === "acid";
  };
  const aqueous = new Set(["water", "dissolvedSalt", "copperSalt", "limewater", "acid", "base", "peroxide",
    "litmus", "phenolphthalein", "litmusPaper", "phPaper",
    "ironSalt", "calciumSalt", "bicarbonate", "neutralSalt"]);
  const strength = { cup: 1, tube: 1, dish: 2, jar: .35 };

  /* 基准速率：条件齐备时每个过程每时间单位推进的进度。
     只影响快慢的条件（催化剂、加热）不写在这里，写在现象库的 rate_factor 表，
     规则判定读同一份定义，避免模型在缓慢反应、规则却说条件不足。
     peroxide 定成 .1 而不是 .5：加二氧化锰后一份试样 20 秒左右才放完，
     一次「推进 10」之内还在冒泡。原来 .5 时 2 秒就结束，观察窗里只剩没加
     催化剂的那支在慢慢冒，画面看起来像「催化剂反而抑制反应」。 */
  const baseRate = { peroxide:.1, carbonate:.65, displacement:.085, hydration:.8,
    neutralization:.85, rust:.008, electrolysis:.25, combustion:.09, ester:.22 };
  const rateTable = typeof RATE_FACTORS === "undefined" ? { byProcess:{} } : RATE_FACTORS;
  function ratePresent(factor, vessel) {
    if (factor.kind === "material") return amount(vessel.contents, factor.modelRef) > 0;
    if (factor.kind === "tool") return vessel.tools.includes(factor.modelRef);
    return Boolean(vessel[factor.modelRef]);
  }
  function rateOf(process, vessel) {
    let factor = 1;
    for (const entry of (rateTable.byProcess || {})[process] || []) {
      if (entry.role === "accelerator" && !ratePresent(entry, vessel)) factor = Math.min(factor, entry.factor);
    }
    return baseRate[process] * factor;
  }

  function vessel(world, type) {
    if (!containers[type]) throw Error("请选择一种容器。");
    if (world.vessels.length >= 6) throw Error("台面最多可同时放置六个容器。");
    const entry = {
      id: world.nextId++, type, contents: {}, gas: {}, electrodeGas: {}, residue: {}, tools: [], outlet: null,
      stirring: false, warm: false, powered: false, shaded: false, burning: false,
      protected: false, gasThrough: null, oxygenReserve: 3, bubbles: 0, inletBubbles: 0, electrodeBubbles: 0,
      depositedCopper: 0, evaporated: 0, extinguished: 0, collected: 0, carbonic: 0,
      /* 放气痕迹：gasMade 记累计放出量，gasPeak 记最快一次每秒放出量。
         气泡一停，液体读数就只剩「清澈」，两支试管（加与不加催化剂）看不出一致；
         这两个数让「冒过了、冒得猛」这件已经发生的事留在容器上。 */
      gasMade: 0, gasPeak: 0,
      /* 表面状态：金属受热生成的氧化膜覆盖率（0 光洁 → 1 全黑）。
         它不改质量——氧化膜只有几层原子厚，称不出来，但看得见。
         以前「表面变黑」只是布景上的一条标记，撤销之后画面对不上模型。 */
      surface: { film: 0 },
      /* 液相分层：浮在上面的有机层有多少。peak 记"曾经有过多少"，
         用来区分"从来没有酯层"和"酯层已经水解掉了"。 */
      layers: { organic: 0, peak: 0 }
    };
    world.vessels.push(entry);
    return entry.id;
  }

  function add(target, id, quantity) {
    const material = materials[id];
    if (!material || !Number.isFinite(quantity) || quantity <= 0 || quantity > 200) throw Error("请填写有效的用量。");
    const phase = material[2];
    if (phase === "gas") {
      if (target.type !== "jar") throw Error("先把气体取到集气瓶，再用导气管通入待检液体。");
      change(target.gas, id, quantity);
      return;
    }
    const solvent = phase === "reagent" ? 2 * quantity : id === "water" ? quantity : 0;
    const addedLoad = id === "salt" ? quantity * .3 : 0;
    if (waterLoad(target) + solvent + addedLoad > containers[target.type][1]) throw Error("容器装不下这些材料。");
    change(target.contents, id, quantity);
    if (phase === "reagent") change(target.contents, "water", solvent);
    /* 酯不溶于水，加进去就是浮在上面的一层：有机层跟着 contents 走，
       两者永远同增同减，不会出现「库里有酯、画面上没有油层」的错位。 */
    if (id === "ethylAcetate") {
      target.layers ??= { organic: 0, peak: 0 };
      target.layers.organic += quantity;
      target.layers.peak = Math.max(target.layers.peak, target.layers.organic);
    }
  }

  function attach(target, tool) {
    if (!tools[tool]) throw Error("请选择一种器材。");
    if (!hasTool(target, tool)) target.tools.push(tool);
  }

  function measure(vessel, kind) {
    if (!hasTool(vessel, kind)) throw Error("先把对应的测量器材放到这个容器旁。");
    const c = vessel.contents;
    if (kind === "scale") {
      const water = amount(c, "water");
      const salt = amount(c, "dissolvedSalt");
      if (!water || Object.keys(c).some(id => !["water", "salt", "dissolvedSalt", "sand"].includes(id))) {
        throw Error("本模型的称量面板适用于水、食盐和砂。");
      }
      const solids = amount(c, "salt") + amount(c, "sand");
      return "水 " + fmt(water) + " g，已溶解食盐 " + fmt(salt) + " g，未溶固体 "
        + fmt(solids) + " g。盐水质量分数 " + fmt(100 * salt / (water + salt)) + "%。";
    }
    if (kind === "circuit") {
      if (amount(c, "iron") || amount(c, "copper")) return "探头接触金属片，指示灯亮。";
      return "探头没有接触金属片。当前模型的导电检测用于比较金属样品。";
    }
    if (kind === "splint") {
      const total = Object.values(vessel.gas).reduce((sum, quantity) => sum + quantity, 0);
      if (vessel.type !== "jar" || total < .05) throw Error("先把气体收集到集气瓶，再在这只瓶里检验。");
      return amount(vessel.gas, "oxygen") / total > .35
        ? "带火星木条复燃。" : "本次观察中没有复燃。";
    }
    if (!amount(c, "water")) throw Error("需要先取液体样品。");
    const modeled = ["water", "acid", "base", "limewater", "litmus", "phenolphthalein", "litmusPaper", "phPaper",
      "neutralSalt", "dissolvedSalt", "salt", "sand"];
    if (Object.keys(c).some(id => !modeled.includes(id))) throw Error("这个样品超出了当前酸碱检测模型。");
    /* 溶解的二氧化碳以碳酸计酸：这也是「通入水看不出变化、但 pH 读得出」的依据 */
    const balance = acidBalance(vessel);
    if (balance > TONE_EPS) return "酸性 · pH 小于 7";
    if (balance < -TONE_EPS) return "碱性 · pH 大于 7";
    return "近中性 · pH 约为 7";
  }

  function pour(source, target, fraction, filtered, drops = false) {
    if (source === target) throw Error("请另选一个接收容器。");
    if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) throw Error("请选择倒取比例。");
    if (filtered && !hasTool(source, "filter")) throw Error("先给来源容器装上漏斗和滤纸。");
    if (drops && !hasTool(source, "dropper")) throw Error("先把滴管装到取样容器旁。");
    const contents = source.contents;
    if (!amount(contents, "water")) throw Error("来源容器没有可倾倒的液体。");
    if (waterLoad(target) + waterLoad(source) * fraction > containers[target.type][1]) throw Error("接收容器空间不足，先少倒一些。");
    for (const [id, qty] of Object.entries(contents)) {
      if (["wax", "iron", "copper", "rust"].includes(id) || (drops && !aqueous.has(id))) continue;
      const moved = qty * fraction;
      change(contents, id, -moved);
      change(filtered && !aqueous.has(id) ? source.residue : target.contents, id, moved);
    }
  }

  function linkGas(source, target) {
    if (source === target || target.type !== "jar") throw Error("请选择另一只集气瓶作为接收容器。");
    source.outlet = target.id;
  }

  function bubble(source, target) {
    if (source === target || source.type !== "jar") throw Error("气体需要从另一只集气瓶通入。");
    if (target.gasThrough !== null) throw Error("请先停止当前通气。");
    if (!amount(target.contents, "water")) throw Error("接收容器里没有液体。");
    if (!Object.entries(source.gas).some(([gas, qty]) => gas !== "hydrogen" && qty > 0)) throw Error("集气瓶中没有本实验可通入的气体。");
    target.gasThrough = source.id;
  }

  function stopGas(vessel) {
    if (vessel.gasThrough === null) return;
    vessel.gasThrough = null;
    vessel.bubbles = Math.max(0,vessel.bubbles-(vessel.inletBubbles ?? vessel.bubbles));
    vessel.inletBubbles = 0;
  }

  function detach(vessel,tool) {
    const state = {rod:"stirring",warmer:"warm",electrodes:"powered",cover:"shaded"}[tool];
    if (state && vessel[state]) toggle(vessel,state);
    vessel.tools = vessel.tools.filter(id=>id!==tool);
  }

  function release(world, source, gas, quantity) {
    const connected = find(world, source.outlet);
    change(connected?.gas || world.escaped, gas, quantity);
    /* 排水法：接收瓶先装满水，气体进去多少，水就排出多少。
       液面下降本身就是收集到的证据，不再另画一个「已收集」的符号。 */
    if (connected && connected.type === "jar" && amount(connected.contents, "water") > 0) {
      const drained = Math.min(amount(connected.contents, "water"), quantity * 2);
      change(connected.contents, "water", -drained);
      change(world.escaped, "water", drained);
      connected.collected += quantity;
    }
  }

  function extent(contents, inputs, outputs, speed) {
    const step = Math.min(speed, ...Object.entries(inputs).map(([id, ratio]) => amount(contents, id) / ratio));
    if (step <= 0) return 0;
    for (const [id, ratio] of Object.entries(inputs)) change(contents, id, -ratio * step);
    for (const [id, ratio] of Object.entries(outputs)) change(contents, id, ratio * step);
    return step;
  }

  function dissolve(vessel, dt) {
    const c = vessel.contents;
    const water = amount(c, "water");
    const dissolved = amount(c, "dissolvedSalt");
    const capacity = water * .36;
    if (dissolved > capacity) {
      change(c, "dissolvedSalt", capacity - dissolved);
      change(c, "salt", dissolved - capacity);
      return;
    }
    const speed = (vessel.stirring ? .70 : .19) * (vessel.warm ? 1.35 : 1);
    const dissolvedNext = Math.min(amount(c, "salt"), Math.max(0, capacity - dissolved), speed * dt);
    change(c, "salt", -dissolvedNext);
    change(c, "dissolvedSalt", dissolvedNext);
  }

  function advance(world, dt) {
    world.elapsed += dt;
    for (const vessel of world.vessels) {
      if (vessel.unsupported) continue;
      const c = vessel.contents;
      vessel.bubbles = 0;
      vessel.inletBubbles = 0;
      vessel.electrodeBubbles = 0;
      if (vessel.warm && amount(c, "water")) {
        const evaporated = Math.min(amount(c, "water"), strength[vessel.type] * 1.25 * dt);
        change(c, "water", -evaporated);
        change(world.escaped, "water", evaporated);
        vessel.evaporated += evaporated;
      }
      dissolve(vessel, dt);

      const oxygen = extent(c, {peroxide:2}, {water:2}, rateOf("peroxide", vessel) * dt);
      const carbon = extent(c, {limestone:1, acid:2}, {calciumSalt:1, water:1}, rateOf("carbonate", vessel) * dt);
      if (oxygen) release(world, vessel, "oxygen", oxygen);
      if (carbon) release(world, vessel, "co2", carbon);
      vessel.bubbles += oxygen + carbon;
      if (oxygen + carbon > 0) {
        vessel.gasMade += oxygen + carbon;
        /* 按每秒折算，不受 tick 步长影响：同一条规则换 fps 也得到同一个峰值 */
        vessel.gasPeak = Math.max(vessel.gasPeak, (oxygen + carbon) / Math.max(dt, 1e-6));
      }

      const air = find(world, vessel.gasThrough);
      if (air && !air.unsupported) {
        const viable = Object.entries(air.gas).filter(([id]) => id !== "hydrogen");
        const total = viable.reduce((sum, [, qty]) => sum + qty, 0);
        if (total) {
          const flowing = Math.min(total, .55 * dt);
          vessel.bubbles += flowing;
          vessel.inletBubbles = flowing;
          for (const [id, qty] of viable) {
            const dose = flowing * qty / total;
            change(air.gas, id, -dose);
            if (id !== "co2") {
              change(world.escaped, id, dose);
              continue;
            }
            /* CO₂ 的去向由接收液决定：石灰水生成碳酸钙沉淀；水（含石蕊试液）
               溶解成碳酸；两者都没有，就只是穿过液体逸出。 */
            const lime = amount(c, "limewater");
            if (lime > 0) {
              const before = amount(c, "precipitate");
              const formed = Math.min(dose, lime);
              change(c, "limewater", -formed);
              change(c, "precipitate", formed);
              const removed = Math.min(before, dose - formed);
              change(c, "precipitate", -removed);
              change(c, "bicarbonate", removed);
              change(world.escaped, "co2", dose - formed - removed);
            } else if (amount(c, "water") > 0) {
              /* 溶解不消耗水：碳酸按溶解的气体记，pH 与石蕊读同一项 */
              vessel.carbonic = Math.min(amount(c, "water") * 2, (vessel.carbonic || 0) + dose);
              change(world.escaped, "co2", dose);
            } else {
              change(world.escaped, "co2", dose);
            }
          }
        } else vessel.gasThrough = null;
      }

      vessel.depositedCopper += extent(c, {iron:1, copperSalt:1}, {copper:1, ironSalt:1}, rateOf("displacement", vessel) * dt);
      extent(c, {dryCopperSalt:1, water:5}, {hydratedSalt:1}, rateOf("hydration", vessel) * dt);
      extent(c, {acid:1, base:1}, {neutralSalt:1, water:1}, rateOf("neutralization", vessel) * dt);
      /* 酯的碱性水解：酯层与碱按 1:1 消耗，生成盐（和乙醇）。
         油层高度就是 layers.organic，水解多少就少多少，不比另记一份标记。 */
      const hydrolyzed = extent(c, {ethylAcetate:1, base:1}, {neutralSalt:1, ethanol:1}, rateOf("ester", vessel) * dt);
      if (hydrolyzed) {
        vessel.layers ??= { organic: 0, peak: 0 };
        vessel.layers.organic = Math.max(0, vessel.layers.organic - hydrolyzed);
      }
      /* 受热的铁在空气里长出一层氧化膜：只改表面覆盖率，不改质量。
         泡在液体里（隔了氧）或罩住空气时都不发生。 */
      if (vessel.warm && !vessel.protected && amount(c, "iron") > 0 && !amount(c, "water")) {
        vessel.surface ??= { film: 0 };
        vessel.surface.film = Math.min(1, vessel.surface.film + .45 * dt);
      }

      if (!vessel.protected && amount(c, "water") > 0 && !amount(c, "copperSalt") && !amount(c, "ironSalt")) {
        const available = vessel.shaded ? vessel.oxygenReserve : Infinity;
        const rusted = extent(c, {iron:1}, {rust:1}, Math.min(available, rateOf("rust", vessel) * dt));
        if (vessel.shaded) vessel.oxygenReserve -= rusted;
      }
      if (vessel.powered && amount(c, "water") >= 2) {
        const split = extent(c, {water:2}, {}, rateOf("electrolysis", vessel) * dt);
        vessel.electrodeGas ??= {};
        change(vessel.electrodeGas, "hydrogen", 2 * split);
        change(vessel.electrodeGas, "oxygen", split);
        vessel.electrodeBubbles = 3 * split;
        vessel.bubbles += vessel.electrodeBubbles;
      }
      if (vessel.burning) {
        /* 瓶里已经有二氧化碳时，火焰不再继续烧：CO₂ 不支持燃烧 */
        if (amount(vessel.gas, "co2") > 0) {
          vessel.burning = false;
          vessel.extinguished = 1;
        } else {
          const burned = Math.min(amount(c, "wax"), rateOf("combustion", vessel) * dt, vessel.shaded ? vessel.oxygenReserve : Infinity);
          if (vessel.shaded) vessel.oxygenReserve = Math.max(0, vessel.oxygenReserve - burned * 9);
          change(c, "wax", -burned);
          if (!amount(c, "wax") || vessel.oxygenReserve <= 0) vessel.burning = false;
        }
      }
    }
  }

  function tick(world, dt, beforeStep) {
    if (!Number.isFinite(dt) || dt <= 0 || dt > 60) throw Error("请选择有效的模拟时间。");
    world.vessels.forEach(vessel => { vessel.evaporated=0; });
    for (let remaining = dt; remaining > 1e-9; remaining -= .25) {
      beforeStep?.();
      advance(world, Math.min(.25, remaining));
    }
  }

  function toggle(vessel, action) {
    const settings = {
      stirring: ["rod", "先装上玻璃棒。"], warm: ["warmer", "先装上加热台。"],
      powered: ["electrodes", "先接入电解示意装置。"], shaded: ["cover", "先准备隔绝空气罩。"]
    };
    if (settings[action] && !hasTool(vessel, settings[action][0])) throw Error(settings[action][1]);
    if (action === "powered" && !vessel.powered && amount(vessel.contents, "water") < 2) {
      throw Error("电解装置需要至少 2 个相对量的水才能接通，先向容器里加水。");
    }
    /* 加热台现在覆盖三件事：水的蒸发、金属表面氧化、酯的碱性水解。
       这三件事都有模型，别的液体（酸、碱样品、过氧化氢）加热后会发生什么
       本模型答不上来，宁可不收这个操作，也不假装蒸发了。 */
    const heatable = new Set(["water", "salt", "dissolvedSalt", "sand", "iron", "copper", "wax",
      "ethylAcetate", "base", "neutralSalt", "ethanol"]);
    if (action === "warm" && !vessel.warm && Object.keys(vessel.contents).some(id => !heatable.has(id))) {
      throw Error("加热模型只覆盖蒸发、金属表面氧化和酯的水解。");
    }
    if (action === "burning" && !vessel.burning) {
      if (vessel.shaded || !amount(vessel.contents, "wax") || amount(vessel.contents, "water") > 0) {
        throw Error("当前蜡烛缺少燃烧条件。检查有无燃料、空气和液体浸没。");
      }
    }
    vessel[action] = !vessel[action];
    if (action === "burning" && vessel.burning) vessel.extinguished = 0;
    if (action === "shaded" && !vessel.shaded) vessel.oxygenReserve = 3;
    if (action === "powered" && !vessel.powered) {
      vessel.bubbles = Math.max(0,vessel.bubbles-(vessel.electrodeBubbles ?? vessel.bubbles));
      vessel.electrodeBubbles = 0;
    }
  }

  const describe = vessel => WorldPhenomena.describe(vessel);

  const organicOf = vessel => Math.max(0, vessel.layers?.organic || 0);
  const organicPeak = vessel => Math.max(0, vessel.layers?.peak || 0);
  const filmOf = vessel => Math.max(0, Math.min(1, vessel.surface?.film || 0));

  /* 现象库的 model_op 落到这里：一条规则的结论要真的改变世界，画面再从世界
     派生。以前规则只往台面写一条显示标记，世界没变——推进一个时间单位，
     熄灭的蜡烛会自己又着起来，撤销之后画面也退不回去。 */
  const effects = {
    /* 熄灭：火焰没了，而且是被"熄灭"的（不是烧完了） */
    douse(vessel) {
      vessel.burning = false;
      vessel.extinguished = 1;
    },
    /* 表面氧化：一层膜覆盖整个表面，质量不变 */
    oxide_surface(vessel) {
      vessel.surface ??= { film: 0 };
      vessel.surface.film = 1;
    },
    /* 酯的碱性水解：有机层按 1:1 消耗酯与碱，生成盐与乙醇 */
    hydrolyze(vessel) {
      vessel.layers ??= { organic: 0, peak: 0 };
      const layer = vessel.layers.organic || amount(vessel.contents, "ethylAcetate");
      const take = Math.min(layer, amount(vessel.contents, "base"), amount(vessel.contents, "ethylAcetate"));
      if (take <= 0) return false;
      change(vessel.contents, "ethylAcetate", -take);
      change(vessel.contents, "base", -take);
      change(vessel.contents, "neutralSalt", take);
      change(vessel.contents, "ethanol", take);
      vessel.layers.organic = Math.max(0, layer - take);
      return true;
    }
  };

  const fmt = n => (Math.round(n * 100) / 100).toString();
  /* products 表对外暴露：不是为了让 UI 拼名字（那是 name() 的事），
     而是让 lint R15 能真的读到"引擎会产出哪些产物"，去核对台面有没有说法。
     一张只存在于闭包里的表，谁都没法校验。 */
  return { materials, products, containers, tools, name, createWorld, find, vessel, add, attach, detach, measure, pour,
    linkGas, bubble, stopGas, tick, toggle, describe, amount, fmt, rateOf, ratePresent, receiverOf, litmusRed,
    acidBalance, indicatorOf, phPaperReading,
    effects, organicOf, organicPeak, filmOf };
})();
