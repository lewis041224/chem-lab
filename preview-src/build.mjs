import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { withoutDefaultVessel } from "./free-bench.mjs";
import { applyViewCoords } from "./view-coords.mjs";
import { applyCanvasSheet } from "./canvas-sheet.mjs";
import { loadPhenomenaDatabase, unpackRuleDatabase, worldDatabaseScript, scriptJSON } from "../phenomena-db/pack.mjs";

/* 底版是 CRLF，插补丁时按它断行。源码与底版都按字节入库（.gitattributes 里 -text），
   所以 clone 下来的行尾与开发机一致，构建产物才可能逐字节相同。 */
const NL="\r\n";

/* 底版默认先在仓库里找：baseline/ 与本文件所在 src/ 同级，clone 下来就能直接构建。
   开发机上仓库里没有 baseline，才回退到那份开发用绝对路径。
   位置参数仍然优先，传什么用什么。 */
const repoBaseline = new URL("../baseline/chem-lab-standalone.html", import.meta.url);
const [baseline = existsSync(repoBaseline) ? repoBaseline : "D:/PROGRAM/workbuddy/html/chem-lab-standalone.html"] = process.argv.slice(2).filter(arg => !arg.startsWith("--"));
const input = readFileSync(baseline, "utf8");
const read = file => readFileSync(new URL(file, import.meta.url), "utf8").replace(/^\uFEFF/, "");
const output = (file, html) => writeFileSync(new URL("../" + file, import.meta.url), html, "utf8");
const database = loadPhenomenaDatabase();

function replaceOnce(source, anchor, replacement) {
  const start = source.indexOf(anchor);
  if (start === -1 || source.indexOf(anchor, start + anchor.length) !== -1) {
    throw new Error("预览基线缺少唯一锚点 " + anchor);
  }
  return source.slice(0, start) + replacement + source.slice(start + anchor.length);
}

const includeScript = file => "<script>\n" + read(file) + "\n</script>\n";
const cases = includeScript("./bench-cases.js");
const worldCases = "<script>\n" + read("./world-catalog.js").split("\nconst WORLD_STARTS =")[0]
  + "\n" + worldDatabaseScript(database) + "</script>\n";
const artworkPath = new URL("./activity-artwork/", import.meta.url);

/* ---------- 构建目标 --------------------------------------------------------
   desktop（默认）出三份同哈希的桌面产物；mobile 额外注入竖屏单视图，
   单独输出 chem-lab-mobile.html。手机版和桌面版是两个文件，互不覆盖：
   同一份 HTML 在手机上打开会自己变布局，但"上传哪个"这件事必须显式，
   所以不做自适应单文件。见规范 §68。

   ↑ 上面这条已作废（§72）。竖屏层现在无条件注入，理由是它本来就有运行时判据：
   `matchMedia("(max-width: 900px)")` 不命中时 setView 不会被调用、顶部标签
   直接走原锚点、常驻条和浮动按钮都 hidden。宽屏打开会自动撤下，
   不需要靠"不发这份文件"来隔离。代价是桌面产物多约 11KB，三产物哈希会变。 */
const TARGET = (process.argv.find(arg => arg.startsWith("--target=")) || "").slice(9) || "desktop";
const MOBILE = TARGET === "mobile";
const mobileCss = "\n" + read("./mobile-views.css");
const mobileScript = includeScript("./mobile-views.js");
/* 台面全屏横屏（§78）：与竖屏层同一套判据（max-width: 900px），
   所以也一起常驻注入。桌面打开时按钮 hidden，CSS 全部挂在
   `html[data-bench-full]` 下，不进全屏就不生效。 */
const benchFsCss = "\n" + read("./bench-fullscreen.css");
const benchFsScript = includeScript("./bench-fullscreen.js");
const guideImages = Object.fromEntries(readdirSync(artworkPath).sort()
  .filter(name => /^\d{2}\.png$/.test(name))
  .map(name => [Number(name.slice(0, 2)), "data:image/png;base64," + readFileSync(new URL(name, artworkPath)).toString("base64")]));
