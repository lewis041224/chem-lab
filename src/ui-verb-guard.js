/* 缺热源时「点燃 / 加热」被拦下后的可见反馈：状态行 + 结果卡。
 *
 * 为什么不写在 ui-shell 里：那里已经有 600 行的守卫与动作同步逻辑，
 * 再塞一段 DOM 构造就超了职责上限。这一段独立成一个钩子，只做「把话说清楚」：
 *   · 状态行写原因（不会 2.8 秒后自己消失）；
 *   · 结果卡写下一步该点哪里；
 *   · 徽章写「未开始」，与「已执行 · 无法推演」区分开。
 *
 * 以前只有一个小气泡提示，学生读到的是「点了没反应」——这条钩子就是为此存在。
 */
(function () {
  "use strict";

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };

  window.chemBlockedVerb = function (verb) {
    const state = document.getElementById("runState");
    if (state) state.textContent = "未" + verb + " · 台面上没有酒精灯，操作还停在上一步";
    const card = document.getElementById("result");
    if (!card) return;
    const body = el("div", "", "result-body");
    body.append(
      el("h3", verb + "需要热源，这一步没有开始"),
      el("p", "台面上没有酒精灯，所以「" + verb + "」没有被选中，操作仍是上一步，下面也不会出现结论。"),
      el("p", "在左栏「器材」里点「酒精灯」，把它放到台面上，再点一次「" + verb + "」。")
    );
    card.replaceChildren(el("span", "未开始", "badge fallback"), body);
    card.hidden = false;
  };
})();
