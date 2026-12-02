import assert from "node:assert/strict";

/* 气体演示：同一台面上的规则演示与过程演示，慢放期间台面不被改写。

   从 verify-load.mjs 拆出来（阶段 23）。那个文件撞 R5 的 2400 行上限，
   而这个套件是自足的——只读路由表、只动台面，不和别的套件共享状态，
   拆完 --demo 仍能单独跑。 */

export async function verifyGasDemonstrations({routes, load, ev, tap, text, waitFor, tick, nextFrame, quoted, snapshot, demoLive, runModel, delay}) {
    /* 手摆的容器也要认得出来（阶段 31）。

       规则的 instruments 字段为空时（学生自己摆容器、按类型推断的那些组合），
       底版第 1 步写成「装置就位：（未选仪器）」——台面上明明立着一只烧杯。
       学生读到的是「我摆的东西它不认识」，后面的「观察到」也就没有落脚点。
       这条要在页面初始态跑：world 过程模型会接管 #runState，测不到台面慢放。 */
    await ev(`(()=>{const S=window.__SCENE__;
      S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
      S.replaceContainerContents(S.containerKeys().map(k=>[k,[]]));
      const k=S.addHolder("beaker",60,76);
      ["caco3","hcl"].forEach(s=>S.placeSubstance(s,k));
      S.renderScene(); return k;})()`);
    await ev(`document.getElementById("btnRun").click()`);
    await delay(300);
    await ev(`document.getElementById("btnDemo").click()`);
    await delay(260);
    const deviceCap = await text("#runState");
    assert.match(deviceCap, /第 1 步/,
      "点了慢放执行，状态行要走到第 1 步（读到的却是：" + deviceCap + "）");
    assert.doesNotMatch(deviceCap, /未选仪器/,
      "台面上已经摆着烧杯，第 1 步不能报「未选仪器」");
    assert.match(deviceCap, /烧杯/,
      "第 1 步要报出台面上实际用的容器名，学生才知道后面演的是这套装置");
    await ev(`document.getElementById("btnDemo").click()`);
    await ev(`(()=>{const S=window.__SCENE__; S.stopDemo&&S.stopDemo(); return 1;})()`);

    const rule = routes.find(route => route.id === "R07");
    await load(rule);
    const vessel = await ev(`(()=>{
      const scene=window.__SCENE__;
      const lab=window.__CHEM_LAB__;
      const original=lab.state.activeContainer;
      const materials=scene.subsOf(original);
      const target=scene.addHolder("test_tube");
      lab.updateBenchContents([[original,["water"]],[target,materials]]);
      scene.setActive(target);
      return target;
    })()`);
    assert.notEqual(vessel,"main");
    const ruleHasBubbles = `Boolean(window.__SCENE__.fxTargets(${quoted(vessel)})?.fx.querySelector('.bub')?.getClientRects().length)`;
    await tap("#btnRun");
    assert.equal(await ev(ruleHasBubbles), true, "direct rule bubbles in the loaded vessel");
    await tap("#btnDemo");
    await waitFor("document.querySelector('#runState').textContent.includes('慢放 3/4')");
    assert.equal(await ev(ruleHasBubbles), true, "rule demonstration bubbles in the same vessel");
    assert.equal(await ev("document.querySelectorAll('#fx .bub').length"), 0);
    await tap("#btnDemo");

    await load(routes.find(route => route.id === "co2"));
    const start = await snapshot();
    const time = await text("#worldTime");
    await tap("#worldGuideDemo");
    await nextFrame();
    assert.equal(await ev("document.querySelectorAll('#scene .case-particle.bubbles i').length"),0);
    await nextFrame();
    assert.ok(await ev("document.querySelectorAll('#scene .case-particle.bubbles i').length") >= 6);
    assert.equal(await ev("document.querySelectorAll('#scene [data-phenomena~=bubbles][data-phenomena~=cloudy]').length"), 1);
    assert.match(await text("#worldLiveResult"), /可见气泡 · 有白色浑浊/);
    await ev("window.__CHEM_LAB__.demoStep(-1)");
    assert.equal(await ev("document.querySelectorAll('#scene .case-particle.bubbles i').length"),0);
    await nextFrame();
    assert.ok(await ev("document.querySelectorAll('#scene .case-particle.bubbles i').length") >= 6);
    await nextFrame();
    assert.equal(await ev("document.querySelectorAll('#scene [data-phenomena~=bubbles]').length"), 0);
    assert.equal(await ev("document.querySelectorAll('#scene [data-phenomena~=cloudy]').length"), 1);
    await tap("#btnDemo");
    assert.equal(await demoLive(), false);
    assert.equal(await text("#worldTime"), time);
    assert.deepEqual(await snapshot(), start, "demonstration preserves the real setup");
    await runModel.co2();
    const afterRealRun = await snapshot();
    const afterRealTime = await text("#worldTime");
    await tap("#worldGuideDemo");
    await nextFrame(); await nextFrame();
    assert.ok(await ev("document.querySelectorAll('#scene .case-particle.bubbles i').length") >= 6);
    await tap("#btnDemo");
    assert.deepEqual(await snapshot(), afterRealRun, "replaying the tutorial preserves the finished run");
    assert.equal(await text("#worldTime"), afterRealTime);
}
