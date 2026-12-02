/* ---------- 台面自适应：一个系数管住「容器太小」 ----------------------------
   规则场景常常只摆一只容器。台面 842×360 里，烧杯本体只有五十来像素，
   记录写着「向干冷烧杯内壁哈气」，画面里却是个小玻璃点。
   只把 SKIN_DEF 的皮肤尺寸调大解决不了：容器下方还有名字、试剂 chips、
   「＋同款 / ×」一整块固定高度，再放大就顶出台面。

   所以放大改成整体缩放：容器、标签、按钮、命中区乘同一个系数，
   尺寸关系和可点性一起变，不会出现「看着是杯子、点不到杯子」。
   系数上限由台面上沿剩下的高度反算，不是拍脑袋定一个数；
   拖到靠上的容器宁可少放大一点，也不能被推出画外。

   这里只写一个 CSS 变量 --bench-zoom，不搬动任何布局坐标：
   拖拽与落点换算仍按世界层百分比走，缩放前后都对得上。
--------------------------------------------------------------------------- */
(() => {
  const scene = document.getElementById("scene");
  const holders = document.getElementById("holders");
  const world = document.getElementById("sceneWorld") || scene;
  if (!scene || !holders) return;

  /* 容器越少，单只可以越大。5 只以后不再一刀切回 1——台面 842 宽，
     按槽位排开时 5~6 只仍有余量。改为给一档小系数，再由下面两道实测
     （出界、互相重叠）逐档压回去：能放大就放大，撞上就退，不靠数量猜。
     单只 1.6 是实测上限：玻璃器皿是竖长条，再大就只剩一个杯口占满台面高度，
     横向仍然空，看着更奇怪。 */
  const BY_COUNT = [1.6, 1.28, 1.14, 1.08, 1.04, 1.02];
  const BARE = 1.3;      /* 没有附加容器、只有主容器那一路 */
  const EDGE = 4;        /* 台面四周留白，单位 px */
  const MAX = 1.6;
  const STEP = 0.02;     /* 重叠时每次退多少 */

  const list = () => [...holders.querySelectorAll(".holder")];
  const current = () => Number(getComputedStyle(scene).getPropertyValue("--bench-zoom")) || 1;

  /* 整张纸可拖之后，平移会改变容器在屏幕上的位置。若直接拿当前矩形量「还剩多少
     空间放大」，拖一下纸容器就跟着变大变小——尺寸只该由「摆在哪、摆了几只、
     窗口多大」决定，与相机无关。所以一律换算回默认视角（pan=panCenter）再量。 */
  const cameraShift = () => {
    const ps = window.__SCENE__ && window.__SCENE__.panState ? window.__SCENE__.panState() : null;
    return ps ? { x: ps.x - ps.centerX, y: ps.y - ps.centerY } : { x: 0, y: 0 };
  };

  /* 缩放绕「盒底中心」：底边与横向中心不动，宽高各乘系数。
     把实测矩形还原成未缩放的布局盒，才能判断「放大以后会不会撞、会不会出界」。 */
  function layoutBoxes(now, shift) {
    const sb = scene.getBoundingClientRect();
    const sx = shift ? shift.x : 0, sy = shift ? shift.y : 0;
    return list().map(el => {
      const b = el.getBoundingClientRect();
      return {
        cx: b.left + b.width / 2 - sb.left - sx,
        bottom: b.bottom - sb.top - sy,
        w: b.width / now,
        h: b.height / now
      };
    });
  }
  /* 两只容器的标签块是否叠在一起。留 2px 缝，贴着不算撞。 */
  function hits(a, b, zoom) {
    const dx = Math.abs(a.cx - b.cx);
    if (dx >= (a.w + b.w) * zoom / 2 + 2) return false;
    const aTop = a.bottom - a.h * zoom, bTop = b.bottom - b.h * zoom;
    return aTop < b.bottom - 2 && bTop < a.bottom - 2;
  }
  function anyHit(boxes, zoom) {
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (hits(boxes[i], boxes[j], zoom)) return true;
      }
    }
    return false;
  }

  /* 缩放绕盒底，改系数救不了「本来就把容器放太靠下」的那种：
     底边越过台面下沿时，把容器往上顶一点——改的是位置，不是尺寸。
     390 宽下 filter 的烧杯就这么掉出去 7px（名字被台面裁掉一截）。

     整张纸可拖之后，「越没有越界」得按默认视角算，不能按当前相机算：
     拿当前矩形直接比取景框下沿，把纸往上拖时容器会撞线、被顶回原位，
     于是纸动了容器不动——拖了半天看不出效果。换算回默认视角再比，
     这个顶多少只取决于「容器摆得多低」，与拖到哪无关。 */
  function tuck() {
    const sb = scene.getBoundingClientRect();
    const shift = cameraShift();
    const hh = holders.getBoundingClientRect().height || sb.height;
    if (!hh) return;
    for (const el of list()) {
      const over = (el.getBoundingClientRect().bottom - shift.y) - (sb.bottom - EDGE);
      if (over <= 0.5) continue;
      const cur = parseFloat(el.style.top) || 0;
      el.style.top = (cur - over / hh * 100).toFixed(4) + "%";
    }
  }

  function fit() {
    /* 正在拖的那只不参与计算也不改系数：松手（pointerup）后再对齐，
       否则拖到半程系数突然变，指针和容器会脱手。 */
    if (holders.querySelector(".holder.dragging")) return;
    tuck();
    const count = list().length;
    let zoom = count ? BY_COUNT[Math.min(count, BY_COUNT.length) - 1] : BARE;
    const sceneBox = scene.getBoundingClientRect();
    if (!sceneBox.height) return;
    /* 窄屏上两只容器并排时，名字和「＋同款」会先撞在一起，容器还没顶到边。
       这种情况先让尺寸回到原档，宁可小一点，也不要两排标签叠成一片。 */
    if (sceneBox.width < 480 && count > 1) zoom = Math.min(zoom, 1.05);

    /* 缩放绕「盒底」进行，所以每只容器的底边位置与系数无关：
       视觉顶边 = 底边 - 布局高度 × 系数，要求它不越过台面上沿。
       底边同样按默认视角量，避免平移把容器「放大」。 */
    const now = current();
    const shift = cameraShift();
    for (const el of list()) {
      const box = el.getBoundingClientRect();
      const height = box.height / now;        /* 还原成未缩放的布局高度 */
      if (!height) continue;
      zoom = Math.min(zoom, (box.bottom - sceneBox.top - EDGE - shift.y) / height);
    }
    /* 靠边的容器放大后会顶出台面左右沿：按「离最近边还能长多少」反算。 */
    const boxes = count ? layoutBoxes(now, shift) : [];
    for (const b of boxes) {
      const room = Math.min(b.cx - EDGE, sceneBox.width - b.cx - EDGE);
      if (b.w > 0 && room > 0) zoom = Math.min(zoom, room * 2 / b.w);
    }
    /* 按数量给的系数只是起点：标签块真撞上了就一档一档退回来，
       退到 1 为止（再小就比不放大还难看，宁可让它们按原槽位挨着）。 */
    while (zoom > 1 && anyHit(boxes, zoom)) zoom = Math.round((zoom - STEP) * 100) / 100;
    zoom = Math.max(1, Math.min(MAX, Math.round(zoom * 100) / 100));
    if (scene.style.getPropertyValue("--bench-zoom") === String(zoom)) return;
    scene.style.setProperty("--bench-zoom", String(zoom));
    /* 缩放改的是 #scene 上的变量，世界层属性没动——靠监听 #sceneWorld 重画的
       东西（导管 SVG、水槽、器材连线）收不到通知，会停在缩放前的坐标上。
       这里显式催一次：resize 让 bench-scene 重算导管与水槽，pointermove 让
       器材画布重画一遍。两者都是幂等的纯测量，不写状态。 */
    window.dispatchEvent(new Event("resize"));
    scene.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
  }

  /* 台面每重绘一次容器就重算一次。只盯 childList：拖动时改的是
     style.left/top（属性），盯属性会和拖动自己打架。
     收 60ms 的窗口：载入实验时容器是分批插进来的，逐帧算会先按「1 只」
     放大到 1.6、再掉回「2 只」的 1.28，画面上闪一下。 */
  let timer = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(fit, 60);
  };
  new MutationObserver(schedule).observe(holders, { childList: true });
  new ResizeObserver(schedule).observe(scene);
  scene.addEventListener("pointerup", schedule, true);
  scene.addEventListener("pointercancel", schedule, true);
  window.addEventListener("resize", schedule);
  window.chemBenchFit = fit;
  fit();
})();
