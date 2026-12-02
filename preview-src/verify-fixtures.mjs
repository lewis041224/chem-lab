import assert from "node:assert/strict";

/* 阶段 4：装置关系进入判定。四条过去只画不判——导管末端插没插进接收瓶、
   集气瓶接没接上、铁架台夹没夹住、石棉网垫没垫。断言按「先量后判」写：
   台面量到的矩形与 mount() 的结论一起固定，改摆位算法先看这几条还成不成立。

   单独成文件是因为 verify-load.mjs 已经顶到 R5 的单文件行数上限；
   这里只依赖调用方传进来的几个动作（ev / dom / click / cdp / delay），
   不碰浏览器启动与离线开关。 */
export async function verifyFixtures({ev,dom,click,cdp,delay}) {
  const read = () => ev(`(()=>{
    const l=window.worldLab.benchLayout();
    const A=window.ApparatusRoles;
    const st=window.__CHEM_LAB__.state;
    const r=x=>x?{x:Math.round(x.x),y:Math.round(x.y),w:Math.round(x.w),h:Math.round(x.h)}:null;
    return {vessels:(l.vessels||[]).map(r),stand:r(l.stand),gauze:r(l.gauze),
      hose:l.hose?{dst:r(l.hose.dst),end:{x:Math.round(l.hose.end.x),y:Math.round(l.hose.end.y)},dstInst:l.hose.dstInst}:null,
      mount:A.mount(st,l),note:A.routeNote(st,l),
      heating:A.route(st,l).heating,venting:A.route(st,l).venting};
  })()`);
  /* 贴图拖动：按下 → 分步移动（要跨过 5px 的「算不算拖动」门槛）→ 松开。
     和 --layout 里拖容器是同一条路径，学生手上也是这条路。 */
  async function dragTool(selector,dx,dy) {
    /* 取抓取点要避开遮挡：石棉网很小，中心正好压在容器标签的「＋同款 / ×」下面。
       扫几个候选点，谁真的打在这张图上就用谁——学生手指落下去也是这个道理。 */
    const p = await dom(selector,`(()=>{const r=e.getBoundingClientRect();
      for(const [fx,fy] of [[0.5,0.25],[0.5,0.4],[0.25,0.5],[0.75,0.5],[0.5,0.75],[0.5,0.6],[0.5,0.5]]){
        const x=r.x+r.width*fx, y=r.y+r.height*fy;
        const at=document.elementFromPoint(x,y);
        if(at&&(at===e||e.contains(at))) return {x:Math.round(x),y:Math.round(y)};
      }
      return null;})()`);
    assert.ok(p,"要能抓到这层贴图（别被容器标签盖住）："+selector);
    await cdp("Input.dispatchMouseEvent",{x:p.x,y:p.y,type:"mouseMoved",button:"none"});
    await cdp("Input.dispatchMouseEvent",{x:p.x,y:p.y,type:"mousePressed",button:"left",clickCount:1,buttons:1});
    /* 步数多一点、每步留够时间：32 个套件串行跑时机器有负载，
       6 步×16ms 会丢中间事件，落点差出几十像素。判据不变，只是别让步进被打断。 */
    const steps=10;
    for (let i=1;i<=steps;i++) {
      await cdp("Input.dispatchMouseEvent",{x:Math.round(p.x+dx*i/steps),y:Math.round(p.y+dy*i/steps),type:"mouseMoved",button:"left",buttons:1});
      await delay(26);
    }
    await cdp("Input.dispatchMouseEvent",{x:p.x+dx,y:p.y+dy,type:"mouseReleased",button:"left",clickCount:1,buttons:0});
    await delay(220);
  }

  await ev("window.chemLoadExperimentCase('R03',true)");
  const base = await read();
  /* 量不到 ≠ 没做：石棉网没摆上台面时 gauze 为 null，判定只能是 null，
     提示里也不许出现「没垫」——否则每台加热装置都会被冤枉一句。 */
  assert.equal(base.mount.standClamps,true,"R03 的铁架台本来就夹着试管（实测 "+JSON.stringify(base.stand)+"）");
  assert.equal(base.mount.gauzeUnder,null,"石棉网没上台面时不该判「垫没垫」");
  assert.equal(base.mount.hoseIn,null,"没有导管时不该判「接没接上」");
  assert.doesNotMatch(base.note,/石棉网/,"量不到石棉网就不能说没垫");

  /* 把铁架台拖到台面另一头：夹持关系断开，提示才该出现 */
  await dragTool('.tool[data-tool="iron_stand"]',360,0);
  const away = await read();
  assert.equal(away.mount.standClamps,false,"铁架台被拖走就不再夹着容器（实测 "+JSON.stringify(away.stand)+"）");
  assert.match(away.note,/没有被铁架台夹住/,"没夹住要在装置通路里说清");

  /* 铁架台是第二件参与结论的器材。石棉网那条改的是「受热是否均匀」，
     这条改的是「容器会不会倒」——受热容器没有固定点，热起来随手一碰就翻。
     同样是安全口径、同样不改结论，所以也该是一段警示，不是混在器材说明里的一句。
     此时台面上没有石棉网（gauzeUnder 为 null），这段警示不可能来自石棉网。 */
  await click("#btnRun");
  await delay(420);
  const looseStand = await ev(`(()=>{const b=document.querySelector("#result .field.warn");
    return {cls:b?String(b.className):"",txt:b?b.innerText.replace(/\\s+/g," "):""};})()`);
  assert.ok(looseStand.cls.includes("warn"),
    "没被铁架台夹住时结果卡要有一段警示，而不是普通提示（实测 "+JSON.stringify(looseStand)+"）");
  assert.match(looseStand.txt,/没有被铁架台夹住/,
    "警示要点明是夹持的问题，别只说「装置不稳」（实测 "+JSON.stringify(looseStand.txt)+"）");

  /* 摆回原位：判定要跟着回来，不能卡在「没夹住」，警示也要能撤回 */
  await ev("window.chemLoadExperimentCase('R03',true)");
  assert.equal((await read()).mount.standClamps,true,"重新载入场景后夹持关系恢复");
  await click("#btnRun");
  await delay(420);
  const held = await ev(`(()=>{const b=document.querySelector("#result .field.warn");
    return b?b.innerText.replace(/\\s+/g," "):"";})()`);
  assert.doesNotMatch(held,/铁架台/,
    "夹回去以后不该再为铁架台警告（实测 "+JSON.stringify(held)+"）");

  /* 石棉网：摆在待用位不算垫上，拖到容器底下才算 */
  await click('[data-inst="wire_gauze"]');
  await delay(180);
  const idle = await read();
  assert.ok(idle.gauze,"点了石棉网就该出现在台面上");
  assert.equal(idle.mount.gauzeUnder,false,"待用位在容器右边，不算垫在下面（实测 "+JSON.stringify(idle.gauze)+"）");
  assert.match(idle.note,/没有垫石棉网/,"没垫就要说出来");

  /* 石棉网参与结论，不只当一句提示。
     化学反应本身不因少一张网而改变，所以结论不降级；但它改变「受热是否均匀」，
     属于安全口径，必须是一段独立警示，而不是混在器材说明里的一句。
     className 要带 warn：样式区分「提醒」与「就这么回事」。 */
  await click("#btnRun");
  await delay(420);
  const warn = await ev(`(()=>{const b=document.querySelector("#result .field.warn");
    return {cls:b?String(b.className):"",txt:b?b.innerText.replace(/\\s+/g," "):""};})()`);
  assert.ok(warn.cls.includes("warn"),
    "没垫石棉网时结果卡要有一段警示，而不是普通提示（实测 "+JSON.stringify(warn)+"）");
  assert.match(warn.txt,/受热不均/,
    "警示要说清后果是受热不均（实测 "+JSON.stringify(warn.txt)+"）");

  /* 拖动量按「容器的玻璃底边」现算，不写死：
     - 容器槽位一调（这次首只从 96.8 回到 89），固定的 -72 就落到别处；
     - 别量 .holder：它把下面的标签行也算进高度，比玻璃底边低近 200px；
     - 别拿 benchLayout() 的坐标去减 getBoundingClientRect()：前者相对
       #sceneWorld、后者是页面坐标，混着算会差出一整个画布宽度（实测拖到隔壁）。
     判定口径见 apparatus-roles 的 underAny：垫顶边落在容器底边下方 12px 内。 */
  const toUnder = await ev(`(()=>{
    const g=document.querySelector('.tool[data-tool="wire_gauze"]').getBoundingClientRect();
    const glass=document.querySelector('#holders .holder .hbox')||document.querySelector('#holders .holder');
    if(!glass) return null;
    const v=glass.getBoundingClientRect();
    return {dx:Math.round(v.left+v.width/2-(g.left+g.width/2)),
            dy:Math.round(v.bottom+14-g.top)};})()`);
  assert.ok(toUnder,"台面上要先有容器，才能算石棉网该拖到哪");
  await dragTool('.tool[data-tool="wire_gauze"]',toUnder.dx,toUnder.dy);
  /* 只拖一次，不能靠多拖收敛：垫落到容器下方后，容器的标签行会盖住它，
     第二次 elementFromPoint 全落在标签上，抓不到垫（实测）。
     目标取判定区间（-50…12）的中部：+14 是本机实测补偿，落点约 -19，
     两边各留 31px；按「玻璃底边 +5」算会落在 -50 边缘，差 0.2px 就翻。 */
  const under = await read();
  assert.equal(under.mount.gauzeUnder,true,"拖到容器底下才算垫上（实测 "+JSON.stringify(under.gauze)+" 容器 "+JSON.stringify(under.vessels[0])+"）");
  assert.doesNotMatch(under.note,/没有垫石棉网/,"垫上之后那句话要撤掉");

  await click("#btnRun");
  /* 结果卡不是点完就换：判定已经成立（gauzeUnder=true），卡片文本可能还停在上一次。
     等它真的换掉再断言，别拿固定 420ms 赌渲染时机。 */
  for (let n=0; n<40; n++) {
    const t = await ev(`(document.querySelector("#result .field.warn")||{}).innerText||""`);
    if (!/石棉网/.test(t)) break;
    await delay(50);
  }
  const quiet = await ev(`(()=>{const b=document.querySelector("#result .field.warn");
    return b?b.innerText.replace(/\\s+/g," "):"";})()`);
  assert.doesNotMatch(quiet,/石棉网/,"垫上石棉网后不该再为它警告（实测 "+JSON.stringify(quiet)+"）");

  /* 选了「单孔塞与导管」和集气瓶、台面上却没有一根连着的管子：
     这张卡以前照样写「由集气瓶收集」——把「选没选」当成了「接没接」。 */
  await ev("window.chemLoadExperimentCase('R03',true)");
  await click('[data-inst="stopper_tube"]');
  await click('[data-inst="gas_jar"]');
  await delay(220);
  const loose = await read();
  assert.equal(loose.mount.hosePresent,false,"台面上没有导管（实测 "+JSON.stringify(loose.hose)+"）");
  assert.match(loose.note,/没有接上导管/,"没接上就要说没接上");
  assert.doesNotMatch(loose.note,/由集气瓶收集/,"不能说气体已经被集气瓶收集");

  /* 导管这一头：手画一根管子接到第二只容器上，几何就该报「接上了」。
     第二只是同款试管，不是接收件——接上 ≠ 集气瓶接上，这两件事要分开。 */
  await ev("window.chemLoadExperimentCase('R03',true)");
  const firstKeys = await ev("[...document.querySelectorAll('#holders .holder')].map(h=>h.dataset.holder)");
  assert.ok(firstKeys.length>=1,"R03 至少有一只附加容器");
  const copyKeys = await ev("[...document.querySelectorAll('#holders [data-copy-holder]')].map(b=>b.dataset.copyHolder)");
  assert.ok(copyKeys.length>=1,"要有「＋ 同款」按钮（实测 "+JSON.stringify(copyKeys)+"）");
  await ev("document.querySelector('#holders [data-copy-holder]').click()");
  await delay(260);
  const linked = await ev(`(()=>{
    const keys=[...document.querySelectorAll('#holders .holder')].map(h=>h.dataset.holder);
    if(keys.length<2) return {error:"第二只容器没出来",keys};
    window.worldLab.connectDrawnTube(keys[0],keys[1],[[50,50],[58,50]]);
    return {keys};
  })()`);
  assert.ok(!linked.error,linked.error||"");
  await delay(240);
  const hose = await read();
  assert.ok(hose.hose,"画了导管就该量到两端位置（实测 "+JSON.stringify(hose.hose)+"）");
  assert.equal(hose.mount.hoseIn,true,"导管末端落在接收容器口内（实测 "+JSON.stringify(hose.hose&&hose.hose.end)+"）");
  assert.equal(hose.mount.jarConnected,false,"接的是试管，不能算「集气瓶接上」");

  /* 判据本身：同一套几何，接收件换成集气瓶才算「接上」；
     末端挪到瓶口外就不再是接上。不经过 DOM，只验判据。 */
  const judge = await ev(`(()=>{const A=window.ApparatusRoles;
    const box={x:200,y:100,w:60,h:90};
    const at=(x,y,inst)=>A.mount({instruments:["test_tube","stopper_tube","gas_jar","alcohol_lamp"]},
      {vessels:[box],hose:{src:box,dst:box,end:{x,y},dstInst:inst}});
    return {jarIn:at(230,108,"gas_jar").jarConnected,
      jarOut:at(400,108,"gas_jar").jarConnected,
      tubeIn:at(230,108,"test_tube").jarConnected,
      hoseOut:at(400,108,"gas_jar").hoseIn};})()`);
  assert.equal(judge.jarIn,true,"导管末端在集气瓶口内，才算集气瓶接上");
  assert.equal(judge.jarOut,false,"末端偏出瓶口就不算接上");
  assert.equal(judge.hoseOut,false,"末端在瓶口外，hoseIn 也要为假");
  assert.equal(judge.tubeIn,false,"末端插在试管口里，也不是集气瓶接上");

  return {stand:base.mount.standClamps,gauze:idle.mount.gauzeUnder,onUnder:under.mount.gauzeUnder,
    hoseIn:hose.mount.hoseIn,jarConnected:hose.mount.jarConnected};
}
