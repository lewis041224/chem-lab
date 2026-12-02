/* UI 外壳：按「取用 → 放置 → 操作 → 现象」这一条主路径重排页面。

   第一性原理：这是个虚拟实验台，屏幕上的东西只有三类——
     ① 架上有什么（取用）
     ② 台上是什么（容器与状态）
     ③ 刚才发生了什么（现象）
   其余一切都是「资料」或「设置」，不属于台面动作，因此不该常驻在视口里。

   本层只做两件事，都不碰业务状态：
     1) 把资料类区块（目录 / 已保存 / 索引 / 在线 / 许可 / 习题导入 / 安全说明）
        搬进一个浮层，主视口不再有它们的常驻占位；
     2) 给既有区块打上语义 class，样式收敛到 ui-shell.css。

   所有 id 一律保留在原处语义上——既有脚本、既有验收按 id 取值，不受影响。
   不做批量重排、不克隆节点，避免出现「同一个 id 有两份」的重复真相。 */
(() => {
  const $ = id => document.getElementById(id);

  /* 浮层容器：只在第一次需要时创建，之后复用 */
  function ensureLibrary() {
    let shell = $("uiLibrary");
    if (shell) return shell;
    shell = document.createElement("div");
    shell.id = "uiLibrary";
    shell.className = "ui-library";
    shell.hidden = true;
    shell.innerHTML = [
      '<div class="ui-library-sheet" role="region" aria-labelledby="uiLibraryTitle">',
      '  <header class="ui-library-head">',
      '    <div>',
      '      <h2 id="uiLibraryTitle">资料与设置</h2>',
      '      <p>实验目录、已保存记录、物质索引、在线能力与素材许可都在这里，不占台面。</p>',
      '    </div>',
      '    <button type="button" class="btn ghost" id="uiLibraryClose">关闭</button>',
      '  </header>',
      '  <div class="ui-library-body" id="uiLibraryBody"></div>',
      "</div>"
    ].join("\n");
    document.body.append(shell);
    return shell;
  }

  function openLibrary(drawer) {
    const shell = ensureLibrary();
    if (!shell.hidden) return;
    shell.hidden = false;
    document.documentElement.classList.add("ui-library-open");
    const entry = drawer?.id === "drawerCatalog" ? $("catalogSearch") : $("uiLibraryClose");
    entry?.focus({ preventScroll: true });
  }

  function closeLibrary() {
    const shell = $("uiLibrary");
    if (!shell || shell.hidden) return;
    /* 先藏浮层再收抽屉：收抽屉会触发 toggle，若此时浮层还可见，
       回调会认为「抽屉全关了」而再次进入本函数。先改可见性，回调即短路。 */
    shell.hidden = true;
    document.documentElement.classList.remove("ui-library-open");
    for (const drawer of shell.querySelectorAll("details.drawer[open]")) drawer.open = false;
  }

  /* 资料类区块搬进浮层。搬的是同一个节点，不是副本：
     原来挂在 #drawers 上的懒渲染与键盘逻辑继续有效。 */
  function mountLibrary() {
    const shell = ensureLibrary();
    const body = $("uiLibraryBody");
    const parts = [$("drawers"), document.querySelector(".exercise-import"), document.querySelector(".lab-safety")];
    let moved = 0;
    for (const part of parts) {
      if (!part || !body) continue;
      body.append(part);
      moved++;
    }
    if (!moved) return;

    /* toggle 不冒泡，但捕获阶段能收到：任何一个抽屉展开，就把浮层亮出来。
       这是为了让「点顶部实验目录」这条老路径在不改原有绑定的前提下继续成立。 */
    body.addEventListener("toggle", event => {
      const drawer = event.target;
      if (!(drawer instanceof HTMLDetailsElement) || !drawer.classList.contains("drawer")) return;
      if (drawer.open) openLibrary(drawer);
      else if (!body.querySelector("details.drawer[open]")) closeLibrary();
    }, true);

    /* 直达链接可能在浮层挂载前已经打开抽屉。 */
    const openDrawer = body.querySelector("details.drawer[open]");
    if (openDrawer) openLibrary(openDrawer);

    $("uiLibraryClose")?.addEventListener("click", closeLibrary);
    /* 抽屉不拦台面：点到抽屉以外的地方就收起。
       用捕获阶段，先收抽屉再把这次点击交给台面——不 preventDefault，
       所以「点执行实验」既关掉了资料页，也真的执行了。
       顶部三个入口除外：它们自己会重新打开抽屉，先关再开只会闪。 */
    document.addEventListener("click", event => {
      if (shell.hidden) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target || shell.contains(target)) return;
      if (target.closest("#labDirectory, #labSaved, #labOnline, #labMenu")) return;
      closeLibrary();
    }, true);

    /* 「载入到台面 / 只看实验单 / 写观察」这三类动作都以「离开资料页」结束：
       原有的 closeDirectory() 只收起抽屉，抽屉当年在页面底部，收不收起都不挡台面；
       现在资料页是浮层，不跟着关就会盖住台面，下一步点「执行实验」会点空。
       所以这里跟随动作一起收浮层，判据用原代码已有的 data 属性，不猜按钮文字。 */
    body.addEventListener("click", event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      /* [data-exp-load] 是「已保存实验 → 载入」，当年列这条注释时漏了它：
         浮层不关，学生点完载入看到的还是资料页，台面上的结论被挡在后面，
         像是没载入成功。 */
      const leaving = target.closest('[data-example-action], [data-load-rule], [data-exp-load], .example-controls > button');
      if (!leaving) return;
      closeLibrary();
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !shell.hidden) closeLibrary();
    });
  }

  /* 顶栏收敛：主路径只留「实验」，其余进「更多」。
     探索实验原本与实验目录并列，但它是一条独立的产品线，不是每次都要用的入口。 */
  function tidyHeader() {
    const menu = $("labMenu")?.querySelector("div");
    const explore = $("labExplore");
    if (menu && explore && !menu.contains(explore)) {
      explore.classList.add("ui-menu-item");
      menu.prepend(explore);
    }
    if (menu && !$("uiLibraryOpen")) {
      const entry = document.createElement("button");
      entry.type = "button";
      entry.id = "uiLibraryOpen";
      entry.className = "ui-menu-item";
      /* 不再叫「目录」也不再顺手展开目录抽屉：顶栏的实验目录是唯一入口，
         同一个浮层里再放一条「目录」入口，等于让同一件事有两个说法。 */
      entry.textContent = "资料与设置（索引 · 许可）";
      entry.addEventListener("click", () => openLibrary());
      menu.append(entry);
    }
    /* 点完菜单项就收起菜单：菜单是下拉浮层，留着会压住右侧内容；
       原来它只装两个链接，不收也看不出问题，现在装了四个入口，不收就碍事。 */
    $("labMenu")?.addEventListener("click", event => {
      const item = event.target instanceof Element ? event.target.closest(".ui-menu-item") : null;
      if (!item) return;
      setTimeout(() => { const menuEl = $("labMenu"); if (menuEl) menuEl.open = false; }, 0);
    });

    /* 锚点跳转只在窄屏有意义：那里台面与取用架分屏，需要「跳到取用」。
       宽屏三栏同屏，三个锚点没有目的地，由样式隐藏。 */
  }

  /* 中栏：把「本题操作」并进「操作」折叠块——它们回答的是同一个问题：
     这一步该做什么。分成两处，用户要在两个地方各选一次。 */
  function tidyBench() {
    /* 「本题操作」留在原位：它由任务状态控制显隐，搬进折叠块会让
       「这一步该做什么」藏起来，而学习模式下它是必读项。 */
    if ($("taskAction")) document.documentElement.classList.add("ui-task-separate");

    /* 台面工具条里，「画导管 / 放置设置 / 加料位置」是装置层面的设置，
       与「添加容器」不同级。给它们一个共同容器，样式上降一级。 */
    const toolbar = document.querySelector(".stage-toolbar");
    if (toolbar) toolbar.classList.add("ui-stage-toolbar");

    /* 「演示 / 清台」并进执行行：四个按钮回答同一件事——对眼前这台装置做一次动作。
       分成两行会让「清台」看起来像个独立功能，其实它只是把台面恢复原状。 */
    const run = document.querySelector(".run-toolbar");
    const quick = document.querySelector(".bench-quickbar");
    if (run && quick && !run.contains(quick)) run.append(quick);
  }

  /* 台面动词条：实验的核心是「对这个装置做点什么」，而 8 个动作
     （混合/振荡、滴加、加热、点燃、检验、罩上、组装、熄灭）原本全锁在
     一个 37px 高的折叠标题里，标题只写当前选中的那一个。
     
     学生面对一堆器材时最想知道「现在能干嘛」，答案藏起来，台面就只是张图。
     这里把折叠拆开、按钮横排常驻；折叠标题本身藏掉（它只是这行的名字，
     而横排的按钮已经说明了一切）。不搬节点、不加副本，点选逻辑原样不动。 */
  function unfoldVerbs() {
    const panel = $("benchActions");
    if (!panel) return;
    /* 默认展开：学生对着器材最想知道「现在能干嘛」，答案不能是收起的。
       但**不堵死收起**——这行标题仍可点，收起来台面更干净。
       上一版把标题 display:none 并强行 open=true，等于砍掉了「收起」这个动作，
       验收里「点标题应看到动作条开合」的两条断言因此必挂（--explore 实测崩在 1490）。 */
    panel.open = true;
    panel.classList.add("ui-verbs");

    /* 基线在「选中一个动作」之后会把整条收起——那是把动作当一次性命令的旧交互。
       现在动作随时可换（选完滴加还想改加热），所以把这一种情况展开回去；
       点 summary 的收起/展开一个字节都不碰，收起能力仍在。

       两条注意：
       ① 监听挂 document 而不是 #actions——选中动作会重画这一块，
          挂在节点上的监听会随旧节点一起丢掉。
       ② 恢复不能只靠 setTimeout(0)：验收在 tap 之后立刻断言，
          0ms 定时器与那次断言是竞态（实测同一份产物一次过一次不过）。
          改成「点击打时间戳 + toggle 里判」：toggle 是 details 状态变化的
          直接回调，比定时器稳定；定时器只作兜底。 */
    /* 基线在「选中一个动作」之后会把整条收起——那是把动作当一次性命令的旧交互。
       现在动作随时可换（选完滴加还想改加热），所以把这一种情况展开回去；
       用户点 summary 主动收起时一律尊重。

       实现上踩了三次，记下来：
       ① 监听挂 #actions 上会随这块重画一起丢失 → 挂 document。
       ② setTimeout(0) 与基线的收起是竞态（同一份产物一次过一次不过）→ 不能靠定时器。
       ③ 捕获阶段恢复无效：基线在内层监听里、捕获之后才设 false。
       现在用 MutationObserver 盯 open 属性：基线把 open 改成 false 的那一刻，
       微任务里立刻改回 true，断言在下一次往返读到的一定是 true。
       「这点是用户自己收的」用时间窗区分——点过 .act 的 600ms 内算基线的账。 */
    let actAt = 0;
    document.addEventListener("click", event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || !target.closest("#actions .act")) return;
      actAt = performance.now();
    }, true);
    new MutationObserver(() => {
      if (panel.open) return;
      if (performance.now() - actAt > 600) return;
      panel.open = true;
    }).observe(panel, { attributes: true, attributeFilter: ["open"] });

    /* 时间也是动词：反应要时间才会走。原本它自己占一个折叠块，
       与「推进 1/10/60」分开看，像是两件事。 */
    const clock = $("worldOperationPanel");
    if (clock) {
      clock.open = true;
      clock.addEventListener("toggle", () => { if (!clock.open) clock.open = true; });
      clock.classList.add("ui-clock");
    }

    /* 顺序靠搬节点，不靠 flex order：中栏是普通块流，一旦改成 flex 列，
       .zone 会跟着撑高，而 .scene 是写死的 --scene-h，底下就空出一条
       没有网格的边——台面看起来破了个口。搬节点则几何完全不变。 */
    const bench = panel.parentElement;
    const inventory = $("benchInventory");
    const run = document.querySelector(".run-toolbar");
    if (!bench) return;
    bench.insertBefore(panel, inventory || run || null);
    if (clock && run && clock.parentElement === bench) bench.insertBefore(clock, run);
    /* 台面清单是「我摆了什么」的核对项，低频，压到最后一行小字 */
    if (inventory && inventory.parentElement === bench) bench.append(inventory);
  }

  /* 观察记录：原有顺序是「结论 → 标签 → 依据 → 来源 → 必须核对 → 图」，
     即先自证可信、最后才给我看东西。学生的顺序反过来：
     先看见变化（图），再读一句话，最后才关心凭什么。
     这里只调视觉顺序与权重，文字一个字不改——裁决与断言都还读得到原文。 */
  function focusRecord() {
    const root = $("result");
    if (!root) return;
    /* 结果卡是每次执行后整块重渲染的，不能只在 boot 时打一次标记——
       那时里面还是「实验现象和结论会显示在这里」的空态。 */
    const decorate = () => {
      const body = root.querySelector(".result-body");
      if (!body) return;
      /* 只处理真正有结论的内容体：空态也带 <p>，但没有任何 field，
         给它套上 flex 会让那句占位提示被当成结论放大。 */
      if (!body.querySelector(".field, .tags")) return;
      if (!body.classList.contains("ui-record")) body.classList.add("ui-record");
      const head = body.querySelector("h3");
      if (head && !head.classList.contains("ui-record-kicker")) head.classList.add("ui-record-kicker");
    };
    decorate();
    new MutationObserver(decorate).observe(root, { childList: true, subtree: true });
  }

  /* 顶栏补一个「我的实验」：保存按钮在右栏最底，是流程终点；
     但「我存过什么」是随时要回看的东西，得有个常年可见的落点。 */
  function addSavedEntry() {
    const menu = $("labMenu");
    if (!menu || !menu.parentElement || $("uiSavedOpen")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "uiSavedOpen";
    btn.className = "btn ghost ui-saved-entry";
    btn.textContent = "我的实验";
    /* 点它等价于点原来的「已保存实验」链接：先开资料页，再展开那条抽屉。
       抽屉 id 来自原链接的 href（#drawerLibrary），不猜标题文字。
       抽屉里还有一层「个人保存」——它是按需加载的二级折叠（展开才去读库），
       只开第一层会看到「— 条」，像是没存上。 */
    btn.addEventListener("click", () => {
      openLibrary();
      const drawer = $("drawerLibrary");
      if (drawer) drawer.open = true;
      const personal = $("personalLabLibrary");
      if (personal && !personal.open) personal.open = true;
    });
    menu.parentElement.insertBefore(btn, menu);
  }

  /* 取用架：每张卡的第二行原本是「化学式 · 颜色 · 高危」，在 228px 的栏宽里
     必然被截成「CuSO₄·5H₂O ·…」。颜色已经由缩略图和相态标签表达，
     文字再写一遍是重复；这里只留化学式与危险标记，完整描述仍在卡片的 title 里。 */
  function slimCards(root) {
    for (const meta of root.querySelectorAll(".card .meta")) {
      const parts = meta.textContent.split(" · ").map(part => part.trim()).filter(Boolean);
      const keep = parts.filter(part => part === "高危");
      const next = [parts[0] || "", ...keep].filter(Boolean).join(" · ");
      if (meta.textContent !== next) meta.textContent = next;
    }
  }

  function tidyShelf() {
    const list = $("substances");
    if (!list) return;
    slimCards(list);
    /* 卡片墙是每次筛选都整块重渲染的，所以跟着子节点变化重做一遍；
       只改文本，不拦渲染、不改状态。 */
    const observer = new MutationObserver(() => slimCards(list));
    observer.observe(list, { childList: true });
  }

  /* 去废话：视口里只留「会随实验状态变」的字，撤掉「教你怎么用」的字。

     判据不是我觉得啰嗦，而是**这段话在实验过程中会不会变**：
       会变（状态、动作名、结果、当前容器）→ 留，那是信息；
       不变（教程、免责、入口说明、把按钮再说一遍）→ 撤，那是噪音。

     撤不等于删：节点都还在原位，验收按 id 取的文本仍读得到
     （verify 的 text() 是 `innerText || textContent`，藏起来也读得到内容）。
     真正需要消失的那几样单独加了 .ui-gone，也只作用于呈现。 */
  function dechatter() {
    /* ① 台面拖拽提示：它描述的是「还没开始」那一刻，改成台面内浮层，
          一旦台面上有容器就淡出——不该在台面上常占一行。 */
    const hint = $("sceneHint");
    const holders = $("holders");
    if (hint) {
      hint.classList.add("ui-stage-hint");
      if (holders) {
        const sync = () => {
          const filled = Boolean(holders.querySelector(".holder"));
          hint.classList.toggle("ui-hint-off", filled);
        };
        sync();
        new MutationObserver(sync).observe(holders, { childList: true, subtree: true });
      }
    }

    /* ② 执行按钮旁的「取用试剂，选择操作后执行。」：
          按钮自己就写着「执行实验」，这句只是把它再说一遍。
          但同一节点还承担运行状态（「已执行 · 规则结论」），所以按内容判，
          只藏空态那一句。 */
    const runState = $("runState");
    if (runState) {
      const sync = () => {
        const text = runState.textContent.trim();
        runState.classList.toggle("ui-idle", !text || /^取用试剂/.test(text));
      };
      sync();
      new MutationObserver(sync).observe(runState, { childList: true, characterData: true, subtree: true });
    }

    /* ③ 「未放置专用工具」是状态播报，不是操作；装了工具时这个位置会显示工具名，
          那是有用的。所以按内容判，不能一律藏。 */
    const tools = $("worldTools");
    if (tools) {
      const sync = () => {
        const text = tools.textContent.trim();
        tools.classList.toggle("ui-idle", !text || /^未/.test(text));
      };
      sync();
      new MutationObserver(sync).observe(tools, { childList: true, characterData: true, subtree: true });
    }

    /* ③b 同一条时间栏里的「选择器材搭台。」：空台面的操作指引，
           一旦有装置就该让位给真正的播报（「已在通气」「复燃」）。 */
    const status = $("worldStatus");
    if (status) {
      const sync = () => {
        const text = status.textContent.trim();
        status.classList.toggle("ui-idle", !text || /^选择器材/.test(text));
      };
      sync();
      new MutationObserver(sync).observe(status, { childList: true, characterData: true, subtree: true });
    }

    /* ④ 台面清单：核对用、低频，折叠着也仍占一行 24px。撤走，
          要看时从「更多」进（节点还在，只是不在视口里占位）。 */
    $("benchInventory")?.classList.add("ui-gone");

    /* ⑤ 左栏底部的检索窗口 / 补全物质 / 放置帮助：三样低频「资料型」入口，
          收进一个 ⋯，左栏底部回到「一列试剂 + 一个 ⋯」。

          **不搬 #worldShelfPanel（定量取用）**：那个面板里的 #worldQuantity
          是引导流程要聚焦的目标（--controls 实测：搬进关闭的 details 后
          焦点推不过去，引导卡在「取用烧杯」）。它本来就是个折叠标题，
          只占一行，留着不碍事。 */
    const shelf = $("labShelf");
    const footer = shelf?.querySelector(".shelf-footer");
    if (shelf && footer && !$("uiShelfMore")) {
      const more = document.createElement("details");
      more.id = "uiShelfMore";
      more.className = "ui-shelf-more";
      const summary = document.createElement("summary");
      summary.textContent = "⋯ 检索 / 补全物质 / 放置帮助";
      summary.title = "检索窗口 · 在线补全物质 · 怎么放置物质";
      more.append(summary);
      footer.before(more);
      more.append(footer);
    }

    /* ⑥ 右栏三个低频块（我卡住了 / 实验历史 / 结果来源说明）收进底部一个折叠。
          「实验记录」不动：那是学生真要写观察的地方，不是资料。
          求助入口收在「帮助」二字之下，卡住的人仍然找得到。 */
    const record = $("labRecord");
    if (record && !$("uiRecordMore")) {
      const targets = [$("worldHelp"), $("labHistory"), record.querySelector(".result-help")].filter(Boolean);
      if (targets.length) {
        const folder = document.createElement("details");
        folder.id = "uiRecordMore";
        folder.className = "ui-more-folder";
        const summary = document.createElement("summary");
        summary.textContent = "⋯ 帮助 · 历史 · 结果来源";
        folder.append(summary);
        /* 放最底部，不能插在 #worldHelp 原位——那会把「实验记录」挤到最后，
           记录区是主路径的最后一步，必须在结果卡下面。 */
        record.append(folder);
        for (const node of targets) folder.append(node);
      }
    }
  }

  /* 动作的前置条件：缺件时先说明，别让人点了才发现没反应。

     只写化学上铁定的两条——加热、点燃都要热源。其余（滴加 / 检验 /
     罩上 / 组装）语义太宽，硬加条件会挡住正常操作，宁可不加。

     不真的 disabled：禁用会让「想试试」这件事变成死路，也会挡住
     验收里按 data-act 点按钮的路径；改成「标出来 + 点下去拦住并说明」，
     学生得到的是一句为什么，而不是一次无反应的点击。 */
  function guardVerbs() {
    const actions = $("actions");
    const panel = $("benchActions");
    if (!actions) return;

    const tip = document.createElement("p");
    tip.id = "uiVerbTip";
    tip.className = "ui-verb-tip";
    tip.hidden = true;
    (panel || actions).append(tip);

    const NEED = { heat: "加热", ignite: "点燃" };
    const hasHeatSource = () => Boolean(document.querySelector('#sceneWorld .tool[data-tool^="alcohol_lamp"].show'));

    const sync = () => {
      const ready = hasHeatSource();
      for (const btn of actions.querySelectorAll(".act")) {
        if (!(btn instanceof HTMLElement) || !NEED[btn.dataset.act]) continue;
        btn.classList.toggle("ui-need", !ready);
        btn.title = ready ? "" : NEED[btn.dataset.act] + "需要先在台面放一盏酒精灯";
      }
    };
    sync();

    actions.addEventListener("click", event => {
      const btn = event.target instanceof Element ? event.target.closest(".act") : null;
      if (!btn || !btn.classList.contains("ui-need")) return;
      event.preventDefault();
      event.stopPropagation();
      /* 以前只弹一个 2.8 秒的小提示，状态行与结果卡都不动：学生看到的是
         「点了没反应」。可见反馈拆到 ui-verb-guard.js，这里只负责喊它。 */
      const verb = NEED[btn.dataset.act] || btn.textContent.trim();
      tip.textContent = "这一步要热源：先在左栏「器材」里点「酒精灯」，它会上台面。";
      tip.hidden = false;
      clearTimeout(tip.__hide);
      tip.__hide = setTimeout(() => { tip.hidden = true; }, 5200);
      if (window.chemBlockedVerb) window.chemBlockedVerb(verb);
    }, true);

    /* 台面一改（放上/拿走酒精灯），按钮状态立刻跟上 */
    const world = $("sceneWorld");
    if (world) {
      new MutationObserver(sync).observe(world, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    }
  }

  /* 常用装置：一次把「这套东西」摆上台面。

     只负责摆件，不自动插接——导管的插接是按像素算的（横管要正好落进瓶口），
     自动连一旦偏一点就会连错，而学生自己拉一次只需要两秒。
     容器已经有就不再添：重复点会变成两支试管，反而更麻烦。 */
  function quickRigs() {
    const anchor = $("btnAddHolder");
    const toolbar = anchor?.parentElement;
    if (!toolbar || $("uiRigs")) return;

    /* 集气瓶、水槽不是「器材」而是「容器类型」（在 #holderType 里），
       不能用器材卡点出来——这是实测踩到的：它俩的卡片点了没反应。 */
    const RIGS = [
      { name: "加热装置", hint: "试管 + 酒精灯 + 铁架台", vessels: ["test_tube"], tools: ["alcohol_lamp", "iron_stand"] },
      { name: "导气收集", hint: "试管 + 集气瓶 + 单孔塞与导管", vessels: ["test_tube", "gas_jar"], tools: ["stopper_tube"] },
      { name: "过滤", hint: "烧杯 + 漏斗 + 玻璃棒", vessels: ["beaker"], tools: ["glass_rod", "funnel"], toolsFirst: true }
    ];

    const box = document.createElement("details");
    box.id = "uiRigs";
    box.className = "ui-rigs";
    const summary = document.createElement("summary");
    summary.textContent = "常用装置";
    summary.title = "一次摆好一套：加热 / 导气收集 / 过滤";
    box.append(summary);

    const menu = document.createElement("div");
    menu.className = "ui-rigs-menu";
    for (const rig of RIGS) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "ui-rig";
      item.innerHTML = '<b>' + rig.name + '</b><span>' + rig.hint + '</span>';
      item.addEventListener("click", () => {
        box.open = false;
        /* 逐个摆，中间留一帧：连点在同一个 tick 里会互相覆盖，
           实测「导气收集」只上了导管，水槽与集气瓶被吞掉。 */
        const sleep = ms => new Promise(done => setTimeout(done, ms));

        /* 容器按「差多少补多少」：台面已有试管就不再加第二支。
           判据必须是「这种容器有几只」，不是「台面上一共有几只」——
           真机实测（阶段 91）：台面上先有了试管，点「过滤」，烧杯一只都不补，
           摆出来的是一台没有烧杯的过滤装置。原来那句
           `holders.length >= vessels.indexOf(type)+1` 拿总数当计数，就错在这里。 */
        const placeVessels = async () => {
          const need = {};
          for (const type of rig.vessels || []) {
            need[type] = (need[type] || 0) + 1;
            const have = [...document.querySelectorAll("#holders .holder")].filter(h => h.dataset.inst === type).length;
            if (have >= need[type]) continue;
            const select = $("holderType");
            if (select && select.value !== type) {
              select.value = type;
              select.dispatchEvent(new Event("change", { bubbles: true }));
            }
            $("btnAddHolder")?.click();
            await sleep(260);
          }
        };

        const placeTools = async () => {
          for (const id of rig.tools) {
            /* 漏斗现在也是容器（阶段 58）：点器材卡只会把它切成「主容器」，
               过滤那套装置就会变成「漏斗顶在烧杯上」。这里按容器摆位放一只。 */
            const S = window.__SCENE__;
            if (S && S.HOLDABLE && S.HOLDABLE[id]) {
              /* 已经有一只同款就不再放第二只：连点两次「过滤」不该叠出两只漏斗。 */
              const already = [...document.querySelectorAll("#holders .holder")].some(h => h.dataset.inst === id);
              if (already) continue;
              /* 不写死槽位：交给空槽位分配，它会跳过已被占的位置、也会避开已经摆着的
                 器材图（玻璃棒斜在右侧 88%，容器摆到那儿名字和「×」就被压在棒子下面）。 */
              S.addHolder(id);
              await sleep(260);
              continue;
            }
            const card = document.querySelector('#labInstruments [data-inst="' + id + '"]');
            /* 器材卡是开关（aria-pressed）：已经在台上就不要再点一次，
               否则连点「过滤」第二次会把玻璃棒收走。 */
            if (card && card.getAttribute("aria-pressed") !== "true") card.click();
            await sleep(180);
          }
        };

        (async () => {
          /* 过滤装置先摆工具、后摆容器：玻璃棒是斜放的固定件，只有它先上台，
             容器分槽时才躲得开它。加热 / 导气收集不能换序——那两套里灯要落在
             受热容器正下方，容器先定位置，灯才跟着走。 */
          if (rig.toolsFirst) { await placeTools(); await placeVessels(); }
          else { await placeVessels(); await placeTools(); }
        })();
      });
      menu.append(item);
    }
    box.append(menu);
    anchor.after(box);
  }

  /* 离线兜底说明：一段 130 字、占 209px 的话，解释「为什么没有结果」。
     它确实有用，但只在人想知道「凭什么」的时候有用——先给结论，
     想看理由再展开。原话一个字不删，只是移进折叠里。 */
  function trimOfflineNote() {
    const root = $("result");
    if (!root) return;
    const trim = () => {
      const body = root.querySelector(".result-body");
      if (!body) return;
      /* 只处理 result-body 的直接子段，且一张结果卡只折一次：
         折叠里那句原话本身也是长 p，若被再折一次就会无限套娃（曾把渲染线程卡死）。 */
      if (body.querySelector(".ui-why")) return;
      for (const para of body.querySelectorAll("p")) {
        if (para.parentElement !== body) continue;
        if (para.dataset.uiTrimmed) continue;
        const text = para.textContent.trim();
        if (text.length < 60 || !/离线模式/.test(text)) continue;
        para.dataset.uiTrimmed = "1";

        const why = document.createElement("details");
        why.className = "ui-why";
        const summary = document.createElement("summary");
        summary.textContent = "为什么没有结果";
        const full = document.createElement("p");
        full.dataset.uiTrimmed = "1";
        full.textContent = text;
        why.append(summary, full);

        para.textContent = "离线模式：这条组合没有本地结果。";
        para.after(why);
      }
    };
    trim();
    new MutationObserver(trim).observe(root, { childList: true, subtree: true });
  }

  function boot() {
    document.documentElement.classList.add("ui-shell");
    tidyHeader();
    mountLibrary();
    tidyBench();
    unfoldVerbs();
    guardVerbs();
    quickRigs();
    focusRecord();
    trimOfflineNote();
    addSavedEntry();
    dechatter();
    tidyShelf();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
