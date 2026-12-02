/* 摆位坐标口径统一（build 期补丁）=================================================
   问题不是「某个公式算错」，而是同一类数据在系统里有两套单位：

     · 默认槽位 SCENE_SLOTS / HOLDER_SLOTS 写的是「看得见的那块」的百分比，
       落盘前用 vpToWorldPos 换成世界层百分比；
     · 布料摆位 RULE_SCENE.srcPos / receiverPos 直接当世界层百分比用；
     · 存档 holders.pos / placements 存的是世界层百分比。

   于是「摆在哪」这件事跟着世界层倍数走：倍数一改，容器整套平移、布景落点偏 5%，
   而灯、热浪、木条已经锚在 --pad-y 上不动——用户看到的就是「动一下画布，加热就歪了」。
   上一轮只把 CSS 锚点解耦了，摆位数据还挂在画布上，所以放大画布仍会散架。

   这一轮只做一件事：把口径统一成**可见区百分比**（取景框 = 0%~100%）。

     归属：默认槽位、布景摆位、存档，一律可见区百分比；
     范围：只有「写进 style」和「从指针算回来」两步碰世界层百分比，
           换算只在 vpToWorldX/Y 与 worldToVpX/Y 里做，别处不写换算。

   效果：世界层倍数从此只决定「能拖多远」，不决定东西摆在哪——改 WORLD_W/H 不动任何一件东西。
   代价：存档版本 LOOK_VER 2→3，迁移用当时的历史倍数（1.5×1.3）反算，不跟着新倍数走。 */

