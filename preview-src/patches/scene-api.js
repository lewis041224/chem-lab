containerKeys, containerLabel, containerInst, subsOf, holdables, syncPlaces, replaceContainerContents, captureBench, restoreBench, renderBenchObjects, renderBenchHoses, renderBenchTrough, benchHosePlan, hoseGeometry, detachBenchHose, captureSceneState, restoreSceneState,
    /* vpToWorldPos 不再对外：摆位一律存可见区百分比（见 view-coords.mjs），
       对外给「换算好的世界层百分比」只会诱使调用方再存一次旧口径。 */
    /* 引擎在台面之外算「这只容器发生了什么」，由这里落到显示层：
       同一个标记只记一次，重复调用不重绘。规则标签类（烧黑、油层消失）走这条。 */
    noteBenchEffect:(key,tag)=>{
      if(!key||!tag) return false;
      state.benchEffects=state.benchEffects||{};
      const set=state.benchEffects[key]=state.benchEffects[key]||new Set();
      if(set.has(tag)) return false;
      set.add(tag); renderBenchObjects(); renderBenchTrough(); return true;
    },
    /* 派生标记（引擎算得出的那几样）**整体替换**，不是累积：
       entries 是「此刻世界认为该显示的标记」全表，不在表里的派生标记一律撤掉。
       世界说火焰没熄灭，画面上就不能还挂着 extinguish——撤销回去蜡烛才点得着。
       规则标签类不在这里管，它们只能加、随台面快照退。 */
    syncBenchEffects:(entries)=>{
      const derived=new Set(CONTRACTS.EFFECTS.derived);
      const wanted=new Map((entries||[]).map(([key,tags])=>[key,new Set(tags||[])]));
      state.benchEffects=state.benchEffects||{};
      let changed=false;
      const keys=new Set([...Object.keys(state.benchEffects),...wanted.keys()]);
      for(const key of keys){
        const now=state.benchEffects[key]||new Set();
        const next=new Set([...now].filter(tag=>!derived.has(tag)));
        for(const tag of wanted.get(key)||[]) next.add(tag);
        if(next.size!==now.size||[...next].some(tag=>!now.has(tag))) changed=true;
        if(next.size) state.benchEffects[key]=next;
        else delete state.benchEffects[key];
      }
      if(changed){ renderBenchObjects(); renderBenchTrough(); }
      return changed;
    },
    ruleScene:rule=>RULE_SCENE[(rule&&rule.id)||""]||{}, ruleVessel:rule=>MAIN_INST_ALIAS[RULE_SCENE[rule.id]?.vessel]||RULE_SCENE[rule.id]?.vessel||"",