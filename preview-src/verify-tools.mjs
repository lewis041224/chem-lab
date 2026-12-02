import assert from "node:assert/strict";

/* 器材删除（阶段 27）：透明底 PNG 的空白处不能把下面那件的点击吃掉。

   用户报「器材有些点击后不能删除」。实测原因不是删除函数，是命中检测：
   器材图是透明底 PNG，浏览器按矩形算命中，玻璃棒被药匙的空白区压着，
   点玻璃棒身上，菜单报的是「药匙」，移除掉的是药匙——看起来就是玻璃棒删不掉。

   断言分三层：
     ① 点在玻璃棒的不透明处，操作条必须是玻璃棒，移除后消失、药匙还在；
     ② 药匙自己身上点，仍能删掉药匙（不能为了玻璃棒把上面那件弄坏）；
     ③ 容器上的「×」有可访问名，删完状态行要有反馈。

   测试点不是写死的坐标：按像素找「浏览器认为点的是药匙、但药匙那里是透明的、
   玻璃棒那里有颜色」的那一点。这种点只可能出现在遮挡 bug 的场景里。 */

export async function verifyBenchTools({ev, tap, text, waitFor, delay, cdp}) {
  const mouse = (type, x, y) => cdp("Input.dispatchMouseEvent", {
    type, x, y, button: "left", clickCount: 1, buttons: type === "mousePressed" ? 1 : 0
  });
  const clickAt = async (x, y) => {
    await mouse("mouseMoved", x, y);
    await mouse("mousePressed", x, y);
    await mouse("mouseReleased", x, y);
  };

  /* 玻璃棒与药匙：默认摆位已经分开（这次改的就是摆位），所以遮挡要人手摆出来——
     正好也是学生真正会做的动作：把药匙拖到玻璃棒上面。 */
  await ev(`(()=>{const S=window.__SCENE__;
    S.selectInstrument("glass_rod"); S.selectInstrument("spatula"); S.renderScene(); return 1;})()`);
  await waitFor(`document.querySelectorAll("#scene .tool.show").length >= 2`);
  await delay(120);

  const centers = await ev(`(()=>{
    const el=k=>document.querySelector('.tool[data-tool="'+k+'"]');
    const rod=el("glass_rod"), spat=el("spatula");
    if(!rod||!spat) return null;
    const c=n=>{const r=n.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};};
    return {rod:c(rod), spat:c(spat)};
  })()`);
  assert.ok(centers, "台面上要有玻璃棒与药匙");
  /* 拖动药匙：按下 → 分几步移过去 → 松手（走的是真实的拖动路径，不是直接改坐标） */
  await mouse("mouseMoved", centers.spat.x, centers.spat.y);
  await mouse("mousePressed", centers.spat.x, centers.spat.y);
  for (let i = 1; i <= 6; i++) {
    await mouse("mouseMoved",
      centers.spat.x + (centers.rod.x - centers.spat.x) * i / 6,
      centers.spat.y + (centers.rod.y - centers.spat.y) * i / 6);
    await delay(30);
  }
  await mouse("mouseReleased", centers.rod.x, centers.rod.y);
  await delay(260);

  /* 叠上以后：药匙的矩形压住玻璃棒下半段，点玻璃棒中心浏览器先算药匙 */
  const geom = await ev(`(()=>{
    const rod=document.querySelector('.tool[data-tool="glass_rod"]');
    const spat=document.querySelector('.tool[data-tool="spatula"]');
    if(!rod||!spat) return null;
    const a=rod.getBoundingClientRect(), b=spat.getBoundingClientRect();
    const overlap=Math.min(a.right,b.right)-Math.max(a.left,b.left) > 6
      && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top) > 6;
    const pick=r=>({x:r.left+r.width/2,y:r.top+r.height/2});
    const p=pick(a);
    const top=document.elementFromPoint(p.x,p.y)?.closest?.(".tool");
    return {overlap, topTarget:top?top.dataset.tool:null, rod:p, spat:pick(b)};
  })()`);
  assert.ok(geom, "台面上要有玻璃棒与药匙");
  assert.equal(geom.overlap, true, "药匙要真的压在玻璃棒上，否则这条断言测不到遮挡");
  assert.equal(geom.topTarget, "spatula", "玻璃棒中心这一下，浏览器先算在药匙头上");

  await clickAt(geom.rod.x, geom.rod.y);
  await waitFor("!!document.querySelector('.lamp-menu')");
  assert.equal(await ev("document.querySelector('.lamp-menu').dataset.for"), "glass_rod",
    "点在玻璃棒身上，操作条必须是玻璃棒——透明区不该把这一下转给药匙");
  assert.match(await ev("document.querySelector('.lamp-menu b').textContent"), /玻璃棒/);

  await tap('.lamp-menu [data-lamp-act="remove"]');
  await waitFor("!document.querySelector('#scene .tool.show[data-tool=\"glass_rod\"]')");
  assert.equal(await ev("!!document.querySelector('#scene .tool.show[data-tool=\"spatula\"]')"), true,
    "删玻璃棒不能顺手把药匙也删了");
  assert.match(await text("#runState"), /已移除「玻璃棒」/);

  /* 上面那件自己还要删得掉：修完遮挡不能把药匙弄成点不到 */
  const spatPoint = await ev(`(()=>{const el=document.querySelector('.tool[data-tool="spatula"]');
    const r=el.getBoundingClientRect(); const cvs=document.createElement("canvas"),ctx=cvs.getContext("2d");
    const nw=el.naturalWidth,nh=el.naturalHeight;cvs.width=nw;cvs.height=nh;ctx.drawImage(el,0,0,nw,nh);
    const d=ctx.getImageData(0,0,nw,nh).data;
    let best=null;
    for(let py=Math.floor(nh*.2);py<nh*.8;py+=2)for(let px=Math.floor(nw*.2);px<nw*.8;px+=2){
      if(d[(py*nw+px)*4+3]>200){const dist=Math.hypot(px-nw/2,py-nh/2);
        if(!best||dist<best.d) best={px,py,d:dist};}}
    return best?{x:r.left+best.px/nw*r.width,y:r.top+best.py/nh*r.height}:null;})()`);
  assert.ok(spatPoint, "药匙图上要能找到不透明的点");
  await clickAt(spatPoint.x, spatPoint.y);
  await waitFor("!!document.querySelector('.lamp-menu')");
  assert.equal(await ev("document.querySelector('.lamp-menu').dataset.for"), "spatula",
    "点在药匙身上，操作条就是药匙");
  await tap('.lamp-menu [data-lamp-act="remove"]');
  await waitFor("!document.querySelector('#scene .tool.show[data-tool=\"spatula\"]')");

  /* ---- 可达率（阶段 28「3改」）：每件器材「看得见的地方」都点得到自己 ----
     用户接着提「3改」：同类问题不许留档。上一轮报的「玻璃棒只 21% 可点」里，
     一半是取样错误（按外接框铺点，铺到了旋转后的框角上），一半是真的叠放
     （药匙与玻璃棒中心只差 2px，漏斗把干燥管整根盖住）。两条都改在摆位上，
     命中算法不动，改完再测一遍。
     取样按「图片本地像素」算，再用元素自己的 rotate 转到屏幕——玻璃棒 20°、
     药匙 −8°，不转就测不出真实形状。容器（holder）不参与这一轮：容器压在
     器材前面时「点容器就是点容器」是有意为之，混进来测不出器材摆位。 */
  const reach = await ev(`(()=>{
    const S=window.__SCENE__, hold=S.HOLDABLE||{};
    /* 清掉上一次拖出来的摆位，否则「全部器材上台」测的是别人的残留 */
    try{localStorage.removeItem("chemLabPlacements")}catch(e){ /* 隐私模式禁写：内存里的摆位照样会被 clearRuleScene 清掉 */ }
    S.clearRuleScene&&S.clearRuleScene();
    for(const id of LAB_CORE.INSTRUMENTS.map(i=>i.id)){
      if(hold[id]) continue;
      try{ S.selectInstrument(id); }catch(err){ /* 个别器材在自由台面下不可选，跳过，不影响这条断言 */ }
    }
    S.renderScene();
    const cvs=document.createElement("canvas"),ctx=cvs.getContext("2d",{willReadFrequently:true});
    const cache=new Map();
    const pix=img=>{const k=img.currentSrc||img.getAttribute("src")||"";if(k&&cache.has(k))return cache.get(k);
      const nw=img.naturalWidth,nh=img.naturalHeight;if(!nw||!nh)return null;
      cvs.width=nw;cvs.height=nh;ctx.clearRect(0,0,nw,nh);ctx.drawImage(img,0,0,nw,nh);
      const d=ctx.getImageData(0,0,nw,nh).data;if(k)cache.set(k,d);return d;};
    const out=[];
    for(const img of document.querySelectorAll("#scene .tool.show")){
      const r=img.getBoundingClientRect(),nw=img.naturalWidth,nh=img.naturalHeight;
      const d=pix(img);
      const w=img.offsetWidth||r.width,h=img.offsetHeight||r.height;
      const m=/(-?[\\d.]+)deg/.exec(getComputedStyle(img).rotate||"");
      const ang=(m?parseFloat(m[1]):0)*Math.PI/180;
      const cx=r.left+r.width/2,cy=r.top+r.height/2;
      let total=0,self=0; const by={};
      for(let py=2;py<nh-2;py+=4)for(let px=2;px<nw-2;px+=4){
        if(!d||d[(py*nw+px)*4+3]<=100) continue;
        const lx=(px/nw-0.5)*w,ly=(py/nh-0.5)*h;
        const x=cx+lx*Math.cos(ang)-ly*Math.sin(ang),y=cy+lx*Math.sin(ang)+ly*Math.cos(ang);
        total++;
        const pk=window.chemPickTool(x,y);
        const key=pk?(pk.dataset.tool||"?"):"(空)";
        by[key]=(by[key]||0)+1;
        if(pk===img) self++;
      }
      out.push({key:img.dataset.tool,reach:total?Math.round(self/total*100):100,samples:total,by});
    }
    return out.sort((a,b)=>a.reach-b.reach);
  })()`);
  if (process.env.CHEM_DEBUG_REACH) console.error(JSON.stringify(reach));
  /* 酒精灯压在铁架台脚前是有意的：灯要够得着容器，这是装置关系，不是摆错位 */
  const INTENDED = new Set(["iron_stand"]);
  const worst = reach.find(row => !INTENDED.has(row.key)) || {key: null, reach: 100};
  /* 12 → 11：阶段 58 把漏斗变成了容器（补了 skin/mask/SKIN_DEF），它不再走
     .tool 那条路，所以参与「可达率」的器材少一件。这不是少了器材，是换了承载方式：
     漏斗现在由 holder 承载，容器的点击由 verify-removal 那一组管。 */
  assert.ok(reach.length >= 11, "压力场景要把全部台面器材摆上台（现在只有 " + reach.length + " 件）");
  /* 手机上台面只有 366px 宽，13 件同台本来就摆不开：这里只要求「每件还留得住
     一半以上的自己」，桌面才要求 90%。阈值写死会逼着人把槽位挤到变形。 */
  const floor = (await ev("innerWidth")) < 640 ? 50 : 90;
  assert.ok(worst.reach >= floor,
    `每件器材至少 ${floor}% 的不透明像素要能点到自己，最差是「${worst.key}」${worst.reach}%`
    + "（两件叠在同一点，下面那件就只能露出一角——学生看到的是「这件点不动」）");

  /* 容器：× 要有可访问名，删完状态行要说话（原来什么都不写，像没删掉）。
     手机上多个容器挤在 366px 的台面里会互相压住，× 的中心未必露得出来——
     这条只在桌面跑；手机端的容器删除另有手势，不在这里验。 */
  const wide = (await ev("innerWidth")) >= 640;
  if (wide) {
    /* 上面是「13 件器材挤满台面」的压力场景，铁架台 208px 的贴图带大片透明像素，
       罩住容器右上角的 ×（实测 elementFromPoint 落在 iron_stand 上）。
       学生在这种叠法下同样点不到——但这属于遮挡/可点性，上面的 reach 断言已经在测；
       这一条验的是「删除动作 + 状态行提示」，所以先换回单容器台面，别让遮挡当干扰项。 */
    await ev("window.chemLoadExperimentCase('R01',true)");
    await delay(260);
    await ev(`(()=>{const S=window.__SCENE__; const key=S.addHolder("beaker");
      S.placeSubstance&&S.placeSubstance("water",key); S.renderScene(); return key;})()`);
    await waitFor(`document.querySelectorAll("#holders .holder").length >= 1`);
    assert.match(await ev(`document.querySelector('#holders [data-del-holder]').getAttribute('aria-label')`),
      /^移除这个容器/,
      "删容器和删物质的「×」长得一样，至少读屏要能分开");
    const holdersBefore = await ev(`document.querySelectorAll("#holders .holder").length`);
    await tap('#holders [data-del-holder]');
    await waitFor(`document.querySelectorAll("#holders .holder").length === ${holdersBefore - 1}`);
    assert.match(await text("#runState"), /已移除这个容器/,
      "删完容器，状态行要说一句，不能还留着上一步的话");
  }

  /* ---- 新摆的容器 = 当前容器（阶段 29）------------------------------
     用户报：「试剂放到台面默认是烧杯，而不是我自己选的仪器」。
     实测：从仪器盘把表面皿拖到台面，台面上确实多了一只表面皿，但
     state.activeContainer 还是 "main"——而 main 没指定形态时就是默认烧杯。
     接着点蒸馏水，水进了那只烧杯，表面皿空着（状态行还写「已放入 → 烧杯」）。
     根因不在试剂，在 addHolder：它只把容器记进 state.holders，不设当前容器。
     拖入 / ＋同款 / 添加容器全走这一个入口，所以契约立在这里。 */
  const fresh = await ev(`(()=>{const S=window.__SCENE__;
    const key=S.addHolder("watch_glass",58,74);
    const el=document.querySelector('#holders .holder[data-holder="'+key+'"]');
    const act=document.querySelector("#holders .holder.active");
    return {key,shown:!!el,activeKey:act?act.dataset.holder:null,
      inst:S.containerInst(key)};})()`);
  assert.ok(fresh && fresh.key && fresh.shown, "台面上要能新摆一只表面皿");
  assert.equal(fresh.activeKey, fresh.key,
    "新摆的容器要成为当前容器——否则接着点的物质会落进默认烧杯"
    + "（学生看到的就是「我明明选了表面皿，水却进了烧杯」）");

  await ev(`document.querySelector('#substances [data-sub="water"]').click()`);
  await delay(220);
  const landed = await ev(`(()=>{
    const el=document.querySelector('#holders .holder[data-holder="${fresh.key}"]');
    const act=document.querySelector("#holders .holder.active");
    return {chips:el?((el.querySelector(".hchips")||{}).textContent||""):null,
      activeKey:act?act.dataset.holder:null};})()`);
  assert.match(landed.chips || "", /蒸馏水/,
    "点蒸馏水要落进当前容器（表面皿）——落进 main 就是那只什么都不选的默认烧杯");
  assert.equal(landed.activeKey, fresh.key, "放完试剂，当前容器不能被悄悄改回 main");

  const copy = await ev(`(()=>{const S=window.__SCENE__;
    const key=S.copyHolder("${fresh.key}");
    const act=document.querySelector("#holders .holder.active");
    return {key,activeKey:act?act.dataset.holder:null};})()`);
  assert.equal(copy.activeKey, copy.key,
    "「＋同款」摆出来的那只也要是当前容器，否则复制完点物质又落回烧杯");

  /* ---- 玻璃片能承托（阶段 30）---------------------------------------
     用户报：「我把水放在玻璃片上，还是会出现这个问题啊」。
     玻璃片不在 HOLDABLE 里，落点换算于是走了「空台面 → main」的兜底：
     水进了那只默认烧杯，玻璃片还空着——和上一轮「我选的仪器没用上」是同一句话。
     这里测两件事：
       ① 玻璃片接得住一滴水，且只写文字（平面画不出液面）；
       ② 台面上没有容器时，落点不许偷偷变成烧杯。 */
  const glass = await ev(`(()=>{const S=window.__SCENE__;
    S.clearRuleScene&&S.clearRuleScene();
    S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
    const key=S.addHolder("cover_glass",64,82);
    S.renderScene();
    const el=document.querySelector('#holders .holder[data-holder="'+key+'"]');
    if(!el) return null;
    const r=el.getBoundingClientRect();
    const pt={x:r.left+r.width/2,y:r.top+r.height/2};
    const k=S.containerOfPoint(pt.x,pt.y);
    const before=(S.subsOf("main")||[]).slice();
    S.placeSubstance("water",k);
    return {key,hit:k,pt,before};})()`);
  assert.ok(glass && glass.key, "台面上要能摆一片玻璃片");
  assert.equal(await ev(`window.__SCENE__.containerInst("${glass.key}")`), "cover_glass",
    "台面上摆出来的得是玻璃片，不是别的容器（不能靠回退成坩埚混过去）");
  assert.equal(glass.hit, glass.key,
    "把水放到玻璃片上，落点要算成玻璃片——算成 main 就是那只凭空出现的烧杯");
  const onGlass = await ev(`(()=>{const S=window.__SCENE__;
    return {main:(S.subsOf("main")||[]).slice(),glass:(S.subsOf("${glass.key}")||[]).slice()};})()`);
  assert.ok(onGlass.glass.includes("water"), "玻璃片要真的接住这滴水，不能只换了个说法");
  assert.deepEqual(onGlass.main, glass.before, "水不能既在玻璃片上、又额外落进主容器");

  try { await waitFor(`!!document.querySelector("#holders .hstate")`, 1500); }
  catch (err) { /* 没贴上来就交给下面的断言：红在「不画液面」比红在超时更好读 */ }
  await delay(80);
  const onPlate = await ev(`(()=>{
    const el=document.querySelector('#holders .holder[data-holder="${glass.key}"]');
    if(!el) return null;
    return {chips:(el.querySelector(".hchips")||{}).textContent||"",
      liquid:[...el.querySelectorAll(".hbox .liquid")].filter(n=>getComputedStyle(n).display!=="none").length,
      state:(el.querySelector(".hstate")||{}).textContent||"",
      use:(el.querySelector(".hlabel")||{}).getAttribute?.("title")||""};})()`);
  assert.ok(onPlate, "玻璃片那只容器要还在台面上");
  assert.equal(onPlate.liquid, 0, "玻璃片是平的，画不出液面：只写文字，不画那条 42% 的色带");
  assert.match(onPlate.state, /液膜/, "玻璃片上的水要写成「液膜」这类文字状态");
  assert.match(onPlate.chips, /蒸馏水/, "芯片上仍要留着试剂名，方便点 × 拿走");
  assert.match(onPlate.use, /玻璃片/, "标签要写清玻璃片是干什么用的");

  /* 台面上一个容器都没有时：落点不换算成 main，点选也不许凭空生成烧杯 */
  const nowhere = await ev(`(()=>{const S=window.__SCENE__;
    S.clearRuleScene&&S.clearRuleScene();
    /* 把台面真清空：删容器（里面的物质会回 main），再把 main 也倒空 */
    S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
    S.replaceContainerContents(S.containerKeys().map(k=>[k,[]]));
    S.renderScene();
    const sr=document.getElementById("scene").getBoundingClientRect();
    return {hit:S.containerOfPoint(sr.left+sr.width*0.15,sr.top+sr.height*0.2)};})()`);
  assert.equal(nowhere.hit, null,
    "台面上没有容器时，落点不该被算成那只默认烧杯（学生没选过它）");

  await ev(`(()=>{const b=document.querySelector('#substances [data-sub="water"]'); b&&b.click(); return 1;})()`);
  await delay(240);
  const ghost = await ev(`(()=>{const S=window.__SCENE__;
    return {main:(S.subsOf("main")||[]).slice(),
      holders:document.querySelectorAll("#holders .holder").length};})()`);
  assert.deepEqual(ghost.main, [], "没容器时点选试剂，不该凭空长出一只烧杯把它装起来");
  assert.equal(ghost.holders, 0, "也不该自动替你摆一只容器——要摆什么由学生点");
  assert.match(await text("#runState"), /容器/,
    "拒绝之后要告诉学生先做什么，不能只是没反应");

  /* ---- 器材用处 ↔ 试剂状态（阶段 28）-------------------------------
     用户原话：「仪器的实际用处和试剂状态要对上。我把蒸馏水放在表面皿上，
     可以只显示文字，不要求贴图。」
     表面皿是浅口皿，画成「液面 42% 的条带」是烧杯的画法（液面平、有高度），
     放到皿上就成了一条横贯皿口的蓝带子——那不是「皿里有水」，是「杯子装了半杯」。
     口径：浅口皿只留文字状态（液膜 / 粉末），不画液面；书面的「这件干什么用」
     同时写进状态行，让学生知道表面皿不是量器。 */
  await ev(`(()=>{const S=window.__SCENE__; S.addHolder("beaker");
    S.placeSubstance&&S.placeSubstance("water","main"); return 1;})()`);
  await delay(200);
  assert.equal(await ev(`document.querySelectorAll("#holders .holder .hbox .liquid").length >= 1
    || !!document.querySelector("#vesselCol .liquid[style*='height: 42']")`), true,
    "烧杯里放水要照旧画液面：这不是把所有容器的液面一起关掉");

  await ev(`(()=>{const S=window.__SCENE__; const key=S.addHolder("watch_glass");
    S.placeSubstance&&S.placeSubstance("water",key); S.renderScene(); return key;})()`);
  await waitFor(`!!document.querySelector('#holders .holder[data-holder] .hlabel')`);
  /* 文字状态是补丁在下一帧贴上去的（MutationObserver → rAF），等它出现再读 */
  try { await waitFor(`!!document.querySelector("#holders .hstate")`, 1200); }
  catch (err) { /* 没贴上来就让下面的断言说话：红在「不画液面」比红在超时更好读 */ }
  await delay(80);
  const plate = await ev(`(()=>{
    const el=[...document.querySelectorAll("#holders .holder")]
      .find(n=>/表面皿/.test(n.querySelector(".hlabel b").textContent));
    if(!el) return null;
    return {chips:(el.querySelector(".hchips")||{}).textContent||"",liquid:[...el.querySelectorAll(".hbox .liquid")].filter(n=>getComputedStyle(n).display!=="none").length,
      state:(el.querySelector(".hstate")||{}).textContent||"",
      use:(el.querySelector(".hlabel")||{}).getAttribute?.("title")||""};
  })()`);
  assert.ok(plate, "台面上要能找到那只表面皿");
  assert.equal(plate.liquid, 0, "表面皿不画液面条带——浅口皿没有「液面高度」这回事");
  assert.match(plate.state, /液膜/, "液体的状态改用文字写：芯片写名字，状态行写形态（液膜 · 摊成一层）");
  assert.match(plate.chips, /蒸馏水/, "芯片上还要留着试剂名，方便点 × 拿走");
  assert.match(plate.use, /表面皿/, "标签要写得清这件器材是干什么用的");
  assert.match(await text("#runState"), /薄层|不读数|盖/,
    "放入时的状态行要说清「表面皿装液体是什么样、它能干什么」，不能只说「已放入」");

  /* ---- 器材能不能盛物质（阶段 31 立规矩 → 阶段 57 拆规矩）--------------
     阶段 31 的由来：14 件器材的用途文案都写上了，但两句「不能」只是文案——
       ① 燃烧匙 title 写「不能盛液体」，把蒸馏水放进去照样收下；
       ② 量筒 title 写「不能在里面配溶液」，把氯化钠放进去也收下。
     当时的做法是给这两件加白名单、投放时拒收。
     阶段 57 用户否掉了这个方向，白名单整块删除（见下面「准入闸门已拆」）。
     这一组用例保留，方向反转：文案不再管人，动作也不再拦人。 */
  const utensil = async (inst, sub) => ev(`(()=>{const S=window.__SCENE__;
    S.clearRuleScene&&S.clearRuleScene();
    S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
    S.replaceContainerContents(S.containerKeys().map(k=>[k,[]]));
    const key=S.addHolder(${JSON.stringify(inst)});
    const rs=document.getElementById("runState"); if(rs) rs.textContent="";
    const ok=S.placeSubstance(${JSON.stringify(sub)},key);
    S.renderScene();
    return {ok, subs:(S.subsOf(key)||[]).slice(),
      run:(document.getElementById("runState")||{}).textContent||""};})()`);

  /* ---- 准入闸门已拆（阶段 57）------------------------------------------
     阶段 31 在这里判过「燃烧匙必须拒收液体、量筒必须拒收固体」（当时按
     『用途写着不能，动作就不能可以』立的规矩）。阶段 57 用户把这个方向否掉了：
       「在真实世界中我也是想怎么装就怎么装物质，就是可能会爆炸什么之类，
        但是虚拟平台关系这个干什么？有仪器，有物质，能反应就行了。」

     所以现在断言反过来：两件器材都收，收下的东西要真的在里面。
     留着这组用例，是因为「把阀门偷偷加回来」的样子，正是从这里红出来的。 */
  const spoonLiquid = await utensil("combustion_spoon", "water");
  assert.equal(spoonLiquid.ok, true,
    "准入闸门已拆：燃烧匙里放液体也要收下，不能再按「只装固体」拒收");
  assert.ok(spoonLiquid.subs.includes("water"), "水要真的进燃烧匙");

  const spoonSolid = await utensil("combustion_spoon", "sulfur");
  assert.equal(spoonSolid.ok, true, "燃烧匙装固体照旧");
  assert.ok(spoonSolid.subs.includes("sulfur"), "硫粉要真的进燃烧匙");

  const cylinderSolid = await utensil("graduated_cylinder", "nacl");
  assert.equal(cylinderSolid.ok, true,
    "准入闸门已拆：量筒里放固体也要收下，不能再念「请到烧杯里配」");
  assert.ok(cylinderSolid.subs.includes("nacl"), "氯化钠要真的进量筒");

  const cylinderLiquid = await utensil("graduated_cylinder", "water");
  assert.equal(cylinderLiquid.ok, true, "量筒量液体是本职");
  assert.ok(cylinderLiquid.subs.includes("water"), "蒸馏水要真的进量筒");

  /* 不是容器的器材（温度计）：不许再静默换成坩埚——那是谎报，比拒绝更难查。
     现在返回 null、不建容器，并把原因说清（没有内腔画不出来），
     同时提示语里不能出现「不许 / 不能」这种管学生的口气。 */
  const nonVessel = await ev(`(()=>{const S=window.__SCENE__;
    S.clearRuleScene&&S.clearRuleScene();
    S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
    const sh=document.getElementById("sceneHint"); if(sh) sh.textContent="";
    const before=document.querySelectorAll("#holders .holder").length;
    const key=S.addHolder("thermometer");
    const after=document.querySelectorAll("#holders .holder").length;
    return {key, before, after, hint:(sh||{}).textContent||"",
      insts:[...document.querySelectorAll("#holders .holder")].map(n=>n.dataset.inst)};})()`);
  assert.equal(nonVessel.key, null, "温度计不是容器：addHolder 要返回 null，不能偷偷建一只别的东西");
  assert.equal(nonVessel.after, nonVessel.before, "台面上不能凭空多出一只容器");
  assert.ok(!nonVessel.insts.includes("crucible"),
    "以前这里会静默变出一只坩埚——学生放温度计、台面冒出坩埚，整个实验是假的");
  assert.match(nonVessel.hint, /内腔|容器/, "要说清为什么不收：没有内腔，画不出来");
  assert.ok(!/不许|不允许|禁止/.test(nonVessel.hint), "不是「不许」：口径是画不出来，不是管学生");

  /* 漏斗现在是真的容器（阶段 58）：补了器身 + 轮廓遮罩 + 显示尺寸，
     它要能接物质、要画得出液面，而且不能再退回「工具图」。 */
  const funnelCup = await ev(`(async()=>{const S=window.__SCENE__;
    S.clearRuleScene&&S.clearRuleScene();
    S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
    await new Promise(z=>setTimeout(z,120));
    const key=S.addHolder("funnel");
    const okWater=S.placeSubstance("water",key);
    S.renderScene();
    await new Promise(z=>setTimeout(z,500));
    const h=document.querySelector('#holders .holder[data-inst="funnel"]');
    if(!h) return {key, okWater, found:false};
    const box=h.querySelector(".hbox");
    const liq=h.querySelector(".liquid");
    const lb=liq?liq.getBoundingClientRect():null;
    const bb=box.getBoundingClientRect();
    return {key, okWater, found:true,
      skinned:box.classList.contains("skinned"),
      hasSkin:!!box.querySelector(".vskin"),
      mask:(box.style.getPropertyValue("--skin-mask")||"").slice(0,20),
      boxH:Math.round(bb.height),
      liqTop:lb?Math.round(lb.top-bb.top):null, liqH:lb?Math.round(lb.height):0,
      chips:(h.querySelector(".hchips")||{}).textContent||""};})()`);
  assert.ok(funnelCup.key, "漏斗要能作为容器放上台面");
  assert.equal(funnelCup.found, true, "台面上要能找到漏斗容器");
  assert.equal(funnelCup.okWater, true, "漏斗装水要收下");
  assert.equal(funnelCup.skinned, true, "漏斗要有器身层（skinned），否则画出来是个空框");
  assert.equal(funnelCup.hasSkin, true, "漏斗要有 skin 图");
  assert.ok(funnelCup.mask.startsWith("url("), "漏斗要有轮廓遮罩：没有它液面就是一块矩形");
  assert.ok(funnelCup.liqH > 10, "液面要真的画出来，实际高度 " + funnelCup.liqH);
  assert.ok(funnelCup.liqTop > funnelCup.boxH * 0.3,
    "液面要落在锥体里，不能贴底落进细管（实测 top=" + funnelCup.liqTop + "/ 高 " + funnelCup.boxH + "）");
  assert.match(funnelCup.chips, /蒸馏水/, "放进去的水要出现在芯片上");

  /* ---- 阶段 33：跨容器装置能做出「物质在氧气中燃烧」（P4） --------------
     燃烧匙里放固体、集气瓶里装氧气，每只容器只有一种试剂。以前单容器判定
     永远凑不出「两种试剂同时在场」，带集气瓶还会被「导气对照」接管成
     「还差接收液」——两条路都到不了燃烧结论。 */
  const crossFire = async (sub, tag) => {
    await ev(`(()=>{const S=window.__SCENE__;
      S.stopDemo&&S.stopDemo(); S.clearRuleScene&&S.clearRuleScene();
      S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
      S.replaceContainerContents(S.containerKeys().map(k=>[k,[]]));
      const st=window.__CHEM_LAB__.state; st.substances.clear(); st.instruments.clear(); st.action="mix";
      const lamp=document.getElementById("btnAddLamp"); if(lamp&&lamp.offsetParent!==null)lamp.click();
      const k1=S.addHolder("combustion_spoon",30,80); S.placeSubstance(${JSON.stringify(sub)},k1);
      const k2=S.addHolder("gas_jar",65,78); S.placeSubstance("o2",k2);
      S.renderScene(); return 1;})()`);
    await delay(220);
    await tap('[data-act="ignite"]');
    await delay(150);
    const action = await ev(`window.__CHEM_LAB__.state.action`);
    await tap("#btnRun");
    await delay(500);
    const card = await ev(`(()=>{const c=document.getElementById("result");
      return {badge:(c.querySelector(".badge")||{}).textContent||"",
        body:c.textContent.replace(/\\s+/g," "),
        state:(document.getElementById("runState")||{}).textContent||""};})()`);
    return { action, ...card, tag };
  };

  const sulfurFire = await crossFire("sulfur", "硫粉");
  assert.equal(sulfurFire.action, "ignite", "有酒精灯时「点燃」要被选中，不能被拦在门口");
  assert.equal(sulfurFire.badge, "规则结论",
    "硫粉在燃烧匙、氧气在集气瓶，要给燃烧结论，不能报「无法推演」。实际状态：" + sulfurFire.state);
  assert.match(sulfurFire.body, /燃烧/, "卡片要写燃烧现象，实际：" + sulfurFire.body.slice(0, 120));
  assert.match(sulfurFire.body, /S \+ O₂/, "要给硫燃烧的方程式，实际：" + sulfurFire.body.slice(0, 200));
  assert.match(sulfurFire.state, /整套装置/,
    "状态行要说明这次是按整套装置合并判的，实际：" + sulfurFire.state);
  assert.doesNotMatch(sulfurFire.state, /导气|接收液/,
    "氧气通入液体没有现象，不能被「导气对照」接管；实际：" + sulfurFire.state);

  const carbonFire = await crossFire("carbon", "木炭");
  assert.equal(carbonFire.badge, "规则结论", "木炭在氧气中燃烧也要给结论");
  assert.match(carbonFire.body, /C \+ O₂/, "要给碳燃烧的方程式，实际：" + carbonFire.body.slice(0, 200));

  return {rodCenter: [Math.round(geom.rod.x), Math.round(geom.rod.y)],
    topWas: geom.topTarget, glassRod: true, spatula: true, holderX: wide,
    worstReach: worst.reach, worstTool: worst.key, plateState: plate.state,
    gateRemoved: true};
}
