function createDemoTimeline({onReset, saveScene, restoreScene}) {
  const $ = id => document.getElementById(id);
  const btn = $("btnDemo");
  const label = $("runState");
  let session, timer;

  /* 台面面板（含「连续运行」按钮）是后插进 body 的，这个工厂执行时它还没解析完，
     所以不能在这里缓存元素，用的时候现取。 */
  const playBtn = () => $("worldPlay");

  /* 演示不是第二个页面，只是同一台面的慢放。

     原来这里有一条独立的演示条：自己的进度条、自己的说明、上一步/下一步/
     连续播放/停止演示四个按钮，还有一条「演示时钟」。它跟台面是两套东西——
     台面有台面的控件，演示有演示的控件，学生要先学会两套。

     现在演示只借台面已有的三样东西：
       · 「慢放执行」这个开关（原「演示过程」）——进去、停下；
       · 计时面板里的时间按钮——慢放中它改叫「下一帧」，暂停时按一下走一帧；
       · 计时面板里的「连续运行」——播放 / 暂停（慢放中它就是这个意思）。
     步骤说明和进度写回台面原有的状态行 #runState。

     进度条也加回来了，但它跟时钟是两回事：
       · 时钟是模拟时间，只有往前走的份——时间不倒流，所以「推进 10/60」
         在慢放里收起来，别让人以为能靠时钟回退；
       · 帧是场景重放，可以回。回退用「上一帧」和点帧条上的格子，
         回溯时从头重放前缀（show(index, rewind=true)），不是把时间倒拨。 */

  function setDemoMode(active) {
    const root = document.documentElement;
    if (active) root.dataset.demoActive = "true";
    else delete root.dataset.demoActive;
  }

  function writeStatus() {
    if (!session) return;
    const {stages} = session;
    label.textContent = "慢放 " + (session.index + 1) + "/" + stages.length
      + " · " + stages[session.index].cap;
    writeFrames();
    /* 「上一帧」能不能按，看的是当前在第几帧。pause() 先于 show() 跑，
       在 pause 里刷新会拿到旧的 index，所以这里再刷一次。 */
    writeControls();
  }

  /* 分帧进度条：格数跟着帧数走，回退时也往回退。
     帧数不是固定的（规则演示 4 帧、过程模型可能更多），所以按需重建；
     重建条件用长度比较，同一场慢放里只建一次。
     每格是一个按钮：点第 3 格就回到第 3 帧，回退不用去拨时钟。 */
  function writeFrames() {
    const bar = $("demoFrames");
    if (!bar) return;
    if (!session) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    const {stages, index} = session;
    if (bar.children.length !== stages.length) {
      bar.replaceChildren(...stages.map((_, i) => {
        const frame = document.createElement("button");
        frame.type = "button";
        frame.dataset.frame = String(i + 1);
        frame.title = "第 " + (i + 1) + " 步";
        frame.setAttribute("aria-label", "回到第 " + (i + 1) + " 步");
        return frame;
      }));
    }
    [...bar.children].forEach((frame, i) => {
      frame.classList.toggle("on", i <= index);
      frame.classList.toggle("current", i === index);
      if (i === index) frame.setAttribute("aria-current", "step");
      else frame.removeAttribute("aria-current");
    });
    bar.hidden = false;
  }

  /* 慢放是台面上唯一还会出现「下一帧 / 上一帧 / 暂停」的地方：这三个按钮
     平时整条藏着（world.css 按 data-demo-active 切换），进慢放才露出来，
     退出就重新收起。所以这里只按 session 定显隐，不再有「退出后交还给
     时钟」这一支——时钟那套已经跟着「时间推进」一起下线了。 */
  function writeControls() {
    const live = Boolean(session);
    const next = document.querySelector('#worldOperationPanel [data-time="1"]');
    if (next) next.textContent = "下一帧";
    const back = $("worldBack");
    if (!back) return;
    back.hidden = !live;
    back.disabled = live && session.index === 0;
  }

  function writeButton() {
    btn.textContent = session ? "停止慢放" : "慢放执行";
    writeControls();
    const play = playBtn();
    if (!play) return;
    play.textContent = session ? (timer ? "暂停慢放" : "继续慢放") : "暂停";
    play.setAttribute("aria-pressed", session && timer ? "true" : "false");
  }

  function pause() {
    clearTimeout(timer);
    timer = undefined;
    writeButton();
  }

  function stop() {
    pause();
    const ended = session;
    const returnFocus = Boolean(ended) && (btn === document.activeElement || playBtn() === document.activeElement);
    session = undefined;
    setDemoMode(false);
    writeButton();
    writeFrames();
    if (ended) label.textContent = "已退出慢放，台面已还原";
    onReset();
    /* 慢放会把现象标记写到台面上（烧黑、油层消失、排水集气），
       退出时原样还原：只看了一眼的慢放不该改掉真实台面的状态。
       外面包 try/catch：还原失败不能把 onStop 一起打断，否则
       data-demo-active 会留在页面上，后续操作全按慢放态处理。 */
    if (ended && restoreScene) {
      try { restoreScene(ended.scene); }
      catch (error) { console.warn("慢放收尾还原布景失败", error); }
    }
    ended?.onStop?.();
    if (returnFocus && ended?.trigger?.isConnected) ended.trigger.focus({preventScroll:true});
  }

  function show(index, rewind = false) {
    const {stages} = session;
    session.index = index;
    try {
      const frames = rewind ? stages.slice(0, index + 1) : [stages[index]];
      frames.forEach(frame => frame.act());
    } catch (error) {
      stop();
      const message = "慢放停在此步。" + error.message;
      label.textContent = message;
      const feedback = $("demoFailure");
      if (feedback) { feedback.textContent = message; feedback.hidden = false; }
      return false;
    }
    writeStatus();
    return true;
  }

  /* 一步：慢放里的「下一帧 / 上一帧」。负数回退时从头重放前缀，
     不碰模拟时间——时间是物理量，帧才是可以回看的画面。 */
  function step(direction) {
    if (!session) return false;
    pause();
    const target = session.index + direction;
    if (target < 0 || target >= session.stages.length) return false;
    return show(target, direction < 0 && session.replayPrefix);
  }

  /* 点帧条上的第 N 格 = 直接回到第 N 帧，同样用重放前缀实现。
     往回和往前都允许：这跟拖动进度条是一回事，不是「把时间倒拨」。 */
  function jump(index) {
    if (!session) return false;
    if (index < 0 || index >= session.stages.length || index === session.index) return false;
    pause();
    return show(index, session.replayPrefix);
  }

  function schedule() {
    timer = setTimeout(() => {
      if (session.index + 1 === session.stages.length) {
        pause();
        label.textContent = session.finishMessage;
        return;
      }
      if (show(session.index + 1)) schedule();
    }, session.stages[session.index].d);
    writeButton();
  }

  function toggle() {
    if (timer) { pause(); return; }
    if (session.index === session.stages.length - 1 && !show(0, true)) return;
    schedule();
  }

  function start(stages, finishMessage, onStop, {auto = true, replayPrefix = true} = {}) {
    stop();
    if ($("demoFailure")) $("demoFailure").hidden = true;
    session = {stages, finishMessage, onStop, replayPrefix, index:0,
      scene: saveScene ? saveScene() : null, trigger: document.activeElement};
    setDemoMode(true);
    /* 慢放的播放键在「计时与实验操作」里，折叠着就等于没有。
       进慢放时展开它——这是「用台面自己的控件」必须付的一步。 */
    const panel = $("worldOperationPanel");
    if (panel) panel.open = true;
    if (show(0)) {
      writeButton();
      if (auto) schedule();
      /* 焦点交给「连续运行」——它就是慢放的播放键。以前这里给的是独立的
         「下一步」按钮，现在那套按钮不存在了。 */
      playBtn()?.focus({preventScroll:true});
    }
    /* 慢放的控件就在台面上，把按钮滚进视野即可，不用再滚台面顶端
       （那样会把「本题」标题面板截掉半行，见 §55.3）。 */
    btn.scrollIntoView({block:"nearest", behavior:"instant"});
  }

  /* 台面的时间控件在慢放中就是播放器。
     用捕获阶段拦：台面自己的「推进 N」「连续运行」监听在冒泡阶段，
     这里 stopPropagation 之后它们根本收不到，模拟时间也不会被真的推进。 */
  document.addEventListener("click", event => {
    if (!session) return;
    const clock = event.target.closest?.("[data-time]");
    if (clock) {
      event.preventDefault();
      event.stopPropagation();
      step(1);
      return;
    }
    if (event.target.closest?.("#worldPlay")) {
      event.preventDefault();
      event.stopPropagation();
      toggle();
      return;
    }
    if (event.target.closest?.("#worldBack")) {
      event.preventDefault();
      event.stopPropagation();
      step(-1);
      return;
    }
    const frame = event.target.closest?.("#demoFrames [data-frame]");
    if (frame) {
      event.preventDefault();
      event.stopPropagation();
      jump(Number(frame.dataset.frame) - 1);
    }
  }, true);

  /* 键盘左右键在慢放里也是「上一步 / 下一步」。以前这组键绑在独立演示条上，
     条没了能力不能没——键盘用户仍然要能一帧一帧看。 */
  document.addEventListener("keydown", event => {
    if (!session) return;
    const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!direction) return;
    event.preventDefault();
    step(direction);
  }, true);

  writeButton();
  return {stop, start, step, isActive: () => Boolean(session)};
}
