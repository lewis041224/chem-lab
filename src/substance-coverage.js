/* 覆盖边界：物质库有多大、其中多少种真写了规则结论。
 *
 * 为什么需要它：台面上摆出的物质有 118 种，规则只覆盖其中三十几种。
 * 之前学生选了没收录的组合，卡片只写「无法推演」，读起来像「这两种东西没有反应」——
 * 那是把「我们没写」说成了「世界没发生」。这里不改任何化学结论，
 * 只把「哪些没写」变成一句可核对的话。
 *
 * 数字实时从 LAB_CORE 算，不写死：规则一增，这句自己就变。
 * （写死 37/81 的那种表，等哪天补了规则就会开始骗人。）
 */
(function () {
  /* LAB_CORE 是页面顶层的全局词法绑定，跨脚本可见；不挂 window 也读得到，
     所以这里只用 typeof 兜底一次，不额外往 window 上抄一份。 */
  const core = () => (typeof LAB_CORE !== "undefined" && LAB_CORE) || {};
  const subsOf = () => {
    const list = core().SUBSTANCES;
    return Array.isArray(list) ? list : [];
  };
  const rulesOf = () => {
    const list = core().RULES;
    return Array.isArray(list) ? list : [];
  };

  function stats() {
    const subs = subsOf(), rules = rulesOf();
    const used = new Set();
    rules.forEach(rule => (rule.substances || []).forEach(id => used.add(id)));
    const all = subs.map(item => item.id).filter(Boolean);
    const uncovered = all.filter(id => !used.has(id));
    return {
      total: all.length,
      covered: all.length - uncovered.length,
      uncovered,
      ruleCount: rules.length
    };
  }

  /* 只对「这次用到、而且确实没被任何规则引用」的物质说话。
     全都被收录过就返回空串，卡片不加这一段——不拿一句常驻的说明占地方。 */
  function note(ids) {
    const s = stats();
    const miss = (ids || []).filter(id => s.uncovered.includes(id));
    if (!miss.length) return "";
    const names = miss.map(id => {
      const row = subsOf().find(item => item.id === id);
      return row ? row.name : id;
    });
    return "本地共 " + s.total + " 种物质，" + s.covered + " 种写了规则结论；"
      + names.join("、") + " 不在其中——这里是「还没写」，不是「不会反应」。";
  }

  window.SubstanceCoverage = {stats, note};
})();
