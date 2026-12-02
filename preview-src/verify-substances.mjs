import assert from "node:assert/strict";
import { verifyOrganic } from "./verify-organic.mjs";

/* 阶段 6：物质层（类别 + 反应算子）。
   目标不是「多背几条规则」，而是让「加一种物质就得多写一条规则」这件事消失：
   物质带类别，类别决定反应类型，反应类型给出可预期的那几个现象。

   两条底线先钉在这里：
   1) 已写的 35 条规则优先，推断不许抢规则的结论；
   2) 推断出来的结论必须自带「按反应类型推断」，不能伪装成教材结论。
   还有一条同样重要：推不出来就老实说推不出来，不许硬凑一个现象。 */
export async function verifySubstances({ev, click, delay}) {
  const api = await ev(`(()=>{
    const L=window.SubstanceLayer;
    if(!L) return {missing:true};
    const lib=LAB_CORE.SUBSTANCES.map(x=>x.id);
    const ids=Object.keys(L.TABLE||{});
    const levels={};
    ids.forEach(id=>{ const lv=L.TABLE[id].level; levels[lv]=(levels[lv]||0)+1; });
    return {
      missing:false,
      libTotal:lib.length,
      tableTotal:ids.length,
      noEntry:lib.filter(id=>!L.TABLE[id]),
      extra:ids.filter(id=>!lib.includes(id)),
      levels,
      hcl:L.levelOf("hcl"),
      benzene:L.levelOf("benzene"),
      moltenIron:L.levelOf("molten_iron"),
      soda:L.describe("na2co3"),
      cuo:L.TABLE.cuo.cls,
      zn:L.TABLE.zn.cls,
      kmno4:L.TABLE.kmno4.cls
    };
  })()`);
  assert.equal(api.missing, false, "要把物质层挂成 window.SubstanceLayer");
  assert.deepEqual(api.noEntry, [], "每一种物质都要有学段与类别，漏一种就是一个黑洞");
  assert.deepEqual(api.extra, [], "表里不能出现物质库没有的 id");
  assert.equal(api.tableTotal, api.libTotal, "表要跟物质库一一对应");
  assert.deepEqual(Object.keys(api.levels).sort(), ["初中", "高中", "超纲"].sort(), "学段只有这三个值");
  assert.ok(api.levels["初中"] > 0 && api.levels["高中"] > 0 && api.levels["超纲"] > 0, "三段都要有代表作");

  assert.equal(api.hcl, "初中");
  assert.equal(api.benzene, "高中", "苯是高中选修内容");
  assert.equal(api.moltenIron, "超纲", "熔融铁不是中学试剂，要如实标超纲");
  assert.match(api.soda, /碳酸钠/);
  assert.match(api.soda, /盐/);
  assert.match(api.soda, /可溶/);
  assert.equal(api.cuo, "oxide");
  assert.equal(api.zn, "metal");
  assert.equal(api.kmno4, "salt");

  /* 已写的规则优先：R03 仍是 R03，不许被推断抢走 */
  const keep = await ev(`LAB_CORE.resolve({substances:["cuso4_crystal"],vessel:"tube",
    instruments:["test_tube","alcohol_lamp"],action:"heat"},{llmEnabled:false})`);
  assert.equal(keep.level, "rule");
  assert.equal(keep.rule.id, "R03", "有规则就用规则，推断只补空档");
  assert.ok(!keep.rule.inferred, "规则结论不能带推断标记");

  /* 规则库没写的组合：碳酸钠 + 稀盐酸，属于「碳酸盐 + 酸」这一类 */
  const infer = await ev(`LAB_CORE.resolve({substances:["na2co3","hcl"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(infer.level, "rule", "推断也要给结论，不能退回无法推演");
  assert.equal(infer.rule.inferred, true, "推断结论必须带标记");
  assert.ok((infer.rule.tags || []).includes("bubbles"), "碳酸盐遇酸要出气泡");
  assert.match(infer.rule.inferNote, /按反应类型推断/, "说明里要写清这是按类型推的");
  assert.match(infer.rule.equation, /CO₂/, "要给方程式或文字表达式");

  /* 两种可溶盐溶液交换成分生成沉淀：氯化铁溶液 + 硝酸银溶液 */
  const precip = await ev(`LAB_CORE.resolve({substances:["fecl3","agno3_solution"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(precip.rule.inferred, true);
  assert.ok((precip.rule.tags || []).includes("precipitate"), "要判出沉淀");
  assert.match(precip.rule.text, /氯化银/, "要说清生成了什么");

  /* 两种固体盐混在一起：没有水，离子走不动，按类型可以判「不反应」。
     这一对的特别之处在于配成溶液就会沉淀，所以结论必须把两个半句都说完，
     只说「不反应」会让学生记错。 */
  const dry = await ev(`LAB_CORE.resolve({substances:["bacl2","na2so4"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(dry.level, "rule", "两个固体盐混合不会生成沉淀，这一条可判");
  assert.equal(dry.rule.verdict, "negative", "固体混固体给否定结论，但要说清为什么");
  assert.match(dry.rule.title, /直接混合/, "标题要点出是「这样放」不反应，不是这两种盐不反应");
  assert.match(dry.rule.text, /配成溶液.*硫酸钡|硫酸钡.*沉淀/,
    "要把「配成溶液后会沉淀」一起说完，实际：" + JSON.stringify(dry.rule.text));

  /* 金属活动性不够就不反应：铜 + 稀盐酸。
     「不跟稀盐酸反应」是一条确定的结论，不该和「我们没写这条规则」混成同一句
     「无法推演」——那会被读成「这两种东西没反应」，方向正好相反。 */
  const noReact = await ev(`LAB_CORE.resolve({substances:["cu_sheet","hcl"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(noReact.level, "rule", "铜排在氢后不与稀盐酸反应，这是可判的否定结论");
  assert.equal(noReact.rule.verdict, "negative", "否定结论要单独标记，不能伪装成「已发生反应」");
  assert.ok((noReact.rule.tags || []).includes("no_change"), "现象标签是「无明显变化」");

  /* 完全无关的两种：氯化钠 + 葡萄糖 */
  const nothing = await ev(`LAB_CORE.resolve({substances:["nacl","glucose"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(nothing.level, "fallback", "推不出来就退回无法推演，不许编");

  /* 有物质、没容器：该说的是「还缺仪器」，不能越过去直接给结论 */
  const noVessel = await ev(`LAB_CORE.resolve({substances:["na2co3","hcl"],vessel:"",
    instruments:[],action:"mix"},{llmEnabled:false})`);
  assert.equal(noVessel.level, "fallback", "没有容器时不该推断出气泡，应先提示缺仪器");

  /* 危险闸门在推断之前：红磷 + 高锰酸钾不能因为「推断」绕过拦截 */
  const hazard = await ev(`LAB_CORE.resolve({substances:["red_p","kmno4"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(hazard.level, "hazard", "危险组合永远先于推断");

  /* 溶液反应的门槛：固体混固体不算，固体可溶盐加进溶液里就算。
     学生台上多半是「固体试剂 + 配好的溶液」，不是两瓶溶液。
     这一步只改「算不算在溶液里」，不放宽沉淀判据。 */
  const solidInLiquid = await ev(`LAB_CORE.resolve({substances:["cuso4_solution","bacl2"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(solidInLiquid.level, "rule",
    "可溶盐加进溶液里会溶解，实测 " + JSON.stringify(solidInLiquid.level));
  assert.equal(Boolean(solidInLiquid.rule && solidInLiquid.rule.inferred), true,
    "这条是推断，不是教材单条");
  assert.match(solidInLiquid.rule.text || "", /硫酸钡|沉淀/,
    "要说清生成了沉淀，实际：" + JSON.stringify(solidInLiquid.rule && solidInLiquid.rule.text));

  /* 结晶水盐自带水，「没有水所以不反应」这句话说不得：仍返回「不知道」 */
  const dryWet = await ev(`LAB_CORE.resolve({substances:["cuso4_crystal","bacl2"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(dryWet.level, "fallback",
    "带结晶水的盐本身就有水，不能按「两种固体」判不反应，实际：" + JSON.stringify(dryWet.level));

  /* 抽查抓到的三处：熔融金属浸进溶液、结晶水在方程式里被抹掉、醋酸钠写成 NaCH₃COO。 */
  const molten = await ev(`LAB_CORE.resolve({substances:["molten_iron","agno3_solution"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(molten.level, "fallback",
    "熔融铁不是「浸在溶液里的金属」，不能按置换讲");

  const moltenBase = await ev(`LAB_CORE.resolve({substances:["molten_naoh","hcl"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(moltenBase.level, "fallback",
    "熔融氢氧化钠不是「氢氧化钠溶液」，熔融态一律不进溶液类算子");

  const crystal = await ev(`LAB_CORE.resolve({substances:["cuso4_crystal","naoh"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(crystal.level, "fallback",
    "结晶水盐的方程式会丢掉 5 个水，宁可不推");

  const acetate = await ev(`LAB_CORE.resolve({substances:["na2co3","acetic_acid"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.match(acetate.rule ? acetate.rule.equation : "", /CH₃COONa/,
    "醋酸钠按教材写成 CH₃COONa，不是 NaCH₃COO，实际：" + JSON.stringify(acetate.rule && acetate.rule.equation));

  /* ---- 阶段 11：「不反应」与「我们不知道」是两句话 -------------------
     以前两者都落到「无法推演 · 本地规则未收录」。学生读成「这两种东西没反应」，
     其实多数时候只是我们没写这条规则。现在只对「按类别判据能确定不发生」的
     少数组合给否定结论，其余一律仍说不知道：把不知道说成不反应，比不说更糟。 */
  const negHcl = await ev(`LAB_CORE.resolve({substances:["cu_sheet","hcl"],
    vessel:"tube",instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.match(negHcl.rule.text || "", /没有气泡|不产生气泡/,
    "否定结论要写学生看得见的现象，实际：" + JSON.stringify(negHcl.rule && negHcl.rule.text));
  assert.equal(negHcl.rule.equation, undefined, "不反应就没有方程式，不许硬凑一个");
  assert.match(negHcl.rule.basis || "", /氢/, "要给出依据：活动性排在氢后");
  assert.equal(negHcl.rule.inferredBy, "金属 + 稀酸（氢后）", "要能说清是按哪条判据判的");

  /* 两种酸混合、两种可溶碱混合：都不生成新物质 */
  const twoAcid = await ev(`LAB_CORE.resolve({substances:["hcl","h2so4_dilute"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(twoAcid.rule && twoAcid.rule.verdict, "negative",
    "稀盐酸与稀硫酸混合不反应，实际：" + JSON.stringify(twoAcid.level));
  assert.equal(twoAcid.rule.inferredBy, "酸 + 酸", "判据名要能对得上");

  const twoBase = await ev(`LAB_CORE.resolve({substances:["naoh","koh"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(twoBase.rule && twoBase.rule.verdict, "negative",
    "两种可溶碱混合不反应，实际：" + JSON.stringify(twoBase.level));
  assert.equal(twoBase.rule.inferredBy, "碱 + 碱", "判据名要能对得上");

  /* 两种可溶盐，交换后两种产物都易溶：复分解三个条件一个都不满足。
     用「硝酸银溶液 + 硝酸钾」而不是两瓶固体，才走得到溶液这条判据。 */
  const saltPair = await ev(`LAB_CORE.resolve({substances:["agno3_solution","kno3"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(saltPair.rule && saltPair.rule.verdict, "negative",
    "硝酸银溶液与硝酸钾溶液混合不反应，实际：" + JSON.stringify(saltPair.level));
  assert.equal(saltPair.rule.inferredBy, "可溶盐 + 可溶盐（无沉淀）", "判据名要能对得上");
  assert.match(saltPair.rule.basis || "", /沉淀/,
    "依据要落到复分解反应的条件上，实际：" + JSON.stringify(saltPair.rule.basis));

  /* 微溶的硫酸银不算「都易溶」：这一对仍不判否定，交回无法推演。
     用的是溶液对（硝酸银溶液 + 硫酸钠溶液），才走得到「两种可溶盐」这条判据；
     硫酸银微溶、颜色又没登记，既不能说沉淀，也不能说不反应。 */
  const slightly = await ev(`LAB_CORE.resolve({substances:["agno3_solution","na2so4"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(slightly.level, "fallback",
    "硫酸银微溶，不能判「两种产物都易溶所以不反应」，实际：" + JSON.stringify(slightly.level));

  /* 同一对换成「硝酸钙 + 硫酸钠」两种固体：交换会得到微溶的硫酸钙，
     半句话说不完整（既不能说沉淀，也不能说不反应），退回不知道。 */
  const halfSentence = await ev(`LAB_CORE.resolve({substances:["cano32","na2so4"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(halfSentence.level, "fallback",
    "微溶产物说不出颜色，半句话就不说，实际：" + JSON.stringify(halfSentence.level));

  /* 两种固体盐、交换后也都易溶：这才是纯粹的不反应 */
  const dryPair = await ev(`LAB_CORE.resolve({substances:["nacl","kno3"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(dryPair.rule && dryPair.rule.verdict, "negative",
    "氯化钠与硝酸钾两种固体直接混合不反应，实际：" + JSON.stringify(dryPair.level));
  assert.equal(dryPair.rule.inferredBy, "固体盐 + 固体盐", "判据名要能对得上");
  assert.match(dryPair.rule.text, /没有水|同样看不到沉淀/,
    "结论要把「没有水」或「配成溶液也不沉淀」说到，实际：" + JSON.stringify(dryPair.rule.text));

  /* ---- 阶段 20：加水不许让结论变差 -----------------------------------
     同一对可溶盐，干混有结论、加水反而「无法推演」——这是上轮漏掉的不一致：
     推断入口认「两试剂 + 水」是溶剂，否定入口只认恰好两种物质。 */
  const wetPair = await ev(`LAB_CORE.resolve({substances:["nacl","kno3","water"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(wetPair.rule && wetPair.rule.verdict, "negative",
    "氯化钠与硝酸钾加水后仍不反应，不能因为多加了水就退回无法推演，实际："
    + JSON.stringify(wetPair.level));
  assert.match(wetPair.rule.text || "", /溶液|澄清/,
    "加水后说的是「两种溶液混合」，实际：" + JSON.stringify(wetPair.rule.text));

  /* 碳酸钠 + 氯化钡两种固体：这是「复分解需要溶液」最常被演示的一对，
     以前干混什么都不说（碳酸根不在「静默酸根」白名单里），学生只能看到「无法推演」。 */
  const sodaDry = await ev(`LAB_CORE.resolve({substances:["na2co3","bacl2"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(sodaDry.rule && sodaDry.rule.verdict, "negative",
    "两种固体直接混合不反应，这一对要能判，实际：" + JSON.stringify(sodaDry.level));
  assert.match(sodaDry.rule.text, /碳酸钡/,
    "要说出配成溶液后生成什么，实际：" + JSON.stringify(sodaDry.rule.text));
  assert.match(sodaDry.rule.text, /配成溶液|加水/,
    "要把「换个做法就行」说出来，实际：" + JSON.stringify(sodaDry.rule.text));

  /* 同一对加水之后必须转成正面结论：两个入口对同一组物质不能各说各话 */
  const sodaWet = await ev(`LAB_CORE.resolve({substances:["na2co3","bacl2","water"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(sodaWet.level, "rule", "加水后要能推，实际：" + JSON.stringify(sodaWet.level));
  assert.ok(((sodaWet.rule && sodaWet.rule.tags) || []).includes("precipitate"),
    "加水后应判出沉淀，实际：" + JSON.stringify(sodaWet.rule && sodaWet.rule.tags));
  assert.notEqual(sodaWet.rule && sodaWet.rule.verdict, "negative",
    "加了水就不再是「两种固体」，不许沿用干混的否定结论");

  /* 双水解不在「只生成沉淀」之列：碳酸钠 + 氯化铵两种固体仍是「不知道」。
     配成溶液后放的是氨气与二氧化碳，不是一句「生成沉淀」能盖住的——
     判据靠「没有沉淀时只对安静酸根开口」把它挡在外面。 */
  const hydrolyze = await ev(`LAB_CORE.resolve({substances:["na2co3","nh4cl"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(hydrolyze.level, "fallback",
    "弱酸根遇铵根走双水解，不能说「只是不反应」，实际：" + JSON.stringify(hydrolyze.level));

  /* 沉淀颜色查不到就闭嘴：碳酸镁没有登记颜色，这句话说不完整，
     宁可不给结论，也不能说「生成白不白说不清的碳酸镁」。 */
  const noColor = await ev(`LAB_CORE.resolve({substances:["na2co3","mgcl2"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(noColor.level, "fallback",
    "产物颜色没登记就不能描述现象，实际：" + JSON.stringify(noColor.level));

  /* 同一对加水之后，更不许再借用「两种固体直接混合」那句话：
     加了水就是溶液，离子的处境变了，条件说明也变了。
     这一条直接问否定判据本身，而不是走 resolve——resolve 里推断排在前面，
     正面结论会先命中，把这条判据的边界挡住看不见。 */
  const wetNoColor = await ev(`LAB_CORE.resolve({substances:["na2co3","mgcl2","water"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(wetNoColor.level, "fallback",
    "加了水之后不能用干混的判据说话，实际：" + JSON.stringify(wetNoColor)) ;

  const dryJudge = await ev(`(()=>{const n=window.SubstanceNegatives.refute(
    {substances:["na2co3","bacl2","water"],instruments:["test_tube"],action:"mix"});
    return n?{title:n.title,text:n.text}:null;})()`);
  assert.equal(dryJudge, null,
    "否定判据自己也不许在加水的情形下继续说「两种固体直接混合」，实际：" + JSON.stringify(dryJudge));

  /* 高锰酸钾与氯化钠：交换产物都易溶，但酸根不是「安静酸根」，
     而且高锰酸钾受热会分解、遇还原性物质会氧化，「不反应」这句话对它不成立。 */
  const oxidizing = await ev(`LAB_CORE.resolve({substances:["kmno4","nacl"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(oxidizing.level, "fallback",
    "高锰酸钾与氯化钠不能判「不反应」，实际：" + JSON.stringify(oxidizing.level));

  /* 两种金属放在一起：各自安分，不置换 */
  const twoMetal = await ev(`LAB_CORE.resolve({substances:["cu_sheet","fe_wire"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(twoMetal.rule && twoMetal.rule.verdict, "negative",
    "铜与铁放在一起不反应，实际：" + JSON.stringify(twoMetal.level));
  assert.equal(twoMetal.rule.inferredBy, "金属 + 金属", "判据名要能对得上");

  /* 三价铁盐不能判「不反应」：它是氧化剂，铜、铁都会被它氧化 */
  const fe3 = await ev(`LAB_CORE.resolve({substances:["cu_sheet","fecl3"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.notEqual(fe3.rule && fe3.rule.verdict, "negative",
    "铜能还原三价铁，绝不能判不反应，实际：" + JSON.stringify(fe3))

  /* 边界一：盐 + 有机物不在判据里，仍说「不知道」——不是所有没现象都能判不反应 */
  const unknown = await ev(`LAB_CORE.resolve({substances:["nacl","glucose"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.equal(unknown.level, "fallback",
    "盐与糖不在否定判据里，仍然只说不知道");

  /* 边界二：换操作条件就撤结论。加热、点燃可能改变一切，否定判据只覆盖混合 */
  const heated = await ev(`LAB_CORE.resolve({substances:["cu_sheet","hcl"],vessel:"tube",
    instruments:["test_tube","alcohol_lamp"],action:"heat"},{llmEnabled:false})`);
  assert.equal(heated.level, "fallback",
    "否定判据只对混合操作成立，加热时不沿用，实际：" + JSON.stringify(heated.level));

  /* 边界三：连容器都没有，先提示缺仪器，别抢先说「不反应」 */
  const noJar = await ev(`LAB_CORE.resolve({substances:["cu_sheet","hcl"],vessel:"",
    instruments:[],action:"mix"},{llmEnabled:false})`);
  assert.equal(noJar.level, "fallback", "没有容器时不给否定结论");


  /* 旧账一：氨水与铜离子，少量生成沉淀、过量生成铜氨溶液。
     引擎没有浓度变量，正文只能锚定「少量」，把过量那半句放进条件说明——
     只写沉淀，学生会以为氨水加多少都一样。 */
  const cuAmmonia = await ev(`LAB_CORE.resolve({substances:["ammonia","cuso4_solution"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.match(cuAmmonia.rule && cuAmmonia.rule.text || "", /少量/,
    "氨水与铜盐要限定「少量」，实际：" + JSON.stringify(cuAmmonia.rule && cuAmmonia.rule.text));
  assert.match(cuAmmonia.rule.caveat || "", /氨水过量/,
    "过量那半句要写出来：沉淀溶解成深蓝色铜氨溶液，实际："
    + JSON.stringify(cuAmmonia.rule && cuAmmonia.rule.caveat));

  /* 对照组：铁离子、铝离子的氢氧化物不溶于过量氨水——这正是用氨水沉淀它们的原因。
     两条要说得不一样，否则「过量」这个提醒就是套话。 */
  const feAmmonia = await ev(`LAB_CORE.resolve({substances:["ammonia","fecl3"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.match(feAmmonia.rule && feAmmonia.rule.caveat || "", /不溶解/,
    "氢氧化铁不溶于过量氨水，实际：" + JSON.stringify(feAmmonia.rule && feAmmonia.rule.caveat));

  /* 旧账二：硫酸铜 + 碳酸钠，真实产物是碱式碳酸铜并放出二氧化碳。
     写成 CuCO₃ 是简化，简化的代价是学生看不到气泡，也记错产物。 */
  const cuSoda = await ev(`LAB_CORE.resolve({substances:["cuso4_solution","na2co3"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  const cuSodaEq = (cuSoda.rule && cuSoda.rule.equation) || "";
  assert.match(cuSoda.rule && cuSoda.rule.text || "", /碱式碳酸铜/,
    "产物要写碱式碳酸铜，实际：" + JSON.stringify(cuSoda.rule && cuSoda.rule.text));
  assert.match(cuSodaEq, /Cu₂\(OH\)₂CO₃/, "方程式要按真实产物写，实际：" + JSON.stringify(cuSodaEq));
  assert.ok(!/(^|[^₂])CuCO₃/.test(cuSodaEq), "不能再出现简化的 CuCO₃，实际：" + JSON.stringify(cuSodaEq));
  assert.ok((cuSoda.rule.tags || []).includes("bubbles"),
    "碱式碳酸铜这条会放二氧化碳，现象里要有气泡，实际：" + JSON.stringify(cuSoda.rule.tags));

  /* 旧账三：磷酸与碳酸钙。生成的磷酸钙难溶，盖住表面，反应很快就停——
     这一条不能照抄「产生气泡」，因为气泡不会一直冒。 */
  const phosMarble = await ev(`LAB_CORE.resolve({substances:["phosphoric_acid","caco3"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.match(phosMarble.rule && phosMarble.rule.text || "", /覆盖|停止/,
    "磷酸与大理石要说清反应会停，实际：" + JSON.stringify(phosMarble.rule && phosMarble.rule.text));
  assert.match(phosMarble.rule.caveat || "", /磷酸钙/,
    "要说明停下来的原因是磷酸钙难溶，实际：" + JSON.stringify(phosMarble.rule && phosMarble.rule.caveat));

  /* 反向：同样用磷酸，碳酸钠是可溶的，产物不会盖住表面，反应照常持续 */
  const phosSoda = await ev(`LAB_CORE.resolve({substances:["phosphoric_acid","na2co3"],vessel:"tube",
    instruments:["test_tube"],action:"mix"},{llmEnabled:false})`);
  assert.ok(!/覆盖|停止/.test(phosSoda.rule && phosSoda.rule.text || ""),
    "碳酸钠可溶，产物不会盖住表面，不该照抄「反应会停」，实际："
    + JSON.stringify(phosSoda.rule && phosSoda.rule.text));

  /* 卡片：徽章要写「按类型推断」，正文要出现推断说明 */
  await ev(`(()=>{const S=window.__SCENE__,L=window.__CHEM_LAB__;
    const key=S.addHolder("test_tube");
    L.state.activeContainer=key;
    L.placeSubstance("na2co3",key);
    L.placeSubstance("hcl",key);
    return key;})()`);
  await click('[data-act="mix"]');
  await click("#btnRun");
  await delay(200);
  const card = await ev("document.querySelector('#result').innerText");
  const badge = await ev("(document.querySelector('#result .badge')||{}).textContent||''");
  assert.match(card, /碳酸钠/, "卡片要给出结论标题");
  assert.match(card, /按反应类型推断/, "正文要说清这是推断的");
  assert.equal(badge, "按类型推断", "徽章不能写「规则结论」，那是冒充教材");

  /* 否定结论的卡片：徽章与正文都不能写成「已发生反应」，也不能出现方程式 */
  await ev(`(()=>{const S=window.__SCENE__,L=window.__CHEM_LAB__;
    const key=S.addHolder("test_tube");
    L.state.activeContainer=key;
    L.placeSubstance("cu_sheet",key);
    L.placeSubstance("hcl",key);
    return key;})()`);
  await click('[data-act="mix"]');
  await click("#btnRun");
  await delay(200);
  const negCard = await ev("document.querySelector('#result').innerText");
  const negBadge = await ev("(document.querySelector('#result .badge')||{}).textContent||''");
  assert.equal(negBadge, "按类型判不反应",
    "否定结论要有自己的徽章，不能借「规则结论」，实际：" + JSON.stringify(negBadge));
  assert.match(negCard, /没有气泡/,
    "卡片要写清观察到的现象，实际：" + JSON.stringify(negCard.slice(0, 160)));
  assert.ok(!/化学方程式/.test(negCard),
    "不反应就不该出现方程式字段，实际：" + JSON.stringify(negCard.slice(0, 160)));

  /* 条件说明要真的出现在卡片上：写进数据但没人渲染，等于没写 */
  await ev(`(()=>{const S=window.__SCENE__,L=window.__CHEM_LAB__;
    const key=S.addHolder("test_tube");
    L.state.activeContainer=key;
    L.placeSubstance("ammonia",key);
    L.placeSubstance("cuso4_solution",key);
    return key;})()`);
  await click('[data-act="mix"]');
  await click("#btnRun");
  await delay(200);
  const condCard = await ev("document.querySelector('#result').innerText");
  assert.match(condCard, /条件说明/,
    "条件说明要单独成段，实际：" + JSON.stringify(condCard.slice(0, 200)));
  assert.match(condCard, /铜氨溶液/,
    "卡片上要能看到过量氨水那半句，实际：" + JSON.stringify(condCard.slice(0, 200)));
  /* 现象词不能替物质决定颜色：正文说蓝色沉淀，现象词就不能写「白色沉淀」 */
  assert.doesNotMatch(condCard, /白色沉淀/,
    "蓝色氢氧化铜不能配「生成白色沉淀」的现象词，实际：" + JSON.stringify(condCard.slice(0, 200)));
  assert.match(condCard, /生成沉淀|变浑浊/,
    "沉淀这件事本身不能说没，实际：" + JSON.stringify(condCard.slice(0, 200)));

  /* 氢氧化物表补齐：以前 PRECIP 里没有 Fe(OH)₂ / Zn(OH)₂ / Ag₂O，算子取不到颜色
     就 return null，整条推导消失——于是「氢氧化钠 + 硫酸亚铁」这种教材正文里写着的
     反应，在台面上和「葡萄糖 + 氯化钠」是同一句「不知道」。
     补颜色只是让算子跑起来；说法（变色、两性、银氨）另外守。 */
  const hydro = await ev(`(()=>{
    const L=window.SubstanceLayer;
    const q=(a,b)=>L.infer({substances:[a,b],instruments:["test_tube"],action:"mix"});
    const pick=r=>r?{title:r.title,text:r.text,equation:r.equation||"",
      caveat:r.caveat||"",tags:(r.tags||[]).join(",") }:null;
    return {
      feNaoh:pick(q("naoh","feso4")), feNh3:pick(q("ammonia","feso4")),
      znNaoh:pick(q("naoh","znso4")), znNh3:pick(q("ammonia","znso4")),
      agNaoh:pick(q("naoh","agno3_solution")), agNh3:pick(q("ammonia","agno3_solution")),
      cuNh3:pick(q("ammonia","cuso4_solution"))
    };
  })()`);
  assert.ok(hydro.feNaoh, "氢氧化钠 + 硫酸亚铁要给结论，不能和「不知道」混在一起");
  assert.match(hydro.feNaoh.text, /氢氧化亚铁/, "正文要写氢氧化亚铁");
  assert.match(hydro.feNaoh.text, /灰绿色[\s\S]*红褐色/,
    "白色沉淀会迅速变灰绿、最终红褐，这是这条反应的重点，实际："
    + JSON.stringify(hydro.feNaoh.text));
  assert.ok(hydro.feNh3 && /亚铁|Fe/.test(hydro.feNh3.caveat),
    "氨水 + 亚铁要说明「过量不溶解」的对照，实际：" + JSON.stringify(hydro.feNh3 && hydro.feNh3.caveat));
  assert.ok(hydro.znNaoh, "氢氧化钠 + 硫酸锌要给结论");
  assert.match(hydro.znNaoh.caveat, /两性/,
    "氢氧化锌是两性氢氧化物，条件说明要写，实际：" + JSON.stringify(hydro.znNaoh.caveat));
  assert.ok(hydro.znNh3 && /锌氨/.test(hydro.znNh3.caveat),
    "氨水 + 锌要写过量生成锌氨溶液，实际：" + JSON.stringify(hydro.znNh3 && hydro.znNh3.caveat));
  assert.ok(hydro.agNaoh, "硝酸银溶液 + 氢氧化钠要给结论");
  assert.match(hydro.agNaoh.equation, /Ag₂O/,
    "产物是氧化银，方程式要写 Ag₂O，实际：" + JSON.stringify(hydro.agNaoh.equation));
  assert.doesNotMatch(hydro.agNaoh.equation, /AgOH/,
    "方程式里不能写 AgOH↓——氢氧化银常温不存在，实际：" + JSON.stringify(hydro.agNaoh.equation));
  assert.match(hydro.agNaoh.caveat, /不稳定/,
    "条件说明要交代 AgOH 这层简化，实际：" + JSON.stringify(hydro.agNaoh.caveat));
  /* 银 + 氨水与铁/铝 + 氨水正好相反：过量反而溶解成银氨溶液。
     第一版把两条都拼进条件说明，同一段里既说「不溶解」又说「会溶解」。 */
  assert.ok(hydro.agNh3, "氨水 + 硝酸银溶液要给结论");
  assert.doesNotMatch(hydro.agNh3.caveat, /不溶解/,
    "银氨是「过量溶解」，不能说「不溶解」，实际：" + JSON.stringify(hydro.agNh3.caveat));
  assert.match(hydro.agNh3.caveat, /银氨/,
    "要写出银氨溶液（银镜反应用的试剂），实际：" + JSON.stringify(hydro.agNh3.caveat));
  assert.doesNotMatch(hydro.cuNh3.caveat, /锌氨|银氨/,
    "铜氨的说法不能串到别的金属上，实际：" + JSON.stringify(hydro.cuNh3.caveat));

  /* 数据对不够：卡片上要真的能看到变色那句 */
  await ev(`(()=>{const S=window.__SCENE__,L=window.__CHEM_LAB__;
    const key=S.addHolder("test_tube");
    L.state.activeContainer=key;
    L.placeSubstance("naoh",key);
    L.placeSubstance("feso4",key);
    return key;})()`);
  await click('[data-act="mix"]');
  await click("#btnRun");
  await delay(200);
  const feCard = await ev("document.querySelector('#result').innerText");
  assert.match(feCard, /氢氧化亚铁/, "卡片要给出结论，实际：" + JSON.stringify(feCard.slice(0, 160)));
  assert.match(feCard, /灰绿色/, "卡片上要能看到变色过程，实际：" + JSON.stringify(feCard.slice(0, 200)));

  /* 「把两种固体倒进水里」是最常做的操作，可三物质以前一律 return null：
     加水的组合比不加水的还少一句话——bacl2 + na2so4 至少会说「直接混合不反应，
     配成溶液后会生成白色硫酸钡」，学生真去加水，反而什么都不说了。 */
  const wet = await ev(`(()=>{
    const L=window.SubstanceLayer;
    const q=ids=>{const r=L.infer({substances:ids,instruments:["test_tube"],action:"mix"});
      return r?{text:r.text,caveat:r.caveat||"",tags:(r.tags||[]).join(",")}:null};
    return {dissolved:q(["bacl2","na2so4","water"]),
      dry:q(["bacl2","na2so4"]),
      threeSolid:q(["bacl2","na2so4","caco3"]),
      cuSoda:q(["cuso4_anhydrous","na2co3","water"]),
      znAg:q(["zn","agno3","water"])};
  })()`);
  assert.ok(wet.dissolved, "两种固体加水后要能推——水是溶剂，离子已经能自由移动");
  assert.match(wet.dissolved.text, /硫酸钡/, "正文要写硫酸钡，实际：" + JSON.stringify(wet.dissolved.text));
  assert.match(wet.dissolved.caveat, /溶剂/,
    "要说明水在这里是溶剂，实际：" + JSON.stringify(wet.dissolved.caveat));
  assert.equal(wet.dry, null, "不加水时推断层仍不开口，留给否定判据说「直接混合不反应」");
  assert.equal(wet.threeSolid, null, "三个都是固体、没有水，不许硬凑结论");
  /* 第一版把「无水硫酸铜遇水变蓝」写成了「铁粉才会和它反应」，于是
     「无水硫酸铜 + 碳酸钠 + 水」的条件说明里冒出一句和铁粉毫无关系的提醒。
     说明文案必须能跨场景，不能绑死在某一条反应上。 */
  assert.match(wet.cuSoda.caveat, /无水硫酸铜遇水/,
    "无水硫酸铜遇水变蓝这层要说，实际：" + JSON.stringify(wet.cuSoda.caveat));
  assert.doesNotMatch(wet.cuSoda.caveat, /铁粉/,
    "这条反应里没有铁粉，不能把别的场景的说法搬过来，实际：" + JSON.stringify(wet.cuSoda.caveat));
  assert.match(wet.znAg.text, /水溶液/,
    "硝酸银是固体，加水之后要说「浸入硝酸银的水溶液」，实际：" + JSON.stringify(wet.znAg.text));

  await ev(`(()=>{const S=window.__SCENE__,L=window.__CHEM_LAB__;
    const key=S.addHolder("test_tube");
    L.state.activeContainer=key;
    L.placeSubstance("bacl2",key);
    L.placeSubstance("na2so4",key);
    L.placeSubstance("water",key);
    return key;})()`);
  await click('[data-act="mix"]');
  await click("#btnRun");
  await delay(200);
  const wetCard = await ev("document.querySelector('#result').innerText");
  assert.match(wetCard, /硫酸钡/,
    "卡片上要能看到沉淀结论，实际：" + JSON.stringify(wetCard.slice(0, 200)));

  /* ---- 阶段 33：溶解 / 生石灰 / 蒸发结晶 / 配平 / 换容器（P1–P6） --------
     这一组全是最常做的操作：把糖放进水里、把水倒到生石灰上、把盐水加热蒸干。
     以前它们一律「无法推演」，学生最先试的三件事全部撞墙。 */
  const sol = await ev(`(()=>{
    /* 台面仪器取全集：这里测的是「判定层认不认这个组合」，
       不是「台面上有没有摆某一件」——后者由 --tools 管。 */
    const ALL=[...new Set(LAB_CORE.RULES.flatMap(r=>r.instruments||[]).concat(
      ["beaker","test_tube","conical_flask","evaporating_dish","alcohol_lamp",
       "combustion_spoon","gas_jar","iron_stand","glass_rod"]))];
    const q=(subs,action,vessel,insts)=>{
      const res=LAB_CORE.resolve({substances:subs,vessel:vessel||"beaker",
        instruments:insts||ALL,action:action||"mix"},{llmEnabled:false});
      const r=res.rule||{};
      return {level:res.level,id:r.id||null,title:r.title||"",text:r.text||"",caveat:r.caveat||"",
        eq:r.equation||"",tags:r.tags||[],inf:!!r.inferred,swap:r.containerSwap||null};
    };
    return {
      sugar:q(["sucrose","water"]), glucose:q(["glucose","water"]), urea:q(["urea","water"]),
      ammonium:q(["nh4no3","water"]), perm:q(["kmno4","water"]), chalk:q(["caco3","water"]),
      lime:q(["cao","water"]), slaked:q(["caoh2","water"]),
      dry:q(["nacl","water"],"heat","beaker",["beaker","alcohol_lamp"]),
      dish:q(["nacl","water"],"heat","evaporating_dish",["evaporating_dish","alcohol_lamp"]),
      tube:q(["caco3","hcl"],"mix","test_tube",ALL),
      cup:q(["caco3","hcl"],"mix","beaker",ALL),
      flask:q(["caco3","hcl"],"mix","conical_flask",ALL),
      zinc:q(["zn","hcl"],"mix","beaker",ALL),
      soda:q(["na2co3","hcl"],"mix","beaker",ALL)
    };
  })()`);

  /* P1：溶解是物理变化，卡片必须说出来；不溶也要给结论 */
  for (const [label, card] of [["蔗糖", sol.sugar], ["葡萄糖", sol.glucose], ["尿素", sol.urea]]) {
    assert.equal(card.level, "rule", label + "溶于水要有结论，不能是「无法推演」");
    assert.match(card.title, /溶于水/, label + "的标题要写「溶于水」，实际：" + JSON.stringify(card.title));
    assert.match(card.text, /物理变化/, label + "溶于水是物理变化，正文要说出来");
    assert.ok(card.tags.includes("dissolve"), label + "要有「固体溶解」现象");
  }
  assert.match(sol.ammonium.text, /吸热/, "硝酸铵溶解吸热是初中重点，正文要写");
  assert.match(sol.perm.text, /紫红/, "高锰酸钾溶液是紫红色，正文要写");
  assert.match(sol.chalk.title, /不溶/, "碳酸钙不溶于水也是结论，不能报「无法推演」");
  assert.ok(sol.chalk.tags.includes("no_change"), "不溶要标「无明显变化」");

  /* P2：生石灰加水是化合反应，放热 */
  assert.equal(sol.lime.level, "rule", "氧化钙加水要给结论");
  assert.equal(sol.lime.eq, "CaO + H₂O → Ca(OH)₂", "生石灰熟化的方程式要配平，实际：" + JSON.stringify(sol.lime.eq));
  assert.ok(sol.lime.tags.includes("temp_rise"), "生石灰熟化要标放热");
  assert.match(sol.slaked.text, /澄清石灰水/, "氢氧化钙加水要说清上层清液就是石灰水");

  /* P3：蒸发结晶；没有蒸发皿时要说缺什么，不能什么都不说 */
  assert.match(sol.dish.title, /蒸发结晶/, "蒸发皿里加热盐水要给蒸发结晶结论，实际：" + JSON.stringify(sol.dish.title));
  assert.match(sol.dry.title, /蒸发皿/, "没有蒸发皿时标题要指向蒸发皿，实际：" + JSON.stringify(sol.dry.title));
  assert.match(sol.dry.caveat, /还缺仪器：蒸发皿/, "缺仪器要明写，实际：" + JSON.stringify(sol.dry.caveat));

  /* P6：同一组合换通用容器，仍是同一条规则结论、同一条配平方程 */
  assert.equal(sol.tube.id, "R08", "试管里应是 R08");
  assert.equal(sol.cup.id, "R08", "换成烧杯仍是 R08——化学事实没变，只是换了个杯子");
  assert.equal(sol.flask.id, "R08", "换成锥形瓶仍是 R08");
  assert.equal(sol.cup.eq, sol.tube.eq, "换容器后方程式不能变，实际：" +
    JSON.stringify([sol.tube.eq, sol.cup.eq]));
  assert.ok(sol.cup.swap, "要标出「这次用的是烧杯」，学生才知道卡片按哪只容器描述");
  /* 互换只限「能配溶液的通用容器」：盐水已经在蒸发皿里（等着蒸干），
     不能因为台面上另有一只空烧杯就判成「氯化钠晶体溶解」。 */
  const brine = await ev(`(()=>{const r=LAB_CORE.resolve({substances:["nacl","water"],
    vessel:"evaporating_dish",instruments:["beaker","evaporating_dish","alcohol_lamp"],action:"mix"},
    {llmEnabled:false}); return {id:(r.rule||{}).id||null,level:r.level};})()`);
  assert.notEqual(brine.id, "R21",
    "盐水放在蒸发皿里不是「氯化钠晶体溶解」，这条会被过滤实验的第 4 步撞上");

  /* P5：推断出的方程必须配平，不能把「未配平」交给正在学配平的学生 */
  assert.doesNotMatch(sol.zinc.eq, /未配平/, "锌与盐酸的方程要配平，实际：" + JSON.stringify(sol.zinc.eq));
  assert.match(sol.zinc.eq, /2HCl/, "锌与盐酸要算出 2HCl，实际：" + JSON.stringify(sol.zinc.eq));
  assert.doesNotMatch(sol.soda.eq, /未配平/, "碳酸钠与盐酸要配平，实际：" + JSON.stringify(sol.soda.eq));
  assert.match(sol.soda.eq, /Na₂CO₃ \+ 2HCl/, "碳酸钠要算出 2HCl，实际：" + JSON.stringify(sol.soda.eq));

  await verifyOrganic({ev,click,delay});

  return { total: api.tableTotal, levels: api.levels, inferred: true };
}
