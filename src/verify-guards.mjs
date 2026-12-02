import assert from "node:assert/strict";

/* 阶段 7：给三处「删了也不报错」的注入补护栏。

   审计（§35.4）的结论是：13 个功能单元没有任何套件看守，其中最值钱的三处是
   空台面清结论、替代组合排序、试纸落色。它们都属「判定 / 画面」，而护栏恰好
   集中在别处，所以每次改都得靠肉眼。

   这里的断言不测「实现存在」，只测行为：把注入跳过，这三条必须红。
   验证方式写在 §41：CHEM_SKIP_INJECTS 跳过对应序号，重跑本套件。 */

export async function verifyGuards({ev, tap, text, click, delay}) {
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  /* ---------- 1. 台面清空后，旧结论不能继续占着结果区 ---------- */
  await tap("#btnClear");
  await delay(140);
  await ev(`(()=>{const L=window.__CHEM_LAB__;
    L.placeSubstance("naoh",L.state.activeContainer);
    L.placeSubstance("phenolphthalein",L.state.activeContainer);
    return L.state.substances.size;})()`);
  await delay(140);
  await tap("#btnRun");
  await delay(420);
  const before = (await text("#result h3")).trim();
  assert.ok(before, "先得有一条结论，才谈得上「旧结论」");
  assert.match(before, /酚酞/, "前提不成立：这条组合本该有结论，实际是「" + before + "」");

  /* 只清物质与器材，不动结果区——模拟「台面清了、结论还挂着」。
     走 #btnClear 会连结果一起清，就测不到这个分支了。 */
  await ev(`(()=>{const L=window.__CHEM_LAB__;
    L.state.substances.clear(); L.state.instruments.clear(); return true;})()`);
  await tap("#btnRun");
  await delay(320);
  const after = await text("#result");
  assert.doesNotMatch(after, new RegExp(esc(before)),
    "台面已清空，旧结论「" + before + "」不能继续挂在结果区");
  assert.match(after, /已清除上一次的结果|还没有可执行的物质/,
    "清空后要说清是被清掉了，而不是静默留白");

  /* ---------- 2. 替代组合：稀有的共用物质要排前面 ---------- */
  const rank = await ev(`(()=>{
    const sel={substances:["phenolphthalein","h2so4"],instruments:["test_tube","dropper"],action:"mix"};
    const r=LAB_CORE.resolve(sel,{llmEnabled:false});
    return {level:r.level,hints:(r.hints||[]).map(h=>({title:h.title,hint:h.hint}))};
  })()`);
  assert.equal(rank.level, "fallback", "这组要走到「无法推演」才谈得上替代组合");
  assert.ok(rank.hints.length > 0, "无法推演时不能一条替代都不给");
  assert.ok(rank.hints.length <= 3, "替代最多 3 条，实际 " + rank.hints.length);
  assert.match(rank.hints[0].title, /酚酞/,
    "酚酞只出现在两条规则里，稀盐酸出现在几十条里：第一推荐应该是酚酞那条，实际是「"
    + rank.hints[0].title + "」");

  /* 只用到一个「到处都在用」的试剂时，不该硬凑结论。
     这条守的是 rank 之后的 sharp 过滤：全被滤掉才保留最近的一条。 */
  const dull = await ev(`(()=>{
    const sel={substances:["hcl","glucose"],instruments:["test_tube","dropper"],action:"mix"};
    const r=LAB_CORE.resolve(sel,{llmEnabled:false});
    return {level:r.level,hints:(r.hints||[]).map(h=>h.title)};
  })()`);
  assert.equal(dull.level, "fallback");
  assert.ok(dull.hints.length <= 1,
    "只共用一个高频试剂（盐酸）时不该给出多条推荐，实际 " + JSON.stringify(dull.hints));

  /* ---------- 3. 试纸：读数说「试纸」，颜色落在纸面上 ---------- */
  const paperCase = async (sub, agent) => {
    await tap("#btnClear");
    await delay(140);
    await ev(`(()=>{const v=document.getElementById('holderType');
      v.value='test_tube'; v.dispatchEvent(new Event('change',{bubbles:true}));
      document.getElementById('btnAddHolder').click();
      const L=window.__CHEM_LAB__;
      L.placeSubstance("${sub}",L.state.activeContainer);
      L.placeSubstance("${agent}",L.state.activeContainer);
      return L.state.substances.size;})()`);
    await delay(150);
    await tap("#btnRun");
    await delay(420);
    return ev(`(()=>{
      const L=window.__CHEM_LAB__;
      const host=L.state.activeContainer==="main"?document.getElementById("vesselCol")
        :document.querySelector('#holders > [data-holder="'+L.state.activeContainer+'"]');
      const line=host&&host.querySelector(":scope > .vessel-readout");
      const p=host&&host.querySelector(".solid"), l=host&&host.querySelector(".liquid");
      return {readout:line?line.textContent.replace(/\\s+/g," "):"",
        subs:[...L.state.substances],
        card:document.getElementById("result").innerText.replace(/\\s+/g," "),
        solid:p?p.style.backgroundColor:null,
        liquid:l?(l.style.background||l.style.backgroundColor||""):null};
      /* 已知缺陷（阶段 8 处理）：附加容器里 .solid 与 .liquid 会被染成同一色，
         因为 paintPaperResult 只找主容器的 .paper-solid。修好之前不写断言，
         免得把一个错误行为固化下来。 */
    })()`);
  };

  const acidPaper = await paperCase("hcl", "litmus_paper");
  assert.match(acidPaper.readout, /石蕊试纸变红/,
    "石蕊试纸遇酸，容器读数得说「试纸」，实际：" + JSON.stringify(acidPaper));
  assert.doesNotMatch(acidPaper.readout, /溶液变红/,
    "试纸上没有一杯溶液，读数不能写「溶液变红」");
  assert.equal(acidPaper.solid, "rgb(217, 91, 106)",
    "读数说试纸变红，纸面就得是红的，实际 " + JSON.stringify(acidPaper.solid));
  /* 纸变色不是整杯溶液变色。附加容器里这两层曾经一起变红——一管红酒。
     判据用物质本色：稀盐酸 #f3f6ee = rgb(243,246,238)。 */
  assert.doesNotMatch(acidPaper.liquid || "", /217, 91, 106/,
    "试纸变红不是溶液变红，容器里的液体不该跟着红（实测 " + JSON.stringify(acidPaper.liquid) + "）");
  /* 只否掉红色不够：液体若被删掉，空串也能通过。要它仍在，且是稀盐酸本色。 */
  assert.equal(acidPaper.liquid, "rgb(243, 246, 238)",
    "液体要在，且是稀盐酸本色，实际 " + JSON.stringify(acidPaper.liquid));
  /* 结果卡里的现象词也要说「试纸」：容器读数改了，卡片那行不能还用现象库的公共标签。 */
  assert.doesNotMatch(acidPaper.card, /溶液变红/,
    "结果卡不能一边说试纸、一边把现象写成「溶液变红」");

  const basePaper = await paperCase("naoh", "litmus_paper");
  assert.match(basePaper.readout, /石蕊试纸变蓝/);
  assert.equal(basePaper.solid, "rgb(47, 127, 209)",
    "碱使石蕊试纸变蓝，纸面实际 " + JSON.stringify(basePaper.solid));

  const phPaper = await paperCase("naoh", "ph_paper");
  assert.match(phPaper.readout, /pH 试纸显蓝绿/,
    "pH 试纸的读数要用「显蓝绿」这类纸面词，实际：" + JSON.stringify(phPaper.readout));

  /* 反向：没有试纸时，该染液体就得染液体。
     酚酞遇碱是「溶液变红」，若把它们也当成试纸场景放过，就是修一个错、造一个错。 */
  const phenol = await paperCase("naoh", "phenolphthalein");
  assert.equal(phenol.liquid, "rgb(217, 91, 106)",
    "酚酞遇碱，液体就该变红，实际 " + JSON.stringify(phenol.liquid));

  /* 台面上另一处有试纸，不等于这个容器有试纸。
     读数行与卡片都曾按 state.substances 全局判断：第一只试管里放了石蕊试纸，
     第二只试管里酚酞遇碱就被写成「石蕊试纸变红」——学生看到的是别人那只试管的事。
     判据要落到「这个容器」上，卡片则落到「本次选择的物质」上。 */
  await tap("#btnClear");
  await delay(140);
  const twoTubes = await ev(`(()=>{const v=document.getElementById('holderType');
    v.value='test_tube'; v.dispatchEvent(new Event('change',{bubbles:true}));
    const L=window.__CHEM_LAB__;
    document.getElementById('btnAddHolder').click();
    L.placeSubstance("hcl",L.state.activeContainer);
    L.placeSubstance("litmus_paper",L.state.activeContainer);
    const first=L.state.activeContainer;
    document.getElementById('btnAddHolder').click();
    L.placeSubstance("naoh",L.state.activeContainer);
    L.placeSubstance("phenolphthalein",L.state.activeContainer);
    return {first, now:L.state.activeContainer};})()`);
  assert.notEqual(twoTubes.first, twoTubes.now, "要真的有两只容器，这条断言才有意义");
  await tap("#btnRun");
  await delay(420);
  const elsewhere = await ev(`(()=>{
    const L=window.__CHEM_LAB__;
    const host=document.querySelector('#holders > [data-holder="'+L.state.activeContainer+'"]');
    const line=host&&host.querySelector(":scope > .vessel-readout");
    /* 只看本次结论的现象词。多容器摘要里会照实列出另一只试管的结论，
       那里出现「试纸」是对的——它讲的是别的容器。 */
    const chips=document.querySelector("#result .tags");
    return {readout:line?line.textContent.replace(/\\s+/g," "):"",
      chips:chips?chips.innerText.replace(/\\s+/g," "):"",
      card:document.getElementById("result").innerText.replace(/\\s+/g," ")};})()`);
  assert.match(elsewhere.readout, /溶液变红/,
    "酚酞遇碱，这个容器的读数该说溶液变红，实际：" + JSON.stringify(elsewhere.readout));
  assert.doesNotMatch(elsewhere.readout, /试纸/,
    "另一只试管里的试纸不该跑到这个容器的读数上（实际 " + JSON.stringify(elsewhere.readout) + "）");
  assert.doesNotMatch(elsewhere.chips, /试纸/,
    "现象词说的是本次选择的物质，没选试纸就不能写试纸（实际 " + JSON.stringify(elsewhere.chips) + "）");

  /* ---------- 4. 两条新补的活动：说清「没变化」与「凭什么」 ----------
     26 号活动（CO₂ 与 NaOH）的难点不是现象，是「两杯都澄清时凭什么说反应了」。
     卡片必须给出确认办法，并且不许写台面上量不到的数值——本原型没有 pH 计，
     写「pH 由 13 降到 11」会让学生以为自己量到了，那比不写更坏。 */
  await tap("#btnClear");
  await delay(140);
  const loaded37 = await ev(`window.chemLoadExperimentCase("R37",true)`);
  assert.ok(!loaded37, "R37 要能载入到台面（返回：" + JSON.stringify(loaded37) + "）");
  await delay(200);
  await tap("#btnRun");
  await delay(420);
  const naohCard = await ev(`document.getElementById("result").innerText.replace(/\\s+/g," ")`);
  assert.match(naohCard, /无明显变化/,
    "两杯都澄清时，要如实说清「看起来没变」（实际 " + JSON.stringify(naohCard) + "）");
  assert.match(naohCard, /稀盐酸/,
    "要给确认办法：另取样品加稀盐酸看气泡（实际 " + JSON.stringify(naohCard) + "）");
  assert.doesNotMatch(naohCard, /pH[^，。；]{0,8}\d{1,2}/,
    "台面上没有 pH 计，不能写具体 pH 数值（实际 " + JSON.stringify(naohCard) + "）");

  /* 14 号活动（CO₂ 通入水）：对照是这两条活动的共同要点，卡片要提到「未通气」那一杯，
     否则学生只记住「变红」，不知道红是气体带来的。 */
  await tap("#btnClear");
  await delay(140);
  const loaded36 = await ev(`window.chemLoadExperimentCase("R36",true)`);
  assert.ok(!loaded36, "R36 要能载入到台面（返回：" + JSON.stringify(loaded36) + "）");
  await delay(200);
  await tap("#btnRun");
  await delay(420);
  const acidCard = await ev(`document.getElementById("result").innerText.replace(/\\s+/g," ")`);
  assert.match(acidCard, /溶液变红/,
    "石蕊遇碳酸要写「溶液变红」，不是「试纸变红」（实际 " + JSON.stringify(acidCard) + "）");
  assert.match(acidCard, /碳酸/,
    "要给出原因：生成碳酸（实际 " + JSON.stringify(acidCard) + "）");
  assert.match(acidCard, /未通气|对照/,
    "要说清对照：没通气的那一杯仍为紫色（实际 " + JSON.stringify(acidCard) + "）");

  /* ---------- 4. 缺热源时的拦截要留下痕迹（阶段 33 · P7） ----------
     以前只弹一个 2.8 秒的小提示：状态行不动、结果卡不动、操作也没变。
     学生看到的是「点了没反应」，接着再点一次，还是同一个结果。 */
  await ev(`(()=>{const S=window.__SCENE__;
    S.stopDemo&&S.stopDemo(); S.clearRuleScene&&S.clearRuleScene();
    S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
    S.replaceContainerContents(S.containerKeys().map(k=>[k,[]]));
    const st=window.__CHEM_LAB__.state; st.substances.clear(); st.instruments.clear(); st.action="mix";
    try{ S.removeBenchTool&&S.removeBenchTool("alcohol_lamp",true); }
    catch(e){ /* 旧产物可能没有这个入口：下面按 class 强制移除，仍然测得到缺热源分支 */ }
    document.querySelectorAll('#sceneWorld .tool.show').forEach(el=>{
      if(String(el.dataset.tool||"").startsWith("alcohol_lamp")) el.classList.remove("show");});
    const k=S.addHolder("combustion_spoon",30,80); S.placeSubstance("sulfur",k);
    S.renderScene(); return 1;})()`);
  await delay(260);
  const needBefore = await ev(`document.querySelector('[data-act="ignite"]').classList.contains("ui-need")`);
  assert.equal(needBefore, true, "台面上没有酒精灯时，「点燃」要标成缺条件");
  const actBefore = await ev(`window.__CHEM_LAB__.state.action`);
  await tap('[data-act="ignite"]');
  await delay(240);
  const guarded = await ev(`(()=>({action:window.__CHEM_LAB__.state.action,
    state:(document.getElementById("runState")||{}).textContent||"",
    body:document.getElementById("result").innerText.replace(/\\s+/g," "),
    badge:(document.querySelector("#result .badge")||{}).textContent||""}))()`);
  assert.equal(guarded.action, actBefore, "缺热源时不能悄悄把操作切过去");
  assert.match(guarded.state, /没有酒精灯|热源/,
    "状态行必须留下原因（2.8 秒提示不算），实际：" + JSON.stringify(guarded.state));
  assert.match(guarded.body, /酒精灯/,
    "结果卡要写下一步「先放酒精灯」，实际：" + JSON.stringify(guarded.body.slice(0, 120)));
  assert.match(guarded.badge, /未开始/, "拦截后徽章要说明这一步没开始，实际：" + guarded.badge);

  return {
    清结论: {before, afterCleared: /已清除上一次的结果/.test(after)},
    替代组合: rank.hints.map(h => h.title),
    试纸: {酸: acidPaper.solid, 碱: basePaper.solid}
  };
}
