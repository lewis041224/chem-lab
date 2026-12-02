const WorldPhenomena = (() => {
  function observedValue(vessel, field) {
    const [group,key]=field.split(".");
    if (!key) return Number(vessel[group]) || 0;
    const state=vessel[group] || {};
    if (key==="total") return Object.values(state).reduce((sum,n)=>sum+n,0);
    return Object.hasOwn(state,key) ? state[key] : 0;
  }
  function match(vessel) {
    return MODEL_SIGNALS.filter(signal=>signal.predicates.every(({field,comparison,threshold})=>{
      const actual=observedValue(vessel,field);
      return comparison==="gt" ? actual>threshold : actual<=threshold;
    }));
  }
  function describe(vessel) {
    const labels=match(vessel).map(signal=>signal.label).filter(Boolean);
    /* 指示剂显色：判据在引擎里（和检测器共用同一个酸碱余额），
       这里只负责把它说成一句话。没有加指示剂时 indicatorOf 返回 null。 */
    if (typeof WorldEngine !== "undefined" && WorldEngine.indicatorOf) {
      const dye=WorldEngine.indicatorOf(vessel);
      if (dye && dye.text) labels.push(dye.text);
    }
    /* 熄灭与排水没有单独的信号位：它们本身就是状态变化，直接说清楚 */
    if (vessel.extinguished) labels.push("火焰已熄灭");
    if (vessel.collected > .02) labels.push("瓶内已收集气体，水位下降");
    /* 表面氧化膜与液相分层同理：是"表面/分层"这层状态，不是某个信号的阈值 */
    if ((vessel.surface?.film || 0) > .6) labels.push("金属表面发黑");
    if ((vessel.layers?.organic || 0) > .02) labels.push("液面浮着一层油状液体");
    else if ((vessel.layers?.peak || 0) > .02) labels.push("油层已消失，液体均一");
    /* 气泡停了不等于没反应：两支试管（加与不加二氧化锰）反应完都只剩「液体清澈」，
       分不出哪支真的分解过。这里把「冒过、冒得多快」留在读数上。
       判据是引擎累计的 gasMade / gasPeak，不是渲染出来的粒子数。 */
    if ((vessel.gasMade || 0) > .2 && (vessel.bubbles || 0) <= 1e-6) {
      /* 用「曾／一直」而不是「快／慢」：气泡已经没了，说的是过去发生过什么 */
      const past = (vessel.gasPeak || 0) >= .03 ? "曾剧烈冒泡，现已停" : "一直缓慢冒泡，已停";
      labels.push(observedValue(vessel, "contents.peroxide") > .05
        ? "气泡已停，原料未尽"
        : past);
    }
    if (labels.length) return labels.join(" · ");
    return observedValue(vessel,"contents.water")>0 ? "液体清澈" : "无明显变化";
  }
  return {match,describe};
})();
