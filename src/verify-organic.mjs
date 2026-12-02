import assert from "node:assert/strict";

/* 有机算子族（阶段 19–20）：官能团的特征反应，以及苯酚的弱酸性。

   为什么单独一个文件：无机那一套（酸碱盐、置换、氧化物、燃烧）与有机这一族
   出错代价不同——无机推粗了顶多说法不到位，有机推错了是把一个不存在的反应
   教给学生，或者把一个有条件的反应讲成无条件的。断言也该分开审、分开消融。
   从 verify-substances.mjs 里搬出来还顺手解决了一件小事：那个文件已经 639 行，
   超过 R5 的 600 行上限；拆开不是为凑数，是因为「无机」和「有机」本来就该
   各有一份自己的验收清单。 */
export async function verifyOrganic({ev, click, delay}) {
  /* 有机算子必须能从台面上真的跑到：只在沙箱里调 infer 绿了，不代表学生点得到。
     这一条走完整链路——放试剂、点混合、点运行、读卡片。 */
  await ev(`(()=>{const S=window.__SCENE__,L=window.__CHEM_LAB__;
    const key=S.addHolder("test_tube");
    L.placeSubstance("phenol",key);
    L.placeSubstance("fecl3",key);
    return key;})()`);
  await click('[data-act="mix"]');
  await click("#btnRun");
  await delay(200);
  const orgCard = await ev("document.querySelector('#result').innerText");
  assert.match(orgCard, /紫色/,
    "台面上做苯酚 + 氯化铁，卡片要给出显紫色，实际：" + JSON.stringify(orgCard.slice(0, 200)));
  assert.match(orgCard, /按反应类型推断|按类型推断/,
    "推断结论要按规矩标出来，不冒充教材原句，实际：" + JSON.stringify(orgCard.slice(0, 200)));

  await click("#btnClear");
  await ev(`(()=>{
    const scene=window.__SCENE__, lab=window.__CHEM_LAB__;
    const key=scene.addHolder("test_tube");
    for (const item of ["phenol","koh","water"]) lab.placeSubstance(item,key);
  })()`);
  await click('[data-act="mix"]');
  await click("#btnRun");
  const potassiumCard = await ev("document.querySelector('#result').innerText");
  assert.match(potassiumCard, /苯酚钾/);
  assert.match(potassiumCard, /C₆H₅OK/);
  assert.doesNotMatch(potassiumCard, /苯酚钠/);

  /* 有机物：27 种条目、7 条结论，而且全是「+氧气燃烧」。教材正文里那几条有机反应
     物质库里都齐，却一条都推不出来——这不是物质缺口，是算子缺口：现有十算子
     全是无机口径（酸碱盐、置换、氧化物、燃烧），没有一条认识官能团。

     这一族只回答「看得见什么」，不讲官能团理论。三条自我约束：
       · 条件不能省：酯化不加热就不给结论；
       · 配不平就不写方程式：显色反应生成的是配合物，硬写一个式子就是编；
       · 现象词表不写颜色（§48.6 的教训），颜色交给正文。 */
  const org = await ev(`(()=>{
    const L=window.SubstanceLayer;
    const q=(ids,action)=>L.infer({substances:ids,instruments:["test_tube"],action:action||"mix"});
    const f=r=>r?{title:r.title,text:r.text,equation:r.equation||"",caveat:r.caveat||"",
      tags:(r.tags||[]).join(","),by:r.inferredBy}:null;
    return {
      ethylene:f(q(["ethylene","bromine_water"])),
      acetylene:f(q(["acetylene","bromine_water"])),
      phenolBr:f(q(["phenol","bromine_water"])),
      phenolFe:f(q(["phenol","fecl3"])),
      starchDry:f(q(["starch","iodine"])),
      starchWet:f(q(["starch","iodine","water"])),
      esterHeat:f(q(["alcohol","acetic_acid"],"heat")),
      esterMix:f(q(["alcohol","acetic_acid"],"mix")),
      phenolNaoh:f(q(["phenol","naoh"])),
      phenolSodaDry:f(q(["phenol","na2co3"])),
      phenolSodaWet:f(q(["phenol","na2co3","water"])),
      phenolBicarb:f(q(["phenol","nahco3"])),
      phenolAmmonia:f(q(["phenol","ammonia"]))
    };
  })()`);
  /* 第一版我给「乙烯 + 溴水」也写了一条算子。写完才发现那是重复劳动：
     规则库早就有 R25，而且比推断更具体（带结构简式 CH₂=CH₂）。
     「规则优先」不是一句口号——同一件事有两套说法，改一处另一处不会跟着变，
     迟早互相打脸。所以乙烯留给规则，算子只管规则没覆盖的乙炔。 */
  assert.equal(org.ethylene, null,
    "乙烯 + 溴水由规则 R25 负责，推断层不许再给第二套说法");
  const r25 = await ev(`(()=>{const r=(LAB_CORE.RULES||[]).find(x=>x.id==="R25");
    return r?{title:r.title,tags:(r.tags||[]).join(","),text:r.text}:null;})()`);
  assert.ok(r25, "R25 要在规则库里：乙烯使溴水褪色");
  assert.equal(r25.tags, "liquid_fade", "R25 的现象标签是溶液颜色褪去");
  assert.match(r25.text, /加成/, "R25 的正文要说明是加成反应，实际：" + JSON.stringify(r25.text));
  assert.ok(org.acetylene, "乙炔通入溴水没有规则覆盖，推断层必须补上");
  assert.match(org.acetylene.text, /褪/, "乙炔也是使溴水褪色");
  assert.match(org.acetylene.text, /加成/,
    "要写明是加成反应，实际：" + JSON.stringify(org.acetylene.text));
  assert.ok(org.phenolBr, "苯酚与溴水是教材里的取代反应");
  assert.match(org.phenolBr.text, /白色沉淀/,
    "苯酚与溴水生成白色沉淀，实际：" + JSON.stringify(org.phenolBr.text));
  assert.match(org.phenolBr.text, /取代/,
    "这一条是取代，不能和乙烯的加成混成一句话，实际：" + JSON.stringify(org.phenolBr.text));
  assert.equal(org.phenolBr.tags, "precipitate",
    "现象标签要落在沉淀上，实际：" + JSON.stringify(org.phenolBr.tags));
  assert.ok(org.phenolFe, "苯酚遇氯化铁显紫色要能推");
  assert.match(org.phenolFe.text, /紫色/,
    "正文要写紫色，实际：" + JSON.stringify(org.phenolFe.text));
  assert.equal(org.phenolFe.equation, "",
    "显色反应生成的是配合物，组成不固定，宁可不给方程式也不许编一个");
  /* 反过来也要守住：能配平的就不许随手写「未配平」。乙烯加溴是 C₂H₄ + Br₂，
     两边本来就平；挂个「未配平」上去是把准确的东西说成将就的。 */
  assert.doesNotMatch(org.acetylene.equation, /未配平/,
    "这条方程式两边是平的，不该写未配平，实际：" + JSON.stringify(org.acetylene.equation));
  /* 干燥的淀粉和碘几乎不显色：显色要有水。所以这一条必须分两种情形说，
     一句「淀粉遇碘变蓝」盖过去，学生拿两撮固体混一下是看不到蓝色的。 */
  assert.ok(org.starchDry, "干燥的淀粉遇碘也要有结论——没有现象本身就是结论");
  /* 这里必须钉住「没变化」这件事本体。第一版只断言 caveat 里有「水」字，
     结果把干燥分支关掉（一律走变蓝）也能通过——变蓝那条的说明里也有「水」。
     消融就是干这个用的：它证明的不是「代码能跑」，是「断言真的在看这件事」。 */
  assert.equal(org.starchDry.tags, "no_change",
    "干燥时不显色，标签要落在无明显变化上，实际：" + JSON.stringify(org.starchDry.tags));
  assert.match(org.starchDry.text, /看不到明显变化/,
    "正文要说清「看不到变化」，实际：" + JSON.stringify(org.starchDry.text));
  assert.match(org.starchDry.caveat, /水/,
    "干燥不显色要说明是因为缺水，实际：" + JSON.stringify(org.starchDry.caveat));
  assert.ok(org.starchWet, "淀粉加碘加水要变蓝");
  assert.equal(org.starchWet.tags, "color_blue",
    "变蓝的现象标签是溶液变蓝，实际：" + JSON.stringify(org.starchWet.tags));
  /* infer 会给「两种固体 + 水」统一追加一句「水在这里是溶剂，反应发生在
     溶解出来的离子之间」。淀粉和碘之间根本没有离子，那句话在这里是错的。 */
  assert.doesNotMatch(org.starchWet.caveat, /溶解出来的离子/,
    "淀粉与碘不是离子反应，不能套用无机那套溶剂说明，实际：" + JSON.stringify(org.starchWet.caveat));
  assert.ok(org.esterHeat, "乙醇与醋酸加热要有结论");
  assert.match(org.esterHeat.text, /乙酸乙酯/,
    "产物要写乙酸乙酯，实际：" + JSON.stringify(org.esterHeat.text));
  assert.match(org.esterHeat.caveat, /浓硫酸/,
    "酯化要浓硫酸催化，条件必须写出来，实际：" + JSON.stringify(org.esterHeat.caveat));
  assert.doesNotMatch(org.esterHeat.equation, /未配平/,
    "CH₃COOH + C₂H₅OH → 酯 + H₂O 是配平的，不该写未配平，实际：" + JSON.stringify(org.esterHeat.equation));
  assert.equal(org.esterMix, null,
    "不加热就不给结论：酯化是有条件的反应，省掉条件等于教错");
  /* 苯酚的弱酸性：上轮刻意留白（宁可说不知道，也不许硬凑一个「酸碱中和」），
     这轮建模，但只建两个「看得见的现象」。
     它不属于 cls==="acid"（有机物那一类），无机那条 acidBase 永远不认它，
     所以是单独一条算子；而且要守住两条：
       · 只跟强碱、碳酸钠反应，不跟碳酸氢钠反应——这三条合起来才是「酸性强弱」的证据；
       · 都要在水里。苯酚固体与氢氧化钠固体放在一起，什么都不会发生。 */
  assert.ok(org.phenolNaoh, "苯酚与氢氧化钠溶液能反应，这是教材里的实验");
  assert.equal(org.phenolNaoh.tags, "dissolve",
    "现象是固体溶解，标签要落在溶解上，实际：" + JSON.stringify(org.phenolNaoh.tags));
  assert.match(org.phenolNaoh.equation, /C₆H₅ONa/,
    "产物是苯酚钠，实际：" + JSON.stringify(org.phenolNaoh.equation));
  assert.match(org.phenolNaoh.text, /苯酚钠/);
  /* 电离平衡不是反应式：把 C₆H₅OH ⇌ C₆H₅O⁻ + H⁺ 写进方程式栏，
     学生就会把它当「苯酚的化学方程式」背下来。 */
  assert.doesNotMatch(org.phenolNaoh.equation, /⇌|未配平/,
    "这是配平的分子反应式，不是电离平衡，实际：" + JSON.stringify(org.phenolNaoh.equation));
  assert.match(org.phenolNaoh.caveat, /弱酸/,
    "要说明它是弱酸，实际：" + JSON.stringify(org.phenolNaoh.caveat));

  /* 苯酚 + 碳酸钠：只能生成碳酸氢钠，放不出二氧化碳——这一条是「酸性弱于碳酸」的直接证据，
     也是学生最容易写成 CO₂↑ 的一条。 */
  assert.equal(org.phenolSodaDry, null,
    "苯酚固体与碳酸钠固体放在一起不反应：这两条反应都要在水里，不能凭类别硬推");
  assert.ok(org.phenolSodaWet, "加水后苯酚与碳酸钠要能反应");
  assert.match(org.phenolSodaWet.text, /碳酸氢钠/,
    "产物要写碳酸氢钠，实际：" + JSON.stringify(org.phenolSodaWet.text));
  /* 断言要盯「有没有放出气体」这件事本身：先说「没有气泡」，再查方程式里没有 ↑。
     第一版写 doesNotMatch(/气泡/) 是懒办法——正文为了否定它必须提「气泡」，
     一提高就等于断言失败，这不是产品错，是断言写错。 */
  assert.match(org.phenolSodaWet.text, /没有气泡/,
    "要明确说「没有气泡」，实际：" + JSON.stringify(org.phenolSodaWet.text));
  assert.match(org.phenolSodaWet.equation, /NaHCO₃/,
    "方程式要落在碳酸氢钠上，实际：" + JSON.stringify(org.phenolSodaWet.equation));
  assert.doesNotMatch(org.phenolSodaWet.equation, /↑|CO₂/,
    "方程式里不许出现气体，实际：" + JSON.stringify(org.phenolSodaWet.equation));

  /* 其余三处仍然留白，这轮不放开：
     碳酸氢钠（不该反应）、氨水（弱碱，反应程度很小，说不清现象）。 */
  assert.equal(org.phenolBicarb, null,
    "苯酚与碳酸氢钠不反应，这一条属于否定判据，本轮不建，宁可说不知道");
  assert.equal(org.phenolAmmonia, null,
    "苯酚与氨水之间反应程度很小，说不清现象就不说");

  assert.equal(await ev("window.SubstanceLayer.operatorCount()"), 21,
    "十个无机 + 六个有机 + 五个水族（溶解/生石灰/石灰水/酸性氧化物/蒸发）；"
    + "数字对不上说明挂载点没生效（这个数必须现算，不能是常量）");
}
