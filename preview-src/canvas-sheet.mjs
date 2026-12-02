/* 画布尺寸与台面锚点（build 期补丁）=============================================
   这一组只管三件事，与「摆位坐标口径」分开，免得 view-coords.mjs 越写越厚（R5 600 行上限）：

     1. 画布尺寸：宽高比固定 16:9，高度由宽度推出（见 §96）；
     2. 台面锚点：台面线 BENCH_Y 钉在**画布**上，拖动画布时灯/容器列/热浪/木条跟着纸走（见 §97）；
     3. 取景框尺寸变化时的平移跟随（摆到第 4 只 .scene 会从 360 长到 405）。

   依赖：BENCH_Y / WORLD_W / WORLD_H 由 view-coords.mjs 的常量块注入到同一个闭包里，
   所以本模块必须在 applyViewCoords 之后执行。
   ============================================================================ */

export function applyCanvasSheet(html) {
  let out = html;
  const variants = text => {
    const lf = text.replace(/\r\n/g, "\n");
    return [lf.replace(/\n/g, "\r\n"), lf];
  };
  const pick = anchor => {
    for (const target of variants(anchor)) {
      const at = out.indexOf(target);
      if (at !== -1) return { target, at };
    }
    return null;
  };
  const style = hit => (hit.target.includes("\r\n") ? "\r\n" : "\n");
  const once = (anchor, replacement, note) => {
    const hit = pick(anchor);
    if (!hit) throw new Error("画布补丁缺少锚点" + (note ? "（" + note + "）" : "") + "：" + anchor.slice(0, 60));
    if (out.indexOf(hit.target, hit.at + hit.target.length) !== -1) throw new Error("画布补丁锚点不唯一" + (note ? "（" + note + "）" : "") + "：" + anchor.slice(0, 60));
    const body = replacement.replace(/\r?\n/g, style(hit));
    out = out.slice(0, hit.at) + body + out.slice(hit.at + hit.target.length);
  };

  /* ---- 1.5 画布宽高比：16:9 ---------------------------------------------
     世界层尺寸原先由两个独立倍数决定（宽 ×2.2、高 ×1.5），画布比例于是等于
     「取景框比例 × 2.2/1.5」——取景框本身随屏幕变（手机 1.52、1440 桌面 2.34、
     1920 桌面 2.84），画布就跟着变成 2.22 / 3.43 / 4.16 三种形状。
     改成固定 16:9 之后，高度由宽度推出，两个倍数是同一个分母。
     注意 WORLD_H 的分母也是**取景框宽**，不是取景框高。 */
  /* 「居中」的含义改一下：不是画布几何中心，而是「台面线落在取景框底边往上 42px」。
     画布 16:9 比取景框高得多（手机上 465 对 248、桌面上 1042 对 360），几何居中会把
     台面推到框外；按台面线算，手机和电脑看到的是同一幅构图，静止时与改前逐像素一致。
     复位按钮、读档兜底、panState 的 centerX/centerY 都走这个函数，改一处就够。 */
  once(`    function panCenter(){ const s=viewSize(), w=worldSize(); return {x:(s.w-w.w)/2,y:(s.h-w.h)/2}; }`,
    `    function panCenter(){
      const s=viewSize(), w=worldSize();
      /* y：让画布上 BENCH_Y 那条线落到取景框底边往上 42px。
         42 这个数已经在 .vessel-col 的 calc(--pad-b + 42px) 里，这里只管把台面线
         对齐到取景框底边：画布比取景框高的那部分整块沉到框下方。 */
      return {x:(s.w-w.w)/2, y:s.h-w.h*BENCH_Y};
    }`,
    "居中口径");

  once(`    function worldSize(){ const v=viewSize(); return {w:v.w*WORLD_W,h:v.h*WORLD_H}; }`,
    `    /* 画布宽高比固定 16:9：宽 = 取景框宽 × WORLD_W，高 = 宽 × 9/16。 */
    function worldSize(){ const v=viewSize(), w=v.w*WORLD_W; return {w, h:w*WORLD_H/WORLD_W}; }`,
    "画布宽高比");

  /* initWorld 写进 CSS 的两个百分比：--world-w 相对取景框**宽**，天然是常数；
     --world-h 相对取景框**高**，而画布高是按宽度算的，所以比例随屏幕变
     （手机 496/248=200%，1440 桌面 1111/360=309%）。这里按实测算一次；
     窗口尺寸变化时 applyPan 会再按当时的尺寸重写一次（见 build.mjs）。 */
  once(`      sc.style.setProperty("--world-w",(WORLD_W*100)+"%");
      sc.style.setProperty("--world-h",(WORLD_H*100)+"%");
      sc.style.setProperty("--world-pad-k",String((WORLD_H-1)/2));`,
    `      const vs=viewSize();
      sc.style.setProperty("--world-w",(WORLD_W*100)+"%");
      sc.style.setProperty("--world-h",(vs.h>0?(WORLD_H*vs.w/vs.h*100):(WORLD_H*100))+"%");
      /* --world-pad-k 自阶段 95 起已无人使用（台面锚点改走 --pad-x/y/b），
         这里按新口径写正确的值，免得将来有人翻出来用到一个错的数。 */
      sc.style.setProperty("--world-pad-k",String((WORLD_H*(vs.w/Math.max(1,vs.h))-1)/2));`,
    "世界层尺寸写入");

  /* ---- 1.55 器材默认位收敛：可视区要按**当前**取景框算，不能按「画布居中」算 ---
     fitToolInScene() 里写的是
       visL = world.left + (world.width - scene.width)/2
       visT = world.top  + (world.height - scene.height)/2
     这是「平移量等于居中」时的可视区，画布改成 16:9、静止位置又改成「台面对齐
     取景框底边」之后就不成立了：它按一个假想的、偏上的区域去收器材，把铁架台
     往上拖了 90px，直接顶出取景框——冒烟实测 5 条红（R03/R04/R05/R26/R28 全部
     「iron_stand 纵向出界 -90px」）。
     取景框就是取景框：sr 本身就是当前看得见的那块，直接用，不必再推。 */
  once(`      const visL=wr.left+(wr.width-sr.width)/2, visT=wr.top+(wr.height-sr.height)/2;
      const visR=visL+sr.width, visB=visT+sr.height;`,
    `      /* 当前看得见的那块就是 sr（平移之后的真实位置），不是「居中时」的推测值 */
      const visL=sr.left, visT=sr.top;
      const visR=sr.right, visB=sr.bottom;`,
    "器材收敛的可视区");

  /* ---- 1.6 取景框变高时，把画布底边的对齐点跟着挪 ------------------------
     台面元素（灯、容器底、热浪）锚在取景框上（--pad-b = worldH - viewH + pan.y），
     容器和器材锚在画布上（画布百分比）。画布比例固定 16:9 之后，画布高只跟取景框
     **宽**走，于是取景框一变高（摆到第 4 只时 .scene 的 min-height 360→405、
     手机 36svh 随地址栏伸缩、旋屏），台面按 --pad-b 往下走，画布纹丝不动，
     东西留在原处——看着就是「容器从台面上浮起来了」。

     实测（1440 桌面一路加到第 9 只）：前 4 只按 360 的取景框换算、后 5 只按 405 的
     换算，两排只隔 109.5px，而一只容器的足迹高 128px——同一列上下压住 18.5px，
     verify-layout 的「摆上的容器不能互相压住」就此报红。

     一开始的写法是「尺寸变了就把每只东西重新锚一次」（把摆位按旧取景框记成取景框
     百分比，再按新画布换回去）。数字上是对的，但位置真被改写了：刷新那一趟布局
     定型时也会走一次，存档里的坐标跟着变，world 历史于是多压一层——verify-load
     --history 实测撤销栈 4 → 5。

     改法更省事：**不动摆位，动平移**。取景框高变了 Δ，就让 pan.y 也挪 Δ。
     画布整体跟着台面下移，画布百分比一个都不用改（底边对齐点不变 ⇒
     --pad-b 不变 ⇒ 灯、容器底、热浪全都不动）。旧存档、刷新、撤销栈都不受影响。 */
  once(`      if(panWorld.w>0&&panWorld.h>0&&(w.w!==panWorld.w||w.h!==panWorld.h)){
        const fx=((panView.w/2)-pan.x)/panWorld.w, fy=((panView.h/2)-pan.y)/panWorld.h;
        pan={x:s.w/2-fx*w.w,y:s.h/2-fy*w.h};
      }`,
    `      if(panWorld.w>0&&panWorld.h>0&&(w.w!==panWorld.w||w.h!==panWorld.h)){
        const fx=((panView.w/2)-pan.x)/panWorld.w, fy=((panView.h/2)-pan.y)/panWorld.h;
        pan={x:s.w/2-fx*w.w,y:s.h/2-fy*w.h};
      }else if(panWorld.w>0&&panWorld.h>0&&panView.h>0&&s.h>0&&Math.abs(panView.h-s.h)>0.5){
        /* 画布没变、取景框变高/变矮：画布跟着挪同样多，台面与东西一起走（见 1.6）。
           变矮时 Δ 为负，同样的式子成立。夹紧交给下面的 clampPan。 */
        pan={x:pan.x,y:pan.y+(s.h-panView.h)};
      }`,
    "取景框变高时对齐画布底边");


  return out;
}
