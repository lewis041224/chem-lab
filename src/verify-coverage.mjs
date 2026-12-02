import assert from "node:assert/strict";

/* 阶段 5：覆盖边界显式化。
   物质库有 118 种，规则只覆盖三十几种。以前选了没收录的组合，
   卡片只写「无法推演」，读起来像「这两种东西没有反应」——
   那是把「我们没写」说成了「世界没发生」。这里固定住三件事：
   数字要实时算、只对没收录的物质说话、已收录的结论一个字不改。 */
export async function verifyCoverage({ev,click,delay}) {
  const api = await ev(`(()=>{
    const C=window.SubstanceCoverage;
    if(!C) return {missing:true};
    const s=C.stats();
    const lib=LAB_CORE.SUBSTANCES.map(x=>x.id);
    const used=new Set();
    LAB_CORE.RULES.forEach(r=>(r.substances||[]).forEach(id=>used.add(id)));
    const recount=lib.filter(id=>!used.has(id));
    return {missing:false,total:s.total,covered:s.covered,uncovered:s.uncovered.length,
      ruleCount:s.ruleCount,libTotal:lib.length,recount:recount.length,
      hasSoda:s.uncovered.includes("na2co3"),
      noteSoda:C.note(["na2co3"]),noteNone:C.note([])};
  })()`);
  assert.equal(api.missing,false,"要把覆盖表挂成 window.SubstanceCoverage");
  assert.equal(api.total,api.libTotal,"总数直接来自物质库，不能另抄一份");
  assert.equal(api.covered+api.uncovered,api.total,"收录 + 未收录要等于总数");
  assert.equal(api.uncovered,api.recount,"未收录的数量要与按规则现算的一致（表不能自己骗自己）");
  assert.ok(api.uncovered>0,"现在确实还有没写结论的物质，这条断言才成立");
  assert.ok(api.hasSoda,"碳酸钠现在没有规则结论（数据事实，补了规则这条就会红，提醒改断言）");
  assert.match(api.noteSoda,/不在其中/,"要对没收录的物质说清「还没写」");
  assert.match(api.noteSoda,/不是「不会反应」/,"不能把「没写」说成「没反应」");
  assert.equal(api.noteNone,"","全都收录过就不加这一行，别拿常驻说明占地方");

  /* 已收录的组合：结论一个字不改，也不该多出「收录情况」 */
  await ev("window.chemLoadExperimentCase('R03',true)");
  await click("#btnRun");
  const kept = await ev("document.querySelector('#result').innerText");
  assert.match(kept,/硫酸铜晶体加热失水/,"已收录的结论不能被覆盖提示挤掉");
  assert.doesNotMatch(kept,/收录情况/,"这套物质都收录过，不该出现边界提示");

  /* 换成一个既没收录、又不在任何反应算子里的组合：卡片要自己说清边界。
     这里用碘——它没有规则，也不属于「酸/碱/盐/金属」任一算子能接的类别，
     所以推断不会接管，仍然走到「无法推演」这一支。 */
  await ev(`(()=>{const L=window.__CHEM_LAB__;
    L.placeSubstance("iodine",L.state.activeContainer);})()`);
  await click('[data-act="mix"]');
  await click("#btnRun");
  await delay(160);
  const miss = await ev("document.querySelector('#result').innerText");
  assert.match(miss,/本地规则未收录/,"没收录的组合仍要如实说不给结论");
  assert.match(miss,/收录情况/,"要有一段说清收录边界");
  assert.match(miss,/不在其中/,"要指出是哪一种物质没被收录");

  return {total:api.total,covered:api.covered,uncovered:api.uncovered,rules:api.ruleCount};
}
