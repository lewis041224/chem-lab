import assert from "node:assert/strict";

/* 竖屏单视图（chem-lab-mobile.html 独有）。
   ---------------------------------------------------------------------------
   改前：取用架 647 + 台面 720 + 观察 276 堆成 1817px 长页，选一次试剂
   要滑 1300px 才看得到结论。这里验四件事：
   ① 三块互斥，同一时刻只有一块参与布局；
   ② 顶部三个锚点变成视图切换（阻止默认跳转）；
   ③ 取用视图有常驻条，能一眼看到"加进哪只容器"，并能直接回台面；
   ④ 执行实验后自动切到观察，结论不用自己找。 */
export async function verifyMobileViews({ev, tap, text, waitFor, delay}) {
  const seen = () => ev(`(()=>{
    const el=id=>document.getElementById(id);
    const on=e=>{if(!e)return false;const r=e.getBoundingClientRect();
      return getComputedStyle(e).display!=="none"&&r.width>0&&r.height>0;};
    return {mv:document.getElementById("legacyLab").dataset.mv||"",
      bench:on(el("labBench")), shelf:on(el("labShelf")), record:on(el("labRecord")),
      bar:on(document.querySelector(".mv-bar")),
      current:[...document.querySelectorAll(".lab-jumps a")].filter(a=>a.getAttribute("aria-current")==="true").map(a=>a.textContent.trim()),
      docH:document.documentElement.scrollHeight};})()`);

  const start = await seen();
  assert.equal(start.mv, "bench", "进入手机版默认停在台面");
  assert.equal(start.bench, true, "台面要可见");
  assert.equal(start.shelf, false, "台面视图下取用架不该占位（否则又是一条长页）");
  assert.equal(start.record, false, "台面视图下观察区不该占位");
  assert.deepEqual(start.current, ["台面"], "顶部要高亮当前视图");
  /* 单块高度量级：改前三块相加 1643，改后不该超过 1000 */
  assert.ok(start.docH < 1000, "手机版页面高度要收到单块量级，实测 " + start.docH + "px");

  /* ①·5 空台面点执行：没有结论就不该给人「看结论」，更不该切到空白观察页 */
  await tap("#btnRun");
  await delay(700);
  const emptyRun = await seen();
  assert.equal(emptyRun.mv, "bench", "空台面点执行没有结论，不该切到观察");
  assert.equal(await ev(`(()=>{const c=document.querySelector(".mv-jump");return c?!c.hidden:false;})()`),
    false, "没有结论时不该出现「看结论」按钮");

  /* ② 点「取用」：必须真的切视图，且不能靠锚点跳转糊过去 */
  await tap('.lab-jumps a[href="#labShelf"]');
  await delay(260);
  const shelfView = await seen();
  assert.equal(shelfView.mv, "shelf", "点「取用」要切到取用视图");
  assert.equal(shelfView.shelf, true, "取用架要可见");
  assert.equal(shelfView.bench, false, "切到取用后台面要收起");
  assert.deepEqual(shelfView.current, ["取用"], "当前视图要高亮");
  assert.equal(shelfView.bar, true, "取用视图要有常驻条说明加进哪只容器");
  assert.ok(/容器/.test(await text(".mv-bar")), "空台面时常驻条要提示先回台面放容器，实际：" + await text(".mv-bar"));

  /* ③ 回台面摆一只容器：按钮在台面区，取用视图里它本来就该点不到 */
  await tap('.lab-jumps a[href="#labBench"]');
  await delay(300);
  await tap("#btnAddHolder");
  await delay(800);
  const placed = await ev(`document.querySelectorAll("#holders .holder").length`);
  assert.ok(placed >= 1, "回台面后要能摆容器");

  /* ④ 再进取用：常驻条要报出容器名，说明这批试剂加进哪只 */
  await tap('.lab-jumps a[href="#labShelf"]');
  await delay(300);
  const withVessel = await text(".mv-bar");
  /* 断言要盯「具体容器名」而不是「含容器」——
     "台面上还没有容器"这句里也有"容器"，用宽松正则会让 bug 假绿（本轮踩过）。 */
  assert.ok(!/还没有容器/.test(withVessel), "已经摆了容器，常驻条不该再说没有容器，实际：" + withVessel);
  assert.ok(/试管|烧杯|集气瓶|锥形瓶|蒸发皿|坩埚/.test(withVessel), "常驻条要报出容器名，实际：" + withVessel);

  /* ⑤ 点试剂：不强行切走，但常驻条要更新已放数量 */
  await tap("#substances .card");
  await delay(500);
  const afterSub = await seen();
  assert.equal(afterSub.mv, "shelf", "点试剂不该把学生甩回台面（连续加料是常见操作）");
  assert.ok(/已放\s*\d+/.test(await text(".mv-bar")), "常驻条要报出已放数量，实际：" + await text(".mv-bar"));

  /* ⑥ 回台面：用常驻条上的按钮，不是再点一次标签 */
  await tap(".mv-back");
  await delay(320);
  const back = await seen();
  assert.equal(back.mv, "bench", "常驻条的「回台面」要生效");
  assert.equal(back.bench, true, "回到台面后它要可见");

  /* ⑦ 执行实验 → 台面先演现象，再自动切观察。
     这一步必须分三段验，不能只验「最后切过去了」：
     之前是点了 60ms 就切，学生连气泡都没看到台面就被收掉；
     而且切换时调了 renderScene()，重建容器 DOM 把 .fx 一起冲掉，
     切回台面只剩一只没反应的管子。只看「切到观察」这条断言是绿的。 */
  await ev(`(()=>{const S=window.__SCENE__,st=window.__CHEM_LAB__.state;
    const k=st.activeContainer;
    S.placeSubstance("caco3",k); S.placeSubstance("hcl",k); S.renderScene(); return k;})()`);
  await delay(200);
  await tap("#btnRun");
  await waitFor("document.querySelector('#result').textContent.trim().length>10");
  await delay(400);
  const fxNow = `(()=>{const S=window.__SCENE__,st=window.__CHEM_LAB__.state;
    const t=S.fxTargets(st.activeContainer);
    return {mv:document.getElementById("legacyLab").dataset.mv,
      bubbles:t&&t.fx?t.fx.querySelectorAll(".bub").length:0,
      painted:t&&t.fx?[...t.fx.children].filter(c=>c.getClientRects().length).length:0,
      chip:!!document.querySelector(".mv-jump")&&!document.querySelector(".mv-jump").hidden};})()`;
  const during = await ev(fxNow);
  assert.equal(during.mv, "bench", "刚执行完要留在台面让现象演出来，不能立刻跳走");
  assert.ok(during.bubbles > 0, "执行后台面要有气泡动效，实际 " + during.bubbles + " 个");
  assert.ok(during.painted > 0, "动效要真实可见（display:none 下 rect 为 0），实际 " + during.painted);
  assert.equal(during.chip, true, "台面上要出现「看结论」出口，学生想马上看时不用等");

  await waitFor(`document.getElementById("legacyLab").dataset.mv==="record"`);
  await delay(200);
  const ran = await seen();
  assert.equal(ran.mv, "record", "现象演完后要自动切到观察，学生不用自己找结论");
  assert.equal(ran.record, true, "观察区要可见");
  assert.equal(ran.bench, false, "切到观察后台面要收起");

  /* ⑧ 切回台面：容器、物质、结论、以及刚演出来的动效都不能丢 */
  await tap('.lab-jumps a[href="#labBench"]');
  await delay(420);
  const final = await seen();
  assert.equal(final.mv, "bench", "能切回台面");
  const after = await ev(fxNow);
  assert.ok(after.bubbles > 0, "切走再回来，执行出来的动效不能消失（renderScene 会重建容器）");
  assert.ok(after.painted > 0, "切回台面后动效要重新可见，实际 " + after.painted);
  const kept = await ev(`(()=>{const h=document.querySelectorAll("#holders .holder");
    return {holders:h.length, subs:window.__CHEM_LAB__.state.substances.size,
      result:(document.getElementById("result").textContent||"").trim().length};})()`);
  assert.ok(kept.holders >= 1, "切视图不能丢容器");
  assert.ok(kept.subs >= 1, "切视图不能丢已放物质");
  assert.ok(kept.result > 10, "切视图不能把上一场的结论清掉");

  /* ⑨ 容器得还在画面里。
     台面画布（#sceneWorld）比取景框宽，靠 pan 平移居中；切视图时台面
     display:none，世界层尺寸归零会把 pan 夹成 0，切回来如果没人重算，
     世界层就左对齐——按 left:50% 定位的容器被推到右缘外，实测只剩
     31/119 px 可见，台面看着像空的，文案却还写着「台面上多了一个试管」。
     光断言 state 不丢拦不住这种假绿，得看它在屏幕上的位置。 */
  const place = await ev(`(()=>{const h=document.querySelector("#holders .holder");
    if(!h) return null;const b=h.getBoundingClientRect();
    const vis=Math.max(0,Math.min(b.right,innerWidth)-Math.max(b.left,0));
    return {x:Math.round(b.x), w:Math.round(b.width), vis:Math.round(vis), vw:innerWidth};})()`);
  assert.ok(place, "切回台面后容器要在 DOM 里");
  assert.ok(place.vis >= place.w * 0.8,
    "切回台面后容器被推出屏幕：可见 " + place.vis + "/" + place.w + " px（视口 " + place.vw + "）");

  return {defaultView: start.mv, docHeight: start.docH, autoRecord: ran.mv,
    bubblesAfterRun: during.bubbles, surviveSwitch: after.bubbles,
    shelfBar: withVessel.slice(0, 24), kept};
}
