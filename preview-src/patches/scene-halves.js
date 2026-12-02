/* 两段「半个函数」补丁，合成一个文件读取、按 CUT 切开分别注入。
   规则侧：容器对齐（tube/jar ↔ test_tube/gas_jar）与指示剂容器放开；
   场景侧：布景状态快照与还原（撤销要把画面退回去，不只是模型）。
   两段都以原文函数头结尾，注入时与原文拼回完整函数——所以顺序不能换。 */
  /* 原来的 RULE_CONTAINER_INSTRUMENTS 白名单已删除：全项目没有引用，
     只是「以后可能要用」的摆设。判「哪些器材能盛装」现在由器材语义表的
     hold 角色回答（apparatus-roles.js），不再另立一份 id 清单。 */
  /* 台面布景用的是 tube / jar，规则库用的是 test_tube / gas_jar，先对齐再比较 */
  function normVessel(value){
    const id=typeof value==="string"?value.trim():"";
    return ({tube:"test_tube",jar:"gas_jar"})[id]||id;
  }
  /* 酸碱指示剂的显色跟容器形状无关：烧杯里变，试管里也变。
     R12/R13/R14/R31–R34 原本把 container 写死成 beaker，学生用试管装同样的东西
     就匹配不上，提示还会说「多选了试纸」，看起来像模型坏了。这类规则放开到
     几种能盛液体的容器；其它规则仍然只认自己声明的那一只。 */
  const INDICATOR_REAGENTS=new Set(["litmus","phenolphthalein","litmus_paper","ph_paper"]);
  const LIQUID_VESSELS=new Set(["beaker","test_tube","conical_flask","round_flask","cold_beaker"]);
  function containerOk(rule,value){
    const expected=normVessel(value);
    const tolerant=(rule.substances||[]).some(id=>INDICATOR_REAGENTS.has(id));
    return tolerant ? LIQUID_VESSELS.has(expected) : expected===rule.container;
  }
  /* 通用反应容器：同样的试剂放进去，化学结论不变，只是「在哪只容器里看见」变了。
     只管「配溶液 / 做反应」这几种：蒸发皿是拿来蒸干的，坩埚是灼烧的，
     表面皿只是盖着看，干冷烧杯专门验水——它们的形状本身就是用途，不参与互换。
     集气瓶、量筒、燃烧匙同理。 */
  const GENERIC_VESSELS=new Set(["beaker","test_tube","conical_flask","round_flask"]);
  /* 只有混合 / 滴加这两种操作允许换通用容器：
     加热要看受热方式（蒸发皿、试管口方向），点燃要看密闭与否，装配本身就是器材条件。 */
  function containerSwappable(rule,value,action){
    if(action!=="mix"&&action!=="drop") return false;
    const now=normVessel(value);
    return GENERIC_VESSELS.has(now)&&GENERIC_VESSELS.has(rule.container);
  }
  /* 声明了 container 的规则，要求样品确实装在那只容器里：
     台上另有一只空着的同名容器不算数。旧调用方没带容器信息时保持原判定。 */
  function inRuleContainer(sel,rule){
    if(!rule.container||!sel.vessel) return true;
    if(!containerOk(rule,sel.vessel)) return false;
    if(!sel.vessels.length) return true;
    return sel.vessels.some(entry=>containerOk(rule,entry.inst)
      && sel.substances.every(id=>entry.substances.includes(id)));
  }
  function matchRule(sel){
/* ==== CUT ==== */
    /* 布景状态是「这一刻画面上有什么」：哪只容器烧着、哪只烧黑了、油层化没化、
       导管连没连、接收瓶是哪一只。它跟世界状态不同源——规则的现象标签
       （烧黑 / 油层消失）进不了世界模型——所以既不能由引擎重算，也不能丢：
       丢了撤销之后蜡烛点不着、整套规则装置凭空消失。
       字段清单登记在 CONTRACTS.SCENE_STATE（lint R12：被清空的必须被拍下）。 */
    function captureSceneState(){
      const out={};
      for(const key of CONTRACTS.SCENE_STATE) out[key]=state[key] instanceof Set?[...state[key]]:state[key];
      /* Set 进不了 JSON：落盘前先摊平成数组，否则整块现象标记会变成 {} */
      out.effects={};
      for(const [key,set] of Object.entries(state.benchEffects||{})) out.effects[key]=[...set];
      out.litLamps=[...litLamps];
      return out;
    }
    function restoreSceneState(saved){
      if(!saved) return;
      for(const key of CONTRACTS.SCENE_STATE){
        if(!Object.hasOwn(saved,key)) continue;
        state[key]=key==="ruleTools"?new Set(saved[key]||[]):saved[key];
      }
      state.benchEffects={};
      for(const [key,tags] of Object.entries(saved.effects||{})) state.benchEffects[key]=new Set(tags);
      if(Array.isArray(saved.litLamps)) litLamps=new Set(saved.litLamps);
    }
    function captureBench(){
      return structuredClone({
        holders:state.holders, holderSeq:state.holderSeq, subPlace:state.subPlace,
        substances:[...state.substances], instruments:[...state.instruments], action:state.action,
        mainInst:state.mainInst, mainInstTouched:state.mainInstTouched, active:state.activeContainer,
        placements, vesselOffset, camera:{pan,panView,panWorld}, hoseOff:state.hoseOff||null,
        scene:captureSceneState()
      });
    }
    function restoreBench(saved,persist=true){
      closeLampMenu();
      clearRuleScene();
      const {holders,holderSeq,subPlace,substances,instruments,action,mainInst,mainInstTouched,active}=structuredClone(saved);
      Object.assign(state,{holders,holderSeq,subPlace,substances:new Set(substances),instruments:new Set(instruments),
        action,mainInst,mainInstTouched,activeContainer:active});
      placements=structuredClone(saved.placements);
      /* 布景（烧着 / 烧黑 / 导管 / 接收瓶）与现象标记一起回来，撤销才是"画面退回去"，
         而不只是"模型退回去"。旧快照没有 scene 分组，退回按 hoseOff 兼容。 */
      restoreSceneState(saved.scene);
      /* 老快照里可能已经叠着（主容器 + 一只落在正中的附加容器，阶段 91 之前存下的）：
         读档时挪开一次，不然刷新后还是叠的。
         必须放在 restoreSceneState 之后——ruleVessel 是布景状态的一部分，
         先挪的话规则案例的摆位（作者定的）会被当成"叠了"一起挪走，
         实测会让 co2 案例的导管端点移位 30px。 */
      spreadOverlappingHolders();
      if(!saved.scene&&saved.hoseOff!==undefined) state.hoseOff=saved.hoseOff||null;
      if(saved.vesselOffset){ vesselOffset=structuredClone(saved.vesselOffset); applyVesselOffset(); if(persist) saveVesselOffset(); }
      if(saved.camera){
        ({pan,panView,panWorld}=structuredClone(saved.camera));
        applyPan(); if(persist) savePan();
      }
      if(persist){ saveHolders(); saveLit(); savePlacements(); }
      syncPlaces();
    }
    function subsOf(key){
