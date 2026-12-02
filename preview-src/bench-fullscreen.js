/* 台面「满屏」：只把台面块放大到整屏，**不接管设备**（不转屏、不进系统全屏）
   --------------------------------------------------------------------------
   用户的要求原话是「台面加入一个全屏按键，把实验台跳转到横屏」，
   随即纠正：**是内部的实验桌面横屏，不是手机整个转过去**。

   实测把这两件事分开也没用：真机（小米浏览器，系统已关自动旋转、锁定竖屏）
   点一次 `requestFullscreen`，屏幕照样被系统转成横屏——浏览器把「全屏」
   当成了「进入观看模式」。所以这里**完全不用 Fullscreen API**，
   只加一个 `html[data-bench-full]`，用 fixed 覆盖层把台面铺满视口：

   · 手机方向由用户自己决定，页面不动；
   · 地址栏还在（少了约 80px），但取景框从 372×248 变成 390×~500，
     比「转屏 + 系统全屏」更可控，也不会把页面切成横屏版式；
   · 退出只有一个出口（右上角 ✕），因为是页面内状态，系统手势不会替我们退。

   桌面本身一直是横向的：世界层是 2.2 屏宽（见 view-coords.mjs），
   放大后看到的是同一张宽桌面，左右照样能拖。

   只在窄屏出现：桌面窗口本来就够宽，多一颗键只会让人以为要满屏才能用。
--------------------------------------------------------------------------- */
(() => {
  const html = document.documentElement;
  const stage = document.getElementById("scene");
  if (!stage) return;

  const narrow = matchMedia("(max-width: 900px)");
  const isOn = () => html.dataset.benchFull === "1";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "sceneFullscreen";
  btn.hidden = true;
  stage.appendChild(btn);

  const paint = () => {
    const on = isOn();
    btn.textContent = on ? "✕" : "⛶";
    btn.title = on ? "退出满屏台面" : "满屏台面：把实验桌面放大到整屏（左右可拖）";
    btn.setAttribute("aria-label", btn.title);
    btn.setAttribute("aria-pressed", String(on));
    btn.hidden = !narrow.matches;
  };

  /* 进/出满屏后取景框尺寸变一大截（248 → 约 500 高）。
     平移量是按上一套尺寸算的，留着会显得画面偏在一角，所以重排后对一次中心。
     只在这两个时刻做，用户自己拖出来的位置不动。 */
  const recenterAfterLayout = () => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      try { window.__SCENE__.resetPan(); } catch (error) { /* 台面还没铺开，等下次 */ }
    }));
  };

  const enter = () => {
    html.dataset.benchFull = "1";
    paint();
    recenterAfterLayout();
  };
  const exit = () => {
    delete html.dataset.benchFull;
    paint();
    recenterAfterLayout();
  };

  btn.addEventListener("click", event => {
    /* 按钮浮在台面上，点它不该顺带触发台面的「双击居中」或拖动 */
    event.stopPropagation();
    isOn() ? exit() : enter();
  });

  const sync = () => paint();
  narrow.addEventListener("change", sync);
  window.addEventListener("resize", sync);
  sync();

  /* 测试与真机排查用：只给动作，不暴露内部状态 */
  window.__BENCH_FS__ = { enter, exit, isOn };
})();
