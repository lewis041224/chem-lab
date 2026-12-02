experiments:EXPERIMENTS, library:EXPERIMENT_UI,
    playDemoStages:DEMO.playDemoStages,
    /* 慢放没有独立控件栏，步进/暂停都借台面自己的时间控件。
       这两样只给测试和「再看一眼」用，不出现在界面上。 */
    demoStep:DEMO.demoStep, demoActive:DEMO.demoActive,
    runRuleDemonstration:()=>runDemo({auto:false,guide:true}),
    restoreBench:(saved,persist)=>{SCENE.restoreBench(saved,persist); renderAll();},
    playRulePreview:(rule,auto,onStop)=>{
      SCENE.applyRuleScene(rule,false);
      renderScene();
      DEMO.playDemo(rule,state.activeContainer,currentSel(),auto,onStop);
    },
    captureResultView:()=>{
      const saved={html:$("result").innerHTML,res:LAST_RESULT_RES,selection:LAST_RESULT_SELECTION,model:LAST_LLM_MODEL};
      return ()=>{
        $("result").innerHTML=saved.html;
        LAST_RESULT_RES=saved.res; LAST_RESULT_SELECTION=saved.selection; LAST_LLM_MODEL=saved.model;
      };
    },
    restoreRuleResults:(rows)=>{
      const found=rows.map(row=>({...row,rule:LAB_CORE.RULES.find(rule=>rule.id===row.ruleId)})).filter(row=>row.rule);
      if(!found.length) return;
      for(const row of found) renderFx(row.rule.tags,row.key);
      const primary=found.find(row=>row.key===state.activeContainer)||found[0];
      showResult({level:CONTRACTS.LEVEL.rule,rule:primary.rule,selection:currentSel()},{keepFx:true,selection:SCENE.selectionSnapshot(),
        others:found.filter(row=>row!==primary).map(row=>({label:row.label,text:row.appearance,level:CONTRACTS.LEVEL.rule}))});
    },
    askAboutBench:async (question,context,studyMode)=>{
      if(!state.llmOn || !onlineBase()) throw Error("请先在「更多 → 大模型设置」启用在线推演并配置代理地址。");
      const selection={...currentSel(),substances:SCENE.subsOf(state.activeContainer||"main")};
      if(LAB_CORE.safetyCheck(selection).blocked) throw Error("这个组合已被安全规则拦截。请查看本地提示。");
      const data=await inferOnline({
        task:"infer", question, context, study_mode:studyMode,
        substances:selection.substances.map(id=>{
          const {name,formula,state}=LAB_CORE.byId(id);
          return {id,name,formula,state};
        }),
        instruments:selection.instruments.map(id=>({id,name:LAB_CORE.instName(id)})),
        action:selection.action, phenomena:Object.keys(LAB_CORE.PHENOMENA)
      },{timeoutMs:15000});
      const result=validateLLMOutput(data);
      if(!result.ok) throw Error("在线回复未通过校验。可以先找台面上已有的实验。");
      if(studyMode==="explore") return result.out;
      return result.out.state_change + " " + result.out.basis;
    },
    ruleSetup:(id)=>{
      const rule=LAB_CORE.RULES.find(entry=>entry.id===id);
      const cfg=SCENE.ruleScene(rule);
      const onTable=SCENE.subsOf("main").length || SCENE.containerInst("main");
      /* 容器先按规则仪器挑（R01 要的是干冷烧杯，不能换成普通烧杯），
         仪器里没有容器时才用 RULE_SCENE 的布景形态。 */
      const vessel=rule.instruments.find(inst=>SCENE.holdables().includes(inst)) || SCENE.ruleVessel(rule) ||
        (onTable ? (rule.substances.some(id=>LAB_CORE.byId(id).phase==="液") ? "beaker" : "watch_glass") : "");
      /* 发生装置也能由布景指定摆位：R05 的试管原来落在默认槽位，
         和接收瓶一起挤在台面左半边，右边一大片空白。 */
      const vessels=[{vessel,substances:rule.substances,pos:cfg.srcPos}];
      /* 接收瓶等附加容器单独摆一只，里面不放规则物质，避免改变判定；
         摆位可选：排水集气的瓶子要挨着试管，不能甩到台面另一头。 */
      if(cfg.receiver) vessels.push({vessel:cfg.receiver,substances:[],pos:cfg.receiverPos});
      return {vessels,instruments:rule.instruments,action:rule.actions[0],
        receiver:cfg.receiver?vessels.length-1:-1};
    },
    applyExplorationSetup:({vessels,instruments,action})=>{
      /* 布景指定的摆位只在空位可用：台面上已经有容器时退回默认槽位，
         否则接收瓶会压在别人身上（R05 的集气瓶要挨着试管，但不能硬挤）。 */
      const entries=vessels.map(({vessel,substances,pos})=>{
        if(!vessel) return ["main",substances];
        const clash=pos&&state.holders.some(h=>Math.abs(h.pos.x-pos[0])<3&&Math.abs(h.pos.y-pos[1])<3);
        return [clash?SCENE.addHolder(vessel):SCENE.addHolder(vessel,pos?pos[0]:undefined,pos?pos[1]:undefined),substances];
      });
      SCENE.replaceContainerContents(entries);
      instruments.forEach(id=>state.instruments.add(id));
      if(action) state.action=action;
      renderAll();
      if(entries.length) SCENE.setActive(entries[0][0]);
      return entries.map(([key])=>key);
    },
    inferenceFor:(key)=>{
      const result=LAST_BENCH_INFERENCE;
      if(!result || result.key!==key || JSON.stringify(SCENE.selectionSnapshot())!==result.signature) return undefined;
      return result.observation;
    },
    updateBenchContents:(entries)=>{
      SCENE.replaceContainerContents(entries);
      MATERIALS.renderSubstances(); renderSelection(); SCENE.renderScene();
    },
    taskBench:{
      selectedVessel:()=>{
        const key=state.activeContainer||"main";
        const type=SCENE.containerInst(key);
        return {key, inst:({tube:"test_tube",jar:"gas_jar"})[type]||type,
          substances:SCENE.subsOf(key), instruments:[...state.instruments]};
      },
      resolve:(substances,instruments,action,vessel)=>LAB_CORE.resolve({substances,instruments,action,vessel},{llmEnabled:false}),
      paint:(tags,grains=null,action="mix")=>{
        state.action=action;
        SCENE.renderScene(); SCENE.clearAllFx();
        renderActions(); renderSelection();
        const key=state.activeContainer||"main";
        renderFx(tags,key);
        const target=SCENE.fxTargets(key);
        if(Number.isInteger(grains)&&target?.solid) target.solid.style.display="none";
        const fx=target?.fx;
        for(let i=0;fx&&i<grains;i++){
          const grain=document.createElement("span");
          grain.className="task-grain";
          grain.style.left=(9+i*8)+"%";
          grain.style.bottom=(2+i%3*3)+"px";
          fx.append(grain);
        }
      }
    },