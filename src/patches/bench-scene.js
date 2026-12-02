    /* 同一物质在任何容器里都画成同一个样子：蜡烛、铁丝、酯层、接收瓶里的水。
       对象只是「看得见」，化学结论仍由规则库给；state.benchEffects 记录这个容器
       已经发生的现象，重建 DOM 后仍能恢复熄灭 / 消失 / 水位下降的状态。 */
    /* 这一台该不该连一根导管。规则布景声明过 hose 就照声明走；自由摆放时，
       台面上放了「单孔塞与导管」、另有一只装了水的集气瓶，就连起来——
       不然那只瓶和发生装置像两个不相干的玻璃杯。判据只看台面上有什么，
       不猜学生想做什么实验。 */
    function rawHosePlan(){
      const drawn=window.worldLab?.drawnHosePlan();
      if(drawn!==undefined) return drawn;
      if(state.ruleHose&&containerKeys().includes(state.ruleReceiverKey)&&containerInst(state.ruleReceiverKey)){
        const src=containerKeys().find(k=>k!==state.ruleReceiverKey&&subsOf(k).length);
        return src?{src:src,dst:state.ruleReceiverKey,inverted:!!state.ruleInverted}:null;
      }
      if(!benchToolKeys().some(key=>instIdOf(key)==="stopper_tube")) return null;
      const jars=containerKeys().filter(k=>vesselShape(containerInst(k))==="jar");
      const dst=jars.find(k=>subsOf(k).includes("water"));
      const src=dst?containerKeys().find(k=>k!==dst&&subsOf(k).length):null;
      /* 装了水的集气瓶 + 导管 = 排水法：瓶要倒扣、瓶口浸在水槽里，
         这是「收集气体」这件装置本身的形态，不是某个实验的专属画法。
         瓶子有没有真的在收集，等执行后由引擎把 gas_collect 记到这只瓶上。 */
      return src&&dst?{src:src,dst:dst,inverted:true}:null;
    }
    /* 台面上看得见的导管都要拆得掉：规则装置自带的、自由摆放自动接上的，
       都不是学生画的，没有画线记录，所以拆除要落成「这一对容器不再自动连」。
       只要容器对没变就保持断开；换了容器或重新载入装置，记录对不上就自动恢复。 */
    function benchHosePlan(){
      const plan=rawHosePlan();
      if(plan&&!plan.drawn&&state.hoseOff&&state.hoseOff.src===plan.src&&state.hoseOff.dst===plan.dst) return null;
      return plan;
    }
    /* 导管此刻两端落在世界层的哪里。判定要问「管子有没有真的接上」，
       几何就该由画管子的这一处给出，别让判定回头再翻一遍 DOM。
       末端取画法里真正探进瓶口的那一点：正放落在口内 8px，倒扣从瓶底向上 11px。
       dstInst 是接收那只容器里装的器材（集气瓶 / 水槽），判定靠它问角色。 */
    function hoseGeometry(){
      const plan=benchHosePlan();
      if(!plan||!plan.src||!plan.dst) return null;
      const world=$("sceneWorld");
      if(!world) return null;
      const wr=world.getBoundingClientRect();
      if(!wr.width||!wr.height) return null;
      /* 附加容器不一定有 .fx 层（那是画现象用的），所以这里按 .hbox 量，
         不走 fxTargets——它要求 .fx 存在，会让「接上却没有现象层」的管子量不到。 */
      const boxOf=key=>{
        if(!key||key==="main") return $("vessel");
        const holder=doc.querySelector('#holders .holder[data-holder="'+key+'"]');
        return (holder&&holder.querySelector(".hbox"))||null;
      };
      const src=boxOf(plan.src), dst=boxOf(plan.dst);
      if(!src||!dst) return null;
      const sr=src.getBoundingClientRect(), dr=dst.getBoundingClientRect();
      if(!sr.height||!dr.height) return null;
      const rel=r=>({x:r.left-wr.left,y:r.top-wr.top,w:r.width,h:r.height});
      return {src:rel(sr),dst:rel(dr),inverted:!!plan.inverted,dstInst:containerInst(plan.dst),
        end:{x:dr.left-wr.left+dr.width/2,
          y:plan.inverted?dr.bottom-wr.top-11:dr.top-wr.top+8}};
    }
    function detachBenchHose(){
      const plan=rawHosePlan();
      if(!plan||plan.drawn||!plan.src||!plan.dst) return false;
      /* 快照要在改 hoseOff 之前拍，否则撤销回去还是「已拆」的状态 */
      const before=captureBench();
      const tubeName=containerLabel(plan.src)+" → "+containerLabel(plan.dst);
      state.hoseOff={src:plan.src,dst:plan.dst};
      /* 画面拔了管子，模型也得断开，否则推进时间还在通气 */
      try{ window.worldLab?.detachBenchHose?.(plan.src,plan.dst,before); }catch(e){}
      renderBenchObjects(); renderBenchHoses(); renderBenchTrough();
      $("scene").classList.toggle("bench-hosed",!!benchHosePlan());
      /* 从导管上的小叉拆除时没有人写状态，这里补一句，和点清单里的「拆除」一致 */
      try{ $("scene").dispatchEvent(new CustomEvent("bench-hose-removed",{detail:{name:tubeName}})); }catch(e){}
      return true;
    }
    function benchEffects(key){ return (state.benchEffects||{})[key] || EMPTY_EFFECTS; }
    const EMPTY_EFFECTS=new Set();
    function renderBenchObjects(){
      const plan=benchHosePlan();
      /* 导管那头是「装着反应物的容器」：试管口要盖塞子，导管从塞子穿出 */
      const hoseSrc=plan?plan.src:null;
      containerKeys().forEach(key=>{
        const target=fxTargets(key); if(!target||!target.vessel) return;
        let layer=target.vessel.querySelector(".bench-objects");
        if(!layer){ layer=doc.createElement("div"); layer.className="bench-objects"; target.vessel.append(layer); }
        const ids=subsOf(key), fx=benchEffects(key), has=id=>ids.includes(id);
        const liquid=Math.max(0,parseFloat(target.liquid&&target.liquid.style.height||"0")||0);
        const parts=[];
        if(has("candle")){
          const lit=state.ruleLit&&!fx.has("extinguish");
          parts.push('<i class="bench-candle'+(lit?" lit":"")+(fx.has("extinguish")?" out":"")+'">'
            +'<b class="wax"></b><b class="wick"></b><b class="flame"></b><b class="smoke"></b></i>');
        }
        if(has("fe_wire")){
          const oxidized=fx.has("black_solid")||fx.has("color_deepen");
          parts.push('<i class="bench-wire'+(oxidized?" oxidized":"")+'"><b></b></i>');
        }
        /* 酯层由世界状态决定：水解把酯消耗掉之后，台面的试剂清单里已经没有它，
           再按"有没有这个物质"来画就画不出"分层消失"这个前后对照。
           所以判据是「管里有酯，或者曾经有过、现在已被水解」（layer_dissolve）。 */
        const hadEster=has("ethyl_acetate")||fx.has("layer_dissolve");
        if(hadEster){
          const cleared=fx.has("layer_dissolve");
          /* 两层液相：酯层浮在液面最上一段，水相铺满其余液面。只画酯层的话，
             下面没有液体，看着像贴在管壁上的色块；水解后酯层消失、水相仍在，
             画面不会整支变空，"分层消失"也才有前后对照。 */
          const aqueous=Math.max(0,liquid-2), ester=Math.max(6,Math.round(liquid*.42));
          if(aqueous>0) parts.push('<i class="bench-aqueous'+(cleared?" cleared":"")+'" style="--aqueous-h:'+aqueous+'%"></i>');
          parts.push('<i class="bench-organic'+(cleared?" cleared":"")+'" style="--organic-bottom:'+Math.max(0,liquid-ester)+'%;--organic-h:'+ester+'%"></i>');
        }
        if(key===hoseSrc) parts.push('<i class="bench-stopper"></i>');
        /* 接收瓶的水由这层表示：规则布景的瓶子是空的；自由摆放的瓶子虽然
           有「水」这个物质，但台面不知道装了多少，照样用这层按满瓶画，
           再把通用液面藏起来，免得叠成两层、也别让翻转后的液面跑到瓶底。 */
        if(plan&&key===plan.dst&&(plan.inverted||liquid<=0)) parts.push('<i class="bench-water'+(fx.has("gas_collect")?" low":"")+'"></i>');
        layer.innerHTML=parts.join("");
        /* 指示剂显色由世界层判定后落到这一层：重新渲染容器时 liquid 会被重置，
           所以每次重画都要按 benchEffect 重新染一次，不能只在执行当下染。
           酸性染红、碱性染蓝，酚酞和石蕊共用这两个通道。 */
        if(fx.has("color_red")&&target.liquid) target.liquid.style.background="#d95b6a";
        if(fx.has("color_blue")&&target.liquid) target.liquid.style.background="#2f7fd1";
        if(target.liquid) target.liquid.style.display=(plan&&plan.inverted&&key===plan.dst)?"none":"";
        /* 倒扣的集气瓶：瓶口朝下、浸在水槽里，只改外形 */
        target.vessel.classList.toggle("inverted",!!(plan&&plan.inverted&&key===plan.dst));
      });
    }
    /* 水槽：倒扣的瓶口要泡在水里，否则瓶口悬在半空，看不出是排水法。
       和导管一样只在显示层：用接收瓶的实时矩形定位，不加判定条件。 */
    function renderBenchTrough(){
      const world=$("sceneWorld"); if(!world) return;
      const plan=benchHosePlan();
      let el=$("benchTrough");
      if(!plan||!plan.inverted){
        if(el) el.style.display="none";
        $("scene").classList.remove("bench-inverted");
        return;
      }
      const v=fxTargets(plan.dst)?.vessel;
      if(!v){ if(el) el.style.display="none"; return; }
      if(!el){ el=doc.createElement("i"); el.id="benchTrough"; el.className="bench-trough"; world.append(el); }
      const wr=world.getBoundingClientRect(), vr=v.getBoundingClientRect();
      if(!wr.width||!vr.height){ el.style.display="none"; return; }
      el.style.display="block";
      el.style.left=Math.round(vr.left-wr.left-14)+"px";
      el.style.top=Math.round(vr.bottom-wr.top-15)+"px";
      el.style.width=Math.round(vr.width+28)+"px";
      el.style.height="19px";
      /* 瓶里排出来的水进了水槽：盆里水位抬一点，和瓶内水位下降是同一件事 */
      el.classList.toggle("filled",benchEffects(plan.dst).has("gas_collect"));
      $("scene").classList.add("bench-inverted");
    }
    /* 布景连线：装置之间真有一根导管，而不是三个互不相干的物件。
       只画「看着对」，不参与判定：从主容器口抬起 → 横过去 → 插进接收瓶口。
       坐标按实时矩形量（都在世界层内，平移时一起走），容器被拖动或
       窗口尺寸变化后重画即可跟上。 */
    /* 铁架台是给被加热的那只容器用的。贴图按固定槽位摆，世界层变窄或被平移后
       会歪到旁边的接收瓶上，看起来像在夹集气瓶——那是一个错的关系。
       有导管布景时把架子对准发生容器（用户亲手摆过的不动）；
       没有导管、但台面上只有一只容器时（R03/R04/R26 这类加热场景），
       架子本来就该夹住它，留在最左边像件闲置备件。
       对准后仍会压到接收瓶的，这只架子就不画：宁可不画，也不画错。 */
    function benchHeatedVessel(plan){
      const src=plan&&plan.src?fxTargets(plan.src)?.vessel:null;
      if(src) return src;
      /* 有导管却找不到源容器：谁是发生装置说不清，不猜 */
      if(plan&&plan.dst) return null;
      const hs=[...document.querySelectorAll("#holders .holder")];
      if(hs.length===1) return hs[0].querySelector(".hbox")||hs[0];
      if(hs.length>1) return null;   /* 多只又没连线：受热的是谁不知道，保持原样 */
      const vc=document.querySelector("#vesselCol .vessel");
      return vc&&vc.getBoundingClientRect().height?vc:null;
    }
    /* 台面在世界层里的内边距。世界层是台面的 1.5×1.3 倍，还能被平移；
       内边距只能用两块实时矩形相减求，不能按 (world-scene)/2 估算——
       那个式子只在「居中、且没平移动过」时成立，一拖画布就多算一倍偏移，
       布景给的百分比落点会整块歪到别的容器上。 */
    function sceneInWorld(){
      const scene=$("scene"), world=$("sceneWorld");
      if(!scene||!world) return null;
      const sb=scene.getBoundingClientRect(), wb=world.getBoundingClientRect();
      if(!sb.width||!sb.height||!wb.width) return null;
      return {sb,wb,padL:sb.left-wb.left,padT:sb.top-wb.top};
    }
    /* 布景里的 standX / lampX 写的是「台面宽度百分比」，落点换算到世界层：
       台面内偏移 + 百分比 × 台面宽，再夹在自己那一侧，别顶出画面。 */
    function scenePctToWorldLeft(pct,halfWidth){
      const g=sceneInWorld(); if(!g) return null;
      const x=g.padL+pct/100*g.sb.width;
      const lo=g.padL+(halfWidth||0)+2, hi=g.padL+g.sb.width-(halfWidth||0)-2;
      return Math.round(Math.max(lo,Math.min(hi,x)));
    }
    function syncBenchStand(plan){
      const world=$("sceneWorld"), scene=$("scene");
      if(!world||!scene) return;
      const stand=world.querySelector('.tool[data-tool="iron_stand"]');
      if(!stand){ scene.classList.remove("bench-stand-away"); return; }
      const src=benchHeatedVessel(plan);
      const dst=plan&&plan.dst?fxTargets(plan.dst)?.vessel:null;
      const wr=world.getBoundingClientRect();
      if(!src||!wr.width){ scene.classList.remove("bench-stand-away"); return; }
      if(!placements.iron_stand){
        /* 布景声明的待用位只在它确实贴着发生装置时才采用。
           R05 写的是 86%（台面最右），架子于是孤零零站在另一边、谁也不夹，
           看着就是一个错的关系；这种声明值应当让位给「夹住正在加热的容器」。
           判据用实时矩形：声明位与源容器中心的横向距离超过台面宽的 22% 就算不贴。 */
        const sr0=src.getBoundingClientRect(), sw0=stand.getBoundingClientRect().width||0;
        const g=sceneInWorld();
        const declX=g&&Number.isFinite(state.ruleStandX)?scenePctToWorldLeft(state.ruleStandX,sw0/2):null;
        const near=declX!==null&&(!g||Math.abs(declX-(sr0.left-wr.left+sr0.width/2))<=0.22*g.sb.width);
        if(near){
          stand.style.left=declX+"px";
        }else{
          const sr=src.getBoundingClientRect(), sw=stand.getBoundingClientRect().width||0;
          /* 贴图是「立柱居中、铁夹左右双向」的蝴蝶夹：
             立柱必须落在容器外侧，夹臂才伸过去夹住它。原来多容器时按容器中心对齐，
             立柱就从试管中间穿出来，看着像"试管插在杆上"。受热容器本来就确定（src），
             按它定位即可，不必看台面上有几只容器。 */
          let cx=sr.left-wr.left-14;
          cx=Math.max(sw/2+2,Math.min(wr.width-sw/2-2,cx));
          stand.style.left=cx+"px";
        }
      }
      const sb=stand.getBoundingClientRect(), dr=dst?dst.getBoundingClientRect():null;
      scene.classList.toggle("bench-stand-away",!!(dr&&sb.right>dr.left+2&&sb.left<dr.right-2));
    }
    /* ---------- 酒精灯：默认位由规则给，摆过之后归学生 --------------------------
       布景自带的 #lamp 不是 .tool 实例，没有 placements 记录，原来拖完无处可存：
       下一次 renderScene 就被 syncBenchLamp 收回容器旁边，看起来就是「这灯拖不动」。
       这里单独存一份——灯底边中点的**可见区百分比**，口径与 placements 一致
       （世界层倍数改了也不漂）。学生没动过时 lampFree 为空，位置仍由规则决定，
       所以「默认在容器下」和「可以随便挪」两件事不冲突。 */
    const LAMP_FREE_KEY="chemLabLampFree";
    let lampFree=null, lampFreeLoaded=false;
    /* 拖动期间必须让路：导管重绘挂在 rAF 上（hoseTick），拖一步就重排一次，
       每帧把 left 写回「容器中心」，学生看到的就是「拖不走、一松手就弹回去」。
       实测写入时间线：44.111% → 353px → 45.088% → 353px，每 ~30ms 一次。 */
    let lampDragging=false;
    function loadLampFree(){
      if(lampFreeLoaded) return lampFree;
      lampFreeLoaded=true;
      try{
        const raw=JSON.parse(readStore(LAMP_FREE_KEY)||"null");
        if(Array.isArray(raw)&&raw.length===2&&raw.every(Number.isFinite)) lampFree=raw;
      }catch(e){ lampFree=null; }
      return lampFree;
    }
    const lampPlaced=()=>!!loadLampFree();
    const saveLampFree=()=>{ writeStore(LAMP_FREE_KEY,lampFree?JSON.stringify(lampFree):""); };
    /* 松手后记一次：世界层坐标 → 可见区百分比（换算只走 worldToVpX/Y，别自己再推一遍）。 */
    function recordLampFree(){
      const lamp=$("lamp"), world=$("sceneWorld");
      if(!lamp||!world) return false;
      const wr=world.getBoundingClientRect(), lr=lamp.getBoundingClientRect();
      if(!(wr.width>0&&wr.height>0)) return false;
      lampFree=[
        Math.round(worldToVpX((lr.left+lr.width/2-wr.left)/wr.width*100)*10)/10,
        Math.round(worldToVpY((lr.bottom-wr.top)/wr.height*100)*10)/10
      ];
      saveLampFree();
      return true;
    }
    /* 按当前世界层把存档值写回 style：left 是世界层 px，bottom 是离世界层底边的 px。 */
    function applyLampFree(wr){
      const lamp=$("lamp");
      if(!lamp||!lampFree) return false;
      const r=wr||(worldEl()?worldEl().getBoundingClientRect():null);
      if(!r||!(r.width>0&&r.height>0)) return false;
      lamp.style.left=(vpToWorldX(lampFree[0])/100*r.width).toFixed(1)+"px";
      lamp.style.bottom=(r.height-vpToWorldY(lampFree[1])/100*r.height).toFixed(1)+"px";
      return true;
    }
    function clearLampFree(){ lampFree=null; lampFreeLoaded=true; saveLampFree(); }
    /* 加热时酒精灯站在容器正下方，容器的名字 / 试剂行必须让开，否则火焰正好
       压在「高锰酸钾」上，字看不清、× 也按不到。
       往哪让按实际空间定：先试右，右边被别的容器名字占了就试左，两边都不成就
       留在原处——宁可贴着灯，也别和邻居的名字叠一起（R05 的试管离集气瓶只有
       约 100px，两个标签各 80px，向右一定撞，只能往左）。
       判据用实时几何，学生把灯拖走之后标签自动回原位。 */
    /* 加热时灯站在台面上，容器却悬在半空，火焰够不到管底（实测 R05 18、R04 39、
       R22 39、R30 53px）。根因是 alignHeatedVessel 只对 #vesselCol 生效，而这类
       布景的受热容器是 .holder，那段直接 return 了。
       这里把容器下移，让管底插进火焰 6px（与 vesselCol 同一口径 HEAT_VESSEL_OVERLAP）。
       只改 inline top，**不写 state**——槽位基线（89% 那条）和学生存档都不动，
       退出加热 / 把灯拖走立刻还原。灯本身不动，仍是「站在台面上」，
       所以「默认贴着火、随时能拖开」两件事不冲突。 */
    let dropHolder=null;
    function releaseDrop(){
      if(!dropHolder) return;
      dropHolder.style.removeProperty("--drop-y");
      dropHolder.style.removeProperty("--base-top");
      dropHolder=null;
    }
    function applyDrop(holderEl){
      const sceneEl=$("scene");
      const lighting=state.action==="heat"||(sceneEl&&sceneEl.classList.contains("heating"));
      if(!lighting){ releaseDrop(); return; }
      const lamp=$("lamp"), fl=lamp&&lamp.querySelector(".lamp-flame");
      const hb=holderEl.querySelector(".hbox");
      if(!fl||!hb){ releaseDrop(); return; }
      const fr=fl.getBoundingClientRect(), br=hb.getBoundingClientRect();
      if(!(fr.height>=4&&br.height>=4)){ releaseDrop(); return; }   /* 火焰没渲染就不猜 */
      const overlap=typeof HEAT_VESSEL_OVERLAP==="number"?HEAT_VESSEL_OVERLAP:6;
      /* 走的是「总位移」而不是「还差多少」：当前已位移 cur，则
         目标位移 = 现在差的距离 + cur，一步到位且稳定。
         若按「还差多少」写会振荡：位移 45 后 gap 变 −6，下一帧又算成 0，来回跳。 */
      const cur=parseFloat(holderEl.style.getPropertyValue("--drop-y"))||0;
      const dy=Math.round(fr.top+overlap-br.bottom+cur);
      /* 为什么用 CSS 变量 + translate 属性，而不是直接写 inline top：
         逐帧采样发现 renderScene 每隔几帧就把 inline top 重写成纯槽位值（实测
         calc(76% + 45px) → 76% → calc(76% + 1px) → 76%），gap 在 −6 与 38 之间来回跳。
         谁写得晚谁生效，所以抢 inline 一定抖。
         · margin 不行：.holder 的 translate(-50%,-100%) 取自身高度，margin 改高度会
           把位移反馈掉（+60px 只动 7px、−60px 却动 113px）。
         · transform 矩阵也不行：基准从 computed 取，会把带位移或旧倍数的版本当基准，
           实测缩放 1.23 → 1.3、容器宽 43 → 56，缝从 16 变 58。
         translate 是独立变换属性，排在 transform 之前，两者互不影响。 */
      holderEl.style.setProperty("--drop-y",dy+"px");
      dropHolder=holderEl;
    }
    function markLampUnder(bodyEl){
      const lamp=$("lamp");
      const holderEl=bodyEl&&bodyEl.closest?bodyEl.closest(".holder"):null;
      document.querySelectorAll("#holders .holder.lamp-under").forEach(el=>{
        if(el!==holderEl) el.classList.remove("lamp-under");
      });
      if(holderEl) holderEl.style.removeProperty("--label-shift");
      /* 换目标容器时先还原上一只，别让它留在半空 */
      if(dropHolder&&dropHolder!==holderEl) releaseDrop();
      if(!holderEl||!lamp||lamp.hidden){ releaseDrop(); return; }
      const lr=lamp.getBoundingClientRect(), br=bodyEl.getBoundingClientRect();
      const half=(lr.width+br.width)/2;
      if(Math.abs((lr.left+lr.width/2)-(br.left+br.width/2))>half){ releaseDrop(); return; }
      holderEl.classList.add("lamp-under");
      applyDrop(holderEl);
      const label=holderEl.querySelector(".hlabel");
      const lb=(label||holderEl).getBoundingClientRect();
      /* 位移量：灯半宽 + 标签半宽，让标签左（右）缘正好落在灯的另一侧 */
      const shift=Math.round(lb.width/2+lr.width/2+4);
      const others=[...document.querySelectorAll("#holders .holder .hlabel")]
        .filter(el=>el!==label).map(el=>el.getBoundingClientRect());
      const sceneEl=$("scene"), sb=sceneEl?sceneEl.getBoundingClientRect():null;
      const free=(x0,x1)=>(!sb||(x0>=sb.left+2&&x1<=sb.right-2))
        &&!others.some(r=>x1>r.left+2&&x0<r.right-2);
      if(free(lb.left+shift,lb.right+shift)) holderEl.style.setProperty("--label-shift",shift+"px");
      else if(free(lb.left-shift,lb.right-shift)) holderEl.style.setProperty("--label-shift",(-shift)+"px");
    }
    /* 酒精灯的位置。底版把它钉在世界层正中，而容器的名字、试剂 chips、
       「＋同款」也正好在容器下方正中——台面一放大，整盏灯就被压在标签后面，
       加热实验里看不见火。
       规则只有一条：默认落在受热容器正下方（火焰长在容器底下，一眼看出是谁在加热）；
       学生摆过之后就不再自动改，位置归他。 */
    function syncBenchLamp(plan){
      const lamp=$("lamp"), world=$("sceneWorld");
      if(!lamp||!world||lamp.hidden) return;
      const wr=world.getBoundingClientRect();
      if(!wr.width) return;
      /* 受热容器先算出来：下面每条分支都要用它决定「标签要不要给火让位」。
         量瓶身，不量整只 holder：holder 被下方的名字、试剂 chips 撑宽，
         按它算出来的位置会差出一百多像素。有导管布景时认准发生装置（plan.src）。 */
      const holders=[...world.querySelectorAll("#holders .holder")];
      const srcVessel=plan&&plan.src?fxTargets(plan.src)?.vessel:null;
      const bodyEl=srcVessel||(holders.length===1?(holders[0].querySelector(".hbox")||holders[0]):null);
      const box=bodyEl?bodyEl.getBoundingClientRect():null;
      /* 学生自己拖过容器：灯不再追过去。以前每拖一次灯都跟上来贴着，
         灯与容器的位置关系永远是「正好」，位置判定等于没有输入。 */
      const movedNow=holders.some(el=>{
        const h=(state.holders||[]).find(x=>x.key===el.dataset.holder);
        return h&&h.moved;
      });
      if(movedNow){ markLampUnder(bodyEl); return; }
      /* 布景写的是台面百分比，不是世界层百分比：以前直接乘世界宽，
         灯被推到画面偏左一截，和它该照的那支试管对不上。
         声明位只在它确实落在容器附近时才用；离得远（R05 的 22%）就走下面的居中。 */
      const g=sceneInWorld();
      const declLamp=g&&Number.isFinite(state.ruleLampX)
        ?scenePctToWorldLeft(state.ruleLampX,(lamp.getBoundingClientRect().width||50)/2):null;
      /* 学生亲手摆过这盏灯：位置归他。每帧只把存档值写回去，不再按容器重算。
         以前缺这条守卫——拖走一次，重绘就弹回容器边上，「换位置做实验」根本做不成。 */
      if(lampDragging) return;                        /* 手没松，别抢 */
      if(lampPlaced()){ applyLampFree(wr); markLampUnder(bodyEl); return; }
      /* 正在加热时，火必须贴着容器：这时候布景声明的"待用位"要让路，
         否则灯在 22% 待着、试管在 40% 烧着，学生看不出是谁在加热。 */
      const heating=state.action==="heat"||$("scene").classList.contains("heating");
      if(!heating&&declLamp!==null&&(!box||!g||Math.abs(declLamp-(box.left-wr.left+box.width/2))<=0.2*g.sb.width)){
        lamp.style.left=declLamp+"px";
        markLampUnder(bodyEl);
        return;
      }
      if(!box){ markLampUnder(null); return; }
      const lw=lamp.getBoundingClientRect().width||50;
      /* 居中于受热容器的瓶身，而不是贴左缘：贴左缘时火焰偏在管底左侧，
         看着像在烧旁边那只。容器下面的名字 / 试剂 chips 交给 markLampUnder
         整体让位，不再靠把灯推偏来躲。 */
      const cx=box.left-wr.left+box.width/2;
      const x=Math.max(lw/2+2,Math.min(wr.width-lw/2-2,cx));
      lamp.style.left=Math.round(x)+"px";
      markLampUnder(bodyEl);
    }
    /* 试管口插塞：选了「单孔塞与导管」又没接接收瓶时，塞子必须插在管口。
       贴图本来就有，缺的只是摆位——原来按预设百分比放，飘在试管右边像个摆件。
       接了接收瓶（plan 存在）就交给导管图层画，这里不抢。 */
    function syncStopper(plan){
      const el=doc.querySelector('.tool[data-tool="stopper_tube"]');
      if(!el||plan) return;
      if(!el.classList.contains("show")) return;
      /* 学生自己摆过的位置不再动。以前每次重绘都往管口写一次 left/top，
         拖到别处立刻被拉回原处，看着就是「这只贴图拖不动」。 */
      if(placements.stopper_tube) return;
      /* 规则布景常把试管画成附加容器，此时 #vessel 是 0 尺寸的空节点；
         要先找到真正画出来、并且装了东西的那只容器，否则整段直接返回。 */
      const boxOf=node=>{ const r=node&&node.getBoundingClientRect(); return r&&r.height?r:null; };
      let mouth=null;
      for(const key of containerKeys()){
        const target=fxTargets(key), rect=boxOf(target&&target.vessel);
        if(!rect) continue;
        if(vesselShape(containerInst(key))==="tube"){ mouth=rect; break; }
      }
      if(!mouth) return;   /* 只有试管口能插这支塞子，烧杯口不硬塞 */
      const wr=worldEl().getBoundingClientRect();
      if(!wr.width||!wr.height) return;
      /* 图标按「底边中点」定位，向下压 10px、向左偏 6px，让橡皮塞正好盖住管口。
         管口贴近台面上沿时塞子会顶出画面，所以按台面实际高度收回一点。 */
      const th=el.getBoundingClientRect().height||70;
      const sceneBox=$("scene").getBoundingClientRect();
      const minY=(sceneBox.top-wr.top+3+th)/wr.height*100;
      const y=Math.max(minY,(mouth.top-wr.top+10)/wr.height*100);
      el.style.left=((mouth.left+mouth.width/2-wr.left-6)/wr.width*100).toFixed(2)+"%";
      el.style.top=y.toFixed(2)+"%";
    }
    function renderBenchHoses(){
      const world=$("sceneWorld"); if(!world) return;
      let svg=$("benchHose");
      if(!svg){ svg=doc.createElementNS("http://www.w3.org/2000/svg","svg");
        svg.id="benchHose"; svg.setAttribute("class","bench-hose"); world.append(svg);
        /* 导管自己要能拆：中段那个小叉就是拆除按钮 */
        const pick=event=>{ if(!event.target.closest?.(".hose-x")) return;
          event.preventDefault(); event.stopPropagation(); detachBenchHose(); };
        svg.addEventListener("pointerdown",event=>{ if(event.target.closest?.(".hose-x")) event.stopPropagation(); },true);
        svg.addEventListener("click",pick);
        svg.addEventListener("keydown",event=>{ if(event.key==="Enter"||event.key===" ") pick(event); });
      }
      const plan=benchHosePlan();
      syncBenchStand(plan);
      syncBenchLamp(plan);
      syncStopper(plan);
      const target=plan?fxTargets(plan.dst):null;
      /* 源容器是「装着反应物的那只」，不一定就是 #vessel：布景常把试管
         作为附加容器摆出来，主容器反而是空的。 */
      const src=plan?fxTargets(plan.src)?.vessel:null, dst=target&&target.vessel;
      const wr=world.getBoundingClientRect();
      const hide=()=>{ svg.innerHTML=""; svg.style.display="none"; delete svg.dataset.geo; };
      if(plan?.drawn||!dst||!src||!wr.width||!wr.height) return hide();
      const sr=src.getBoundingClientRect(), dr=dst.getBoundingClientRect();
      if(!sr.height||!dr.height) return hide();
      svg.style.display="block";
      svg.setAttribute("viewBox","0 0 "+wr.width+" "+wr.height);
      const x1=sr.left-wr.left+sr.width/2, y1=sr.top-wr.top+2;
      const x2=dr.left-wr.left+dr.width/2, yMouth=dr.top-wr.top, yFoot=dr.bottom-wr.top;
      /* 几何没变就不重写：容器一挪要重画，但重画本身也改 DOM，
         不设这道闸会变成「改 → 观察 → 再改」的自激循环。 */
      const geo=[x1,y1,x2,yMouth,yFoot,wr.width,wr.height].map(v=>Math.round(v)).join(",");
      if(svg.dataset.geo===geo) return;
      svg.dataset.geo=geo;
      const rise=Math.max(14,Math.min(30,Math.abs(yMouth-y1)*.4+12));
      const top=Math.min(y1,yMouth)-rise, dir=x2>=x1?1:-1, r=6;
      /* 正放的接收瓶：导管插到瓶口上方一点；
         倒扣的集气瓶（排水法）：绕过瓶身、下到水槽里，再从瓶口向下往上插进去。
         不能在瓶身正上方直接下去，那样会从瓶底穿进瓶里。 */
      const side=dir>0?dr.right-wr.left+9:dr.left-wr.left-9;
      const d="M"+x1+" "+y1+" L"+x1+" "+(top+r)+" Q"+x1+" "+top+" "+(x1+dir*r)+" "+top
        +" L"+(side-dir*r)+" "+top+" Q"+side+" "+top+" "+side+" "+(top+r)
        +(plan.inverted
          ? " L"+side+" "+(yFoot+1)+" L"+x2+" "+(yFoot+1)+" L"+x2+" "+(yFoot-11)
          : " L"+x2+" "+(yMouth+8));
      const hx=(x1+side)/2, hy=top;
      svg.innerHTML='<path class="hose-outer" d="'+d+'"></path>'
        +'<path class="hose-inner" d="'+d+'"></path>'
        +'<g class="hose-x" role="button" tabindex="0" aria-label="拆除导管"><circle class="hose-x-hit" cx="'+hx+'" cy="'+hy+'" r="13"></circle>'
          +'<circle cx="'+hx+'" cy="'+hy+'" r="8"></circle>'
          +'<path d="M-3.2 -3.2L3.2 3.2M3.2 -3.2L-3.2 3.2" transform="translate('+hx+' '+hy+')"></path></g>';
    }
    window.addEventListener("resize",()=>{ renderBenchHoses(); renderBenchTrough(); });
    /* 导管是照「这一刻的容器矩形」画的，容器自己还会动：布景补齐、标签换行、
       台面滚动、窗口缩放都会让瓶口挪位置。只在 resize 重画，导管就停在旧坐标上——
       看起来像从试管口横过去、却插在瓶口外面。容器一挪就重画一次（按帧合并）。 */
    let hoseTick=0;
    function scheduleBenchHose(){
      if(hoseTick) return;
      hoseTick=requestAnimationFrame(()=>{ hoseTick=0; renderBenchHoses(); renderBenchTrough(); });
    }
    const holderHost=$("holders");
    if(holderHost) new MutationObserver(scheduleBenchHose).observe(holderHost,
      {subtree:true,attributes:true,attributeFilter:["style","class"]});
    /* 容器挪位不只改自己的 style：主容器挂在 #vesselCol 的 --vx/--vy 上，
       布景补齐会整块重排，所以世界层也要看一眼（改了再画，几何相同自动跳过）。 */
    const worldHost=$("sceneWorld");
    if(worldHost) new MutationObserver(scheduleBenchHose).observe(worldHost,
      {subtree:true,attributes:true,attributeFilter:["style","class"],childList:true});
    window.addEventListener("scroll",scheduleBenchHose,{passive:true,capture:true});
    function benchToolKeys(bench){
      const locations=bench?.placements||placements;
      const selected=bench?.instruments||state.instruments;
      const preset=bench?.scene?.ruleTools||state.ruleTools;
      const placed=Object.keys(locations).filter(key=>!HOLDABLE[instIdOf(key)]);
      const types=new Set(placed.map(instIdOf));
      const unplaced=[...new Set([...selected,...preset])].filter(id=>!HOLDABLE[id]&&!types.has(id));
      return [...unplaced,...placed];
    }

    function benchToolLabel(key){
      const id=instIdOf(key);
      const name=LAB_CORE.instName(id);
      if(isInstKey(key)) return name+" "+key.slice(key.indexOf(INST_SEP)+1);
      return benchToolKeys().some(other=>other!==key&&instIdOf(other)===id)?name+" 1":name;
    }

    function removeBenchTool(key,all=false){
      if(document.documentElement.dataset.demoActive) deps.stopDemo?.();
      const id=instIdOf(key);
      const keys=benchToolKeys().filter(other=>instIdOf(other)===id);
      if(!keys.length||(!all&&!keys.includes(key))) return false;
      const removed=all?keys:[key];
      const name=all?LAB_CORE.instName(id):benchToolLabel(key);
      const before=captureBench();
      const last=removed.length===keys.length;
      const hose=last&&id==="stopper_tube"?benchHosePlan():null;
      for(const target of removed){
        delete placements[target];
        litLamps.delete(target);
        if(isInstKey(target)){
          toolNodes.get(target)?.remove();
          toolNodes.delete(target);
        }
      }
      if(last){
        state.instruments.delete(id);
        state.ruleTools.delete(id);
        if(id==="dropper") state.ruleDrip="";
        if(id==="stopper_tube"){
          state.ruleHose=false;
          state.ruleInverted=false;
          state.hoseOff=null;
        }
        window.worldLab?.nativeToolRemoved(id,hose?.drawn?null:hose,before);
      }
      saveLit();
      closeLampMenu();
      savePlacements();
      renderInstruments();
      renderSelection();
      renderScene();
      $("runState").textContent="已移除「"+name+"」";
      return true;
    }

    let lampMenu=null;
    function closeLampMenu(){ if(lampMenu){ lampMenu.remove(); lampMenu=null; } }
    function openLampMenu(key,el){
      if(!el?.isConnected||!benchToolKeys().includes(key)) return;
      closeLampMenu();
      const scene=$("scene");
      const lamp=instIdOf(key)==="alcohol_lamp";
      const name=benchToolLabel(key);
      const menu=doc.createElement("div");
      menu.className="lamp-menu";
      menu.dataset.for=key;
      menu.setAttribute("role","group");
      menu.setAttribute("aria-label",name+"操作");
      menu.innerHTML=`<b>${escS(name)}</b>`
        +(lamp?`<button type="button" data-lamp-act="toggle" class="lm-go">${lampLit(key)?"熄灭":"点燃"}</button>
        <button type="button" data-lamp-act="copy">＋ 同款</button>`:"")
        +'<button type="button" data-lamp-act="remove">移除</button>'
        +'<button type="button" data-lamp-act="close" aria-label="关闭">×</button>';
      scene.append(menu);
      lampMenu=menu;
      const sr=scene.getBoundingClientRect(), er=el.getBoundingClientRect(), mr=menu.getBoundingClientRect();
      menu.style.left=Math.max(8,Math.min(sr.width-mr.width-8,er.left-sr.left+(er.width-mr.width)/2))+"px";
      menu.style.top=Math.max(8,Math.min(sr.height-mr.height-8,er.top-sr.top-mr.height-4))+"px";
      const close=()=>{
        closeLampMenu();
        (el.isConnected&&el.tabIndex>=0?el:scene).focus({preventScroll:true});
      };
      menu.addEventListener("pointerdown",event=>event.stopPropagation());
      menu.addEventListener("keydown",event=>{if(event.key==="Escape") close();});
      menu.addEventListener("click",event=>{
        const action=event.target.closest("[data-lamp-act]")?.dataset.lampAct;
        if(!action) return;
        event.stopPropagation();
        if(action==="close"){ close(); return; }
        if(action==="remove"){
          removeBenchTool(key);
          scene.focus({preventScroll:true});
          return;
        }
        if(action==="copy"){ close(); addLampInstance(); return; }
        const lit=lampLit(key);
        if(lit) litLamps.delete(key); else litLamps.add(key);
        if(lit&&isHeatSource(key)) doc.querySelector('[data-act="mix"]')?.click();
        saveLit();
        syncFlames();
        window.worldLab?.syncFromBench();
        close();
        $("runState").textContent=(lit?"已熄灭":"已点燃")+name;
      });
      menu.querySelector("button").focus({preventScroll:true});
    }

    /* ---------- 透明区不该吃点击 ------------------------------------------------
       器材是透明底 PNG，浏览器按矩形做命中检测：上层图空白处、下层器材身上，
       点下去算上层的。学生的感受是「玻璃棒、漏斗怎么点都不动」（菜单报的
       是压在上面的药匙 / 干燥管）——这跟「删不掉」是同一个 bug 的两面。
       这里按像素 alpha 重新选一次：从上往下找第一张「这个点真有颜色」的图。
       取不到像素（图还没解码）时返回 -1，调用方退回原来的矩形判定，不改变旧行为。 */
    const alphaCache=new Map();
    const alphaCanvas=doc.createElement("canvas");
    function alphaData(img){
      const key=img.currentSrc||img.getAttribute("src")||"";
      if(key&&alphaCache.has(key)) return alphaCache.get(key);
      const nw=img.naturalWidth||0, nh=img.naturalHeight||0;
      let rec=null;
      if(nw&&nh){
        try{
          alphaCanvas.width=nw; alphaCanvas.height=nh;
          const ctx=alphaCanvas.getContext("2d",{willReadFrequently:true});
          ctx.clearRect(0,0,nw,nh);
          ctx.drawImage(img,0,0,nw,nh);
          rec={w:nw,h:nh,pixels:ctx.getImageData(0,0,nw,nh).data};
        }catch(err){ rec=null; }
      }
      /* 只在真读到像素时入缓存。以前连「图还没解码」的空结果也存了，
         同一个 src 之后永远拿到 null——器材移除再放回来、或者首帧还没解码时
         点一下，这件器材就整局都「点不动」了（实测：重放后玻璃棒命中率 26%）。 */
      if(rec&&key) alphaCache.set(key,rec);
      return rec;
    }
    /* 把视口坐标折算回图片自己的像素坐标。器材有 rotate（玻璃棒 20°、药匙 -8°），
       旋转以元素中心为原点，所以先减中心、再按 -角度 转回来、最后加半宽半高。 */
    function alphaAtPoint(img,x,y){
      const data=alphaData(img);
      if(!data) return -1;
      const box=img.getBoundingClientRect();
      const w=img.offsetWidth||box.width, h=img.offsetHeight||box.height;
      if(!w||!h) return -1;
      let angle=0;
      const cs=getComputedStyle(img);
      const rotate=cs.rotate;
      if(rotate&&rotate!=="none"){
        const m=/(-?[\d.]+)deg/.exec(rotate);
        if(m) angle=parseFloat(m[1])*Math.PI/180;
      }else if(cs.transform&&cs.transform!=="none"){
        const m=/matrix\(([^)]+)\)/.exec(cs.transform);
        if(m){ const p=m[1].split(",").map(Number); if(p.length>=2) angle=Math.atan2(p[1],p[0]); }
      }
      const cx=box.left+box.width/2, cy=box.top+box.height/2;
      const dx=x-cx, dy=y-cy, a=-angle;
      const lx=dx*Math.cos(a)-dy*Math.sin(a)+w/2;
      const ly=dx*Math.sin(a)+dy*Math.cos(a)+h/2;
      const px=Math.round(lx/w*data.w), py=Math.round(ly/h*data.h);
      if(px<0||py<0||px>=data.w||py>=data.h) return 0;
      return data.pixels[(py*data.w+px)*4+3];
    }
    /* 这一点上「学生真正看见的」是哪件器材。遇到容器本体就停：容器压在器材上时
       点容器是点容器，不该穿透到下面那张装饰图。 */
    function chemPickTool(x,y){
      for(const node of doc.elementsFromPoint(x,y)){
        const el=node.closest?.(".tool");
        if(el){
          if(!el.classList.contains("show")) continue;
          const alpha=alphaAtPoint(el,x,y);
          if(alpha<0||alpha>10) return el;
          continue;
        }
        if(node.classList?.contains("holder")||node.id==="vesselCol"||node.id==="holders") break;
      }
      return null;
    }
    window.chemPickTool=chemPickTool;
