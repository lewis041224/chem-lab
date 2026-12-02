/* 竖屏单视图：顶部三个锚点改成互斥切换（只注入 chem-lab-mobile.html）
   --------------------------------------------------------------------------
   三块都在 #legacyLab 下面，直接改 data-mv 就能让 CSS 收掉另外两块，
   不动 DOM 顺序、不搬节点，所以现有的摆位、监听、折叠状态全部保留。

   两个自动跳转：
   - 执行实验后 → 切到「观察」，结论就在眼前，不用自己找；
   - 从其它视图点「台面」→ 回到台面（保留容器与摆放）。
   取用架视图期间顶部挂一条常驻提示，说明现在加进哪只容器，并给回台面的按钮。
--------------------------------------------------------------------------- */
(() => {
  const lab = document.getElementById("legacyLab");
  const jumps = document.querySelector(".lab-jumps");
  if (!lab || !jumps) return;

  const narrow = matchMedia("(max-width: 900px)");
  const VIEW_OF = { "#labBench": "bench", "#labShelf": "shelf", "#labRecord": "record" };
  const VIEW_TITLE = { bench: "台面", shelf: "取用", record: "观察" };

  const links = [...jumps.querySelectorAll("a")];
  let view = "bench";

  /* 取用架顶部的常驻条：只在窄屏且处于取用视图时出现 */
  const bar = document.createElement("div");
  bar.className = "mv-bar";
  bar.hidden = true;
  const where = document.createElement("span");
  where.className = "mv-where";
  const back = document.createElement("button");
  back.type = "button";
  back.className = "mv-back";
  back.textContent = "回台面";
  bar.append(where, back);
  const shelf = document.getElementById("labShelf");
  if (shelf) shelf.prepend(bar);

  /* 容器名走 engine 自己的标签函数：holder 里没有 .name 节点，
     按类名找永远是空，常驻条就会一直说"还没有容器"。

     判断"台面是不是空的"不能用 #stageEmpty 的 offsetParent：
     切到取用视图时 #labBench 是 display:none，里面所有元素的 offsetParent 都变 null，
     于是"空台面"永远判不出来。改看结构数据：附加容器 / 已放物质 / 主容器是否被设定。 */
  const vesselName = () => {
    const S = window.__SCENE__;
    const state = window.__CHEM_LAB__ && window.__CHEM_LAB__.state;
    if (!state) return "";
    const holders = document.querySelectorAll("#holders .holder").length;
    const hasSub = state.substances ? state.substances.size > 0 : false;
    const hasMain = Boolean(state.mainInst || state.mainInstTouched || state.ruleVessel);
    if (!holders && !hasSub && !hasMain) return "";
    const key = state.activeContainer;
    if (!key || !S || typeof S.containerLabel !== "function") return "";
    const keys = typeof S.containerKeys === "function" ? S.containerKeys() : [];
    if (keys.length && !keys.includes(key)) return "";
    return S.containerLabel(key) || "";
  };
  const filled = () => {
    const lab2 = window.__CHEM_LAB__;
    const n = lab2 && lab2.state && lab2.state.substances ? lab2.state.substances.size : 0;
    return n;
  };
  const paintBar = () => {
    if (view !== "shelf") { bar.hidden = true; return; }
    const name = vesselName();
    const n = filled();
    where.textContent = name
      ? "加进「" + name + "」" + (n ? " · 已放 " + n + " 种" : "")
      : "台面上还没有容器，先回台面放一只";
    bar.hidden = false;
  };

  /* 执行实验后给一个「看结论」的出口：切视图会把台面 display:none，
     学生既看不到反应现象，也找不到结论。所以先把台面留给现象，再给按钮。

     按钮并进底栏，不再浮在台面上：之前是 position:fixed + bottom:84px，
     真机实测盖住台面最后一行提示约 40px（chip y=716–760、底栏 y=767），
     而那段提示正是「记录当前现象」的指引。底栏本来就是 flex-wrap，
     多一个 96 宽的按钮挤得进第一行，页面高度不变。 */
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "mv-jump";
  chip.hidden = true;
  chip.textContent = "看结论 →";
  const bench = document.getElementById("labBench");
  const runFooter = document.querySelector(".foot.run-toolbar");
  const runBtn = document.getElementById("btnRun");
  if (runFooter && runBtn) runBtn.after(chip);
  else if (bench) bench.append(chip);

  /* ---- 切回台面后把相机对回来 -------------------------------------------
     台面画布（#sceneWorld）比取景框宽，靠 pan 平移居中：390 宽实测画布 818、
     取景框 372、pan=-223。切到取用/观察时 #labBench 变 display:none，世界层
     尺寸归零，panCenter 与 pan 一起被夹成 0 并 savePan 落盘；切回来尺寸虽然
     恢复了（centerX 又变 -223），但没有任何一处重算 pan，世界层就左对齐——
     按 left:50% 定位的容器被推到视口右缘外，实测只剩 31/119 px 可见，
     台面看着像空的，底部却写着「台面上多了一个试管」。

     只修这一种情况：pan 停在原点、而居中值不在原点。用户自己拖出来的平移
     不动（那时候 pan 本来就不是 0）。布局要等 display 恢复才量得到尺寸，
     所以两帧之后再对。 */
  const restorePan = () => {
    const S = window.__SCENE__;
    if (!S || typeof S.panState !== "function" || typeof S.resetPan !== "function") return;
    let p;
    try { p = S.panState(); } catch (error) { return; }
    if (!p) return;
    if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return;
    if (Math.abs(p.centerX) < 1 && Math.abs(p.centerY) < 1) return;
    S.resetPan();
  };

  let jumpTimer = 0;
  const cancelJump = () => { if (jumpTimer) { clearTimeout(jumpTimer); jumpTimer = 0; } };
  chip.addEventListener("click", () => {
    cancelJump();
    chip.hidden = true;
    setView("record");
  });

  const setView = (next, opts) => {
    /* 这里按「视图名」判断，不能用 VIEW_OF——它的键是 href（"#labShelf"），
       传进来的却是 "shelf"，查不到就一路回退成 bench，点击等于没反应。 */
    const target = VIEW_TITLE[next] ? next : "bench";
    view = target;
    lab.dataset.mv = target;
    links.forEach(a => {
      const hit = VIEW_OF[a.getAttribute("href")] === target;
      if (hit) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    });
    paintBar();
    if (target !== "bench") { chip.hidden = true; cancelJump(); }
    else requestAnimationFrame(() => requestAnimationFrame(restorePan));
    /* 切视图后回到该视图顶部：视图独占一屏，留着上一块的滚动位置会落在空白处 */
    if (!opts || opts.scroll !== false) {
      try { window.scrollTo({ top: 0, behavior: "instant" }); } catch (error) { window.scrollTo(0, 0); }
    }
    /* 这里以前调了 SCENE.renderScene()，是错的：它内部的 renderContainers() 会重建
       容器 DOM，把刚执行出来的 .fx 气泡、液体样式一起冲掉——学生切回台面只会看到
       一只没反应的空管。台面缩放本来就由 bench-fit 的 ResizeObserver 负责，
       显示/隐藏会自动重算，不需要在这里重渲染。 */
  };

  /* 顶部三个标签接管默认锚点行为 */
  links.forEach(a => {
    a.addEventListener("click", event => {
      const next = VIEW_OF[a.getAttribute("href")];
      if (!next || !narrow.matches) return;
      event.preventDefault();
      setView(next);
    });
  });
  back.addEventListener("click", () => setView("bench"));

  /* 执行实验 → 先让台面把现象演出来，再切到观察。
     原来写的是 60ms 就切：气泡刚生成、学生一眼没看到，台面就被收掉了，
     只剩结果卡——看起来就像「点了执行，台面没动」。 */
  const run = document.getElementById("btnRun");
  if (run) run.addEventListener("click", () => {
    if (!narrow.matches) return;
    cancelJump();
    chip.hidden = true;
    /* 先等业务把结果写进结果卡，再判断这次到底出没出结论：
       空台面点执行只会得到一句「台面上还没有可执行的物质」，这时不该把人
       送去观察页看空白。判据用结构（结论卡一定带 .badge 徽章），不用文案——
       文案改一个字就失效，本轮已经吃过「关键词假绿」的亏。 */
    jumpTimer = setTimeout(() => {
      jumpTimer = 0;
      if (view !== "bench") return;
      const box = document.getElementById("result");
      if (!box || !box.querySelector(".badge")) return;
      chip.hidden = false;
      jumpTimer = setTimeout(() => {
        jumpTimer = 0;
        if (view !== "bench") return;
        chip.hidden = true;
        setView("record");
      }, 2200);
      /* 学生自己动手看台面（拖容器、点器材）就别把画面抢走：
         取消自动跳转，按钮留着，随时可以点。挂到下一轮事件循环，
         免得这一次点击本身就把刚设的定时器取消掉。 */
      setTimeout(() => {
        if (!bench || view !== "bench") return;
        bench.addEventListener("pointerdown", event => {
          if (event.target.closest(".mv-jump")) return;
          cancelJump();
        }, { once: true });
      }, 0);
    }, 120);
  });

  /* 取用架里点了试剂：只刷新提示条，不强行切走——
     连续加两三种试剂是常见操作，每点一次就跳走会很难用。 */
  /* 容器控制区（记录现象 / 连接转移 / 查看组成）在窄屏被 ui-shell 横排成两行，
     实测 47px，正好是「执行实验」被顶出首屏的最后一截。默认收起，
     只留一个开关；学生要记录、转移、查组成时再展开。

     不搬 DOM、不套新 details：world-ui 里按 id 取这几个节点（worldRecord、
     worldTransfer…），搬走再放回容易漏掉一处，而且 details 嵌 details 要点两次。
     用 class 开关纯 CSS 隐藏，宽屏完全不受影响。 */
  const controls = document.getElementById("worldControls");
  let more = null;
  if (controls) {
    more = document.createElement("button");
    more.type = "button";
    more.className = "mv-more";
    more.textContent = "记录与转移 ▾";
    more.setAttribute("aria-expanded", "false");
    /* 宽屏是原有的横排小字，不需要这个开关；只在窄屏出现 */
    more.hidden = !narrow.matches;
    controls.prepend(more);
    more.addEventListener("click", () => {
      const open = controls.classList.toggle("mv-open");
      more.setAttribute("aria-expanded", String(open));
      more.textContent = open ? "收起 ▴" : "记录与转移 ▾";
    });
  }

  const subs = document.getElementById("substances");
  if (subs) subs.addEventListener("click", () => setTimeout(paintBar, 120));

  /* 打开器材 / 追加容器后回到台面：这两个动作的目的都是"去摆台面" */
  const openInstruments = document.getElementById("openInstruments");
  if (openInstruments) openInstruments.addEventListener("click", () => setView("shelf"));

  narrow.addEventListener("change", () => {
    if (more) more.hidden = !narrow.matches;
    if (!narrow.matches) {
      lab.removeAttribute("data-mv");
      bar.hidden = true;
      chip.hidden = true;
      cancelJump();
      links.forEach(a => a.removeAttribute("aria-current"));
      return;
    }
    setView(view, { scroll: false });
  });

  setView("bench", { scroll: false });
})();
