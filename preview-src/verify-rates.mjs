import assert from "node:assert/strict";

/* 速率与条件：同一过程「加没加催化剂」在结论与模型两侧都要能看出来。

   从 verify-load.mjs 拆出来（阶段 22）：那个文件已经 2418 行，撞 R5 的 2400 上限。
   这个套件是自足的——只读规则表、只动台面，和别的套件没有共享状态，
   拆出来它自己也能单独跑（--rates）。
*/

export async function verifyRateConditions({ev, tap, text, load, routes}) {
    const rule = routes.find(route => route.id === "R07");
    await load(rule);
    const title = await ev("LAB_CORE.RULES.find(entry=>entry.id==='R07').title");
    await tap("#btnRun");
    assert.equal(await text("#result h3"), title);
    assert.doesNotMatch(await text("#result"), /条件不足/);

    await ev(`(()=>{
      const lab=window.__CHEM_LAB__;
      const next=structuredClone(window.__SCENE__.captureBench());
      next.substances=next.substances.filter(id=>id!=="mno2");
      delete next.subPlace.mno2;
      lab.restoreBench(next,false);
      return true;
    })()`);
    await tap("#btnRun");
    assert.equal(await text("#result h3"), title, "缺催化剂仍应命中同一条规则");
    assert.match(await text("#result"), /条件不足 · 反应变慢/);
    assert.match(await text("#result"), /缓慢分解/);
    const labels = await ev("[...document.querySelectorAll('#result .tagpill')].map(node=>node.textContent).join('|')");
    assert.match(labels, /产生无色气泡/);
    assert.doesNotMatch(labels, /产生大量气泡/);

    const fallback = await ev(`LAB_CORE.resolve({substances:["h2o2"],vessel:"beaker",instruments:["beaker"],action:"mix"},{llmEnabled:false})`);
    assert.equal(fallback.level, "fallback");
    assert.ok(fallback.hints.some(item => /反应会变慢但不会停止/.test(item.hint)));
    assert.ok(!fallback.hints.some(item => /还缺物质：.*二氧化锰/.test(item.hint)));

    /* 模型侧读同一张表：同样的试样，加催化剂后速率应明显更快。 */
    const rates = await ev(`(()=>{
      const w=WorldEngine.createWorld();
      const a=WorldEngine.find(w,WorldEngine.vessel(w,"tube"));
      WorldEngine.add(a,"peroxide",6);
      const b=WorldEngine.find(w,WorldEngine.vessel(w,"tube"));
      WorldEngine.add(b,"peroxide",6); WorldEngine.add(b,"catalyst",1);
      return {slow:WorldEngine.rateOf("peroxide",a),fast:WorldEngine.rateOf("peroxide",b)};
    })()`);
    assert.ok(rates.fast > rates.slow * 5, "催化剂应显著加快同一过程");
    return { rateConditions: true, slowRate: rates.slow, fastRate: rates.fast };
}