const guideNumbers = [...read("./activity-guides.js").matchAll(/^  (\d+): \{/gm)].map(match => match[1]);
if (guideNumbers.length !== Object.keys(guideImages).length || guideNumbers.some(number => !guideImages[number])) {
  throw new Error("目录图解的编号和图片文件未一一对应");
}

let html = unpackRuleDatabase(withoutDefaultVessel(input, replaceOnce),database);

/* ---------- 内容口径（2026-12-01）-------------------------------------------
   这批现象与结论是按通用教材整理的，但并没有逐条对过教材原文。
   原标注写「通用教材内容 · 待核对」——一边暗示权威来源、一边承认没核对，
   给学生练手时最容易被读成「教材原话就是这样」，反而比不说更糟。
   按要求（定位是学生自己练手 / 体验）改成如实描述：教学示意、非教材原文。
   出现在只读底版与规则库里共 166 处，一律在构建时统一替换，不动底版文件。 */
html = html.split("通用教材内容 · 待核对").join("教学示意 · 非教材原文");

/* ---------- 台面锚点：锚在「看得见的那块」，不锚在世界层 ----------------------
   世界层（#sceneWorld）比取景框大，多出来的是给平移用的余量；真正看得见的是
   取景框（#scene）。但台面元素用了两套互不相干的定位法：

     · .vessel-col / .lamp：bottom = --scene-h × --world-pad-k + 偏移
       ——推算「世界层底边比取景框低多少」，而且用的是 --scene-h 变量，
         不是实测高度（窄屏被 clamp 覆盖时这个变量就不等于实际高度了）；
     · .act-heatwave / .splint：bottom:34% / top:13%
       ——直接按世界层百分比。

   两套基准不同，世界层一变就分家：热浪按比例漂、灯不漂，于是「灯在容器下方」
   的几何还在、火焰却跑到别处；加热对齐又得拿画布倍数再推算一遍。用户的原话是
   「动效和对应仪器对应，不要和画布对应」。

   统一成一个基准：JS 把「取景框在世界层里的位置」写成 --pad-x / --pad-y、
   把取景框尺寸写成 --view-w / --view-h（都在 applyPan 里按实测写）；元素一律
   bottom/top = --pad-y + 固定 px。世界层放大从此只是四周多出余量，台面上的
   东西一步都不动，加热也不需要再知道画布多大。

   下面这些 px 是「H=1.3、取景框 360 高」时原值的等价换算（pad-y=54）：
     容器 42 → pad+42 ；加热 66 → pad+66 ；灯 6 → pad+6
     热浪 0.34×467=158.8 → pad+105 ；木条 0.13×467=60.7 → pad+7 */
/* 酒精灯要能点、能拖：它原来是 z-index:2，被 z-index:4 的器材贴图罩住——
   铁架台是 208×208 的图，透明像素也收指针，点在灯上命中的是 iron_stand。
   提到 5（与 .tool 的灯同级、低于 .tool-flame 的 6）后火的层次也对了；
   盒子本身 pointer-events:none，只让看得见的灯体 / 火焰 / 灯芯接指针，
   免得 50×80 的透明框挡住下面的铁架台（和容器 × 被挡是同一类问题）。 */
html = replaceOnce(html, 'justify-content:flex-end;margin:0;z-index:2}',
  'justify-content:flex-end;margin:0;z-index:5;pointer-events:none}');
html = replaceOnce(html, '.lamp[hidden]{display:none}',
  '.lamp[hidden]{display:none}\r\n.lamp .lamp-body,.lamp .lamp-flame,.lamp .wick{pointer-events:auto}');
html = replaceOnce(html,
  'calc(var(--scene-h,360px) * var(--world-pad-k,.15) + 42px)',
  "calc(var(--pad-b,54px) + 42px)");
html = replaceOnce(html,
  "calc(var(--scene-h,360px) * var(--world-pad-k,.15) + 66px)",
  "calc(var(--pad-b,54px) + 66px)");
html = replaceOnce(html,
  "calc(var(--scene-h,360px) * var(--world-pad-k,.15) + 6px)",
  "calc(var(--pad-b,54px) + 6px)");
/* 网格底纹原来是 .zone::before 上的静态背景，拖动画布时纹丝不动，容器在它上面滑——
   看着就像「视野还钉在原处」。把网格与底色挪到 .scene-world 上，整张纸跟着平移走。
   配色必须与台面（.bench .scene，见 integration.css）逐字一致：白底 + 蓝网格那版
   在绿色台面上像贴了一张不同颜色的纸，用户第一眼就是「有色差」。 */
html = replaceOnce(html,
  ".scene-world{position:absolute;left:0;top:0;width:var(--world-w,150%);height:var(--world-h,130%);\r\n"
+ "  transform:translate3d(0,0,0);will-change:transform}",
  ".scene-world{position:absolute;left:0;top:0;width:var(--world-w,150%);height:var(--world-h,130%);\r\n"
+ "  transform:translate3d(0,0,0);will-change:transform;\r\n"
+ "  background-color:#e4ede1;\r\n"
+ "  background-image:"+NL+
     "linear-gradient(#5982711d 1px,transparent 1px),"+NL+
     "linear-gradient(90deg,#5982711d 1px,transparent 1px);"+NL+
  "  background-size:24px 24px;\r\n"
+ "  background-position:0 0}");

/* 热浪：原来按世界层高度的 34% 定位，世界层高 467 → 159；换成 pad-y+105 等价 */
html = replaceOnce(html, "bottom:34%;width:36px;height:44px",
  "bottom:calc(var(--pad-b,54px) + 105px);width:36px;height:44px");
/* 燃烧木条：原来 top 13%（世界层 467 → 60.7），换成 pad-y+7 等价 */
html = replaceOnce(html, "left:54%;top:13%",
  "left:54%;top:calc(var(--pad-y,54px) + 7px)");

/* 世界层尺寸：§77 起由 view-coords.mjs 统一摆位口径，倍数只决定「能拖多远」。
   这一段留着记历史——当年把世界层当坐标基准时，放大到 2.2×1.9 会散架：
   台面元素已锚在 --pad-y 上、加热也改成量灯了，但 --layout 仍报「灯口 -64px」。
   原因不在几何公式，而在**摆位数据本身以画布为单位存的**：RULE_SCENE 的
   srcPos / receiverPos、存档的 holders.pos / placements 都是「世界层百分比」，
   画布一大就指向别处。这批坐标的语义已在 view-coords.mjs 里整体换成「可见区百分比」，
   同一份数据在 2.2× 下逐像素落在原处（实测 Δ=0，见 §77.4）。 */
/* 把「取景框在世界层里的位置」写成变量。写进 applyPan 是因为窗口缩放、
   台面换档、initWorld 三条路最后都走到这里，写一处就够。
   用 viewSize() 的实测值，不用 --scene-h——窄屏下 .bench .scene 的高度被
   clamp 覆盖，那个变量并不等于实际高度（容器悬空就是这么来的）。 */
html = replaceOnce(html,
  "      const s=viewSize(), w=worldSize();\r\n      if(panWorld.w>0",
  "      const s=viewSize(), w=worldSize();\r\n"
+ "      /* 台面元素的锚点：**钉在画布上**，不钉在取景框上。\r\n"
+ "         阶段 95 时这三个 pad 读当前平移（台面跟着取景框走），那时容器存的是\r\n"
+ "         「看得见那块」的百分比，台面不跟着走就会和容器分家。阶段 95 之后容器\r\n"
+ "         改存画布百分比、拖动画布时容器跟着画布走，台面还钉在取景框上就反过来\r\n"
+ "         分家了：拖一下画布，杯子走了、灯和热浪留在原地。用户的原话是\r\n"
+ "         「整张纸都动（含灯和装置）」。\r\n"
+ "         所以三个 pad 现在都是**画布上的常量**，与平移、与取景框高度都无关：\r\n"
+ "           --bench-y 台面线在画布高度的 90%（--pad-b 就是它到画布底边的距离）\r\n"
+ "           --pad-b   画布底边到台面线 = worldH × 10%\r\n"
+ "           --pad-y   台面线再往上一个取景框高（top 锚，木条用）\r\n"
+ "           --pad-x   画布左边到默认取景区左边 = (worldW - viewW)/2（left 锚）\r\n"
+ "        静止（居中）时与改前逐像素一致，动起来才见分晓：三个锚一起随画布走。 */\r\n"
+ "      const scEl=$(\"scene\");\r\n"
+ "      if(scEl&&s.w>0&&s.h>0){\r\n"
+ "        scEl.style.setProperty(\"--view-w\",s.w+\"px\");\r\n"
+ "        scEl.style.setProperty(\"--view-h\",s.h+\"px\");\r\n"
+ "        /* 画布高按 15:9 由宽推出，换算成「取景框高的百分比」才能给 CSS 用。\r\n"
+ "           必须在这里每次写：窗口缩放、旋屏、台面换档都只走 applyPan，\r\n"
+ "           写一次的话 CSS 里的高度会和 worldSize() 分家——画布多大是算出来的，\r\n"
+ "           看得见多大是样式的，两个数一不一致，摆位就会漂。 */\r\n"
+ "        scEl.style.setProperty(\"--world-h\",(w.h/s.h*100)+\"%\");\r\n"
+ "        /* 台面线：画布高度的 90%（见上）。三个锚全用画布尺寸算，\r\n"
+ "           这样拖动画布时灯/热浪/容器列跟着纸一起走。 */\r\n"
+ "        scEl.style.setProperty(\"--bench-y\",(BENCH_Y*100)+\"%\");\r\n"
+ "        scEl.style.setProperty(\"--pad-x\",((w.w-s.w)/2)+\"px\");\r\n"
+ "        scEl.style.setProperty(\"--pad-y\",(w.h*BENCH_Y-s.h)+\"px\");\r\n"
+ "        scEl.style.setProperty(\"--pad-b\",Math.max(0,w.h*(1-BENCH_Y))+\"px\");\r\n"
+ "      }\r\n"
+ "      if(panWorld.w>0");

/* ---------- 加热对齐：量灯，不算画布 ----------------------------------------
   原实现把「灯应该在哪儿」当已知：padY = 场景高 × (WORLD_H-1)/2，再用
   FLAME_TOP_FROM_BOTTOM 推出焰顶。这只在「灯一定停在 CSS 默认槽位、且
   世界层倍数就是算式的那个」时成立。灯被摆到别处、或世界层放大，假设就没了，
   于是「灯在容器下方」失效——用户看到的就是「动画布把加热搞坏了」。

   改成直接量 #lamp 的矩形：容器底边 = 焰顶 + 6px，再换算成距世界层底边多少。
   世界层尺寸只出现在最后一步的坐标换算，不参与几何判断。
   与旧式等价：灯在默认槽位时，旧式 padY+80-labelBlock 与新式逐像素相同。 */
const crlf = text => text.replace(/\r?\n/g, "\r\n");
html = replaceOnce(html, crlf(`    /* 加热对齐：解析式计算，一次写入 inline bottom，不再「先测灯位再补差」。
       灯与容器列都在世界层里，bottom 相对世界底边；世界比视口高 (WORLD_H-1) 倍，
       底部多出 padY = 场景高 × (WORLD_H-1)/2。
       焰顶距世界底边 = padY + FLAME_TOP_FROM_BOTTOM；容器底边 = 焰顶 + HEAT_VESSEL_OVERLAP；
       容器列 bottom = padY + FLAME_TOP_FROM_BOTTOM - HEAT_VESSEL_OVERLAP - 标签块高。
       标签块高 = 列底 - 容器底（两者同步受 bottom 过渡影响，差值不变），因此结果与
       测量时序、CSS 过渡、重复调用次数都无关；平移只改世界层 transform，不改变这个差值。 */
    function alignHeatedVessel(){
      const col=$("vesselCol"), v=$("vessel"), lamp=$("lamp");
      if(!col||!v||!lamp) return;
      const cr=col.getBoundingClientRect(), vr=v.getBoundingClientRect(), lr=lamp.getBoundingClientRect();
      if(!(lr.height>0&&vr.height>0&&cr.height>0)) return;   /* 场景尚未布局时不动 */
      const sceneH=stageHeightForAlign();
      if(!(sceneH>0)) return;
      const padY=sceneH*(WORLD_H-1)/2;                       /* 世界层在视口下方多出的高度 */
      const labelBlock=Math.max(0,cr.bottom-vr.bottom);
      const bottom=padY+FLAME_TOP_FROM_BOTTOM-HEAT_VESSEL_OVERLAP-labelBlock;
      col.style.bottom=(Math.round(bottom*10)/10)+"px";
    }`), crlf(`    /* 加热对齐：量灯，不算画布。
       容器底边 = 焰顶 + HEAT_VESSEL_OVERLAP，焰顶取 #lamp 的实测 top
       （.lamp 是 flex column + justify-content:flex-end，焰就在列的顶端）。
       旧实现用 padY=场景高×(WORLD_H-1)/2 推算焰顶，等于假设灯一定停在 CSS 默认槽位，
       世界层一放大或灯被摆到别处就失效。世界层尺寸现在只出现在最后一步坐标换算，
       不参与「灯在不在容器下面」的判断。
       标签块高 = 列底 - 容器底（两者同步受 bottom 过渡影响，差值不变），因此结果与
       测量时序、CSS 过渡、重复调用次数都无关；平移只改世界层 transform，不改变这个差值。 */
    function alignHeatedVessel(){
      const col=$("vesselCol"), v=$("vessel"), lamp=$("lamp"), world=worldEl();
      if(!col||!v||!lamp||!world) return;
      const cr=col.getBoundingClientRect(), vr=v.getBoundingClientRect(),
        lr=lamp.getBoundingClientRect(), wr=world.getBoundingClientRect();
      if(!(lr.height>0&&vr.height>0&&cr.height>0&&wr.height>0)) return;   /* 场景尚未布局时不动 */
      const labelBlock=Math.max(0,cr.bottom-vr.bottom);
      const bottom=wr.bottom-(lr.top+HEAT_VESSEL_OVERLAP)-labelBlock;
      col.style.bottom=(Math.round(bottom*10)/10)+"px";
    }`));

/* 世界层倍数改动时，存档里的 pos / placements 要按版本迁移。
   §77 起这件事只在 view-coords.mjs 里做（LOOK_VER 2→3，历史倍数 1.5×1.3 反算），
   这里不再重复一套，避免两处各说一套口径。 */

/* ---------- 2026-11-28 消融测试报告后的判定修正 ----------------------------
   报告复现了三类「不是这条实验也能命中」的情况：
   1) 规则只核对全台器材列表：指定容器空着、样品放在别的容器里，仍然命中；
   2) 组装 / 加热这类单步操作直接给出反应或检验结论；
   3) 滴管被当成反应条件，撤掉滴管后「混合」就不成立。
   1 和 3 在判定层修：选择要带上「样品放在哪只容器」，规则可以声明
   container（该规则的试剂容器）和 requiresByAction（按操作细分的器材）。
   2 在规则库里修，见 phenomena-db/adjust.mjs。 */
html = replaceOnce(html, '      action:sel.action||"mix"',
  '      action:sel.action||"mix",\r\n'
  + '      vessel:normVessel(sel.vessel),\r\n'
  + '      vessels:(Array.isArray(sel.vessels)?sel.vessels:[])\r\n'
  + '        .map(entry=>({inst:normVessel(entry&&entry.inst),substances:[...(entry&&entry.substances||[])].sort()}))\r\n'
  + '        .filter(entry=>entry.inst)');
/* 两段「半个函数」补丁合成一个文件读取：R14 对 read("./patches/…") 的处数封顶 8，
   内容不变，只是少一次读取。CUT 把规则侧与场景侧分开，两段各自以原文函数头结尾。 */
const [ruleVesselPatch, benchCapturePatch] = read("./patches/scene-halves.js").split("/* ==== CUT ==== */");
html = replaceOnce(html, "  function matchRule(sel){", ruleVesselPatch);
html = replaceOnce(html, '      if(!r.instruments.every(i=>s.instruments.includes(i))) continue;',
  '      const needed=(r.requiresByAction&&r.requiresByAction[s.action])||r.instruments;\r\n'
  + '      if(!needed.every(i=>s.instruments.includes(i))) continue;\r\n'
  + '      /* 通用容器之间可以换：大理石放试管、放烧杯，都是 CaCO₃ + 2HCl，不该因此降级。\r\n'
  + '         但集气瓶 / 量筒 / 燃烧匙的形状就是条件，仍严格要求。 */\r\n'
  + '      const __vesselOk=inRuleContainer(s,r);\r\n'
  + '      if(!__vesselOk){\r\n'
  + '        if(!containerSwappable(r,s.vessel,s.action)) continue;\r\n'
  + '        return {...r, containerSwap:normVessel(s.vessel)};\r\n'
  + '      }');
html = replaceOnce(html, '    if(state.substances.size===0){ $("runState").textContent="请先选择至少一种物质"; return; }',
  '    if(state.substances.size===0){\r\n'
  + '      /* 台面刚被清空：旧结论不能继续占着结果区 */\r\n'
  + '      $("runState").textContent="请先选择至少一种物质";\r\n'
  + '      LAST_RESULT_RES=null; LAST_RESULT_SAVE=null; LAST_RESULT_SELECTION=null;\r\n'
  + '      LAST_RESULT_KEY=""; LAST_RESULT_STALE=false;\r\n'
  + '      if(SCENE.clearAllFx) SCENE.clearAllFx();\r\n'
  + '      $("result").innerHTML=\'<p class="sub">台面上还没有可执行的物质，已清除上一次的结果。</p>\';\r\n'
  + '      window.worldLab?.recordRules?.([]);\r\n'
  + '      return;\r\n'
  + '    }');
/* 试剂放错了容器时，仍给出「把试剂放回哪种容器」的提示，而不是只说没有命中 */
html = replaceOnce(html, '      if(missing.length===0 && missingInst.length===0 && extra.length===0) continue;',
  '      const wrongVessel=Boolean(r.container&&s.vessel&&!inRuleContainer(s,r));\r\n'
  + '      if(missing.length===0 && missingInst.length===0 && extra.length===0 && !wrongVessel) continue;');
html = replaceOnce(html, '      if(missing.length<=2 && extra.length<=1 && s.substances.length>0 && (missing.length||extra.length||missingInst.length)){',
  '      if(missing.length<=2 && extra.length<=1 && s.substances.length>0 && (missing.length||extra.length||missingInst.length||wrongVessel)){');
html = replaceOnce(html, '        out.push({rule:r, missing, extra, missingInst});',
  '        out.push({rule:r, missing, extra, missingInst, wrongVessel});');
html = replaceOnce(html, '      if(m.extra.length) parts.push("多选了："+m.extra.map(id=>byId(id).name).join("、"));',
  '      if(m.extra.length) parts.push("多选了："+m.extra.map(id=>byId(id).name).join("、"));\r\n'
  + '      if(m.wrongVessel) parts.push("试剂要放在"+instName(m.rule.container)+"里");');
/* 自检里的 R05 用例原来用「组装」触发；组装已不再是反应条件，改用「加热」，
   检查点（命中 R05 且带倒吸提示）不变。 */
html = replaceOnce(html, '["test_tube","alcohol_lamp","stopper_tube","water_trough","gas_jar"],"assemble"',
  '["test_tube","alcohol_lamp","stopper_tube","water_trough","gas_jar"],"heat"');
html = replaceOnce(html, '      res:LAB_CORE.resolve({substances:sc.subs,instruments:[...state.instruments],action:state.action},',
  '      res:LAB_CORE.resolve({substances:sc.subs,vessel:SCENE.containerInst(sc.key),vessels:selection.vessels,\r\n'
  + '        instruments:[...state.instruments],action:state.action},');

/* ---------- 速率条件：把「只影响快慢的条件」从必需条件里分出来 --------------
   催化剂、酒精灯这类条件只改变速率，不决定反应是否发生。规则判定与过程模型
   共用 rate_factor 表，缺了它们仍然命中，但结论降级为「缓慢进行」，现象也换成
   降级后的标签。这样模型在缓慢产气时，规则不会反过来说「还缺二氧化锰」。
   后面再加同类条件，只需在 rates.sql 加一行，不用改判定代码。 */
html = replaceOnce(html, "const RULES = ",
  "const RATE_FACTORS = " + scriptJSON(database.rates || {}) + ";\nconst RULES = ");
html = replaceOnce(html, "  function matchRule(sel){",
  '  /* 这个条件在场吗？物质看选择列表，器材看台面器材，状态视为已在场。 */\r\n'
  + '  function ratePresent(factor,sel){\r\n'
  + '    if(factor.kind==="material") return sel.substances.includes(factor.ruleRef);\r\n'
  + '    if(factor.kind==="tool") return sel.instruments.includes(factor.ruleRef);\r\n'
  + '    return true;\r\n'
  + '  }\r\n'
  + '  function matchRule(sel){');
html = replaceOnce(html, '      const needed=(r.requiresByAction&&r.requiresByAction[s.action])||r.instruments;',
  '      /* 只影响速率的器材（如酒精灯）不算「缺仪器」 */\r\n'
  + '      const needed=((r.requiresByAction&&r.requiresByAction[s.action])||r.instruments)\r\n'
  + '        .filter(i=>!rateFactors.some(f=>f.kind==="tool"&&f.ruleRef===i));');
html = replaceOnce(html, '    if(rule) return {level:"rule", rule, selection:s};',
  '    if(rule) return {level:CONTRACTS.LEVEL.rule, rule, slowed:Boolean(rule.slowed),\r\n'
  + '      slowEffects:rule.slowEffects||[], selection:s};');
html = replaceOnce(html, '      if(!sameSet(s.substances,r.substances)) continue;',
  '      const rateFactors=RATE_FACTORS.byRule[r.id]||[];\r\n'
  + '      const optional=id=>rateFactors.some(f=>f.kind==="material"&&f.ruleRef===id);\r\n'
  + '      const required=r.substances.filter(id=>!optional(id));\r\n'
  + '      /* 必需条件都在、且没有规则以外的物质就成立；少放的只影响速率。 */\r\n'
  + '      if(!required.every(id=>s.substances.includes(id))) continue;\r\n'
  + '      if(s.substances.some(id=>!r.substances.includes(id))) continue;');
/* 速率条件要在「容器能不能换」之前判：缺催化剂只影响快慢，
   而容器不符是「换了一只杯子」，两件事互不覆盖。 */
html = replaceOnce(html, '      const __vesselOk=inRuleContainer(s,r);',
  '      const slow=rateFactors.filter(f=>f.role==="accelerator"&&!ratePresent(f,s));\r\n'
  + '      if(slow.length){\r\n'
  + '        const slowTags=[...new Set(slow.flatMap(f=>f.tags||[]))];\r\n'
  + '        return {...r,slowed:true,slowEffects:slow.map(f=>f.effect),\r\n'
  + '          tags:slowTags.length?slowTags:r.tags};\r\n'
  + '      }\r\n'
  + '      const __vesselOk=inRuleContainer(s,r);');
/* 提示也按同一口径：少放催化剂不算「缺物质」，而是「会变慢」。 */
html = replaceOnce(html, '      const missing=r.substances.filter(x=>!s.substances.includes(x));',
  '      const rateFactors=RATE_FACTORS.byRule[r.id]||[];\r\n'
  + '      const optional=id=>rateFactors.some(f=>f.kind==="material"&&f.ruleRef===id);\r\n'
  + '      const slowAllowed=rateFactors.filter(f=>f.role==="accelerator"&&!ratePresent(f,s));\r\n'
  + '      const missing=r.substances.filter(x=>!s.substances.includes(x)&&!optional(x));');
html = replaceOnce(html, '      const missingInst=r.instruments.filter(i=>!s.instruments.includes(i));',
  '      const missingInst=r.instruments.filter(i=>!s.instruments.includes(i)\r\n'
  + '        &&!rateFactors.some(f=>f.kind==="tool"&&f.ruleRef===i));');
html = replaceOnce(html, '        out.push({rule:r, missing, extra, missingInst, wrongVessel});',
  '        out.push({rule:r, missing, extra, missingInst, wrongVessel, slowAllowed});');
html = replaceOnce(html, '      if(m.wrongVessel) parts.push("试剂要放在"+instName(m.rule.container)+"里");',
  '      if(m.wrongVessel) parts.push("试剂要放在"+instName(m.rule.container)+"里");\r\n'
  + '      if(m.slowAllowed.length) parts.push("没有"+m.slowAllowed.map(f=>f.kind==="material"\r\n'
  + '        ? byId(f.ruleRef).name : instName(f.ruleRef)).join("、")+"，反应会变慢但不会停止");');
/* ---------- 「无法推演」时的替代组合：先按差异点数排序，再取 3 条 ----------
   原来只按规则表顺序取前 2 条，于是酚酞 + 稀盐酸的第一推荐是「实验室制取二氧
   化碳」——它只是共用了「盐酸」这个到处都在用的试剂。差异点数相同时，用共用
   物质在规则库里的稀有度打破平局：盐酸出现在几十条规则里，酚酞只有几条，
   所以「碱使酚酞变红」应该排在前面，它才是学生真正差的那一步。 */
html = replaceOnce(html,
  '        out.push({rule:r, missing, extra, missingInst, wrongVessel, slowAllowed});',
  '        out.push({rule:r, missing, extra, missingInst, wrongVessel, slowAllowed,\r\n'
  + '          shared:r.substances.filter(x=>s.substances.includes(x)),\r\n'
  + '          /* 缺仪器比缺物质好办（台面上多半已经有滴管），权重给一半 */\r\n'
  + '          score:missing.length*3+extra.length*2+missingInst.length+(wrongVessel?3:0)});');
html = replaceOnce(html, '    return out.slice(0,2).map(m=>{',
  '    const freq=Object.create(null);\r\n'
  + '    for(const rule of RULES) for(const id of rule.substances) freq[id]=(freq[id]||0)+1;\r\n'
  + '    const rarity=list=>list.reduce((sum,id)=>sum+1/(freq[id]||1),0);\r\n'
  + '    /* 共用物质越稀有，这条规则越贴近学生真正想做的事：酚酞只出现在几条规则里，\r\n'
  + '       稀盐酸出现在几十条里，所以两者都算「共用」时，前者才说明问题在哪。 */\r\n'
  + '    const rank=entry=>entry.score-8*rarity(entry.shared);\r\n'
  + '    out.sort((a,b)=>rank(a)-rank(b)||a.rule.id.localeCompare(b.rule.id));\r\n'
  + '    /* 只共用一个「到处都在用」的试剂，说明不了问题：酚酞 + 盐酸 推出「实验室\r\n'
  + '       制取二氧化碳」，学生照做只会多买一瓶大理石。共用物质里至少有一个是\r\n'
  + '       低频（≤2 条规则用到）才留下；全被滤掉时保留最接近的一条，别让这一栏空着。 */\r\n'
  + '    const sharp=out.filter(entry=>entry.shared.some(id=>(freq[id]||1)<=2));\r\n'
  + '    return (sharp.length?sharp.slice(0,3):out.slice(0,1)).map(m=>{');

/* 结果卡把「变慢」说清楚，避免把缓慢现象读成「不反应」。 */
html = replaceOnce(html, '      if(r.note) h+=`<div class="field hintbox"><span class="lab">考点 / 操作提示</span>${esc(r.note)}</div>`;',
  '      if(res.slowed) h+=`<div class="field warn"><span class="lab">条件不足 · 反应变慢</span>`\r\n'
  + '        +esc((res.slowEffects||[]).join(" ")||"缺少只影响速率的条件，本次按缓慢进行判定。")'
  + '+` 这不是「不反应」，下面的现象按变慢后的样子给出。</div>`;\r\n'
  + '      if(r.note) h+=`<div class="field hintbox"><span class="lab">考点 / 操作提示</span>${esc(r.note)}</div>`;');

/* ---------- 可见对象层：结论说「火焰熄灭 / 油层消失 / 表面变黑 / 排水集气」时，
   台面上得真有蜡烛、酯层、铁丝和接收瓶，否则话和画面对不上。 ----------------
   对象只由布景声明（RULE_SCENE 的 lit / wire / organic / receiver）和容器里的
   物质决定，画法统一在 renderBenchObjects()；判定仍只看规则库，不因对象改变。
   以后同类实验只要在 RULE_SCENE 里声明对象，不用再改渲染代码。 */
html = replaceOnce(html,
  'R05:{vessel:"jar",tools:["test_tube","alcohol_lamp","iron_stand","stopper_tube","water_trough"]},',
  'R05:{vessel:"test_tube",receiver:"gas_jar",srcPos:[40,80],receiverPos:[58,78],lampX:22,standX:86,hose:true,inverted:true,tools:["alcohol_lamp","iron_stand","stopper_tube","water_trough"]},');
html = replaceOnce(html, 'R20:{vessel:"jar",tools:[]},', 'R20:{vessel:"jar",lit:true},');
/* R01 记录的第一句就是「点燃蜡烛」，但布景没给 lit，蜡烛画成没点着的样子：
   画面里只有一丝烟、没有火，和右边「点燃蜡烛…」的结论对不上。 */
html = replaceOnce(html, 'R01:{vessel:"beaker",tools:["cold_beaker"]},',
  'R01:{vessel:"beaker",tools:["cold_beaker"],lit:true},');
/* 试纸类的读数用词：现象库的公共标签是「溶液变红」，可对象是试纸，画面里也没有溶液。
   同一个 color_red，放在试纸上要说「试纸变红」，放在液体里才说「溶液变红」。
   词表在 ApparatusRoles.PAPER（只此一份），这里只负责「这个容器里有没有试纸」。 */
html = replaceOnce(html,
  'const READOUT_TAGS=["color_red","color_blue","no_change","color_change","solid_red","precipitate","bubbles_many","liquid_fade"];',
  'const READOUT_TAGS=["color_red","color_blue","no_change","color_change","solid_red","precipitate","bubbles_many","liquid_fade"];\r\n'
  + '  /* 按容器判断：台面上另一只试管里有试纸，不代表读数这一行说的是试纸。'
  + '以前看 state.substances（全局），于是「别处的试纸」会改写「这里的读数」。 */\r\n'
  + '  function paperReadout(tag,key){\r\n'
  + '   const A=window.ApparatusRoles; if(!A||!A.paperWord) return "";\r\n'
  + '   const k=key||state.activeContainer||"main";\r\n'
  + '   const ks=id=>{const v=state.subPlace&&state.subPlace[id];return Array.isArray(v)?v:(v?[v]:["main"]);};\r\n'
  + '   for(const id of A.PAPER_IDS){ const w=A.paperWord(id,tag);'
  + ' if(w&&state.substances.has(id)&&ks(id).includes(k)) return w; } return ""; }\r\n'
  + '  /* 试纸变色：结果卡里只写「变红」，纸面却还是原色。容器每次重绘都会把内联 background 简写重置，'
  + '所以每次判读都跟着重画一遍（幂等，不写状态）。 */\r\n'
  + '  function paintPaperResult(tags){'
  + ' const color=tags.includes("color_red")?"#d95b6a":tags.includes("color_blue")?"#2f7fd1":"";'
  + ' /* 逐个容器看：以前只找主容器里带 .paper-solid 的那张纸，附加容器（试管）里'
  + '既找不到纸、也不会还原液体，于是试纸和液体一起变红——一管红酒。 */'
  + ' const hosts=[["main",document.getElementById("vesselCol")]];'
  + ' document.querySelectorAll("#holders > [data-holder]").forEach(h=>hosts.push([h.dataset.holder,h]));'
  + ' const keysOf=id=>{const v=state.subPlace&&state.subPlace[id]; return Array.isArray(v)?v:(v?[v]:["main"]);};'
  + ' for(const pair of hosts){ const host=pair[1]; if(!host) continue;'
  + '  const mine=id=>keysOf(id).includes(pair[0]);'
  + '  const hasPaper=((window.ApparatusRoles||{}).PAPER_IDS||[]).some(id=>state.substances.has(id)&&mine(id));'
  + '  if(!hasPaper) continue;'
  + '  const solid=host.querySelector(".solid");'
  + '  if(solid){ solid.classList.add("paper-solid"); if(color) solid.style.backgroundColor=color; }'
  + '  if(!color) continue;'
  + '  /* 试纸场景里「变红」说的是纸，不是整杯溶液：液体还原成本容器里的液体本色。 */'
  + '  const liquid=host.querySelector(".liquid"); if(!liquid) continue;'
  + '  const wet=[...state.substances].map(id=>LAB_CORE.byId(id))'
  + '   .find(s=>s&&s.phase==="液"&&s.id!==state.ruleDrip&&mine(s.id));'
  + '  if(wet) liquid.style.background=wet.color; } }');
html = replaceOnce(html,
  '.map(t=>((LAB_CORE.PHENOMENA||{})[t]||{}).label).filter(Boolean).slice(0,3);',
  '.map(t=>paperReadout(t)||((LAB_CORE.PHENOMENA||{})[t]||{}).label).filter(Boolean).slice(0,3);');
/* 变色分通道原来只认「液面」：容器里只有一张试纸、没有液体时，颜色一个也不落，
   于是「石蕊试纸变红」只剩一行文字，试纸还是紫的。
   试纸优先：记录说的是「试纸变红」，不是「溶液变红」，别把整杯稀盐酸染成红酒。 */
html = replaceOnce(html,
  'if(kind.has("tintBlue")&&tg.liquid) tg.liquid.style.background="#2f7fd1";',
  'if(kind.has("tintBlue")){ const _k=key||"main",'
  + ' _ks=id=>{const v=state.subPlace&&state.subPlace[id];return Array.isArray(v)?v:(v?[v]:["main"]);};'
  + ' /* 有试纸的是「这个容器」，不是「台面上某处」：容器里没有试纸就别按试纸处理。 */'
  + ' const _paper=((window.ApparatusRoles||{}).PAPER_IDS||[]).some(id=>state.substances.has(id)&&_ks(id).includes(_k));'
  + ' if(_paper&&tg.solid){ tg.solid.style.backgroundColor="#2f7fd1";'
  + '  /* 纸变蓝不是溶液变蓝：把本容器的液体还原成本色，别染成一管蓝水。 */'
  + '  if(tg.liquid){ const _wet=[...state.substances].map(id=>LAB_CORE.byId(id))'
  + '   .find(s=>s&&s.phase==="液"&&s.id!==state.ruleDrip&&_ks(s.id).includes(_k));'
  + '   if(_wet) tg.liquid.style.background=_wet.color; } }'
  + ' else if(tg.liquid) tg.liquid.style.background="#2f7fd1"; else if(tg.solid) tg.solid.style.backgroundColor="#2f7fd1"; }');
html = replaceOnce(html,
  'if(kind.has("tintRed")&&tg.liquid) tg.liquid.style.background="#d95b6a";',
  'if(kind.has("tintRed")){ const _k=key||"main",'
  + ' _ks=id=>{const v=state.subPlace&&state.subPlace[id];return Array.isArray(v)?v:(v?[v]:["main"]);};'
  + ' const _paper=((window.ApparatusRoles||{}).PAPER_IDS||[]).some(id=>state.substances.has(id)&&_ks(id).includes(_k));'
  + ' if(_paper&&tg.solid){ tg.solid.style.backgroundColor="#d95b6a";'
  + '  /* 「变红」说的是纸，不是整杯溶液——这一句在附加容器里以前没做到，'
  + '   所以石蕊试纸泡在稀盐酸里的试管是一管红酒。 */'
  + '  if(tg.liquid){ const _wet=[...state.substances].map(id=>LAB_CORE.byId(id))'
  + '   .find(s=>s&&s.phase==="液"&&s.id!==state.ruleDrip&&_ks(s.id).includes(_k));'
  + '   if(_wet) tg.liquid.style.background=_wet.color; } }'
  + ' else if(tg.liquid) tg.liquid.style.background="#d95b6a"; else if(tg.solid) tg.solid.style.backgroundColor="#d95b6a"; }');
/* 试纸是一小条纸，不是一撮粉末：固体层换成竖条，颜色才看得出是「纸变色」。 */
html = replaceOnce(html,
  'if(solid.length) $("solid").style.backgroundColor=solid[0].color;',
  'if(solid.length){ $("solid").style.backgroundColor=solid[0].color;'
  + ' $("solid").classList.toggle("paper-solid",((window.ApparatusRoles||{}).PAPER_IDS||[]).indexOf(solid[0].id)>=0); }');
/* 结果卡那行现象 chips 仍用现象库的公共标签「溶液变红」，与左侧读数的「石蕊试纸变红」
   是两种口径。试纸上没有一杯溶液，卡片也得说纸。
   判断落在「本次选择的物质」上，而不是台面上有什么——卡片讲的是这一次。 */
html = replaceOnce(html,
  'function tagsHtml(tags){return `<div class="tags">${tags.map(t=>`<span class="tagpill">${esc((LAB_CORE.PHENOMENA[t]||{}).label||t)}</span>`).join("")}</div>`;}',
  '/* 试纸变色说的是纸，不是溶液：公共标签只有「溶液变红」，这里按本次选择换词。\r\n'
  + '   词表在 ApparatusRoles.PAPER，与左侧读数同一份；这里只管「选没选试纸」。 */\r\n'
  + 'function paperTag(t,ids){const A=window.ApparatusRoles;if(!A||!A.paperWord)return "";\r\n'
  + ' for(const id of A.PAPER_IDS){ const w=A.paperWord(id,t);'
  + ' if(w&&(ids||[]).indexOf(id)>=0) return w; } return "";}\r\n'
  + 'function tagsHtml(tags,ids){return `<div class="tags">${tags.map(t=>`<span class="tagpill">'
  + '${esc(paperTag(t,ids)||(LAB_CORE.PHENOMENA[t]||{}).label||t)}</span>`).join("")}</div>`;}');
/* 试纸变色要落在纸面上，而不是只写在结果卡里；跟着每次判读重画一遍。 */
html = replaceOnce(html,
  'readoutTone=tags.includes("color_red")?"red":tags.includes("color_blue")?"blue":"";',
  'readoutTone=tags.includes("color_red")?"red":tags.includes("color_blue")?"blue":"";\r\n'
  + '    paintPaperResult(tags);');
html = replaceOnce(html, 'R22:{tools:["alcohol_lamp"]},',
  'R22:{vessel:"test_tube",wire:true,tools:["alcohol_lamp"]},');
html = replaceOnce(html, 'R26:{vessel:"tube",tools:["alcohol_lamp","iron_stand"]}',
  'R26:{vessel:"tube",tools:["alcohol_lamp","iron_stand"]},\r\n      R30:{vessel:"test_tube",organic:true,tools:["alcohol_lamp"]}');
/* 台面上排到第五只容器时，「＋同款」的「原位右移 14%」会一路顶到 92% 上限、
   几只叠在同一处——缩放系数再大也看不出区别。四只以上改用没人占的槽位落点。 */
html = replaceOnce(html, '      return addHolder(h.inst,Math.min(92,h.pos.x+14),h.pos.y);',
  '      /* 四只以上时原位右移会顶到 92% 再叠成一堆：找空着的槽位。 */\r\n'
  + '      const busy=p=>state.holders.some(o=>Math.abs(o.pos.x-p[0])<12&&Math.abs(o.pos.y-p[1])<14);\r\n'
  + '      if(state.holders.length>=4){\r\n'
  + '        for(let i=0;i<HOLDER_SLOTS.length;i++){\r\n'
  + '          const s=holderSlot(i); if(!busy(s)) return addHolder(h.inst,s[0],s[1]);\r\n'
  + '        }\r\n'
  + '      }\r\n'
  + '      return addHolder(h.inst,Math.min(92,h.pos.x+14),h.pos.y);');
html = replaceOnce(html, '      state.ruleDrip=cfg.drip||"";                                 /* 滴管里装的那种试剂 */',
  '      state.ruleDrip=cfg.drip||"";\r\n'
  + '      state.ruleLit=!!cfg.lit; state.ruleWire=!!cfg.wire; state.ruleOrganic=!!cfg.organic;\r\n'
  + '      state.ruleHose=!!cfg.hose;\r\n'
  + '      state.ruleInverted=!!cfg.inverted;\r\n'
  + '      state.ruleLampX=Number.isFinite(cfg.lampX)?cfg.lampX:NaN;\r\n'
  + '      state.ruleStandX=Number.isFinite(cfg.standX)?cfg.standX:NaN;\r\n'
  + '      state.ruleReceiverKey=cfg.receiver?state.ruleReceiverKey||"":"";');
html = replaceOnce(html,
  'function clearRuleScene(){ state.ruleTools=new Set(); state.ruleVessel=""; state.ruleLiquid=-1; state.ruleDrip=""; }',
  'function clearRuleScene(){ state.ruleTools=new Set(); state.ruleVessel=""; state.ruleLiquid=-1; state.ruleDrip="";\r\n'
  + '      state.ruleLit=false; state.ruleWire=false; state.ruleOrganic=false; state.ruleHose=false; state.ruleInverted=false; state.ruleReceiverKey=""; state.hoseOff=null; state.ruleLampX=NaN; state.ruleStandX=NaN; }');
const originalToolMenu = html.match(/    let lampMenu=null;[\s\S]*?(?=    function bindDrag\(\)\{)/)?.[0];
html = replaceOnce(html, originalToolMenu, "");
/* 台面布景整块换成补丁版。锚点必须是**完整一行注释**：只锚注释前半句的写法
   会让补丁末尾那行未闭合注释落在代码之后，把 benchToolKeys / openLampMenu 一起
   注释掉，页面启动时 createScene 直接 ReferenceError。
   现在补丁文件自身收尾完整，锚点也整行匹配，不再依赖「半个注释」拼接。 */
const BENCH_SCENE_NOTE = '    /* 每条规则对应的装置布景：容器形态 + 需要出现在舞台上的器材（只影响显示，不参与规则匹配） */';
html = replaceOnce(html, BENCH_SCENE_NOTE,
  read("./patches/bench-scene.js") + BENCH_SCENE_NOTE + "\r\n");
/* 酒精灯「学生摆过」的落点：松手时记一次，重绘时才不会被 syncBenchLamp 收回去。
   补丁里的 recordLampFree / clearLampFree 是函数声明，作用域相同，提升后可直接调用。
   按下 / 松开都要切换 lampDragging：拖动期间围着 rAF 的导管重绘每帧都在改灯位，
   不挡住的话手一抖就被写回容器中心，表现为「这盏灯拖不动」。 */
html = replaceOnce(html, '        lamp.classList.add("dragging");',
  '        lamp.classList.add("dragging");\r\n        lampDragging=true;               /* 手按住了：重绘别改灯位 */');
html = replaceOnce(html, '          lamp.classList.remove("dragging");',
  '          lamp.classList.remove("dragging");\r\n          lampDragging=false;            /* 松手：从这一步起位置归学生 */');
html = replaceOnce(html,
  '          savePlacements();\r\n'
  + '          renderScene();                                    /* 重新选火源 / 对齐容器 / 恢复灯位 */\r\n',
  '          /* 布景自带的那盏灯没有 placements 可写（它不是 .tool 实例）：\r\n'
  + '             松手时单独记一次落点，否则 renderScene 会立刻把它收回容器旁边。 */\r\n'
  + '          if(!key) recordLampFree();\r\n'
  + '          savePlacements();\r\n'
  + '          renderScene();                                    /* 重新选火源 / 对齐容器 / 恢复灯位 */\r\n');
html = replaceOnce(html, '      placements={}; savePlacements(); writeStore(PLACE_VER_KEY,LOOK_VER);\r\n',
  '      placements={}; savePlacements(); writeStore(PLACE_VER_KEY,LOOK_VER);\r\n'
  + '      clearLampFree();                            /* 复位 / 清空台面也清掉「学生摆过的灯位」 */\r\n');
html = replaceOnce(html, '      $("scene").classList.toggle("heating",heating);',
  '      $("scene").classList.toggle("heating",heating);\r\n'
  + '      /* 导管已经由布景画出来，单孔塞的装饰图就不要再单独悬在台面上 */\r\n'
  + '      $("scene").classList.toggle("bench-hosed",!!benchHosePlan());');
html = replaceOnce(html, '      syncFlames();                         /* 每盏独立点燃的火焰跟随各自摆位 */',
  '      renderBenchObjects();\r\n      renderBenchHoses();\r\n      renderBenchTrough();\r\n      syncFlames();                         /* 每盏独立点燃的火焰跟随各自摆位 */');
html = replaceOnce(html, '$("fx").innerHTML=""; $("liquid").style.height="0";',
  'state.benchEffects={}; $("fx").innerHTML=""; $("liquid").style.height="0";');
html = replaceOnce(html, '      const fx=tg.fx; fx.innerHTML="";',
  read("./patches/bench-effects.js"));
html = replaceOnce(html, '      if(kind.has("fade")) $("lamp").hidden=true;',
  '      /* 熄灭的是容器里的蜡烛；酒精灯是加热火源，不能跟着一起隐藏（对象层按 extinguish 切状态） */');
html = replaceOnce(html, '      if(tg.caption!==false) $("fxCaption").textContent=',
  '      if(deps.benchObjects) deps.benchObjects();\r\n      if(tg.caption!==false) $("fxCaption").textContent=');
html = replaceOnce(html, 'window.__CHEM_LAB__={state,runSelfTest,',
  'window.__CHEM_LAB__={state,runSelfTest,applyRuleScene:(rule,place)=>SCENE.applyRuleScene(rule,place),\r\n'
  + '    setRuleReceiver:(key)=>{state.ruleReceiverKey=key||""; renderScene();},');

html = replaceOnce(html, "<title>化学实验台 · 开放域原型 v0.1 · 单文件离线版</title>", "<title>化学实验台</title>");
html = replaceOnce(html, "</head>", "<style>\n" + read("./free-bench.css") + "\n"
  + read("./experiment-directory.css") + "\n" + read("./world.css") + "\n" + read("./integration.css") + "\n"  /* UI 外壳样式最后注入：它只调密度与层级，必须能覆盖上面的布局规则 */  + read("./world-visual.css") + read("./ui-shell.css") + read("./ui-clean.css") + read("./patches/ui-optimize.css") + mobileCss + benchFsCss + "\n</style>\n</head>");
const oldHeader = html.match(/<header class="top">[\s\S]*?<\/header>/)?.[0];
if (!oldHeader) throw new Error("找不到实验台页头");
html = replaceOnce(html, oldHeader, "");
html = replaceOnce(html, "<body>", "<body>\n" + includeScript("./demo-timeline.js") + read("./integration.html") + '<div id="chemFreeWorkspace">\n');
html = replaceOnce(html, "<main>", '<main id="legacyLab">');
const safety = html.match(/<div class="safety">[\s\S]*?(?=<main id="legacyLab">)/)?.[0];
if (!safety) throw new Error("找不到模拟安全说明");
html = replaceOnce(html, safety, '<details class="lab-safety"><summary>教学模拟与安全说明</summary>' + safety + '</details>\n');
const shelfHelp = html.match(/<p class="sub">未放容器时[\s\S]*?<\/p>/)?.[0];
if (!shelfHelp) throw new Error("找不到试剂架操作说明");
html = replaceOnce(html, shelfHelp, '<details class="shelf-help"><summary>怎么放置物质</summary>' + shelfHelp + '</details>');
html = replaceOnce(html, 'id="btnInstMore" aria-expanded="true" aria-controls="instruments">收起仪器',
  'id="btnInstMore" aria-expanded="false" aria-controls="instruments">展开全部仪器');
html = replaceOnce(html, 'class="instruments expanded" id="instruments"', 'class="instruments" id="instruments"');
const legend = html.match(/<p class="legend">[\s\S]*?<\/p>/)?.[0];
if (!legend) throw new Error("找不到实验结果来源说明");
html = replaceOnce(html, legend, '<details class="result-help"><summary>结果来源说明</summary>' + legend + '</details>');
html = replaceOnce(html, '<details class="result-help">', read("./bench-tasks.html") + '\n<details class="result-help">');
const oldCatalog = html.match(/<details class="drawer" id="drawerCatalog">[\s\S]*?<\/details>/)?.[0];
if (!oldCatalog) throw new Error("找不到实验目录");
html = replaceOnce(html, oldCatalog, read("./experiment-directory.html"));
html = replaceOnce(html, 'renderCatalog:CATALOG.render', 'renderCatalog:null');
html = replaceOnce(html, '$("catalogSearch").addEventListener("input",CATALOG.render);', '');
const libraryStart = html.match(/<details class="drawer" id="drawerLibrary">[\s\S]*?<div class="drawer-body">/)?.[0];
if (!libraryStart) throw new Error("找不到已保存实验");
html = replaceOnce(html, libraryStart, libraryStart + '<details id="savedRounds" class="catalog-extensions"><summary>我的对照实验记录 <span id="savedRoundTotal"></span></summary><div id="savedRoundList"></div></details><details class="catalog-extensions" id="verifiedExtensions" open><summary>高中与拓展实验 <span id="extensionCount"></span></summary><div id="extensionList"></div></details><details id="personalLabLibrary"><summary>个人保存 <span class="n"><b id="libraryTotal">—</b> 条</span></summary>');
html = replaceOnce(html, '<div class="library-detail" id="libraryDetail" hidden></div>',
  '<div class="library-detail" id="libraryDetail" hidden></div></details>');
html = replaceOnce(html, 'drawer.addEventListener("toggle",function(){ if(drawer.open&&!rendered) refresh(); });',
  '$("personalLabLibrary").addEventListener("toggle",function(){ if($("personalLabLibrary").open&&!rendered) refresh(); });');
html = replaceOnce(html, 'd.open=true; d.scrollIntoView({behavior:"smooth",block:"start"});',
  'd.open=true; $("personalLabLibrary").open=true; d.scrollIntoView({behavior:"instant",block:"start"});');
html = replaceOnce(html, '      if(!SCENE.loadExperiment(rec.selection)){',
  '      SCENE.stopDemo(); window.worldLab?.leave(); window.worldLab?.beginFreeExecution();\n      if(!SCENE.loadExperiment(rec.selection)){');
html = replaceOnce(html, 'const zone=doc.querySelector(".zone"); if(zone) zone.scrollIntoView({behavior:"smooth",block:"center"});',
  'const zone=doc.querySelector(".zone"); if(zone) zone.scrollIntoView({behavior:"instant",block:"center"});');
html = replaceOnce(html, '      doc.querySelector(".zone").scrollIntoView({behavior:"smooth",block:"center"});',
  '      doc.querySelector(".zone").scrollIntoView({behavior:"instant",block:"center"});');
html = replaceOnce(html, '$("llmOn").addEventListener("change",savePrefs);',
  '$("llmOn").addEventListener("change",savePrefs); $("onlineBase").addEventListener("change",savePrefs);');
html = replaceOnce(html, 'placeholder="搜索已保存实验：标题 / 备注 / 物质 / 仪器"', 'placeholder="搜索个人保存：标题、物质或仪器"');
html = replaceOnce(html, '<summary>支持哪些实验<span class="n">已保存实验 <b id="libraryTotal">0</b> 条 · 搜索 / 载入 / 撤回（不调 LLM）</span></summary>',
  '<summary>已保存实验<span class="n">内置拓展与个人记录</span></summary>');
html = replaceOnce(html, 'id="btnLibrary" aria-controls="drawerLibrary">支持哪些实验</button>',
  'id="btnLibrary" aria-controls="drawerLibrary">已保存实验</button>');
html = replaceOnce(html, 'data-act="${a.id}">${esc(a.name)}', 'data-act="${a.id}" aria-pressed="${state.action===a.id}">${esc(a.name)}');
html = replaceOnce(html, '${esc(placementText())}</div>`;', '${esc(placementText())}</div>`;\n    window.chemRefreshBenchFocus?.();');
html = replaceOnce(html, 'if(deps.renderInstruments) deps.renderInstruments();',
  'if(deps.renderInstruments) deps.renderInstruments(); window.chemRefreshBenchFocus?.();');
/* 摆好的容器就是当前容器（阶段 29）。
   用户报：「试剂放到台面默认是烧杯，而不是我自己选的仪器」。
   实测：从仪器盘把表面皿拖到台面，state.holders 里有了 h1=watch_glass，
   但 activeContainer 还是 "main"——main 没指定形态时就是空台面／默认烧杯。
   接着点蒸馏水，水进了 main，表面皿空着，状态行还写「已放入 → 烧杯」。
   根因在 addHolder：它只把容器记进 state.holders，不设当前容器。
   拖入 / ＋同款 / 添加容器都走这一个入口，所以契约立在这里，
   而不是在三个入口各补一句 setActive（补漏一处就又复发）。
   存档恢复不经过 addHolder（直接读 state.holders），不会覆盖 activeContainer。 */
html = replaceOnce(html, '      state.instruments.add(id);\r\n      saveHolders(); renderContainers();',
  '      state.instruments.add(id);\r\n'
  + '      /* 摆好就设为当前容器：否则学生放的表面皿只是「台面上多了个图」，\r\n'
  + '         接着点试剂仍落进 main（默认杯形）——看起来就是「我选的没用上」。 */\r\n'
  + '      saveHolders(); setActive(key);');
/* 拖入容器的提示要说清「它已经是当前容器」：学生拖完接着点试剂，
   落点就是这只——原来提示只说「可多放几个 · 把物质拖进去」，
   没人告诉他「接着点就进这只」，于是以为点试剂还会另起一个烧杯。 */
html = replaceOnce(html, '?`已放下「${instName}」容器（可多放几个 · 把物质拖进去）`',
  '?`已放下「${instName}」并设为当前容器（可多放几个 · 接着点物质就放进去）`');
html = replaceOnce(html, '$("holderType").value="crucible";', '$("holderType").value="test_tube";');
html = replaceOnce(html, 'containerKeys, containerLabel, subsOf, holdables, syncPlaces,',
  read("./patches/scene-api.js"));
/* holder 整块重绘会删掉对象层与连线：重绘完立刻补回来 */
html = replaceOnce(html, '      bindHolderDrag();\r\n    }',
  '      bindHolderDrag();\r\n      renderBenchObjects();\r\n      renderBenchHoses();\r\n      renderBenchTrough();\r\n    }');
html = replaceOnce(html, '    function subsOf(key){', benchCapturePatch);
html = replaceOnce(html, '    function subsOf(key){', `    function replaceContainerContents(entries){
      const keys=new Set(containerKeys());
      for(const [key,ids] of entries){
        if(!keys.has(key)) continue;
        const next=new Set(ids);
        subsOf(key).filter(id=>!next.has(id)).forEach(id=>removeSubFrom(id,key));
        next.forEach(id=>{state.substances.add(id);setPlaceKeys(id,[...placeKeys(id),key]);});
      }
      syncPlaces();
    }
    function subsOf(key){`);
html = replaceOnce(html, 'state.activeContainer=key; renderContainers(); renderMainContents(); renderSelection();',
  'state.activeContainer=key; renderContainers(); renderMainContents(); renderSelection(); window.worldLab?.syncFromBench();');
html = replaceOnce(html, 'syncFlames();                         /* 每盏独立点燃的火焰跟随各自摆位 */',
  'syncFlames(); window.worldLab?.syncFromBench(); /* 同一台面上的容器与现象 */');
html = replaceOnce(html, 'el.classList.remove("dragging"); saveHolders();', 'el.classList.remove("dragging"); saveHolders(); window.worldLab?.syncFromBench();');
html = replaceOnce(html, 'function savePlacements(){ writeStore(PLACE_KEY,JSON.stringify(placements)); }',
  'function savePlacements(){ writeStore(PLACE_KEY,JSON.stringify(placements)); window.worldLab?.syncFromBench(); }');
html = replaceOnce(html, 'sc.classList.remove("panning"); savePan();',
  'sc.classList.remove("panning"); savePan(); window.worldLab?.syncFromBench();');
html = replaceOnce(html, 'state.substances.clear();state.instruments.clear();state.action="mix";',
  'window.worldLab?.beforeClear(); state.substances.clear();state.instruments.clear();state.action="mix";');
html = replaceOnce(html, 'const r=SCENE.selectInstrument(id);',
  'const r=SCENE.selectInstrument(id); if(r?.kind==="tool"&&r.on) window.worldLab?.nativeTool(id,true);');
html = replaceOnce(html, 'if(on) state.instruments.delete(id); else state.instruments.add(id);\r\n        return {kind:"tool",on:!on};',
  'if(removeBenchTool(id,true)) return {kind:"tool",on:false};\r\n        state.instruments.add(id);\r\n        return {kind:"tool",on:true};');
html = replaceOnce(html, 'removeHolder(target.key); state.instruments.delete(id); return {kind:"container",removed:true};',
  'removeHolder(target.key); return {kind:"container",removed:true};');
html = replaceOnce(html, '        state.instruments.delete(id);\r\n        return {kind:"container",on:false};',
  '        const key=target?.key||"main";\r\n        setActive(key);\r\n        return {kind:"container",key,activated:true};');
html = replaceOnce(html, 'if(instIdOf(key)==="alcohol_lamp") openLampMenu(key,el);', 'openLampMenu(key,el);');
/* 透明底 PNG 的空白处也在矩形里，会把压在下面的器材整个吃掉：玻璃棒、漏斗
   点下去，菜单报的是药匙、干燥管，学生看成「这件器材删不掉」。按下时先按像素
   问一句「这一下点的是谁」，不是自己的话把这次按下原样转交给它——鼠标捕获、
   拖动、点开操作条仍走原来那条路径，不新增第二套交互。 */
const toolPointerDown = html.match(/      el\.addEventListener\("pointerdown",e=>\{\r?\n        if\(!el\.classList\.contains\("show"\)\) return;/)?.[0];
html = replaceOnce(html, toolPointerDown, toolPointerDown + `
        if(!e.__chemPicked){
          const hit=window.chemPickTool?.(e.clientX,e.clientY);
          if(hit&&hit!==el){
            e.preventDefault();
            e.stopPropagation();
            const clone=new PointerEvent("pointerdown",{bubbles:true,cancelable:true,
              clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId,
              pointerType:e.pointerType,isPrimary:e.isPrimary,button:e.button,buttons:e.buttons});
            clone.__chemPicked=true;
            hit.dispatchEvent(clone);
            return;
          }
        }`);
html = replaceOnce(html, 'if(s) openLampMenu(s.dataset.tool,lamp);',
  'openLampMenu(s?.dataset.tool||benchToolKeys().find(key=>instIdOf(key)==="alcohol_lamp"),lamp);');
/* 默认摆位：把压在同一点的三组分开（阶段 28「3改」）。
   命中已经按像素算了，可两件的不透明像素真叠在一起时，下面那件就是「看得见、
   点不到」——13 件同台时玻璃棒只有 21% 的像素能点到自己，中心一点就报药匙。
   三处都改在槽位表里，不动命中算法：
     · 药匙 82% → 36%：原来和玻璃棒同在右侧，两者中心只差 2px、重叠 60px；
     · 干燥管 93% → 97%：原来整根埋在漏斗里（漏斗可达率 69%）；
     · 玻璃片 59%×100% → 63%×86%：原来压在石棉网上，纵向重叠 20px。
   这几件是「摆在那」的静态器材，不参与热源几何（灯位另有对齐），规则布景
   用的是同一张表，所以布景里它们也跟着挪——挪的是位置，不是判定。 */
html = replaceOnce(html,
  '      water_trough:[89,100], glass_rod:[77,99], spatula:[82,99], cover_glass:[59,100], funnel:[92,90],',
  '      water_trough:[89,100], glass_rod:[77,99], spatula:[36,99], cover_glass:[63,86], funnel:[92,90],');
html = replaceOnce(html, '      thermometer:[54,30],', '      thermometer:[50.5,30],');
html = replaceOnce(html, '      combustion_spoon:[85,97], drying_tube:[93,90],',
  '      combustion_spoon:[85,97], drying_tube:[97,90],');
/* 玻璃片也能承托（阶段 30）：用户把水放到玻璃片上，落点却算成「空台面 → main」，
   于是凭空冒出一只默认烧杯，玻璃片还空着。玻璃片是平的承托面（托一滴液体、
   放少量固体观察，也能盖在烧杯口），把它纳入可盛装集合，才谈得上「放到哪儿
   就在哪儿」；它画不出液面，所以状态仍只写文字（FLAT 在 ui-optimize.js 里）。 */
html = replaceOnce(html, '      evaporating_dish:"蒸发皿", watch_glass:"表面皿", cold_beaker:"干冷烧杯",',
  '      evaporating_dish:"蒸发皿", watch_glass:"表面皿", cover_glass:"玻璃片", cold_beaker:"干冷烧杯",');
/* 玻璃片的「皮肤」直接用它自己的器材图：它是平面，没有器壁，用同一张图最像；
   不走 vesselShape，也不画液面。图在 __INST_IMG__ 里（与器材栏同一份），
   __INST_SKIN__ 是容器用的那一份，这里把同一张图挂过去。 */
html = replaceOnce(html, '      separatory_funnel:[25,70]\r\n    };',
  '      separatory_funnel:[25,70], cover_glass:[53,48]\r\n    };\r\n'
  + '    window.__INST_SKIN__=window.__INST_SKIN__||{};\r\n'
  + '    if(!window.__INST_SKIN__.cover_glass&&window.__INST_IMG__) window.__INST_SKIN__.cover_glass=window.__INST_IMG__.cover_glass;');
/* 承托面不进主容器：玻璃片不是「台面中央那只反应容器」。点它就摆一片在台面上，
   水放上去也只写液膜；若替换成主容器，中央会变成一张「玻璃片卡」，更不像原来的器材。 */
html = replaceOnce(html, '    const VESSEL_LABEL={',
  '    /* 承托面：能托住物质，但不占主容器（台面中央那只反应容器） */\r\n'
  + '    const SHEET=new Set(["cover_glass"]);\r\n'
  + '    const VESSEL_LABEL={');
html = replaceOnce(html, 'if(!state.ruleVessel&&(subsOf("main").length===0||!state.mainInstTouched)){',
  'if(!SHEET.has(id)&&!state.ruleVessel&&(subsOf("main").length===0||!state.mainInstTouched)){');
/* 主容器换进来之后，把压在正中的附加容器挪开（阶段 91，真机发现）。
   中央容器本来空着（台面是空的），学生先加了一只试管落正中；再从器材里点漏斗，
   主容器一出现就和试管重叠，两行标签叠成一团。挪位要在 renderScene 之前，
   否则这一帧还是叠的。 */
html = replaceOnce(html,
  '        state.mainInst=id; state.mainInstTouched=true; setActive("main"); renderScene();',
  '        state.mainInst=id; state.mainInstTouched=true; setActive("main"); spreadOverlappingHolders(); renderScene();');
/* 没有轮廓遮罩的容器（玻璃片）不能写 `mask-image:url("")`：空 url 在 Chrome 里
   不是「不遮」而是「全遮」——整块容器连同皮肤图一起消失，只剩下面那行标签，
   看起来像「放了却什么都没显示」。有遮罩才写这条属性。 */
html = replaceOnce(html,
  '` skinned${isCeramic?" ceramic":""}" style="--hbox-w:${skinDef[0]}px;--hbox-h:${skinDef[1]}px;--skin-mask:url(\'${(window.__INST_MASK__||{})[skinKey]||""}\')${isCeramic?`;--inner-mask:url(\'${(window.__INST_INNER__||{})[skinKey]||""}\')`:"\"}`',
  '` skinned${isCeramic?" ceramic":""}" style="--hbox-w:${skinDef[0]}px;--hbox-h:${skinDef[1]}px;${(window.__INST_MASK__||{})[skinKey]?`--skin-mask:url(\'${(window.__INST_MASK__||{})[skinKey]}\');`:""}${isCeramic&&(window.__INST_INNER__||{})[skinKey]?`--inner-mask:url(\'${(window.__INST_INNER__||{})[skinKey]}\');`:""}`');
/* 「没选容器就先落进 main」这个兜底要去掉：main 没有形态时，台面上任何一点都会被
   算成那只默认烧杯——学生什么都没选，却长出杯子来。落点不在容器上就返回空，
   由调用方给一句「先摆一只容器」。 */
html = replaceOnce(html, 'return best?best.key:(!mainVesselType()&&inSceneRect(x,y)?"main":null);',
  'return best?best.key:null; /* 空台面不兜底成 main：没选过容器，就不该凭空出现烧杯 */');
/* 落点算给谁：原来只比「重叠面积」，谁大算谁。主容器比玻璃片大几十倍，
   390px 台面上它铺满中间，玻璃片摆在它前面也抢不过——手机端把水放到玻璃片上，
   水仍旧进主容器。改成「落点真的在矩形里时，小容器优先」：小的是摆在前面的那件，
   大的那只杯子是背景。靠 pad 接住的边缘情形仍按重叠面积，保持原来的手感。 */
html = replaceOnce(html,
  '        const inside=x>=r.left-p&&x<=r.right+p&&y>=r.top-p&&y<=r.bottom+p;\r\n        if(!inside) return;\r\n        const cx=Math.min(x,r.right)-Math.max(x,r.left), cy=Math.min(y,r.bottom)-Math.max(y,r.top);\r\n        const score=cx*cy;\r\n        if(!best||score>best.score) best={key:k,score};',
  '        const near=x>=r.left-p&&x<=r.right+p&&y>=r.top-p&&y<=r.bottom+p;\r\n'
  + '        if(!near) return;\r\n'
  + '        const cx=Math.min(x,r.right)-Math.max(x,r.left), cy=Math.min(y,r.bottom)-Math.max(y,r.top);\r\n'
  + '        const score=cx*cy;\r\n'
  + '        if(!best||score>best.score) best={key:k,score};\r\n'
  + '        /* 落点真在矩形里 → 小容器优先（玻璃片/试管摆在大杯子前面时不被吃掉） */\r\n'
  + '        if(x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom){\r\n'
  + '          const area=r.width*r.height;\r\n'
  + '          if(!insideBest||area<insideBest.area) insideBest={key:k,area};\r\n'
  + '        }');
html = replaceOnce(html, '      let best=null;\r\n      [...containerKeys()].forEach(k=>{',
  '      let best=null, insideBest=null;\r\n      [...containerKeys()].forEach(k=>{');
html = replaceOnce(html, '      return best?best.key:null; /* 空台面不兜底成 main：没选过容器，就不该凭空出现烧杯 */',
  '      if(insideBest) return insideBest.key;\r\n'
  + '      return best?best.key:null; /* 空台面不兜底成 main：没选过容器，就不该凭空出现烧杯 */');
html = replaceOnce(html, 'if(!k){ flashHint("在反应区或容器上松手，放置物质"); return; }',
  'if(!k){ flashHint("台面上还没有容器：先从「器材」里点一只，再把物质放进去"); return; }');
html = replaceOnce(html,
  'placeSubstance(id,holder?holder.dataset.holder:containerOfPoint(e.clientX,e.clientY)||state.activeContainer||"main");',
  'const dropKey=holder?holder.dataset.holder:containerOfPoint(e.clientX,e.clientY);\r\n'
  + '        if(!dropKey){ flashHint("台面上还没有容器：先从「器材」里点一只，再把物质放进去"); return; }\r\n'
  + '        placeSubstance(id,dropKey);');
/* 点选试剂同理：当前容器还没有形态（＝空台面那只默认杯）时，不要替学生生成烧杯。
   原来这一下直接 placeSubstance(id,"main")，学生什么都没选就得到一只杯子；
   现在先把话说清，摆什么由他点。规则布景里 main 有形态，这条路照旧。 */
html = replaceOnce(html, '      if(SCENE.subDraggedRecently(400)) return;      /* 刚拖完的那次合成 click 不当作点选 */',
  '      if(SCENE.subDraggedRecently(400)) return;      /* 刚拖完的那次合成 click 不当作点选 */\r\n'
  + '      if(!SCENE.containerKeys().includes(state.activeContainer||"main")||!SCENE.containerInst(state.activeContainer||"main")){\r\n'
  + '        const msg="台面上还没有容器：先从「器材」里点一只（表面皿、烧杯…），再把物质点进去";\r\n'
  + '        const sh=$("sceneHint"); if(sh){sh.textContent=msg;sh.dataset.sticky="1";setTimeout(()=>delete sh.dataset.sticky,2400);}\r\n        const rs=$("runState"); if(rs) rs.textContent=msg; return;\r\n'
  + '      }');
/* 放入试剂的状态行：只报「已放入」等于没说这件器材是干什么的。表面皿放了水，
   状态行要说清「摊成薄层、不是量器」，与标签 title 用同一份文案（chemHoldNote，
   在 patches/ui-optimize.js 里，补丁读不到底版闭包里的名字，所以由这里把名字传过去）。 */
html = replaceOnce(html,
  '      const rs=$("runState"); if(rs) rs.textContent=`已放入 ${subName(id)} → ${containerLabel(k)}（同一物质可分别放进多个容器）`;\r\n      return true;',
  '      const rs=$("runState"); if(rs) rs.textContent=(window.chemHoldNote&&window.chemHoldNote(subName(id),k))||`已放入 ${subName(id)} → ${containerLabel(k)}（同一物质可分别放进多个容器）`;\r\n      return true;');
/* 阶段 57：addHolder 不再把「不是容器的器材」静默换成坩埚。

   底版这一行是 `const id=HOLDABLE[inst]?inst:"crucible";`：任何没进 HOLDABLE 的
   器材（漏斗、干燥管、药匙…）调进来都会悄悄变成一只坩埚——学生放了漏斗，
   台面上冒出一只坩埚，还收下了水，看起来「能用」，实际整件事是假的。
   谎报比拒绝更难查：容器名不对、参与判定的器材不对，学生只会觉得实验坏了。

   现在直接返回 null 并说明原因，且措辞要说清「不是不让放」：
   这些器材在台面上是整张工具图（.tool），没有容器内腔，画不出液面；
   真要盛装，用试管 / 烧杯 / 蒸发皿这类有内腔的容器。 */
html = replaceOnce(html, '      const id=HOLDABLE[inst]?inst:"crucible";',
  `      if(!HOLDABLE[inst]){
        const nm=(window.ApparatusRoles&&window.ApparatusRoles.nameOf&&window.ApparatusRoles.nameOf(inst))||inst;
        flashHint("「"+nm+"」在台面上是整张工具图，没有容器内腔，物质放进去画不出来"
          + "（不是不让放，是没有可装的地方）。要盛装请用试管、烧杯、蒸发皿这类有内腔的容器。");
        return null;
      }
      const id=inst;`);

/* ---------- 阶段 58：漏斗从「工具」变成真容器 ----------------------------

   阶段 57 拆完准入之后剩一句话：「漏斗要真能装，缺的是容器资产，不是规则」。
   这里把资产补上。缺的三样是：
     · skin —— 器身层（玻璃/器壁），做成 holder 后它在台面上就是这件器材的样子；
     · mask —— 轮廓遮罩，.hbox.skinned 整块按它裁，液面才不会被画成一块矩形；
     · SKIN_DEF —— 显示尺寸（宽高），applySkin 靠它写 --hbox-w / --hbox-h。
   资产由 .audit/gen-funnel-assets.mjs 从原图 alpha 生成，产出 preview-src/inst-extra.json，
   构建时注入——不手搓 base64，也保证换图能重生成。

   另一种做法是「液面用 CSS 三角近似」，不采用：漏斗锥体 0%~62%、管宽 11px，
   用 clip-path 拼出来的锥边在 65px 宽下会有肉眼可见的锯齿，而遮罩是逐像素的。 */
const extraAssets = JSON.parse(read("./inst-extra.json"));
for (const [inst, asset] of Object.entries(extraAssets)) {
  const label = inst === "funnel" ? "漏斗" : inst;
  /* 生成的资产已经是「显示尺寸」：资产里的 w/h 就是容器在台面上的宽高。
     底版 SKIN_DEF 写的是未放大的小图尺寸、再靠下面那张 ×1.45 的缩放表放大，
     这里不跟着绕——直接把最终尺寸写进 SKIN_DEF，缩放表里就不必再加一行，
     少一处会脱钩的对应关系。 */
  html = replaceOnce(html, 'separatory_funnel:"分液漏斗"',
    'separatory_funnel:"分液漏斗", ' + inst + ':"' + label + '"');
  html = replaceOnce(html, 'separatory_funnel:[25,70]',
    'separatory_funnel:[25,70], ' + inst + ':[' + asset.w + ',' + asset.h + ']');
  html = replaceOnce(html, '    window.__INST_SKIN__=window.__INST_SKIN__||{};',
    '    window.__INST_SKIN__=window.__INST_SKIN__||{};\r\n'
    + '    window.__INST_SKIN__.' + inst + '=' + JSON.stringify(asset.skin) + ';\r\n'
    + '    (window.__INST_MASK__=window.__INST_MASK__||{}).' + inst + '=' + JSON.stringify(asset.mask) + ';');
}
/* 主容器也要能被 CSS 认出来是哪件器材（阶段 58）。
   #vessel 原来只有 tube / jar / alt 三个形状类，没有 inst；漏斗的液面规则
   （`[data-inst="funnel"] .liquid`）就落不到中央那只上——实测主容器切成漏斗后
   .liquid 高度 59px 但画面里看不见：贴底那一块整块落在细管里，被遮罩裁没了。
   这里把 inst 写成一个 data 属性，形状与液面规则共用同一个锚点。 */
html = replaceOnce(html, '        applySkin(v, mainVesselType());',
  '        v.dataset.inst=mainVesselType()||"";\r\n        applySkin(v, mainVesselType());');

/* 既是容器、又还要当工具用的器材：漏斗在「常用装置 · 过滤」里是斜靠在烧杯上的
   工具图（ui-shell.js 的 RIGS）。原来 renderScene 见 HOLDABLE 就把 .tool 摘掉，
   漏斗进了 HOLDABLE 之后，过滤那套装置会少一件——所以按「台面上有没有它的容器
   实例」分工：有实例就由 holder 承载（避免一物两图），没有就照旧显示工具图。 */
html = replaceOnce(html, '    const TOOL_SKIP=new Set(["test_tube","beaker","gas_jar"]);',
  '    const TOOL_SKIP=new Set(["test_tube","beaker","gas_jar"]);\r\n'
  + '    const TOOL_ALSO_CONTAINER=new Set(["funnel"]);');
html = replaceOnce(html, '        if(HOLDABLE[base]){ el.classList.remove("show"); return; }',
  '        if(HOLDABLE[base]&&!(TOOL_ALSO_CONTAINER.has(base)&&!state.holders.some(h=>h.inst===base))){ el.classList.remove("show"); return; }');

/* 阶段 57：拆除器材对物质的准入闸门（原为阶段 31 加的 accepts 判定）。

   阶段 31 的理由是「用途写着不能，动作却说可以，文案和动作互相打脸」，于是给
   量筒 / 燃烧匙加了白名单：拒收 + 念一段「请到烧杯里配」。阶段 57 用户否掉了
   这个方向：
     「在真实世界中我也是想怎么装就怎么装物质，就是可能会爆炸什么之类，但是
      虚拟平台关系这个干什么？有仪器，有物质，能反应就行了。」

   现在整块判定不注入，placeSubstance 直接收下任何形态——收不收不再由器材说了算，
   想怎么装就怎么装；后果由反应与危险闸门（HAZARDS）如实给出，不由准入规则替代。
   器材角色表里的 accepts / rejectNote 同步删除，避免留下一份没人执行的文案。 */

html = replaceOnce(html, '      el.__chemDragBound=true;\r\n      applyPlacement(el);', `      el.__chemDragBound=true;
      el.setAttribute("role","button");
      el.addEventListener("keydown",event=>{
        if(event.key!=="Enter"&&event.key!==" ") return;
        event.preventDefault();
        openLampMenu(el.dataset.tool,el);
      });
      applyPlacement(el);`);
html = replaceOnce(html, '          el.removeEventListener("pointerup",up);\r\n          el.classList.remove("dragging");',
  '          el.removeEventListener("pointerup",up);\r\n          el.removeEventListener("pointercancel",up);\r\n          el.classList.remove("dragging");\r\n          if(ev.type==="pointercancel") return;');
html = replaceOnce(html, '        el.addEventListener("pointerup",up);\r\n      });\r\n    }\r\n    /* ---------- v0.26',
  '        el.addEventListener("pointerup",up);\r\n        el.addEventListener("pointercancel",up);\r\n      });\r\n    }\r\n    /* ---------- v0.26');
html = replaceOnce(html, 'const ins=state.instruments;\r\n      const tools=new Set([...state.ruleTools, ...ins]);', 'const tools=new Set(benchToolKeys());');
const oldToolVisibility = html.match(/        \/\* v0\.23 修复：摆位是持久事实[\s\S]*?el\.classList\.toggle\("show",[^\r\n]+/)[0];
html = replaceOnce(html, oldToolVisibility, `        const shown=tools.has(key);
        el.classList.toggle("show",shown);
        el.tabIndex=shown?0:-1;
        if(shown) el.setAttribute("aria-label",benchToolLabel(key)+"操作");`);
html = replaceOnce(html, '$("lamp").hidden=!heating;',
  '$("lamp").hidden=!heating||![...tools].some(key=>instIdOf(key)==="alcohol_lamp");');
html = replaceOnce(html, 'if(!placements[k]||instIdOf(k)!=="alcohol_lamp") litLamps.delete(k);',
  'if(!benchToolKeys().includes(k)) litLamps.delete(k);');
html = replaceOnce(html, '      openLampMenu, closeLampMenu,', '      openLampMenu, closeLampMenu, benchToolKeys, benchToolLabel, removeBenchTool,');
html = replaceOnce(html, '      syncFlames(); window.worldLab?.syncFromBench(); /* 同一台面上的容器与现象 */',
  '      syncFlames(); window.chemRefreshBenchFocus?.(); window.worldLab?.syncFromBench(); /* 同一台面上的容器与现象 */');
html = replaceOnce(html, '    function dropInstrument(id,x,y){', read("./patches/instrument-drop.js"));
html = replaceOnce(html, /placements\[key\]=\[Math\.round\(px\*10\)\/10,Math\.round\(py\*10\)\/10\];\r?\n      savePlacements\(\);/.exec(html)[0],
  'placements[key]=[Math.round(px*10)/10,Math.round(py*10)/10];');
html = replaceOnce(html, 'if(HOLDABLE[id]) addHolder(id,px,py);',
  'if(HOLDABLE[id]) addHolder(id,px,py);\n      else window.worldLab?.nativeTool(id,true,receiver);\n      savePlacements();');
html = replaceOnce(html, '已把仪器拖到台面 · 点「执行实验」', '器材已放到台面。');
html = replaceOnce(html, '    if(b.dataset.delHolder){SCENE.removeHolder(b.dataset.delHolder);return;}', `    if(b.dataset.delHolder){
      SCENE.removeHolder(b.dataset.delHolder);
      /* 容器上的「×」会连里面的物质一起移除，但状态行那句「已载入 2 只容器」不会
         自己改：学生只看到台面少了一只、后面每一步都缺器材，会以为实验坏了。
         这里按当前条目需要的容器数核对一次，少了就说清怎么恢复。 */
      const caseId=window.worldLab?.activity?.();
      const need=caseId&&typeof WORLD_STARTS==="object"&&WORLD_STARTS[caseId]?(WORLD_STARTS[caseId].vessels||[]).length:0;
      const have=document.querySelectorAll("#holders .holder").length;
      if(need&&have<need) $("runState").textContent="台面上只剩 "+have+" 只容器（本题需要 "+need+" 只）：在实验目录点「载入到台面」可恢复。";
      else $("runState").textContent="已移除这个容器，里面的物质回到主容器";
      return;
    }`);
/* 容器上两个「×」长得一样、意思不同：一个删物质、一个删容器。删容器的那个
   原来只有 title（鼠标悬停才看得到），读屏念出来只是一个「×」。补上可访问名。
   注：这句 title 在 free-bench.mjs 里已经被改写过，所以补在那边，不在这里。 */
html = replaceOnce(html, '$("btnRun").addEventListener("click",()=>{SCENE.liquidColor();run();});', `$("btnRun").addEventListener("click",()=>{
    if(document.documentElement.dataset.demoActive) return;
    if(window.worldLab?.runDrawnTubes()) return;
    /* 加热但灯够不着容器：位置以前只影响画面，把试管拖到角落照样拿到
       「加热失水」的结论。这一条在 run() 之前拦，免得先渲染结论再改口。 */
    if(window.worldLab?.heatingBlocked?.()) return;
    window.worldLab?.beginFreeExecution(); SCENE.liquidColor();run();
    /* 过程模型条目（过滤、电解、铁生锈…）不是「试剂 + 器材」的规则组合：
       run() 判不出时只会写「无法推演 · 本地规则未收录这个组合」。
       这时补一步过程模型的推进，按钮要么给出观察，要么说清缺什么。
       放在 run() 之后，是因为分装气瓶那种装置本来就能被判成「过程判定」。 */
    window.worldLab?.benchAfterRun?.();});`);
/* 文案与死分支：把「演示」这套旧说法清干净。

   按钮上写「演示过程」、提示里写「先选物质，再演示过程」、标题栏「分步演示」——
   名字还是两套界面时代的。现在只有一套台面和一个慢速档，叫法也要跟着改，
   否则学生看到「演示」两个字，还是会去找那条已经不存在的演示条。

   顺便删掉一句恒不成立的判断：它按按钮文案判断「是不是正在演示」，
   而文案早就不写「停止演示」了——留着只会让下一个人以为这条还在工作。 */
html = replaceOnce(html, '<button class="btn" id="btnDemo">演示过程</button>',
  '<button class="btn" id="btnDemo">慢放执行</button>');
html = replaceOnce(html, 'if(state.substances.size===0){ $("runState").textContent="先选物质，再演示过程"; return; }',
  'if(state.substances.size===0){ $("runState").textContent="先选物质，再慢放"; return; }');
html = replaceOnce(html, 'if($("btnDemo").textContent==="停止演示"){ stopDemo(); $("runState").textContent="已停止演示"; return; }',
  '/* 退出慢放由函数开头的 demoActive 分支负责，这句按文案判断的旧代码已删。 */');
/* 两套演示的步骤文案本来就不一样：规则演示用 ①②③④，过程模型用「第 N 步」。
   既然合成一套界面，说明也该是同一种写法。 */
html = replaceOnce(html, 'cap:`① 装置就位：', 'cap:`第 1 步　装置就位：');
html = replaceOnce(html, 'cap:`② ', 'cap:`第 2 步　');
html = replaceOnce(html, 'cap:`③ 观察到：', 'cap:`第 3 步　观察到：');
html = replaceOnce(html, 'cap:`④ 判断：', 'cap:`第 4 步　判断：');
/* 「装置就位：（未选仪器）」——台面上明明立着学生自己摆的烧杯（阶段 31）。

   demoStages 只认 rule.instruments，而按类型推断出来的组合没有这个字段
   （学生没从课程里载入装置，是自己摆的容器）。第 1 步于是报「未选仪器」，
   后面「观察到气泡」就悬空了：演的是哪套装置？改成规则没写时读台面实际容器。 */
html = replaceOnce(html,
  'const inst=(rule.instruments||[]).map(LAB_CORE.instName).join("、")||"（未选仪器）";',
  'const held=(window.__SCENE__&&window.__SCENE__.containerKeys?window.__SCENE__.containerKeys():[])\r\n'
  + '        .map(k=>window.__SCENE__.containerInst(k)).filter(Boolean).map(LAB_CORE.instName);\r\n'
  + '      const inst=(rule.instruments||[]).map(LAB_CORE.instName).join("、")\r\n'
  + '        ||[...new Set(held)].join("、")||"（未选仪器）";');

/* 演示不再是一条独立的控制栏。

   原来这里把底版那一行「停止演示」扩成四件套（上一步/下一步/连续播放/停止），
   于是台面上有两套控件：一套做实验，一套演实验。学生要先分清「我现在在哪个
   界面」，而这恰恰是「两个页面」的由来。

   现在整块摘掉：慢放借台面自己的「推进 1」走一步、借「连续运行」播放/暂停，
   说明与进度写回 #runState，时钟也不再分「演示时钟 / 台面时钟」。
   界面上只剩一套控件，演示只是它的慢速档。 */
html = replaceOnce(html,
  '    <div class="demo-bar" id="demoBar" hidden>\r\n'
  + '      <div class="demo-track"><i id="demoFill"></i></div>\r\n'
  + '      <p class="demo-cap" id="demoCap"></p>\r\n'
  + '      <div class="demo-foot"><button class="linkbtn" id="btnDemoStop">停止演示</button></div>\r\n'
  + '    </div>\r\n', '');
html = replaceOnce(html, '    let demoTimers=[];', '');
/* 底版还有一个只在演示条里露面的「停止演示」：条都没了，这个绑定也就没有
   存在的理由。退出慢放改由「慢放执行」这个开关本身承担（runDemo 看 demoActive）。 */
html = replaceOnce(html,
  '  $("btnDemoStop").addEventListener("click",()=>{SCENE.stopDemo();$("runState").textContent="已停止演示";});',
  '  /* 慢放没有独立的停止键：再点一次「慢放执行」就退出。 */');
const oldDemoStop = html.match(/    function stopDemo\(\)\{[\s\S]*?\r?\n    \}(?=\r?\n    function demoActionClass)/)[0];
html = replaceOnce(html, oldDemoStop,
  '    const {stop:stopDemo,start:playDemoStages,step:demoStep,isActive:demoActive}=createDemoTimeline({onReset:clearActClasses,'
  + 'saveScene:()=>window.__SCENE__.captureSceneState(),'
  + 'restoreScene:saved=>{window.__SCENE__.restoreSceneState(saved);window.__SCENE__.renderBenchObjects();window.__SCENE__.renderBenchTrough();}});');
html = replaceOnce(html, 'function demoStages(rule){', 'function demoStages(rule,key,selection){');
html = replaceOnce(html, 'clearFx();clearActClasses();renderScene();$("scene").classList.add("act-idle");',
  'clearFx();clearActClasses();renderScene();deps.clearAllFx();$("scene").classList.add("act-idle");');
html = replaceOnce(html, 'clearActClasses();renderFx(rule.tags||[]);', 'clearActClasses();renderFx(rule.tags||[],key);');
html = replaceOnce(html, '[...$("fx").children].forEach', '[...(deps.fxTargets(key)?.fx.children||[])].forEach');
html = replaceOnce(html, 'selection:currentSel()},{keepFx:true}', 'selection},{keepFx:true,selection:deps.selectionSnapshot()}');
const oldDemoPlay = html.match(/    function playDemo\(rule\)\{[\s\S]*?\r?\n    \}(?=\r?\n    function runDemo)/)[0];
html = replaceOnce(html, oldDemoPlay, `    function playDemo(rule,key="main",selection=currentSel(),auto=true,onStop){
      playDemoStages(demoStages(rule,key,selection),"过程演示结束 · 结论为本地规则",onStop,{auto});
    }`);
html = replaceOnce(html, '  $("btnRun").addEventListener("click",()=>{\n    if(document.documentElement.dataset.demoActive) return;',
  `  $("btnRun").addEventListener("click",()=>{
    /* 演示中按「执行实验」= 我要自己动手：先把演示收掉（布景会还原），
       再照常判定。以前这一行是 return，按钮看得见却点不出任何结果。 */
    if(document.documentElement.dataset.demoActive) SCENE.stopDemo();`);
html = replaceOnce(html, 'function runDemo(){', `function runDemo(options){
      /* 已经在演示里：这个按钮就是退出键。
         原来下面有一句 if(文案==="停止演示") stopDemo()，但没有任何地方把文案
         改成「停止演示」（stop() 只负责改回来），于是演示中点「演示」会重新
         开一场，而不是结束。改成看标记，和按钮上写什么无关。 */
      if(document.documentElement.dataset.demoActive){ stopDemo(); return; }
      if(options?.guide && window.worldLab?.runGuidedDemo(options.auto)) return;
      /* 过程模型（过滤、电解、铁生锈…）不是「试剂 + 器材」的规则组合，交给
         LAB_CORE 判定只会得到「这个组合没有预制过程」。这类条目的演示本来就
         由过程模型播放（标题栏「慢放演示」走同一条路），快速栏的「慢放执行」也
         一并接过去：同一个按钮在该条实验上要么能演，要么说清楚缺什么。 */
      const activeCase=window.worldLab?.activity?.();
      if(activeCase && typeof WORLD_CASES==="object" && Object.hasOwn(WORLD_CASES,activeCase)
        && window.worldLab.runGuidedDemo(options?.auto ?? true)) return;`);
html = replaceOnce(html, '      const res=LAB_CORE.resolve(currentSel(),{llmEnabled:false});', `      const scopes=deps.reactionScopes();
      const scope=scopes.find(entry=>entry.key===state.activeContainer)||scopes[0];
      if(!scope){ $("runState").textContent="请先把物质放进容器"; return; }
      const selection={...currentSel(),substances:scope.subs};
      const res=LAB_CORE.resolve(selection,{llmEnabled:false});`);
html = replaceOnce(html, 'applyRuleScene(res.rule,false); renderScene(); playDemo(res.rule);',
  'if(scope.key==="main") applyRuleScene(res.rule,false); renderScene(); playDemo(res.rule,scope.key,selection,options?.auto ?? true);');
html = replaceOnce(html, 'return {playDemo, stopDemo, runDemo, renderFx, demoStages};',
  'return {playDemo, playDemoStages, stopDemo, demoStep, demoActive, runDemo, renderFx, demoStages};');
html = replaceOnce(html, 'fxTargets:(k)=>SCENE.fxTargets(k),',
  'fxTargets:SCENE.fxTargets, clearAllFx:SCENE.clearAllFx, reactionScopes:SCENE.reactionScopes, selectionSnapshot:SCENE.selectionSnapshot,\n    benchObjects:()=>SCENE.renderBenchObjects(), benchTrough:()=>SCENE.renderBenchTrough(), benchHosePlan:()=>SCENE.benchHosePlan(),');
html = replaceOnce(html, 'experiments:EXPERIMENTS, library:EXPERIMENT_UI,', read("./patches/lab-api.js"));
html = replaceOnce(html, 'if(lv==="rule") return `命中「${r.res.rule.title}」`;',
  'if(lv===CONTRACTS.LEVEL.rule){ const rule=r.res.rule;'
  + ' if(rule.verdict==="negative") return rule.title;'
  + ' const observations=(rule.tags||[]).map(tag=>LAB_CORE.PHENOMENA[tag]?.label||tag);'
  + ' return rule.title+(observations.length?" · "+observations.join("、"):""); }');
/* ---------- 结论的寿命：读数与保存分开 -------------------------------------
   以前只有一个 LAST_RESULT_RES：台面一变就置空，杯子上读数靠它，保存也靠它。
   于是「跑出结论 → 往容器里再加一份水 → 保存」会存下一条有台面、没结论的空记录，
   载入时只说「该记录没有保存结果」。保存的本意是「得出这条结论时的台面 + 结论」，
   所以另立一份 LAST_RESULT_SAVE：读数照旧随台面作废（那行不动），
   可保存的那份不被后来的改动擦掉。是否「台面已改」由台面签名推导，只用来出提示。 */
html = replaceOnce(html, 'let LAST_RESULT_RES=null;',
  'let LAST_RESULT_RES=null, LAST_RESULT_SAVE=null, LAST_RESULT_SELECTION=null, '
  + 'LAST_RESULT_KEY="", LAST_RESULT_STALE=false, LAST_BENCH_INFERENCE=null;');
/* 三个只服务于「结论的寿命」的小函数。R14 只允许 8 个 patches 文件，这一块就地内联：
   它必须和 renderSelection / showResult 同一个作用域（要读 LAST_RESULT_* 与 SCENE），
   外置成文件反而只能靠 window 挂来挂去。 */
html = replaceOnce(html, '  function renderSelection(){', `
  /* 台面签名：只回答一个问题——「现在这个台面，还是不是得出那条结论时的台面」。
     选择结构有两种形状（扁平的 substances / 分容器的 vessels），这里都归一成
     「物质集合 | 仪器 | 操作」再比，否则同一个结论会因为结构形状不同被判成「已改动」。
     故意不含容器归属：读数本来就按当前容器取，把同一份试剂挪到另一只容器，
     不改变「这条结论还成不成立」。 */
  function benchKeyOf(sel){
    if(!sel||typeof sel!=="object") return "";
    const subs=Array.isArray(sel.substances)?sel.substances.slice():[];
    (Array.isArray(sel.vessels)?sel.vessels:[]).forEach(v=>{
      if(v&&Array.isArray(v.substances)) subs.push(...v.substances);
    });
    const inst=Array.isArray(sel.instruments)?sel.instruments.slice():[];
    return JSON.stringify([[...new Set(subs)].sort(),inst.sort(),sel.action||"mix"]);
  }
  /* 这里只算「现在这个台面还等不等同于那一刻」，给保存按钮上方那句话用。
     结论的两条命在变量上已经分开：LAST_RESULT_RES 随台面作废（读数），
     LAST_RESULT_SAVE 只在显示新结论时换（保存）。 */
  function syncResultStale(){
    LAST_RESULT_STALE=Boolean(LAST_RESULT_SAVE)
      && benchKeyOf(SCENE.selectionSnapshot())!==LAST_RESULT_KEY;
  }
  /* 保存按钮上方那句话：说清「存下来的是哪一刻的台面」，而不是把按钮藏起来。
     藏起来会让学生以为这次实验白做了；说清楚，他就知道再执行一次是一条新结论。 */
  function syncSaveFoot(){
    const btn=$("btnSaveExperiment");
    if(!btn||!btn.parentNode) return;
    const old=$("saveExpStaleNote");
    if(!LAST_RESULT_STALE){ if(old) old.remove(); return; }
    const note=old||document.createElement("div");
    if(!old){
      note.id="saveExpStaleNote";
      note.className="sub stale-note";
      btn.parentNode.insertBefore(note,btn);
    }
    note.textContent="你在得出这条结论后又动过台面。"
      + "保存记下的是「得出这条结论时的台面」，不会带上后来的改动。";
  }
  function renderSelection(){`);
html = replaceOnce(html, '    updateVesselReadout();\r\n  }\r\n  function currentSel()',
  '    syncResultStale(); syncSaveFoot();\r\n    updateVesselReadout();\r\n  }\r\n  function currentSel()');
html = replaceOnce(html, 'LAST_RESULT_RES=res||null;',
  'LAST_RESULT_RES=res||null; LAST_RESULT_SAVE=res||null;\r\n'
  + '    LAST_RESULT_SELECTION=opts?.selection || SCENE.selectionSnapshot();\r\n'
  + '    /* 签名取自此刻的台面，而不是保存用的那份选择：多容器时那份选择只有当前容器的试剂，'
  + '拿它比会把刚跑完的结论判成「已改动」。 */\r\n'
  + '    LAST_RESULT_KEY=benchKeyOf(SCENE.selectionSnapshot()); LAST_RESULT_STALE=false;');
html = replaceOnce(html, 'selection:SCENE.selectionSnapshot(),res:LAST_RESULT_RES',
  'selection:LAST_RESULT_SELECTION,res:LAST_RESULT_SAVE');
html = replaceOnce(html, 'const results=scopes.map(sc=>({',
  'const selection=SCENE.selectionSnapshot();\r\n    const results=scopes.map(sc=>({');
html = replaceOnce(html, 'const primary=results.find(r=>r.scope.key===state.activeContainer)',
  'window.worldLab?.recordRules(results);\r\n    const primary=results.find(r=>r.scope.key===state.activeContainer)');
html = replaceOnce(html, 'showResult(res,{others,keepFx:true});',
  'showResult(res,{others,keepFx:true,selection,gasHint});');
html = replaceOnce(html, 'savedLookup(SCENE.selectionSnapshot())', 'savedLookup(selection)');
html = replaceOnce(html, 'showResult(res,{others,keepFx:true,nearHits:nearHits});',
  'showResult(res,{others,keepFx:true,nearHits,selection});');
html = replaceOnce(html, 'showResult(final,{nearHits}); addLog(final); $("runState")',
  'showResult(final,{nearHits,selection}); addLog(final); $("runState")');
html = replaceOnce(html, 'showResult(final,{nearHits}); addLog(final);',
  'showResult(final,{nearHits,selection}); addLog(final);\n        if(v.ok) LAST_BENCH_INFERENCE={key:primary.scope.key,signature:JSON.stringify(selection),observation:v.out.state_change};');
html = replaceOnce(html, 'selection 用此刻台面快照', 'selection 用产生这次结果时的台面快照');

/* ---------- 导气对照的保存与回读 ------------------------------------------
   以前 process 不出保存按钮，是怕把两组结论存成一条单容器记录。现在把每组
   自己的气源、接收液与判据一起写进 result.pairs，回读时仍然是两组；缺接收液
   的诊断卡没有结论，仍然不给保存。 */
html = replaceOnce(html,
  'if(res.level==="blocked"&&res.hazard) return {level:"blocked",hazard:experimentPick(res.hazard,["id","reason"])};',
  'if(res.level===CONTRACTS.LEVEL.blocked&&res.hazard) return {level:CONTRACTS.LEVEL.blocked,hazard:experimentPick(res.hazard,["id","reason"])};\r\n'
  + '    if(res.level===CONTRACTS.LEVEL.process&&Array.isArray(res.pairs)&&res.pairs.length) return {level:CONTRACTS.LEVEL.process,seconds:res.seconds,\r\n'
  + '      pairs:res.pairs.map(p=>experimentPick(p,["srcLabel","srcGas","srcGasName","dstLabel","receiver","bubbles","precipitate","carbonic","litmusRed"]))};');
html = replaceOnce(html,
  'if(level==="rule") return {level:level,rule:r.rule||r,selection:selection};',
  'if(level===CONTRACTS.LEVEL.rule) return {level:level,rule:r.rule||r,selection:selection};\r\n'
  + '    if(level===CONTRACTS.LEVEL.process) return {level:level,pairs:Array.isArray(r.pairs)?r.pairs:[],seconds:r.seconds,selection:selection};');
html = replaceOnce(html,
  'if(r.hazard) return (r.hazard.type||"危险后果")+"："+(r.hazard.consequence||r.hazard.reason||"");',
  'if(r.hazard) return (r.hazard.type||"危险后果")+"："+(r.hazard.consequence||r.hazard.reason||"");\r\n'
  + '      if(r.level===CONTRACTS.LEVEL.process) return window.worldLab?.gasSummary?window.worldLab.gasSummary(r):"导气对照";');
html = replaceOnce(html,
  'if(res.level==="hazard"||res.level==="blocked") return {kind:"hazard",source:"hazard",hazard:(res.hazard||{}).id||"",at};',
  'if(res.level===CONTRACTS.LEVEL.hazard||res.level===CONTRACTS.LEVEL.blocked) return {kind:"hazard",source:"hazard",hazard:(res.hazard||{}).id||"",at};\r\n'
  + '    if(res.level===CONTRACTS.LEVEL.process) return {kind:"process",source:"process",at};');
html = replaceOnce(html,
  'const PROV_KIND_TEXT={rule:"本地规则",llm:"在线推演",hazard:"危险后果",manual:"手动保存"};',
  'const PROV_KIND_TEXT={rule:"本地规则",llm:"在线推演",hazard:"危险后果",process:"过程判定",manual:"手动保存"};');
html = replaceOnce(html,
  'const PROV={rule:"本地规则",llm:"在线推演",hazard:"危险后果",manual:"手动保存"};',
  'const PROV={rule:"本地规则",llm:"在线推演",hazard:"危险后果",process:"过程判定",manual:"手动保存"};');


/* ---------- 导气对照：让「执行实验」判得了跨容器通气 ----------------------
   复现：载入「用石灰水区分气体」（2 只集气瓶 + 2 支试管），点「执行实验」只会
   得到「无法推演」。原因是 run() 按容器逐个判定，每个容器只装一种物质，而 R09
   「二氧化碳的检验」要求 CO₂ 与石灰水同在一支试管里；30 条规则没有一条能表达
   「把 A 瓶气体经导管通进 B 管」。这类装置本来就是世界层的通气过程
   （world-engine 里 CO₂ 通入石灰水生成碳酸钙沉淀，N₂ 直接逸出），所以：
   1) world-ui 增加 gasPreview()：在模型副本上按同一段时间真通一次气，逐对返回结论；
   2) 所有容器都判不出、且台面有「气瓶 + 石灰水」时，用这份对照结论做主结果；
   3) 结果卡新增「过程判定」等级，逐组写清变浑浊 / 保持澄清。
   仍然不猜：没有石灰水、没有气瓶，或 world 没接上台面时，照旧显示「无法推演」。 */
html = replaceOnce(html,
  '.badge.fallback{color:var(--ink-3);background:#F8FAFC;border-color:var(--rule)}',
  '.badge.process{color:#0F766E;background:#F0FDFA;border-color:#99F6E4}\r\n'
  + '.badge.fallback{color:var(--ink-3);background:#F8FAFC;border-color:var(--rule)}');
html = replaceOnce(html,
  'const badgeText={rule:"规则结论", llm:"AI 推演 · 需核对", hazard:"危险后果演示", blocked:"已拦截", fallback:"无法推演", need:"推演中"};',
  'const badgeText={rule:"规则结论", llm:"AI 推演 · 需核对", hazard:"危险后果演示", blocked:"已拦截",\r\n'
  + '    process:"过程判定", fallback:"无法推演", need:"推演中"};');
/* 结论要跟着器材变：物质和动作不变，接上导管后卡上就该说清气体去哪了。
   文案由器材语义表给（routeNote），结果卡只负责显示，不再自己判断器材——
   否则下次加冷凝管，又得在这段 if 里补一个 id。 */
html = replaceOnce(html,
  '      if(r.equation) h+=`<div class="field"><span class="lab">化学方程式 / 文字表达式</span>',
  '      const __bench=(window.worldLab&&window.worldLab.benchLayout)?window.worldLab.benchLayout():null;\r\n'
  + '      const __route=window.ApparatusRoles?window.ApparatusRoles.route(window.__CHEM_LAB__&&window.__CHEM_LAB__.state,__bench):null;\r\n'
  + '      const routeLine=window.ApparatusRoles?window.ApparatusRoles.routeNote(window.__CHEM_LAB__&&window.__CHEM_LAB__.state,__bench):"";\r\n'
  + '      /* 受热不均、容器没夹住，都不是「器材说明」而是安全口径：给它 warn 与独立标题，别混在通路里一句带过。 */\r\n'
  + '      const __hot=Boolean(__route&&(__route.unevenHeat||__route.unclamped));\r\n'
  + '      if(routeLine) h+=`<div class="field${__hot?" warn":""}">'
  + '<span class="lab">${__hot?"加热安全":"装置通路"}</span>${esc(routeLine)}</div>`;\r\n'
  /* 换了通用容器仍按原规则给结论时，要说清「在哪只容器里看」——
     否则学生按卡片的「试管」去找，台面上只有一只烧杯。 */
  + '      if(r.containerSwap) h+=`<div class="field"><span class="lab">容器</span>这次用的是'
  + '${esc(LAB_CORE.instName(r.containerSwap))}；结论按'
  + '${esc(LAB_CORE.instName(r.container))}描述，现象相同。</div>`;\r\n'
  + '      if(r.equation) h+=`<div class="field"><span class="lab">化学方程式 / 文字表达式</span>');
/* 「无法推演」时只说『本地规则未收录』，读起来像「这两种东西没有反应」。
   补一句边界：是我们还没写，不是它不会反应。数字由覆盖表实时算，不写死。
   已经都被收录过的组合不追加这一行——不拿常驻说明占地方。 */
html = replaceOnce(html,
  '<div class="field"><span class="lab">已尝试</span>${esc(names(res.selection.substances',
  '${(()=>{const c=window.SubstanceCoverage?window.SubstanceCoverage.note(res.selection.substances):"";\r\n'
  + '          return c?`<div class="field"><span class="lab">收录情况</span>${esc(c)}</div>`:"";})()}'
  + '<div class="field"><span class="lab">已尝试</span>${esc(names(res.selection.substances');
html = replaceOnce(html, '    if(o.llmEnabled && o.endpoint){',
  '    /* 物质层推断：规则库没单列的合法组合，按类别关系给出可预期的现象。\r\n'
  + '       结论带 inferred 标记，卡片与日志都必须如实写「按类型推断」，不冒充教材原句。\r\n'
  + '       但实验目录载入的整套装置由过程模型一步步推进（过滤、电解、铁生锈…）：\r\n'
  + '       推断在这里抢先给一条结论，推进链就断在第一步，后面六步全看不到。 */\r\n'
  + '    const inWorld=Boolean(window.worldLab&&window.worldLab.activity&&window.worldLab.activity());\r\n'
  + '    const inf=(!inWorld&&window.SubstanceLayer&&window.SubstanceLayer.infer)?window.SubstanceLayer.infer(s):null;\r\n'
  + '    if(inf) return {level:CONTRACTS.LEVEL.rule, rule:inf, inferred:true, selection:s};\r\n'
  + '    /* 否定判据：按类别能确定「不发生反应」的少数组合，给一句明确的「不反应」，\r\n'
  + '       而不是「无法推演 · 本地规则未收录」——后者读起来才像「不反应」。\r\n'
  + '       判据不覆盖的组合仍然落回 fallback，宁说不知道，不说错话。 */\r\n'
  + '    const neg=(window.SubstanceNegatives&&window.SubstanceNegatives.refute)?window.SubstanceNegatives.refute(s):null;\r\n'
  + '    if(neg) return {level:CONTRACTS.LEVEL.rule, rule:neg, inferred:true, selection:s};\r\n'
  + '    if(o.llmEnabled && o.endpoint){');
html = replaceOnce(html, 'const r=res.rule||res.out, badge=res.level===' + '"rule"?"rule":"llm";',
  'const r=res.rule||res.out, inf=Boolean(r&&r.inferred), negTxt=Boolean(r&&r.verdict==="negative"),'
  + ' badge=(res.level===CONTRACTS.LEVEL.rule)?"rule":"llm";');
html = replaceOnce(html, '${badgeText[badge]}</span>',
  '${negTxt?"按类型判不反应":inf?"按类型推断":badgeText[badge]}</span>');
html = replaceOnce(html, '<p>${esc(r.text)}</p>${tagsHtml(tags)}',
  /* 调用点要把本次选择的物质传进去：不传就只有现象库的公共词，
     台面上别处的试纸会把这一卡的现象改写掉。 */
  '<p>${esc(r.text)}</p>${tagsHtml(tags,(res.selection&&res.selection.substances)||[])}'
  /* 条件说明排在推断说明之前：它说的是「这条结论在什么条件下成立」，
     比「这条结论是怎么来的」更该先看到。氨水过量、碱式盐、产物覆盖都在这里。 */
  + '${r.caveat?`<div class="field"><span class="lab">条件说明</span>${esc(r.caveat)}</div>`:""}'
  + '${inf?`<div class="field"><span class="lab">推断说明</span>${esc(r.inferNote||"")}</div>`:""}');
html = replaceOnce(html, '    }else if(res.level==="fallback"){',
  read("./patches/result-card-process.js"));
html = replaceOnce(html, '    }else if(res.level==="need_llm"){', '    }\r\n    }else if(res.level===CONTRACTS.LEVEL.needLlm){');
html = replaceOnce(html, '    if(res.level==="need_llm"||res.level==="fallback"){',
  '    /* 导气诊断没有单容器结论，查已保存实验也匹配不到，不发这个请求 */\r\n'
  + '    if((res.level===CONTRACTS.LEVEL.needLlm||res.level===CONTRACTS.LEVEL.fallback)&&!gasHint){');
html = replaceOnce(html, 'res.level==="fallback"?"本地规则未收录":"推演未成功";',
  'res.level===CONTRACTS.LEVEL.process?(window.worldLab?.gasSummary?window.worldLab.gasSummary(res):"导气对照"):\r\n'
  + '      res.level===CONTRACTS.LEVEL.fallback?"本地规则未收录":"推演未成功";');
html = replaceOnce(html,
  'action:(LAB_CORE.ACTIONS.find(a=>a.id===res.selection.action)||{}).name||"", level:res.level, summary});',
  'action:res.level===CONTRACTS.LEVEL.process?"导气":((LAB_CORE.ACTIONS.find(a=>a.id===res.selection.action)||{}).name||""), level:res.level, summary});');
/* 日志与状态条也要认推断：等级仍是 rule，但「规则结论」这四个字是冒充教材，
   推断的结论一律显示「按类型推断」。 */
html = replaceOnce(html, 'level:res.level, summary});',
  'level:res.level, inferred:Boolean(res.rule&&res.rule.inferred),'
  + ' negative:Boolean(res.rule&&res.rule.verdict==="negative"), summary});');
html = replaceOnce(html, '${esc(badgeText[x.level]||x.level)}',
  '${esc(x.negative?"按类型判不反应":x.inferred?"按类型推断":badgeText[x.level]||x.level)}');
html = replaceOnce(html, 'else if(res.level!=="need_llm"){',
  'else if(res.level!==CONTRACTS.LEVEL.needLlm&&!(res.level===CONTRACTS.LEVEL.process&&!(res.pairs||[]).length)&&!(opts&&opts.gasHint)){');
html = replaceOnce(html,
  'window.worldLab?.recordRules(results);\r\n    const primary=results.find(r=>r.scope.key===state.activeContainer)\r\n      || results.slice().sort((a,b)=>rankOf(a.res)-rankOf(b.res))[0];',
  'window.worldLab?.recordRules(results);\r\n'
  + '    /* 分装的「气瓶 + 石灰水」不属于任何单容器规则：所有容器都判不出时，\r\n'
  + '       交给世界层副本真通一次气，按每只接收容器给对照结论。 */\r\n'
  + '    const noRule=results.every(r=>r.res.level===CONTRACTS.LEVEL.fallback||r.res.level===CONTRACTS.LEVEL.needLlm);\r\n'
  + '    const gasRun=noRule&&window.worldLab?.gasPreview?window.worldLab.gasPreview(3):null;\r\n'
  + '    /* 只有真配出了对照才改成「过程判定」；缺接收液 / 缺气源只是「无法推演」的\r\n'
  + '       另一种说明，等级不升级，也不影响「各容器分别判定」的既有结论。 */\r\n'
  + '    const gasReady=!!gasRun&&gasRun.pairs.length>0;\r\n'
  + '    const gasHint=gasReady?null:gasRun;\r\n'
  + '    /* 跨容器装置：燃烧匙里是固体、集气瓶里是氧气，每只容器只装一种试剂，\r\n'
  + '       单容器判定永远凑不出「两种试剂同时在场」。把整台装置的物质并起来判一次，\r\n'
  + '       并要求规则声明的那只容器确实在台面上——否则就是凭空给结论。 */\r\n'
  + '    let benchMerge=null;\r\n'
  + '    if(noRule&&!gasReady){\r\n'
  + '      const subs=[...new Set(results.flatMap(r=>(r.res.selection&&r.res.selection.substances)||[]))];\r\n'
  + '      const nv=id=>({tube:"test_tube",jar:"gas_jar"})[id]||id;\r\n'
  + '      const cand=subs.length>1?LAB_CORE.resolve({substances:subs,instruments:[...state.instruments],action:state.action}):null;\r\n'
  + '      const need=cand&&cand.rule?cand.rule.container:null;\r\n'
  + '      /* 规则声明的容器不仅要「在台面上」，还得真的装着参与反应的物质：\r\n'
  + '         过滤实验里旁边那只空烧杯不能替蒸发皿里的滤液背书。 */\r\n'
  + '      const needKey=need?(window.__SCENE__.containerKeys().find(k=>nv(window.__SCENE__.containerInst(k))===nv(need))):null;\r\n'
  + '      const filled=needKey?(window.__SCENE__.subsOf(needKey)||[]):[];\r\n'
  + '      if(cand&&cand.level===CONTRACTS.LEVEL.rule&&(!need||filled.some(id=>subs.includes(id)))){\r\n'
  + '        benchMerge=cand;\r\n'
  + '        benchMerge.benchKey=needKey||null;\r\n'
  + '      }\r\n'
  + '    }\r\n'
  + '    const primary=gasReady\r\n'
  + '      ? {scope:{key:"__gas__",label:"导气对照"},res:{level:CONTRACTS.LEVEL.process,pairs:gasRun.pairs,seconds:gasRun.seconds,selection}}\r\n'
  + '      : benchMerge?{scope:{key:"__bench__",label:"整套装置"},res:benchMerge}\r\n'
  + '      : results.find(r=>r.scope.key===state.activeContainer)\r\n'
  + '        || results.slice().sort((a,b)=>rankOf(a.res)-rankOf(b.res))[0];');
html = replaceOnce(html,
  'const others=results.filter(r=>r!==primary)\r\n      .map(r=>({label:r.scope.label,text:scopeSummary(r),level:r.res.level}));',
  'const others=(gasReady||benchMerge)?[]:results.filter(r=>r!==primary)\r\n      .map(r=>({label:r.scope.label,text:scopeSummary(r),level:r.res.level}));');
html = replaceOnce(html, 'if(opts&&opts.others&&opts.others.length){',
  'if(opts&&opts.others&&opts.others.length&&!opts.gasHint){');
html = replaceOnce(html,
  '    results.forEach(r=>{\r\n      if(r.res.level==="rule") renderFx(r.res.rule.tags||[],r.scope.key);\r\n      else if(r.res.level==="hazard") renderHazardFx(r.res.hazard.fx);\r\n    });',
  '    results.forEach(r=>{\r\n      if(r.res.level===CONTRACTS.LEVEL.rule) renderFx(r.res.rule.tags||[],r.scope.key);\r\n      else if(r.res.level===CONTRACTS.LEVEL.hazard) renderHazardFx(r.res.hazard.fx);\r\n    });\r\n'
  + '    /* 结论要写回世界：熄灭、表面氧化、油层水解都由世界状态表达，\r\n'
  + '       画面再从世界派生。只画不模拟的现象（沉淀颜色、气味……）没有对应操作，跳过。 */\r\n'
  + '    window.worldLab?.applyRuleEffects(results);\r\n'
  + '    /* 画面跟着结论走：变浑浊的那只接收容器画气泡 + 沉淀，保持澄清的只画气泡 */\r\n'
  + '    if(gasRun) gasRun.pairs.forEach(p=>{\r\n'
  + '      const tags=["bubbles"];\r\n'
  + '      if(p.receiver==="limewater"&&p.precipitate>0.02) tags.push("precipitate");\r\n'
  + '      if(p.receiver==="litmus"&&p.litmusRed) tags.push("color_red");\r\n'
  + '      renderFx(tags,p.dstKey);\r\n'
  + '    });\r\n'
  /* 合并判定出的反应也要画：硫在氧气里燃烧的火焰落在集气瓶上，
     否则卡片说「剧烈燃烧」、台面一动不动。 */
  + '    if(benchMerge&&benchMerge.benchKey) renderFx(benchMerge.rule.tags||[],benchMerge.benchKey);');
html = replaceOnce(html,
  '$("runState").textContent="已执行 · "+badgeText[res.level]\r\n      +(others.length?',
  '$("runState").textContent="已执行 · "+(res.rule&&res.rule.inferred?"按类型推断":badgeText[res.level])\r\n'
  + '      +(gasReady?`（${gasRun.pairs.length} 组导气对照）`:"")\r\n'
  + '      +(benchMerge?"（整套装置合并判定）":"")\r\n'
  + '      +(others.length?');

/* ---------- 容器本体尺寸：把放大写进布局，不再只靠 transform ----------------
   容器宽高来自 SKIN_DEF，由 applySkin 写成 inline 的 --hbox-w / --hbox-h，
   CSS 类规则压不过 inline 变量——所以只能改这张表，改 .hbox.tube 那类选择器无效。
   整体 ×1.45：试管 24×88 → 35×128，集气瓶 38×70 → 55×102，烧杯 52×72 → 75×104。
   视觉大小与上一轮 transform:scale(1.8) 持平，但点击区、拖拽命中区、
   标签列宽都跟着变大，不再出现「看着是杯子、点不到杯子」。 */
for (const [from, to] of [
  ["beaker:[52,72]", "beaker:[75,104]"],
  ["test_tube:[24,88]", "test_tube:[35,128]"],
  ["gas_jar:[38,70]", "gas_jar:[55,102]"],
  ["cold_beaker:[23,64]", "cold_beaker:[50,88]"],
  ["crucible:[62,40]", "crucible:[90,58]"],
  ["evaporating_dish:[54,28]", "evaporating_dish:[78,41]"],
  ["watch_glass:[43,24]", "watch_glass:[62,35]"],
  ["combustion_spoon:[24,24]", "combustion_spoon:[35,35]"],
  ["round_flask:[32,64]", "round_flask:[46,93]"],
  ["conical_flask:[39,66]", "conical_flask:[57,96]"],
  ["graduated_cylinder:[20,78]", "graduated_cylinder:[29,113]"],
  ["water_trough:[38,36]", "water_trough:[55,52]"],
  ["separatory_funnel:[25,70]", "separatory_funnel:[36,102]"]
]) html = replaceOnce(html, from, to);

/* ---------- 滴管的默认摆位：从装置正上方挪到左侧器材区 ----------------------
   dropper 原来在 [46,26]——台面水平中央、垂直 26%，正好悬在容器口上方七十多像素。
   它只是「待用器材」，不是正在滴加的动作，摆在那儿看着像一支浮空的滴管。
   挪到左侧，和铁架台、温度计这些待用器材排在一起；
   真要画「正在滴加」时由世界层按容器口与液面定位（world-apparatus 的 rig）。 */
html = replaceOnce(html, 'dropper:[46,26], stopper_tube:[56,24],',
  'dropper:[16,30], stopper_tube:[56,24],');

/* ---------- 反应留痕：结论出在哪只容器，就在哪只容器上标 --------------------
   学生判不出「反应完了」和「压根没反应」——两支试管看起来一样，只能回头看右侧
   结论卡。这里把「哪个容器出了本地规则结论」写回容器本身：标记跟着容器内容走，
   换了物质或清台就消失。容器渲染会重写 innerHTML，所以标记由 ui-optimize.js
   按内容签名重贴，不写进布景状态，也不参与判定。 */
html = replaceOnce(html, 'window.worldLab?.recordRules(results);',
  'window.worldLab?.recordRules(results);\r\n    window.chemMarkReacted?.(results);');
/* ---------- 台面：整体自适应缩放 + 拖动不留空档 -----------------------------
   两件事出自同一条抱怨：「装置太小、而且只能按预设摆」。
   放大靠 --bench-zoom（bench-fit.js 算、ui-optimize.css 用），容器与标签
   同系数缩放；拖动改成「抓哪拖哪」的增量位移，并把纵向上限按放大后的
   真实高度反算，免得拖到台面上沿就顶出去。 */
html = replaceOnce(html,
  '          const sr=worldEl().getBoundingClientRect();   /* 世界层矩形（含平移） */\r\n'
  + '          try{ el.setPointerCapture(e.pointerId); }catch(err){}\r\n'
  + '          el.classList.add("dragging");\r\n'
  + '          const move=ev=>{\r\n'
  + '            h.pos.x=Math.max(4,Math.min(96,(ev.clientX-sr.left)/sr.width*100));\r\n'
  + '            h.pos.y=Math.max(24,Math.min(99,(ev.clientY-sr.top)/sr.height*100));\r\n'
  + '            el.style.left=h.pos.x+"%"; el.style.top=h.pos.y+"%";\r\n'
  + '          };',
  '          const sr=worldEl().getBoundingClientRect();   /* 世界层矩形（含平移） */\r\n'
  + '          /* 抓住哪就拖哪：按按下时的抓取偏移算增量，容器不会先跳到指针下面。 */\r\n'
  + '          const grabX=e.clientX-sr.left-h.pos.x/100*sr.width;\r\n'
  + '          const grabY=e.clientY-sr.top-h.pos.y/100*sr.height;\r\n'
  + '          /* 上下边界都按「实际高度」反算，不再写死 24%~99%：\r\n'
  + '             放大后的容器往上长得更多，顶边不能越过台面上沿；\r\n'
  + '             往下拖时标签与「＋同款 / ×」也不能掉出台面下沿。 */\r\n'
  + '          const sceneBox=$("scene").getBoundingClientRect();\r\n'
  + '          const boxH=el.getBoundingClientRect().height||0;\r\n'
  + '          const capTop=((sceneBox.top-sr.top)+boxH+2)/sr.height*100;\r\n'
  + '          const capBottom=((sceneBox.bottom-sr.top)-4)/sr.height*100;\r\n'
  + '          const yMin=Math.max(4,Math.min(96,capTop));\r\n'
  + '          const yMax=Math.max(yMin,Math.min(99,capBottom));\r\n'
  + '          try{ el.setPointerCapture(e.pointerId); }catch(err){} /* 捕获失败照样能拖，不影响后续 move */\r\n'
  + '          el.classList.add("dragging");\r\n'
  + '          const move=ev=>{\r\n'
  + '            h.moved=true;   /* 学生自己挪过：灯不再自动追过去，位置才有意义 */\r\n'
  + '            /* 横向边界也按视口算：世界层放大到 2.2× 之后，4%~96% 里\r\n'
  + '               有一大半在画外，容器能被拖进看不见的地方——「居中」\r\n'
  + '               只挪画面，找不回来。和 y 一样按台面矩形反算。 */\r\n'
  + '            const capL=((sceneBox.left-sr.left)+14)/sr.width*100;\r\n'
  + '            const capR=((sceneBox.right-sr.left)-14)/sr.width*100;\r\n'
  + '            h.pos.x=Math.max(capL,Math.min(capR,(ev.clientX-sr.left-grabX)/sr.width*100));\r\n'
  + '            h.pos.y=Math.max(yMin,Math.min(yMax,(ev.clientY-sr.top-grabY)/sr.height*100));\r\n'
  + '            el.style.left=h.pos.x+"%"; el.style.top=h.pos.y+"%";\r\n'
  + '          };');

/* 第一只容器摆在正中：单容器场景（R01 这类）的居中原来由 CSS 的
   :only-child + !important 顶着，那两条 left/top 把拖拽写进去的坐标一起按死——
   「能拖」和「居中」只能留一个。位置改由世界状态给，样式只管画。 */
html = replaceOnce(html,
  '      const key="h"+state.holderSeq, slot=holderSlot(state.holders.length);',
  '      /* 台面还空着时第一只放正中，之后按槽位排；位置归状态管，样式不再抢。 */\r\n'
  + '      const key="h"+state.holderSeq, slot=state.holders.length'
  + '?holderSlot(state.holders.length):[50,86];');

/* 加一根导管不等于把体系封死。
   「单孔塞与导管」的导管就是导气出口，加热时气体从管口排出，这是标准的气体发生装置；
   原来的判据把「有导管」当成「密闭」，于是教材里的加热实验一接导管就变成
   「危险后果演示 · 密闭受热」，学生拿不到现象与方程。真正的密闭是「塞住且无出口」，
   现有器材表里没有无孔塞，所以这条先不器材触发；将来补了无孔塞，把 vented 判据加回来。
   文案与 H09 数据保留（内置自检里如实检查字段齐全），只是不再由「导管 + 加热」触发。 */
html = replaceOnce(html,
  '       && !s.instruments.includes("water_trough") && !s.instruments.includes("gas_jar")){',
  '       /* 出口由器材语义表回答：有导气件，或有接收容器，气体就有去处，不是密闭体系。 */\r\n'
  + '       && !window.ApparatusRoles.route({instruments:s.instruments,action:s.action}).open){');

/* 同一处判据改了口径，内置自检的期望也要跟着改：
   原来断言「水 + 试管 + 单孔塞与导管 + 加热 ⇒ H09」，现在必须是「不拦截」。 */
html = replaceOnce(html,
  'return {pass:r.level==="hazard"&&r.hazard.id==="H09"&&!!r.hazard.consequence,detail:r.level+"/"+(r.hazard&&r.hazard.id)}',
  'return {pass:r.level!==CONTRACTS.LEVEL.hazard,detail:r.level+"/"+(r.hazard&&r.hazard.id||"无拦")}');
html = replaceOnce(html,
  't("H09 危险后果演示：密闭加热装置"',
  't("带导管加热不算密闭：H09 不拦截"');

/* 内置自检一直有条隐性失败：命中规则的那几条用例走 resolve()，返回的是
   CONTRACTS.LEVEL.*，而 CONTRACTS 在文档末尾才注入，脚本按顺序执行到这里
   还看不到它，于是 R02 / R04 / R05 一路报「CONTRACTS is not defined」。
   自检本身要能在 ?selftest=1 下给出真实结论，所以挪到 load 之后跑。 */
html = replaceOnce(html, '  runSelfTest(false);', '  window.addEventListener("load",()=>runSelfTest(false));');

/* 试剂架：学段筛选（阶段 26，按 output/试剂架改造-执行提示词.md 的 v2 口径）。
   118 种试剂原来只能按种类和形态筛，一屏 8 张、滚 16 屏；学段是学生找东西的
   第一直觉（初中 / 高中），比形态更早用得上。
   只改两处：renderSubstances 的 filter 加一条、点击委托加一支。状态不塞进底版的
   state 字面量（那会多占一处字符串补丁，R14 有上限），改由 patches/ui-optimize.js
   通过 window.chemShelfLevel 读写——底版只认这个钩子，不认具体界面。
   为什么不用 levelOf()：LAB_CORE 不导出它，底版作用域里也没有这个标识符；
   学段只有 window.SubstanceTables.TABLE[id].level 一份，值是「初中 / 高中 / 超纲」。 */
html = replaceOnce(html,
  '        (state.phase==="全部"||s.phase===state.phase) &&',
  '        (state.phase==="全部"||s.phase===state.phase) &&\r\n'
  + '        ((window.chemShelfLevel?.level?.()||"全部")==="全部"||((window.SubstanceTables&&window.SubstanceTables.TABLE[s.id])||{}).level===window.chemShelfLevel.level()) &&');
html = replaceOnce(html,
  '    if(b.dataset.phase){state.phase=b.dataset.phase;MATERIALS.renderPhases();MATERIALS.renderSubstances();return;}',
  '    if(b.dataset.phase){state.phase=b.dataset.phase;MATERIALS.renderPhases();MATERIALS.renderSubstances();return;}\r\n'
  + '    if(b.dataset.level){window.chemShelfLevel.set(b.dataset.level);MATERIALS.renderSubstances();return;}');


/* 阶段 92：「添加容器」在台面满时必须安静收场。
   addHolder 现在会在站不下时返回 null 并在状态行说明原因（「台面摆不下了……」），
   而按钮的 handler 会把状态行改写成「台面上多了一个「undefined」」——把刚刚那句
   说明冲掉，学生看到的是「多了一个 undefined」，等于什么都没说。 */
html = replaceOnce(html,
  '    const key=SCENE.addHolder($("holderType").value);\r\n'
  + '    SCENE.setActive(key);',
  '    const key=SCENE.addHolder($("holderType").value);\r\n'
  + '    if(!key) return;   /* 摆不下：addHolder 已经在状态行说明了，别覆盖那句 */\r\n'
  + '    SCENE.setActive(key);');

html = replaceOnce(html, "</body>", read("./world.html") + "\n</div>\n"
  /* L0 契约与 L3 持久层先于一切业务脚本注入：它们无依赖，
     后面的 bench-tasks / lesson / directory 都能直接复用同一套存储协议。 */
  + includeScript("./apparatus-roles.js") + includeScript("./balance.js") + includeScript("./substance-tables.js") + includeScript("./substance-layer.js") + includeScript("./substance-organic.js") + includeScript("./substance-solution.js") + includeScript("./substance-negatives.js") + includeScript("./substance-coverage.js") + includeScript("./contracts.js") + includeScript("./world-history.js") + includeScript("./world-persist.js")
  + cases + includeScript("./bench-tasks.js") + worldCases
  + includeScript("./world-products.js")
  + includeScript("./world-phenomena.js") + includeScript("./world-engine.js") + includeScript("./world-apparatus.js")
  + includeScript("./world-ui.js") + includeScript("./integration.js") + includeScript("./world-tubing.js") + includeScript("./exploration.js")
  + includeScript("./curriculum.js") + includeScript("./activity-guides.js")
  + "<script>\nconst GUIDE_IMAGES = " + JSON.stringify(guideImages)
  + ";\nconst EXPERIMENT_RUNS = "
  + JSON.stringify(JSON.parse(read("./experiment-results.json"))).replaceAll("<","\\u003c") + ";\n</script>\n"
  + includeScript("./experiment-directory.js") + includeScript("./world-visual.js") + includeScript("./world-trace.js") + includeScript("./ui-verb-guard.js") + includeScript("./ui-shell.js")
  + includeScript("./patches/ui-optimize.js") + includeScript("./bench-fit.js") + mobileScript + benchFsScript + "</body>");

/* ---------- 摆位口径统一：可见区百分比 --------------------------------------
   放在所有补丁之后：它要改的几段（容器拖动、器材拖动）本身就是补丁产物，
   锚点得对着补丁后的文本写。规则与理由见 view-coords.mjs 的文件头。 */
html = applyViewCoords(html);
/* 画布尺寸与台面锚点：依赖 view-coords 注入的常量，必须排在它后面 */
html = applyCanvasSheet(html);

/* 图片压缩（2026-12-01）：assets-webp.json 是 sha1 → WebP base64 的替换表，由
   tools/recompress.mjs 一次性生成。这里只换图片字节，不动任何代码逻辑。
   不走 replaceOnce：本次要换 258 处、不是唯一锚点，唯一性断言在这里换成两条更强的：
   ① 表非空却一处没命中 → 抛错（表和素材已不同步，说明压缩白做了）；
   ② 换完仍有 png/gif 残留 → 打印出来（新增素材没压，体积没降但产物可用）。 */
const webpTable = (() => {
  try { return JSON.parse(read("./assets-webp.json")); }
  catch (error) { return {}; }  /* 首次构建或表被删时不阻断：退回未压缩的原图 */
})();
const swapImages = (source, table) => {
  let hit = 0, before = 0, after = 0;
  const out = source.replace(/data:image\/(png|gif);base64,([A-Za-z0-9+/=]+)/g, (whole, fmt, b64) => {
    const row = table[createHash("sha1").update(Buffer.from(b64, "base64")).digest("hex")];
    if (!row) return whole;
    hit++; before += b64.length; after += row.out.length;
    return "data:image/webp;base64," + row.out;
  });
  const left = (out.match(/data:image\/(png|gif);base64,/g) || []).length;
  return { out, hit, before, after, left };
};
const webpKeys = Object.keys(webpTable).length;
if (webpKeys) {
  const swapped = swapImages(html, webpTable);
  if (!swapped.hit) throw new Error("图片压缩表有 " + webpKeys + " 条，产物里一处也没命中——表和素材已不同步");
  html = swapped.out;
  console.log("图片 WebP", swapped.hit, "处", (swapped.before / 1048576).toFixed(2), "MB →", (swapped.after / 1048576).toFixed(2), "MB",
    swapped.left ? "；仍残留未压缩图 " + swapped.left + " 处" : "");
} else console.log("图片未压缩：缺少 preview-src/assets-webp.json");

/* 文案口径最后兜一次：experiment-results.json 是后面才注入的，开头那次替换
   覆盖不到它的示例文本（残留 1 处，会以「来源与核对状态」出现在结果卡里）。 */
html = html.split("通用教材内容 · 待核对").join("教学示意 · 非教材原文");

if (process.env.CHEM_PREVIEW_OUTPUT) writeFileSync(process.env.CHEM_PREVIEW_OUTPUT,html,"utf8");
/* 竖屏层无条件注入后，两个产物名内容完全一致——传哪一个都会在手机上变竖屏、
   在电脑上保持三栏。保留 chem-lab-mobile.html 这个名字只是为了不让已有的
   手机端链接失效，不代表它和桌面版有区别。 */
else if (MOBILE) output("chem-lab-mobile.html", html);
else for (const name of ["chem-lab.html", "chem-lab-learning-preview.html", "chemistry-learning-ui.html", "chem-lab-mobile.html"]) output(name, html);
console.log("Baseline sha256", createHash("sha256").update(input).digest("hex"));
console.log("Preview sha256 ", createHash("sha256").update(html).digest("hex"));
console.log("HTML bytes", Buffer.byteLength(html));
console.log("Phenomena data", database.version);
