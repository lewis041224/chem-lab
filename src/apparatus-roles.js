/* 器材语义表：判定只问角色，不问 id。
 *
 * 为什么要有这张表：以前「加一根导管结果就不成立」是因为判据写成了
 * `!s.instruments.includes("stopper_tube")`——那是把「结构」写进了「流程」。
 * 再加一件会导气的器材（冷凝管、干燥管），就得回到每个 if 里再补一条，
 * 补漏一处就出现「明明有出口却判成密闭」。
 *
 * 这张表只回答一件事：每件器材在体系里扮演什么角色。行为侧只允许问角色：
 *   - heat     提供热源
 *   - hold     能盛装（可作反应容器）
 *   - vent     让体系通气（导气出口）
 *   - collect  能接收气体 / 产物
 *   - measure  能给出读数
 *   - assist   夹持、搅拌、取样、覆盖这类辅助
 *
 * 新增器材只需要在这里加一行；判定逻辑一行都不用改。
 */
(function () {
  const ROLES = ["heat", "hold", "vent", "collect", "measure", "assist"];

  const TABLE = {
    test_tube:          {name: "试管",        roles: ["hold"]},
    beaker:             {name: "烧杯",        roles: ["hold"]},
    dropper:            {name: "胶头滴管",    roles: ["assist"], note: "移取液体"},
    alcohol_lamp:       {name: "酒精灯",      roles: ["heat"]},
    iron_stand:         {name: "铁架台",      roles: ["assist"], note: "夹持固定"},
    stopper_tube:       {name: "单孔塞与导管", roles: ["vent"], note: "导气出口"},
    water_trough:       {name: "水槽",        roles: ["hold", "collect"], note: "水封 / 排水集气"},
    gas_jar:            {name: "集气瓶",      roles: ["hold", "collect"]},
    cold_beaker:        {name: "干冷烧杯",    roles: ["hold"], note: "验水雾用，不当出口"},
    glass_rod:          {name: "玻璃棒",      roles: ["assist"], note: "搅拌 / 引流"},
    spatula:            {name: "药匙",        roles: ["assist"], note: "取样"},
    cover_glass:        {name: "玻璃片",      roles: ["assist"], note: "覆盖"},
    watch_glass:        {name: "表面皿",      roles: ["hold"]},
    evaporating_dish:   {name: "蒸发皿",      roles: ["hold"]},
    funnel:             {name: "漏斗",        roles: ["assist"], note: "过滤 / 导流，不作气体出口"},
    graduated_cylinder: {name: "量筒",        roles: ["hold", "measure"]},
    round_flask:        {name: "圆底烧瓶",    roles: ["hold"]},
    conical_flask:      {name: "锥形瓶",      roles: ["hold"]},
    condenser:          {name: "冷凝管",      roles: ["vent"], note: "导气并冷凝"},
    separatory_funnel:  {name: "分液漏斗",    roles: ["hold", "assist"]},
    thermometer:        {name: "温度计",      roles: ["measure"]},
    crucible:           {name: "坩埚",        roles: ["hold"]},
    crucible_tongs:     {name: "坩埚钳",      roles: ["assist"]},
    wire_gauze:         {name: "石棉网",      roles: ["assist"], note: "垫在容器下方均热"},
    combustion_spoon:   {name: "燃烧匙",      roles: ["hold", "assist"]},
    drying_tube:        {name: "干燥管",      roles: ["vent"], note: "导气并干燥"}
  };

  /* 试纸类读数的纸面用词。同一个 color_red，落在试纸上是「试纸变红」，
     落在溶液里才是「溶液变红」——对象换了，词就得换。
     这张表只此一份：容器读数行与结果卡都从这里取。以前两处各写一份，
     改一处忘另一处，就会出现卡上说纸、读数说溶液。 */
  const PAPER = {
    ph_paper: { color_red: "pH 试纸显橙红", color_blue: "pH 试纸显蓝绿" },
    litmus_paper: { color_red: "石蕊试纸变红", color_blue: "石蕊试纸变蓝" }
  };
  const PAPER_IDS = Object.keys(PAPER);
  const paperWord = (id, tag) => (PAPER[id] && PAPER[id][tag]) || "";

  /* 调用方传进来的可能是 Set（页面状态）、数组（规则/布景），统一成数组 */
  const list = value => Array.isArray(value) ? value.slice()
    : value && typeof value[Symbol.iterator] === "function" ? [...value] : [];

  function rolesOf(id) {
    const row = TABLE[id];
    return row ? row.roles.slice() : [];
  }
  /* 准入规则已拆（阶段 57）。这里记的不是「能装什么」，而是当初为什么会有
     这条规则、以及为什么拆掉——省得以后有人照着「教学规范」再加回来。

     原来量筒写 accepts:["liquid"]、燃烧匙写 accepts:["solid"]，投放时按物质
     的 phase 拒收，还会念一段「量筒只用来量液体……请到烧杯里配」。用户原话：
     「在真实世界中我也是想怎么装就怎么装物质，就是可能会爆炸什么之类，
      但是虚拟平台关系这个干什么？有仪器，有物质，能反应就行了。」

     这条批评是对的，而且和平台自己的立场一致：危险行为不拦、只如实说后果
     （见 HAZARDS 的「后果闸门」）。把「量筒不能配溶液」拦下来，等于在无数
     真的会出事的操作上闭嘴、却在这条不会出事的使用习惯上说教——既拦不住
     危险，又替学生做了本该由他试出来的判断。所以准入闸门整块删除：
     物质进哪件器材由学生决定，收不收不再由器材说了算。

     现在这里只留角色（heat/hold/vent/...）：角色回答「这件器材在体系里算
     什么」，不回答「学生能不能这么用」。 */
  function has(id, role) { return rolesOf(id).includes(role); }
  function of(insts, role) { return list(insts).filter(id => has(id, role)); }

  /* 灯够不够得着容器：水平不超过 40px，灯顶落在容器底附近（-20…90px）。
     容器被拖走、灯留在原处时就够不着——这是「位置参与判定」的唯一入口。
     没有布局信息时返回 null，调用方按旧语义处理，不会把「量不到」当成「没加热」。 */
  function heatReaches(lamp, vessels) {
    if (!lamp || !vessels || !vessels.length) return null;
    return vessels.some(vessel => {
      const gapX = Math.max(vessel.x - (lamp.x + lamp.w), lamp.x - (vessel.x + vessel.w));
      const gapY = lamp.y - (vessel.y + vessel.h);
      return gapX <= 40 && gapY >= -20 && gapY <= 90;
    });
  }

  /* 装置是否到位。这四件事以前只画不判：导管插没插进瓶口、集气瓶接没接上、
     铁架台夹没夹住、石棉网垫没垫。它们都是「关系」，不是「器材」，
     所以判据只能是几何——谁在谁的哪一侧、隔多远。
     三态：true 到位 / false 不到位 / null 量不到（台面上没这层，不参与）。
     量不到一律退回旧语义，不把「没量到」当成「没做」。 */
  function endInMouth(end, box) {
    if (!end || !box) return false;
    return end.x >= box.x - 6 && end.x <= box.x + box.w + 6
      && end.y >= box.y - 24 && end.y <= box.y + box.h;
  }
  /* 石棉网垫在容器下：横向压住容器，纵向贴着容器底。
     网高 40 余像素、和容器共用台面底边，所以「贴住」是容器底往上 50 到往下 12 这个带。 */
  function underAny(box, vessels) {
    if (!box || !vessels || !vessels.length) return null;
    return vessels.some(v => {
      const overlap = Math.min(box.x + box.w, v.x + v.w) - Math.max(box.x, v.x);
      const gap = box.y - (v.y + v.h);
      return overlap >= Math.min(box.w, v.w) * 0.4 && gap >= -50 && gap <= 12;
    });
  }
  /* 铁架台夹住容器：架子矩形与容器矩形相交（夹臂横过来压在容器上）。
     只挨着不算——纵向重叠要达到容器高度的一成才算「夹住」。 */
  function clampsAny(box, vessels) {
    if (!box || !vessels || !vessels.length) return null;
    return vessels.some(v => {
      const dx = Math.min(box.x + box.w, v.x + v.w) - Math.max(box.x, v.x);
      const dy = Math.min(box.y + box.h, v.y + v.h) - Math.max(box.y, v.y);
      return dx > 0 && dy >= Math.min(box.h, v.h) * 0.1;
    });
  }
  function mount(sel, layout) {
    const insts = list(sel && sel.instruments);
    const hose = (layout && layout.hose) || null;
    const hoseIn = hose ? endInMouth(hose.end, hose.dst) : null;
    const dstInst = hose && hose.dstInst;
    const anyVessel = Boolean(layout && layout.vessels && layout.vessels.length);
    return {
      hoseIn,
      /* 台面上到底有没有一根连着的导管。没传布局时是 null（不参与），
         传了布局却没有导管就是 false——这时候「由集气瓶收集」是句假话：
         学生选了塞子和集气瓶，瓶子里没水、管子也没接。 */
      hosePresent: hose ? true : (layout ? false : null),
      jarConnected: hose ? Boolean(hoseIn && dstInst && has(dstInst, "collect")) : null,
      standClamps: anyVessel && layout.stand ? clampsAny(layout.stand, layout.vessels) : null,
      gauzeUnder: anyVessel && layout.gauze ? underAny(layout.gauze, layout.vessels) : null,
      insts
    };
  }

  /* 体系通路：谁在加热、有没有出口、气体归谁。
     venting 只认真正的导气出口（有导管才说「经导管」）；
     open 更宽——有出口或有接收容器，都说明体系与外相通，不是封死的。
     layout 由台面提供（worldLab.benchLayout），缺省时位置项为 null。 */
  function route(sel, layout) {
    const insts = list(sel && sel.instruments);
    const heat = of(insts, "heat");
    const holds = of(insts, "hold");
    const vents = of(insts, "vent");
    const collects = of(insts, "collect").filter(id => !vents.includes(id));
    const heatPlaced = heatReaches(layout && layout.lamp, layout && layout.vessels);
    const heating = heat.length > 0 && holds.length > 0 && heatPlaced !== false;
    const fixtures = mount(sel, layout);
    return {
      insts, heat, holds, vents, collects, heating, heatPlaced,
      /* 受热不均：正在加热、石棉网又确实没垫上。
         它不改结论（少一张网不会让反应不发生），改的是「这样加热安不安全」，
         所以结果卡拿它决定是不是要出一段警示，而不是拿它否定规则命中。
         量不到石棉网时是 false，不冤枉。 */
      unevenHeat: heating && fixtures.gauzeUnder === false,
      /* 没被夹住：同一口径的第二件。灯亮着、容器却不在夹子里，
         玻璃不会因此破裂，但容器没有固定点——热的时候碰一下就翻。
         和石棉网一样不改结论，只决定要不要出警示；量不到就 false。 */
      unclamped: heating && fixtures.standClamps === false,
      venting: heating && vents.length > 0,
      open: vents.length > 0 || collects.length > 0,
      fixtures
    };
  }

  const nameOf = id => (TABLE[id] && TABLE[id].name) || id;

  /* 结果卡上的一句话：只说器材带来的事实，不替规则下结论。
     写「气体或蒸气」而不是「气体」：硫酸铜失水出的是水雾，说成气体就不实。
     返回空串表示这套器材没有可说的通路，卡片就不出这一段。
     传了台面布局才会说装置到不到位的那两句；没传（离线调用、内置自检）
     就不提，免得每个调用点都得喂几何。 */
  function routeNote(sel, layout) {
    const r = route(sel, layout);
    const f = r.fixtures;
    const names = r.collects.map(nameOf).join("、");
    const bits = [];
    if (r.venting) {
      if (r.collects.length) {
        if (f.hoseIn === false) {
          bits.push("受热产生的气体或蒸气经导管导出，但导管末端没有落在接收容器口内，按从管口排出计。");
        } else if (f.hosePresent === false) {
          /* 选了「单孔塞与导管」和集气瓶，台面上却没有一根连着的导管。
             以前这里照样写「由集气瓶收集」——那是把「选没选」当成了「接没接」。 */
          bits.push("受热产生的气体或蒸气经导管从管口排出：" + names + "在台面上，但没有接上导管，不计作已收集。");
        } else {
          bits.push("受热产生的气体或蒸气经导管导出，由" + names + "收集。");
        }
      } else {
        bits.push("受热产生的气体或蒸气经导管从管口排出。");
      }
    }
    if (r.heating) {
      /* 石棉网参与结论：不说「不规范」了事，说清会发生什么。
         少了它不会让反应不发生，所以不降级结论；后果是受热不均，
         这一点必须写出来，否则学生以为那张网可有可无。 */
      if (f.gauzeUnder === false) {
        bits.push("受热容器下面没有垫石棉网：容器直接受火，受热不均，玻璃可能破裂，应先垫一张石棉网再加热。");
      }
      if (f.standClamps === false) {
        /* 只说「没夹住」等于没说：夹子是固定点，没有它容器就是悬着的。 */
        bits.push("受热容器没有被铁架台夹住：容器没有固定点，加热时一碰就倒，"
          + "热液泼出来会烫伤人，应先用铁夹固定再加热。");
      }
    }
    return bits.join("");
  }

  window.ApparatusRoles = {
    ROLES: ROLES.slice(), TABLE, rolesOf, has, of, route, routeNote, mount, nameOf,
    PAPER, PAPER_IDS, paperWord
  };
})();