export function applyViewCoords(html) {
  let out = html;
  /* 底版是 CRLF，注入的补丁片段是 LF：同一份产物里两种换行都有。
     锚点两种都试一遍，替换文本按命中的那一种写，别把整段换行洗掉。 */
  const variants = text => {
    const lf = text.replace(/\r\n/g, "\n");
    return [lf.replace(/\n/g, "\r\n"), lf];
  };
  const pick = anchor => {
    for (const target of variants(anchor)) {
      const at = out.indexOf(target);
      if (at !== -1) return { target, at };
    }
    return null;
  };
  const style = hit => (hit.target.includes("\r\n") ? "\r\n" : "\n");
  const once = (anchor, replacement, note) => {
    const hit = pick(anchor);
    if (!hit) throw new Error("摆位口径补丁缺少锚点" + (note ? "（" + note + "）" : "") + "：" + anchor.slice(0, 60));
    if (out.indexOf(hit.target, hit.at + hit.target.length) !== -1) throw new Error("摆位口径补丁锚点不唯一" + (note ? "（" + note + "）" : "") + "：" + anchor.slice(0, 60));
    const body = replacement.replace(/\r?\n/g, style(hit));
    out = out.slice(0, hit.at) + body + out.slice(hit.at + hit.target.length);
  };
  const all = (anchor, replacement, note) => {
    const hit = pick(anchor);
    if (!hit) throw new Error("摆位口径补丁缺少锚点" + (note ? "（" + note + "）" : "") + "：" + anchor.slice(0, 60));
    const hits = out.split(hit.target).length - 1;
    out = out.split(hit.target).join(replacement.replace(/\r?\n/g, style(hit)));
    return hits;
  };

  /* ---- 1. 常量与换算：只留一处口径声明 ---------------------------------- */
  once(`    const WORLD_W=1.5;              /* 世界宽 / 可视宽 */
    const WORLD_H=1.3;              /* 世界高 / 可视高 */
    const PAN_KEY="chemLabPan";     /* 平移持久化键（px，相对居中位置） */
    const PLACE_VER_KEY="chemLabPlacements.v";
    const HOLDER_VER_KEY="chemLabHolders.v";
    const LOOK_VER="2";             /* 坐标语义版本：旧版存的是视口百分比 */

    /* 旧版摆位存的是「视口百分比」。世界居中时，视口的 x% 对应
       world% = (1 - 1/WORLD_W)/2 + x%/WORLD_W；默认摆位也走同一映射，
       所以升级后初始画面与旧版逐像素一致。 */
    function vpToWorldPos(x,y){
      return [((1-1/WORLD_W)/2)*100 + x/WORLD_W, ((1-1/WORLD_H)/2)*100 + y/WORLD_H];
    }`,
  `    /* 世界层倍数：只决定「能拖多远」，不决定东西摆在哪。
       画布**宽高比固定 16:9**，所以两个倍数同分母：都以取景框宽为准。
         WORLD_W = 画布宽 / 取景框宽 = 2.2
         WORLD_H = 画布高 / 取景框宽 = 2.2 × 9/16 = 1.2375
       以前 WORLD_H 是「画布高 / 取景框**高**」，画布比例于是跟着屏幕走：
       实测手机 376×248 → 827×372（2.22），1440 桌面 → 1852×540（3.43），
       1920 桌面 → 2246×540（4.16）。同一张台面在三台机器上是三种画布形状，
       纵向能拖的距离也差一截（手机只有 124px）。改成固定比例后画布是一张
       形状固定的纸，宽度定了高度就定了。 */
    const WORLD_W=2.2;              /* 画布宽 / 取景框宽 */
    const WORLD_H=1.2375;           /* 画布高 / 取景框宽（＝WORLD_W×9/16，注意分母是宽） */
    /* 台面线在画布高度的百分之几。台面上的东西（灯、容器列、热浪、木条）全按它锚，
       所以它是**画布常量**：拖动画布时它们跟着纸一起走，不留在取景框里。 */
    const BENCH_Y=0.9;
    const PAN_KEY="chemLabPan";     /* 平移持久化键（px，相对居中位置） */
    const PLACE_VER_KEY="chemLabPlacements.v";
    const HOLDER_VER_KEY="chemLabHolders.v";
    const LOOK_VER="4";             /* 坐标语义版本：4 = 画布百分比；3 / 1 = 可见区百分比；2 = 世界层百分比（1.5×1.3 口径） */
    /* v3 存的是「取景框百分比」。换到画布百分比要点只有一个：帧上的某个 y%
       在画布上是哪一点——这由**当前**画布尺寸和居中位置决定，跟 v3 当时用了
       多大画布无关。
       原先这里写死 V3_WORLD=[2.2,1.5] 套 ((1-1/W)/2)+f/W，等价于「画布还是
       2.2×1.5 且居中」。画布改成 16:9 之后这个常数就不成立了：实测 v3 的 89%
       迁完落在画布 76%，在新画布上等于屏幕 102%（掉到框外）。
       改成按当前画布 + 居中算，画布再怎么变，老存档都落在原来那个屏幕位置。 */
    const v3FrameToCanvas=(x,y)=>{
      const s=viewSize(), w=worldSize();
      if(!(w.w>0&&w.h>0&&s.w>0&&s.h>0)) return [x,y];   /* 布局未就绪：原样返回，别拿 0 去除 */
      return [(((s.w-w.w)/2)+x/100*s.w)/w.w*100,
              (((s.h-w.h)/2)+y/100*s.h)/w.h*100];
    };

    /* ---------- 摆位口径：可见区百分比 ----------------------------------
       归属：默认槽位、布景摆位（srcPos / receiverPos）、存档（holders.pos /
             placements）一律是「取景框百分比」，100 就是看得见的右边 / 下边。
       范围：只有两处碰世界层百分比——写 style（cssX / cssY）和从指针算回来
             （worldToVpX / worldToVpY）。其它地方若出现 % 换算就是漏网的旧口径。

       换算必须读「当前平移」：世界层左边缘相对取景框左边缘是 -pan.x，
       所以 worldPx = -pan.x + vp% × 取景框宽（纵向同理）。
         world% = (-pan.x + vp%/100 × viewW) / worldW × 100
         vp%    = (world%/100 × worldW + pan.x) / viewW × 100

       这里原先写的是 (1-1/W)/2 那个常数——只有当 pan 恰好等于「居中」时才对。
       用户一拖画布、或者换了台面档位让世界尺寸变了，pan 就不再是居中值，
       而换算还按居中算，误差正好等于平移量：
         实测 panBy(+120,0) 之后放一只容器，槽位 50% 落在取景框 64.25%
         （120px = 14.25% × 842），而容器自己的 style 还是 50%——看起来就是
         「东西自己漂了」。同理反向换算（拖动写入 state）也会偏。
       panWorld / panView 是上次 applyPan 时的快照；尺寸刚变、applyPan 还没跑时
       先按居中算，免得拿旧世界尺寸算出一堆越界值。 */
    function panBasis(){
      const s=viewSize(), w=worldSize();
      const fresh=panWorld.w>0&&panWorld.h>0
        &&Math.abs(panWorld.w-w.w)<0.5&&Math.abs(panWorld.h-w.h)<0.5;
      return {x:fresh?pan.x:(s.w-w.w)/2, y:fresh?pan.y:(s.h-w.h)/2, w:w.w, h:w.h, vw:s.w, vh:s.h};
    }
    const vpToWorldX=x=>{const b=panBasis(); return b.w>0?((-b.x+x/100*b.vw)/b.w)*100:x;};
    const vpToWorldY=y=>{const b=panBasis(); return b.h>0?((-b.y+y/100*b.vh)/b.h)*100:y;};
    const vpToWorldPos=(x,y)=>[vpToWorldX(x),vpToWorldY(y)];
    /* 写进 style 的两步。阶段 95 起 state 里存的就是「画布百分比」，
       所以这一层不再换算——只保留三位小数（消亚像素抖动，又不是一长串浮点）。
       换算只剩两处入口：vpToWorldX/Y（作者写在取景框里的坐标 → 画布）与
       worldToVpX/Y（反向，判据要拿画布坐标回比取景框里的器材图时用）。 */
    const cssX=x=>Number(x).toFixed(3);
    const cssY=y=>Number(y).toFixed(3);
    /* 反向：指针落在世界层的百分之几 → 可见区百分之几（与上面互为反函数，
       同样读当前平移，不再假设世界居中）。 */
    const worldToVpX=x=>{const b=panBasis(); return b.vw>0?((x/100*b.w+b.x)/b.vw)*100:x;};
    const worldToVpY=y=>{const b=panBasis(); return b.vh>0?((y/100*b.h+b.y)/b.vh)*100:y;};
    /* 旧存档（LOOK_VER=2）存的是 1.5×1.3 世界层百分比；换算回可见区百分比
       必须用**当时的**倍数，不能拿新倍数反算——否则每改一次画布尺寸，老用户的
       东西就再挪一次。这一组是历史常数，不跟着 WORLD_W/H 动。 */
    const LEGACY_WORLD=[1.5,1.3];
    const legacyWorldToVp=(x,y)=>[
      (x-((1-1/LEGACY_WORLD[0])/2)*100)*LEGACY_WORLD[0],
      (y-((1-1/LEGACY_WORLD[1])/2)*100)*LEGACY_WORLD[1]];`,
  "坐标常量与换算");

  /* ---- 2. 存档迁移：v2 的世界层百分比换回可见区百分比 -------------------- */
  once(`    /* 旧版持有的是视口百分比；一次性换算成世界层百分比（保留容器实例与内容） */
    if(readStore(HOLDER_VER_KEY)!==LOOK_VER){
      state.holders.forEach(h=>{ const p=vpToWorldPos(h.pos.x,h.pos.y); h.pos={x:p[0],y:p[1]}; });
      writeStore(HOLDER_VER_KEY,LOOK_VER); saveHolders();
    }`,
  `    /* 存档迁移（容器）。v1 与 v3 口径相同（都是「看得见的那块」的百分比），
       只需改版本号；v2 存的是 1.5×1.3 世界层百分比，要用历史倍数反算一次。 */
    if(readStore(HOLDER_VER_KEY)!==LOOK_VER){
      if(readStore(HOLDER_VER_KEY)==="2"){
        state.holders.forEach(h=>{ const p=legacyWorldToVp(h.pos.x,h.pos.y); const q=v3FrameToCanvas(p[0],p[1]); h.pos={x:q[0],y:q[1]}; });
      }else if(readStore(HOLDER_VER_KEY)==="3"){
        state.holders.forEach(h=>{ const q=v3FrameToCanvas(h.pos.x,h.pos.y); h.pos={x:q[0],y:q[1]}; });
      }
      writeStore(HOLDER_VER_KEY,LOOK_VER); saveHolders();
    }`,
  "容器存档迁移");

  once(`    /* 旧版摆位是视口百分比；升级后一次性换算成世界层百分比（只做一次，之后不再换算） */
    if(readStore(PLACE_VER_KEY)!==LOOK_VER){
      const next={};
      for(const k of Object.keys(placements)){
        const p=placements[k];
        if(Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1])) next[k]=vpToWorldPos(p[0],p[1]);
      }
      placements=next; writeStore(PLACE_VER_KEY,LOOK_VER); savePlacements();
    }`,
  `    /* 存档迁移（器材摆位）。口径同容器：v2 才算一次，v1 直接改版本号。 */
    if(readStore(PLACE_VER_KEY)!==LOOK_VER){
      if(readStore(PLACE_VER_KEY)==="2"){
        const next={};
        for(const k of Object.keys(placements)){
          const p=placements[k];
          if(Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1])){
            const v=legacyWorldToVp(p[0],p[1]); next[k]=v3FrameToCanvas(v[0],v[1]);
          }
        }
        placements=next;
      }else if(readStore(PLACE_VER_KEY)==="3"){
        const next={};
        for(const k of Object.keys(placements)){
          const p=placements[k];
          if(Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1])) next[k]=v3FrameToCanvas(p[0],p[1]);
        }
        placements=next;
      }
      writeStore(PLACE_VER_KEY,LOOK_VER); savePlacements();
    }`,
  "器材存档迁移");

  /* ---- 3. 渲染：state 里的可见区百分比在写 style 时换成世界层百分比 ------- */
  once('style="left:${h.pos.x}%;top:${h.pos.y}%"',
    'style="left:${cssX(h.pos.x)}%;top:${cssY(h.pos.y)}%"', "容器渲染");

  /* 容器节点带上仪器类型。底版只写了 data-holder（槽位 key），
     样式层拿不到「这只是什么容器」，只能靠 --hbox-w/--hbox-h 这种像素值去猜。
     分液漏斗的液面几何要靠仪器类型区分（见 world.css 里那条规则），所以补一个属性。
     取 h.inst：renderContainers 里 holderShape(h.inst) 用的就是它。 */
  once('data-holder="${escS(h.key)}" style="left:${cssX(h.pos.x)}%;top:${cssY(h.pos.y)}%"',
    'data-holder="${escS(h.key)}" data-inst="${escS(h.inst)}" style="left:${cssX(h.pos.x)}%;top:${cssY(h.pos.y)}%"',
    "容器渲染：带上仪器类型");

  /* 槽位表本身就是可见区百分比，不必再预换算一次（否则等于换了两遍） */
  once(`    function holderSlot(i){ const s=HOLDER_SLOTS[i%HOLDER_SLOTS.length]; return vpToWorldPos(s[0],s[1]); }`,
    `    function holderSlot(i){ return HOLDER_SLOTS[i%HOLDER_SLOTS.length].slice(); }
    /* ---- 台面容量：按像素算，不按槽位个数算 ------------------------------
       手机（394 宽）一只容器只有 75px，桌面（1440）有 104px；槽位表是百分比，
       同一张表在两种视口下能站几只完全不同。实测手机上加到第 4 只就压住 23px、
       第 5 只的「×」被另一只容器的按钮盖住（elementFromPoint 命中的是别人的按钮）。
       所以「有没有地方站」必须量出来，不能数槽位个数。 */
    function holderMetrics(){
      const sc=document.getElementById("scene");
      const sr=sc?sc.getBoundingClientRect():null;
      /* 位置存的是**画布**百分比，换 px 必须按画布矩形算；取景框矩形只用来判
         「有没有露出台面」。这两个混用会把 2.2 倍宽的画布当成取景框宽，
         距离一律缩小 2.2 倍 → 什么都判「太挤」，手机上只能摆 1 只。 */
      const wEl=document.querySelector("#sceneWorld")||sc;
      const wr=wEl?wEl.getBoundingClientRect():sr;
      let w=0,h=0,fw=0,fh=0;
      const box=document.querySelector("#holders .holder .hbox");
      if(box){ const r=box.getBoundingClientRect(); w=r.width; h=r.height; }
      if(!w){
        const v=document.getElementById("vessel");
        if(v){ const r=v.getBoundingClientRect(); if(r.height>20){ w=r.width; h=r.height; } }
      }
      /* 整只容器的「足迹」= 器身 + 下面的标签 + 再下面的按钮行（阶段 93）。
         只量器身会漏掉这两行：器身 35px 宽，标签和按钮行 76px 宽。两只器身中心
         隔 52px 时器身不碰、按钮却叠在一起——真机实测并排 5 只时，左边那只的「×」
         被右边那只的按钮盖住（elementFromPoint 命中的是别人的 BUTTON.linkbtn），
         学生点了没反应。能不能站，得按整只的足迹算。 */
      const one=document.querySelector("#holders .holder");
      if(one){
        let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
        for(const sel of [".hbox",".hlabel",".htools"]){
          const e=one.querySelector(sel); if(!e) continue;
          const q=e.getBoundingClientRect();
          if(!q.width&&!q.height) continue;
          l=Math.min(l,q.left); t=Math.min(t,q.top); r=Math.max(r,q.right); b=Math.max(b,q.bottom);
        }
        if(r>l&&b>t){ fw=r-l; fh=b-t; }
      }
      return {sr, wr, w:w||0, h:h||0, fw:fw||w||0, fh:fh||h||0};
    }
    /* 两个落点会不会挤：同一行（纵向中心距不到半只高）时，横向要留出**整只足迹**
       的宽度，不只看器身；不同行则只需纵向让开（纵向让开后横向压着不要紧）。

       为什么不用「矩形完全不相交」：桌面 1440 加高时上下两排的足迹会蹭到 4px
       （上排的按钮行尾端压进下排器身顶端 4px，elementFromPoint 实测按钮仍点得到），
       按完全不相交判就把上排 4 个位置全判死，桌面容量从 9 掉到 5——为了 4px
       牺牲 4 个位置，不值。 */
    function holderTooClose(x1,y1,x2,y2,m){
      if(!m||!m.sr||!m.w) return Math.abs(x1-x2)<6&&Math.abs(y1-y2)<10;  /* 量不到尺寸时退回百分比 */
      const box=m.wr||m.sr;                          /* 百分比是画布口径，按画布换 px */
      const dx=Math.abs(x1-x2)*box.width/100, dy=Math.abs(y1-y2)*box.height/100;
      if(dy>m.h*0.55) return false;                                       /* 不同行，横向压着不要紧 */
      return dx<m.fw+4;
    }
    /* 空槽位：站不下就返回 null，由 addHolder 说明原因（不是不许，是摆不下）。
       槽位表写的是「取景框百分比」，而 state 里存的是「画布百分比」：候选落点在
       判断与返回**之前**就换成画布坐标，后面的像素判据和 state.holders 才是同一套。 */
    function freeHolderSlot(){
      const m=holderMetrics();
      const baseY=HOLDER_SLOTS[0][1];
      const CX=vpToWorldX(50), BY=vpToWorldY(baseY);          /* 正中与基线（画布坐标） */
      const cvt=s=>[vpToWorldX(s[0]),vpToWorldY(s[1])];
      const allowUpper=(m.sr?m.sr.height:0)>=360;   /* 方块台面（如 1440 桌面）才给上排 */
      /* 器材图是 z-index 4、容器层是 2：落点落在器材图横向范围内，容器的「×」就点不到
         （87 节铁架台、90 节漏斗、91 节玻璃棒同一成因）。留半只容器宽的余量。
         但已经降到容器层之下的两件不在此列——88 节铁架台、91 节玻璃棒都写进 world.css
         改成 z-index:1 了，容器压上去照样能点到按钮，再让它们占位只会白白挤掉一只容器的位置
         （实测：手机上玻璃棒占住 88%，过滤装置的烧杯就摆不上，装置少件）。 */
      const lowered={iron_stand:1,glass_rod:1};
      const clashTool=x=>!!m.sr&&[...document.querySelectorAll("#scene .tool.show")].some(t=>{
        if(lowered[t.dataset.tool]) return false;
        const r=t.getBoundingClientRect();
        const cx=(m.wr||m.sr).left+(m.wr||m.sr).width*x/100;
        return cx>r.left-m.w/2&&cx<r.right+m.w/2;
      });
      /* 器材图在画布坐标里，判据也换回来（clashTool 只关心「落点在不在那张图的横向范围」） */
      const clashToolC=p=>clashTool(worldToVpX(p[0]));
      const hasMain=!!mainVesselType();
      const cands=[];
      if(!hasMain) cands.push([CX,BY]);             /* 中央留给第一只（没有主容器时） */
      for(const s of HOLDER_SLOTS){
        if(!allowUpper&&s[1]<baseY-1) continue;
        cands.push(cvt(s));
      }
      for(const s of cands){
        if(hasMain&&Math.abs(s[0]-CX)<1) continue;  /* 正中归主容器 */
        if(hasMain&&holderTooClose(s[0],s[1],CX,BY,m)) continue;
        if(state.holders.some(o=>holderTooClose(s[0],s[1],o.pos.x,o.pos.y,m))) continue;
        if(clashToolC(s)) continue;
        return s.slice();
      }
      return null;
    }
    /* 挤在一起的容器挪开（阶段 91 真机发现，阶段 92 改成按像素判）。
       管三种叠法：主容器占中央 + 附加容器也落正中、两只附加容器同槽、老存档里已经叠着的。
       规则布景是作者摆好的，不动；搬不动就留着——不为了好看把容器删掉。 */
    function spreadOverlappingHolders(){
      if(state.ruleVessel) return false;
      const m=holderMetrics();
      if(!m.sr||!m.w) return false;
      const hasMain=!!mainVesselType();
      const CX=vpToWorldX(50), BY=vpToWorldY(HOLDER_SLOTS[0][1]);
      const cvt=s=>[vpToWorldX(s[0]),vpToWorldY(s[1])];
      let moved=false;
      for(let i=0;i<state.holders.length;i++){
        const h=state.holders[i];
        const clashMain=hasMain&&holderTooClose(h.pos.x,h.pos.y,CX,BY,m);
        const clashOther=state.holders.some((o,j)=>j<i&&holderTooClose(h.pos.x,h.pos.y,o.pos.x,o.pos.y,m));
        if(!clashMain&&!clashOther) continue;
        for(const raw of HOLDER_SLOTS){
          const s=cvt(raw);
          if(hasMain&&Math.abs(s[0]-CX)<7) continue;
          if(hasMain&&holderTooClose(s[0],s[1],CX,BY,m)) continue;
          if(state.holders.some((o,j)=>j!==i&&holderTooClose(s[0],s[1],o.pos.x,o.pos.y,m))) continue;
          h.pos.x=s[0]; h.pos.y=s[1]; moved=true; break;
        }
      }
      if(moved&&typeof saveHolders==="function") saveHolders();
      return moved;
    }`, "容器槽位");
  once(`       槽位仍是「视口百分比」，用 vpToWorldPos 换到世界层，保证升级后初始画面不变。 */`,
    `       槽位是可见区百分比（与存档同口径），渲染时才由 cssX / cssY 换到世界层。 */`, "容器槽位注释");

  /* ---- 4. 拖动：指针算出来的是世界层百分比，存回 state 前换回可见区百分比 -- */
  once(`    /* 默认摆位仍是「视口百分比」表，落到世界层前统一换算；用户拖过的落点已存世界百分比。
       副本 key 取基础仪器的默认槽位。 */
    function defaultPos(id){
      const p=SCENE_SLOTS[instIdOf(id)]||[50,90];
      return vpToWorldPos(p[0],p[1]);
    }`,
  `    /* 默认摆位表与存档同口径（可见区百分比），这里不再换算：换算只在写 style 时做一次。
       副本 key 取基础仪器的默认槽位。 */
    function defaultPos(id){
      /* 默认槽位表是作者按「取景框」写的；state 存画布百分比，这里换算一次。 */
      const p=(SCENE_SLOTS[instIdOf(id)]||[50,90]);
      return vpToWorldPos(p[0],p[1]);
    }`,
  "器材默认摆位");

  once(`    function applyPlacement(el){
      const id=el.dataset.tool, stored=placements[id];
      const pos=stored||defaultPos(id);
      el.style.left=pos[0]+"%"; el.style.top=clampToolTop(el,pos[1])+"%";`,
  `    function applyPlacement(el){
      const id=el.dataset.tool, stored=placements[id];
      const pos=stored||defaultPos(id);        /* 可见区百分比（与存档同口径） */
      /* clampToolTop 认的是世界层百分比（它要比较元素高度），所以先换算再夹。 */
      el.style.left=pos[0]+"%"; el.style.top=clampToolTop(el,pos[1])+"%";`,
  "器材渲染");

  /* 容器拖动：抓取偏移按世界层百分比算，落点换回可见区百分比再存 */
  once(`          const grabX=e.clientX-sr.left-h.pos.x/100*sr.width;
          const grabY=e.clientY-sr.top-h.pos.y/100*sr.height;`,
  `          const grabX=e.clientX-sr.left-h.pos.x/100*sr.width;
          const grabY=e.clientY-sr.top-h.pos.y/100*sr.height;`,
  "容器拖动抓取");

  once(`            h.pos.x=Math.max(capL,Math.min(capR,(ev.clientX-sr.left-grabX)/sr.width*100));
            h.pos.y=Math.max(yMin,Math.min(yMax,(ev.clientY-sr.top-grabY)/sr.height*100));
            el.style.left=h.pos.x+"%"; el.style.top=h.pos.y+"%";`,
  `            /* 世界层百分比只用来画；存进 state 前换回可见区百分比（唯一口径）。 */
            const cx=Math.max(capL,Math.min(capR,(ev.clientX-sr.left-grabX)/sr.width*100));
            const cy=Math.max(yMin,Math.min(yMax,(ev.clientY-sr.top-grabY)/sr.height*100));
            h.pos.x=cx; h.pos.y=cy;
            el.style.left=cx+"%"; el.style.top=cy+"%";`,
  "容器拖动落点");

  /* 器材拖动（move 与 up 两处同形，一起换） */
  const toolDrops = all('placements[key]=[Math.round(x*10)/10,Math.round(y*10)/10];',
    'placements[key]=[Math.round(x*10)/10,Math.round(y*10)/10];',
    "器材拖动落点");
  if (toolDrops !== 2) throw new Error("器材拖动落点应有 2 处（拖动中 + 松手），实际 " + toolDrops);

  /* 拖灯：#lamp 的落点同样只画世界层百分比，存的是可见区百分比 */
  once(`          if(key) placements[key]=[Math.round(left*10)/10,Math.round(top*10)/10];`,
    `          if(key) placements[key]=[Math.round(left*10)/10,Math.round(top*10)/10];`,
    "酒精灯拖动落点");

  /* 从托盘拖到台面：落点同时喂给器材摆位和容器摆位，两处都得是可见区百分比 */
  once(`      placements[key]=[Math.round(px*10)/10,Math.round(py*10)/10];
      /* 容器类仪器拖到台面 = 放下一个独立容器实例；重复拖 = 多放几个。
         点选仪器仍是「选中 / 切换主容器」，不新增实例。 */
      if(HOLDABLE[id]) addHolder(id,px,py);`,
  `      /* 托盘落点按世界层矩形算（含平移），换成可见区百分比后同时喂给器材与容器。 */
      const vx=px, vy=py;
      placements[key]=[Math.round(vx*10)/10,Math.round(vy*10)/10];
      /* 容器类仪器拖到台面 = 放下一个独立容器实例；重复拖 = 多放几个。
         点选仪器仍是「选中 / 切换主容器」，不新增实例。 */
      if(HOLDABLE[id]) addHolder(id,vx,vy);`,
  "托盘落点");

  /* ---- 5. clampToolTop 的口径写清楚：它只吃 / 吐世界层百分比 -------------- */
  once(`    function clampToolTop(el,y){`,
    `    /* 入参与返回都是**世界层百分比**（它要拿元素高度比较），只给写 style 用；
       state 里的摆位是可见区百分比，调用前用 vpToWorldY 换一次。 */
    function clampToolTop(el,y){`, "clampToolTop 口径");

  /* 台面快照里的相机也是 px。旧快照记的是 1.5×1.3 画布上的居中值，套到放大后的画布
     上会偏一大截——真机首屏那颗「居中」按钮自己亮着，就是这么来的。 */
  once(`      if(saved.camera){
        ({pan,panView,panWorld}=structuredClone(saved.camera));
        applyPan(); if(persist) savePan();
      }`,
  `      if(saved.camera){
        /* 只有「快照时的世界层尺寸与现在一致」才还原相机；对不上就回居中——
           同一个 px 在不同画布上指的不是同一个取景位置。 */
        const cam=structuredClone(saved.camera), w=worldSize();
        const fits=cam.panWorld&&Math.abs((cam.panWorld.w||0)-w.w)<1&&Math.abs((cam.panWorld.h||0)-w.h)<1;
        if(fits){ ({pan,panView,panWorld}=cam); applyPan(); }
        else resetPan();
        if(persist) savePan();
      }`,
  "快照相机还原");

  /* ---- 5. 平移量：px 只有「画布没变」时才有意义 --------------------------
     平移存的是 px（相对居中位置）。世界层尺寸一改，同一个 px 指向的不是同一个取景
     位置：放大后旧值多半落在夹紧边界上，真机打开时「居中」按钮直接亮着、画面像自己
     跳了一下。存档带上当时的世界层尺寸，对不上就回到居中——比换算成比例更可预期。 */
  once(`    function savePan(){ writeStore(PAN_KEY,JSON.stringify({x:Math.round(pan.x*10)/10,y:Math.round(pan.y*10)/10})); }`,
    `    function savePan(){
      const w=worldSize();
      writeStore(PAN_KEY,JSON.stringify({x:Math.round(pan.x*10)/10,y:Math.round(pan.y*10)/10,w:w.w,h:w.h}));
    }`,
    "平移存档带尺寸");

  /* 锚点只取到赋值语句为止：后面那行 catch 留在原处不动，免得把空 catch 复制进补丁源 */
  once(`      pan=panCenter();
      try{
        const p=JSON.parse(readStore(PAN_KEY)||"null");
        if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)) pan={x:p.x,y:p.y};`,
  `      pan=panCenter();
      /* 只有「世界层尺寸与存档时一致」才恢复平移；旧存档没有 w/h 字段，一律回居中。 */
      try{
        const p=JSON.parse(readStore(PAN_KEY)||"null"), w=worldSize();
        if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)
          &&Math.abs((p.w||0)-w.w)<1&&Math.abs((p.h||0)-w.h)<1) pan={x:p.x,y:p.y};`,
  "平移存档校验");

  /* ---- 6. 硬编码摆位：把旧世界层值改写成等价的可见区值 ---------------------
     这一轮的口径迁移只换单位、不改画面。换单位后不改数字画面就会动
     （实测：R05 试管上移 32px，火焰与管底裂开 45px 缝——「加热歪了」那种症状）。
     换算用迁移期倍数（1.5×1.3，即 LEGACY_WORLD）：
       [40,80]/[58,78]  世界层 → [35,89]/[62,86.4] 可见区

     注意首只容器**不在这里换算**。它原来写的是 [50,86]，按换算该得 96.8，
     但底版运行时并不走 86——底版三只容器都读 HOLDER_SLOTS 的 89（实测底边极差 0.0px）。
     所以首只改成直接取 HOLDER_SLOTS[0][1]，与后续容器同源：槽位表一改它跟着走，
     不会再出现「第一只贴边、后面几只悬空」的 24px 错位。
     这两处数字将来改画布倍数时不用再动——这正是换口径的意义。 */
  once(`      const key="h"+state.holderSeq, slot=state.holders.length?holderSlot(state.holders.length):[50,86];`,
    `      /* 首只容器只定 x（居中），y 与后续容器走同一条槽位基线（89），
         否则第一只贴到底沿、后面几只浮起来——实测底边差 24px。
         底版实测三只容器底边极差 0.0px，这里保持同样的对齐。

         但「居中」只在台面真空着时成立。真机实测（阶段 91）：学生先加一只试管
         （落在 50%），再从器材里点漏斗换主容器，两只就叠在同一处——标签互相压住
         （「（空）」压在「（空 · 把物质拖到这里）」上，「＋同款」和「×」叠成一团），
         而且这个摆位会存档，刷新后还是叠着。

         阶段 92 起「放哪儿」全部交给 freeHolderSlot()：中央有没有人、槽位够不够
         站，都按容器的实际像素宽度算（手机一只 78px、桌面也是一只 78px，但台面宽
         差 3.6 倍，同一张百分比槽位表能站几只完全不同）。这里不再自己挑位置。 */
      const pick=freeHolderSlot(), key="h"+state.holderSeq,
            slot=pick||[vpToWorldX(50),vpToWorldY(HOLDER_SLOTS[0][1])];   /* 兜底也在画布坐标 */
      /* 站不下就说明白，不硬塞。硬塞的结果是两只容器压在一起、上面那只的「×」被
         另一只的按钮盖住（elementFromPoint 实测命中别人的按钮），学生点了没反应，
         只会以为坏了。口径与 89 节「没有内腔」一致：不是不许，是摆不下。

         只说「先收一只」，不提「把台面调大」：容量是按**宽度**算的（一只 78px，
         一屏能站几只由屏宽决定），加高只多出上下的空地。阶段 93 让「加高」在窄屏
         真的生效了（--scene-k 乘 36svh，248→358），但第 4 只照样站不下——提示里
         承诺一个按了也解决不了当前问题的操作，比不说更糟。 */
      if(!pick&&!(Number.isFinite(x)&&Number.isFinite(y))){
        const msg="台面位置排满了（这屏最多摆 "+state.holders.length+" 只）：先收一只再放。";
        const hint=$("sceneHint");
        if(hint){hint.textContent=msg;hint.dataset.sticky="1";setTimeout(()=>delete hint.dataset.sticky,3000);}
        const rs=$("runState"); if(rs) rs.textContent=msg;
        return null;
      }`,
    "首只容器默认位");

  once(`      R05:{vessel:"test_tube",receiver:"gas_jar",srcPos:[40,80],receiverPos:[58,78],lampX:22,standX:86,hose:true,inverted:true,tools:["alcohol_lamp","iron_stand","stopper_tube","water_trough"]},`,
    `      /* 摆位是可见区百分比；括号里是当年按世界层百分比写下的原值，换算后画面不变。
         将来放大画布时这两个数不用跟着改。 */
      R05:{vessel:"test_tube",receiver:"gas_jar",srcPos:[35,89],receiverPos:[62,86.4],lampX:22,standX:86,hose:true,inverted:true,tools:["alcohol_lamp","iron_stand","stopper_tube","water_trough"]},  /* 原 [40,80] / [58,78] */`,
    "R05 布景摆位");

  /* 台面高度只在宽屏生效：窄屏 .bench .scene 用的是 36svh（mobile-views.css），
     跟 --scene-h 一点关系都没有，于是「摆放设置 → 台面：加高」按下去只改按钮文字。
     真机实测（阶段 93）：376×248 → 376×248，高度没动一格。学生想多看一块台面，
     按几次只有文字在变——这种「按了没反应」的控件比没有这个控件更糟。

     补一个无量纲倍数 --scene-k，窄屏拿它去乘 36svh：
       紧凑 300/360=0.8333 · 标准 360/360=1 · 加高 520/360=1.4444
     标准 = 1 时窄屏高度与原来分毫不差（689 视口 248px），不回归。

     为什么不写 calc(var(--scene-h)/360px)：CSS 的 calc 不许「长度 ÷ 长度」，
     比值只能在 JS 这边算成纯数字。 */
  once(`      $("scene").style.setProperty("--scene-h",STAGE_SIZES[stageIdx][1]+"px");`,
    `      $("scene").style.setProperty("--scene-h",STAGE_SIZES[stageIdx][1]+"px");
      $("scene").style.setProperty("--scene-k",(STAGE_SIZES[stageIdx][1]/360).toFixed(4));`,
    "台面高度倍数");

  /* 阶段 95：state 改存「画布百分比」之后，凡是**作者按取景框写**的坐标
     都要在落库前换算一次。规则布景的 srcPos / receiverPos 就是这一类
     （RULE_SCENE 里的 [35,89] 读作「看得见的那块」的 35%）。
     换算函数放一份到对外 API 上，规则模块（world-ui）才拿得到——它不在
     场景闭包里，直接引用 vpToWorldPos 会 undefined。 */
  once(`      initWorld, bindPan, applyPan, resetPan, panTo, panBy, panState,`,
    `      initWorld, bindPan, applyPan, resetPan, panTo, panBy, panState,
      /* 取景框百分比 → 画布百分比（作者坐标落库前用；见 view-coords 阶段 95） */
      frameToCanvas:(x,y)=>[vpToWorldX(x),vpToWorldY(y)],`,
    "对外换算入口");

  once(`      const vessels=[{vessel,substances:rule.substances,pos:cfg.srcPos}];`,
    `      /* srcPos 是作者按取景框写的；容器位置存画布百分比，这里换算一次。 */
      const vessels=[{vessel,substances:rule.substances,
        pos:(cfg.srcPos&&window.__SCENE__&&window.__SCENE__.frameToCanvas)
          ?window.__SCENE__.frameToCanvas(cfg.srcPos[0],cfg.srcPos[1]):cfg.srcPos}];`,
    "布景发生装置摆位");

  once(`      if(cfg.receiver) vessels.push({vessel:cfg.receiver,substances:[],pos:cfg.receiverPos});`,
    `      if(cfg.receiver) vessels.push({vessel:cfg.receiver,substances:[],
        pos:(cfg.receiverPos&&window.__SCENE__&&window.__SCENE__.frameToCanvas)
          ?window.__SCENE__.frameToCanvas(cfg.receiverPos[0],cfg.receiverPos[1]):cfg.receiverPos});`,
    "布景接收瓶摆位");

  /* 阶段 95：位置改成画布百分比之后，读档时的平移不能再「尺寸不符就回正中」。
     原实现要求存档里的世界尺寸与当前差 <1px 才认，否则一律居中——换成手机、
     换台面档位、字体晚一拍，尺寸就会差几像素，于是**刷新一次画布自己跳回中间**，
     看起来就是「东西又漂了」。
     改成按比例保留：画布尺寸变了就把看的位置等比缩放（同一块相对区域），
     只有存档里根本没有尺寸时才回到居中。 */
  once(`        if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)
          &&Math.abs((p.w||0)-w.w)<1&&Math.abs((p.h||0)-w.h)<1) pan={x:p.x,y:p.y};`,
    `        if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)){
          if(Math.abs((p.w||0)-w.w)<1&&Math.abs((p.h||0)-w.h)<1) pan={x:p.x,y:p.y};
          else if(p.w>0&&p.h>0){
            /* 画布尺寸变了：保留「看得见的那块相对**画布中心**的偏移」，
               而不是把 pan 等比放大。
               等比放大保留的是「帧顶停在画布百分之几」——画布一高，同一块内容
               就沉下去：实测画布 372→496 时台面基线从屏幕 89% 掉到 106%，
               整排容器在框外（用户看到的是「东西全没了」）。
               保留偏移则「原来居中的还是居中」，拖到右边的也还是偏右同样多。 */
            const s=viewSize();
            const dx=p.x-(s.w-p.w)/2, dy=p.y-(s.h-p.h)/2;
            pan={x:(s.w-w.w)/2+dx, y:(s.h-w.h)/2+dy};
          }
        }`,
    "平移读档");

  /* 阶段 95：快照里的相机也是同一件事——尺寸对不上就 resetPan() 会让「刷新一次
     画布自己跳回中间」，而现在位置存的是画布百分比，跳的就不只是画布，是学生的
     全部东西。改成按比例保留，并先把 panWorld 清零，免得 applyPan 再按「保持
     视口中心」推导一遍（那会多挪一次）。 */
  once(`        if(fits){ ({pan,panView,panWorld}=cam); applyPan(); }
        else resetPan();`,
    `        if(fits){ ({pan,panView,panWorld}=cam); applyPan(); }
        else if(cam.panWorld&&cam.panWorld.w>0&&cam.panWorld.h>0){
          /* 同上：保留相对画布中心的偏移，不把 pan 等比放大。
             快照记了当时的取景框尺寸（cam.panView），用它算偏移才准。 */
          const w=worldSize(), s=viewSize();
          const ov=(cam.panView&&cam.panView.w>0&&cam.panView.h>0)?cam.panView:s;
          const dx=(cam.pan.x||0)-(ov.w-cam.panWorld.w)/2;
          const dy=(cam.pan.y||0)-(ov.h-cam.panWorld.h)/2;
          pan={x:(s.w-w.w)/2+dx, y:(s.h-w.h)/2+dy};
          panWorld={w:0,h:0};          /* 清零：让 applyPan 只夹紧、不再推导 */
          applyPan();
        }
        else resetPan();`,
    "快照相机尺寸不符");

  /* 阶段 95：布景用例（WORLD_STARTS 的 presetPositions）也是作者按取景框写的百分比。
     `locationFor()` 返回 [x,y] 后直接喂给 addHolder，而现在 addHolder 收的是画布
     百分比——不换算就会把 13% 当画布 13%，容器整体跑到取景框外面去
     （实测 co2 四只容器 fx = -31% / 21% / 76% / 129%，两只在画外）。 */
  once(`        const slot = locationFor(next,index,draft.vessels.length);
        /* 槽位本来就是可见区百分比，与存档同口径；换算只发生在写 style 时 */
        const [x, y] = count ? [] : slot;`,
    `        const slot = locationFor(next,index,draft.vessels.length);
        /* 槽位是作者按取景框写的；state 存画布百分比，落库前换算一次。 */
        const [x, y] = count ? [] : ((window.__SCENE__&&window.__SCENE__.frameToCanvas)
          ?window.__SCENE__.frameToCanvas(slot[0],slot[1]):slot);`,
    "布景用例槽位换算");

  return out;
}
