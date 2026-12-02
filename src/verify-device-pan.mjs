/* 真机尺寸（394×689 dpr3.25）单指拖整张纸：pan 跟随、页面不滚、灯与容器同步、松手不回弹、
   刷新后保持、点容器仍能选中。只读，不改产线数据。 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const ART = process.env.CHEM_ARTIFACT || ((process.env.CHEM_ROOT || process.cwd()) + "/chem-lab.html");
const W = Number(process.env.PW || 394), H = Number(process.env.PH || 689), DPR = Number(process.env.PDPR || 3.25);

const folder = mkdtempSync(join(tmpdir(), "chem-real-"));
const browser = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ["--headless=new", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=" + folder, "about:blank"], { stdio: "ignore" });
const delay = ms => new Promise(r => setTimeout(r, ms));
let ws, cdp, ev;
const fail = [], pass = [];
const check = (name, ok, detail) => { (ok ? pass : fail).push(name + (detail ? "（" + detail + "）" : "")); };

try {
  let port = "";
  for (let n = 0; n < 80 && !port; n++) { await delay(75); try { port = readFileSync(join(folder, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]; } catch { port = ""; } }
  const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  ws = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const p = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { p.get(m.id)?.(m); p.delete(m.id); } };
  cdp = async (m, q = {}) => { const r = await new Promise(res => { p.set(++id, res); ws.send(JSON.stringify({ id, method: m, params: q })); }); if (r.error) throw Error(JSON.stringify(r.error)); return r.result; };
  ev = async x => { const r = await cdp("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error("JS: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };

  await cdp("Page.enable"); await cdp("Runtime.enable"); await cdp("Log.enable");
  const cancelLog = [];
  ws.addEventListener("message", e => {
    const m = JSON.parse(e.data);
    if (m.method === "Runtime.consoleAPICalled" && JSON.stringify(m.params.args).includes("pointercancel")) cancelLog.push(1);
  });
  await cdp("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DPR, mobile: true, screenOrientation: { type: "portraitPrimary", angle: 0 } });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const url = pathToFileURL(ART).href;
  const waitReady = async () => {
    for (let i = 0; i < 400; i++) { if (await ev("document.readyState==='complete' && !!window.__SCENE__").catch(() => false)) break; await delay(50); }
    await delay(1200);
  };
  /* 只清一次：第二次导航要能读到上次存的平移 */
  await cdp("Page.navigate", { url }); await waitReady();
  await ev("localStorage.clear()");
  await cdp("Page.navigate", { url }); await waitReady();

  /* 摆到实验台可见位置，加一只容器 */
  await ev(`(()=>{document.getElementById("labBench")?.scrollIntoView({block:"center"});return 1;})()`);
  await delay(600);
  await ev(`(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));
    document.getElementById("btnAddLamp")?.click(); await s(400);
    window.__SCENE__.addHolder("test_tube"); await s(800); return 1;})()`);

  const snap = () => ev(`(()=>{const ps=window.__SCENE__.panState();
    const rect=el=>{if(!el)return null;const r=el.getBoundingClientRect();
      return [Math.round(r.left*10)/10,Math.round(r.top*10)/10,Math.round(r.width),Math.round(r.height)];};
    const w=document.getElementById("sceneWorld");
    return {pan:[Math.round(ps.x*10)/10,Math.round(ps.y*10)/10],
      range:{x:[Math.round(ps.minX),0],y:[Math.round(ps.minY),0]},
      world:[Math.round(ps.world.w),Math.round(ps.world.h)],view:[Math.round(ps.view.w),Math.round(ps.view.h)],
      scene:rect(document.getElementById("scene")),sheet:rect(w),
      lamp:rect(document.querySelector('[data-tool="alcohol_lamp"]')),
      lamps:document.querySelectorAll('[data-tool^="alcohol_lamp"]').length,
      zoom:getComputedStyle(document.getElementById("scene")).getPropertyValue("--bench-zoom").trim(),
      holder:rect(document.querySelector("#holders .holder")),
      scrollY:Math.round(document.scrollingElement.scrollTop)};})()`);

  const a = await snap();
  /* 装监听：抓住拖动过程中是谁改了容器坐标 */
  await ev(`(()=>{window.__STYLELOG__=[];
    const mo=new MutationObserver(ms=>{for(const m of ms){
      const t=m.target; const ps=window.__SCENE__.panState();
      window.__STYLELOG__.push({el:(t.id?"#"+t.id:"."+(String(t.className||"")).split(" ")[0]),
        left:t.style.left, top:t.style.top, cls:String(t.className||""),
        pan:[Math.round(ps.x*10)/10,Math.round(ps.y*10)/10]});}});
    mo.observe(document.getElementById("holders"),{subtree:true,attributes:true,attributeFilter:["style","class"]});
    mo.observe(document.getElementById("sceneWorld"),{attributes:true,attributeFilter:["style"]});
    window.__MO__=mo; return 1;})()`);
  console.log("视口 " + W + "×" + H + " dpr" + DPR);
  console.log("画布 " + JSON.stringify(a.world) + " 取景框 " + JSON.stringify(a.view)
    + " → 宽高比 " + (a.world[0] / a.world[1]).toFixed(3) + " / 取景框 " + (a.view[0] / a.view[1]).toFixed(3));
  console.log("初始 pan " + JSON.stringify(a.pan) + " 可拖 x" + JSON.stringify(a.range.x) + " y" + JSON.stringify(a.range.y));
  console.log("灯 " + JSON.stringify(a.lamp) + "（" + a.lamps + " 盏） 容器 " + JSON.stringify(a.holder) + " scrollY " + a.scrollY + " zoom " + a.zoom);

  check("画布 16:9", Math.abs(a.world[0] / a.world[1] - 16 / 9) < 0.02, (a.world[0] / a.world[1]).toFixed(3));
  check("手机端可纵向拖", a.range.y[0] <= -150, JSON.stringify(a.range.y));

  const touch = (type, x, y) => cdp("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, radiusX: 12, radiusY: 12, force: 1, id: 1 }] });

  /* 空白处单指斜拖：向右上（负 px 向左、正 py 向下） */
  const box = await ev(`(()=>{const s=document.getElementById("scene").getBoundingClientRect();
    return {x:s.left+s.width*0.82,y:s.top+s.height*0.16};})()`);
  const DX = -70, DY = 60;
  await touch("touchStart", box.x, box.y);
  await delay(90);
  for (let i = 1; i <= 10; i++) { await touch("touchMove", box.x + DX * i / 10, box.y + DY * i / 10); await delay(30); }
  await touch("touchEnd", box.x + DX, box.y + DY);
  await delay(500);

  const b = await snap();
  const dPan = [b.pan[0] - a.pan[0], b.pan[1] - a.pan[1]];
  const dLamp = b.lamp && a.lamp ? [b.lamp[0] - a.lamp[0], b.lamp[1] - a.lamp[1]] : null;
  const dHolder = b.holder && a.holder ? [b.holder[0] - a.holder[0], b.holder[1] - a.holder[1]] : null;
  console.log("\n拖动 (−70,+60) 后 pan " + JSON.stringify(b.pan) + " Δpan " + JSON.stringify(dPan.map(v => Math.round(v * 10) / 10)));
  console.log("灯 Δ " + JSON.stringify(dLamp) + "  容器 Δ " + JSON.stringify(dHolder) + "  scrollY " + b.scrollY + "  zoom " + a.zoom + "→" + b.zoom);

  check("单指能拖动画布", Math.abs(dPan[0]) > 40 && Math.abs(dPan[1]) > 30, JSON.stringify(dPan.map(v => Math.round(v))));
  check("拖动时页面不滚", b.scrollY === a.scrollY, a.scrollY + "→" + b.scrollY);
  check("灯随整张纸移动", !!dLamp && Math.abs(dLamp[0] - dPan[0]) < 2 && Math.abs(dLamp[1] - dPan[1]) < 2, JSON.stringify(dLamp));
  check("容器随整张纸移动", !!dHolder && Math.abs(dHolder[0] - dPan[0]) < 2 && Math.abs(dHolder[1] - dPan[1]) < 2, JSON.stringify(dHolder));
  check("没有 pointercancel", cancelLog.length === 0, String(cancelLog.length));

  /* 诊断：容器层是否真的挂在世界层下、内联定位有没有被改写 */
  const diag = await ev(`(()=>{const h=document.querySelector("#holders .holder");
    const w=document.getElementById("sceneWorld");
    if(!h) return null;
    const chain=[]; let n=h;
    while(n&&n!==document.body){chain.push((n.id?"#"+n.id:"")+(n.className&&typeof n.className==="string"?"."+n.className.split(" ")[0]:""));n=n.parentElement;}
    const cs=getComputedStyle(w);
    return {chain:chain.slice(0,5), holderStyle:[h.style.left,h.style.top],
      holdersRect:(()=>{const r=document.getElementById("holders").getBoundingClientRect();return [Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)];})(),
      worldTransform:cs.transform, worldLeft:cs.left, worldTop:cs.top,
      worldRect:(()=>{const r=w.getBoundingClientRect();return [Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)];})()};})()`);
  console.log("诊断 容器链 " + JSON.stringify(diag?.chain) + " 内联 " + JSON.stringify(diag?.holderStyle));
  console.log("     世界层 transform " + diag?.worldTransform + " left/top " + diag?.worldLeft + "/" + diag?.worldTop + " rect " + JSON.stringify(diag?.worldRect));
  console.log("     #holders rect " + JSON.stringify(diag?.holdersRect));

  const slog = await ev("window.__STYLELOG__||[]");
  console.log("\n拖动期间 style 变更 " + slog.length + " 条：");
  slog.slice(0, 26).forEach(l => console.log("  " + l.el + (l.left || l.top ? " left=" + l.left + " top=" + l.top : "") + " @pan " + JSON.stringify(l.pan)));
  if (slog.length > 26) console.log("  …共 " + slog.length + " 条");

  await delay(1300);
  const c = await snap();
  console.log("1.3s 后 pan " + JSON.stringify(c.pan) + "（应保持）");
  check("松手不回弹", c.pan[0] === b.pan[0] && c.pan[1] === b.pan[1], JSON.stringify(c.pan));

  /* 刷新后平移是否保持 */
  await cdp("Page.navigate", { url }); await waitReady();
  await ev(`(()=>{document.getElementById("labBench")?.scrollIntoView({block:"center"});return 1;})()`);
  await delay(600);
  const d = await snap();
  console.log("刷新后 pan " + JSON.stringify(d.pan) + "  scrollY " + d.scrollY);
  check("刷新后平移保持", Math.abs(d.pan[0] - b.pan[0]) < 3 && Math.abs(d.pan[1] - b.pan[1]) < 3, JSON.stringify(d.pan) + " vs " + JSON.stringify(b.pan));

  /* 点容器：平移不能把点击吃掉 */
  const hp = await ev(`(()=>{const h=document.querySelector("#holders .holder");
    if(!h) return null; const r=h.getBoundingClientRect();
    return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  if (hp) {
    const before = await ev(`(()=>{const s=window.__SCENE__.state; return s?JSON.stringify(Object.keys(s).slice(0,3)):"n/a";})()`);
    await touch("touchStart", hp.x, hp.y);
    await delay(60);
    await touch("touchEnd", hp.x, hp.y);
    await delay(500);
    const selected = await ev(`(()=>{const h=document.querySelector("#holders .holder");
      return h?{cls:String(h.className),active:h.classList.contains("active")}:null;})()`);
    console.log("\n点容器 " + JSON.stringify([Math.round(hp.x), Math.round(hp.y)]) + " " + JSON.stringify(selected));
    check("拖过之后点容器仍能选中", selected?.active === true, JSON.stringify(selected));
  }

  console.log("\n=== 通过 " + pass.length + " ===");
  pass.forEach(n => console.log("  ✓ " + n));
  if (fail.length) { console.log("=== 失败 " + fail.length + " ==="); fail.forEach(n => console.log("  × " + n)); process.exitCode = 1; }
} finally {
  /* 页面崩了或 Chrome 先退出时 close 会抛「连接已关闭」；这时异常没有信息量，
     真正的原因在上面那条 check 里，这里再抛只会把结论盖掉。 */
  try { ws?.close(); } catch { /* 连接已断开，无需处理 */ }
  try { browser.kill(); } catch { /* 进程已退出，无需处理 */ }
}
