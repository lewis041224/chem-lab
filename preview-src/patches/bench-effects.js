      const fx=tg.fx; fx.innerHTML="";
      /* 记录这个容器已经发生的现象，对象层据此切状态 */
      const fxKey=key||"main"; state.benchEffects=state.benchEffects||{};
      state.benchEffects[fxKey]=state.benchEffects[fxKey]||new Set();
      (tags||[]).forEach(t=>state.benchEffects[fxKey].add(t));
      /* 排水集气的现象画在发生装置上，但水位变化在接收瓶里。
         接收瓶不一定是规则布景指定的那只：自由摆放时由导管计划给出，
         否则「排水集气」的标记会落在一只没接导管的瓶子上。 */
      const rk=(deps.benchHosePlan?deps.benchHosePlan():null)?.dst||state.ruleReceiverKey;
      if((tags||[]).includes("gas_collect")&&rk){
        state.benchEffects[rk]=state.benchEffects[rk]||new Set();
        state.benchEffects[rk].add("gas_collect");
      }