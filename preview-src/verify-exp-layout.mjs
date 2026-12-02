/* 器材位置随记录走：保存时快照进 provenance，载入时位置回来。
   两端各验一次，不看提示文案，只看数据与坐标。 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const ART = process.env.CHEM_ARTIFACT || "D:/mime/Documents/ChatGPT/化学html/chem-lab.html";
const folder = mkdtempSync(join(tmpdir(), "chem-expl-"));
const chrome = spawn("C://Program Files//Google//Chrome//Application/chrome.exe",
  ["--headless=new", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=" + folder, "about:blank"], { stdio: "ignore" });
const delay = ms => new Promise(r => setTimeout(r, ms));
let ws;
const fail = [];
const check = (ok, label, extra = "") => {
  console.log((ok ? "  PASS " : "  FAIL ") + label + (extra ? "  " + extra : ""));
  if (!ok) fail.push(label);
};
try {
  let port = "";
  for (let n = 0; n < 80 && !port; n++) { await delay(75); try { port = readFileSync(join(folder, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]; } catch { port = ""; } }
  const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  ws = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const p = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { p.get(m.id)?.(m); p.delete(m.id); } };
  const cdp = (m, q = {}) => new Promise(res => { p.set(++id, res); ws.send(JSON.stringify({ id, method: m, params: q })); });
  const ev = async x => {
    const r = await cdp("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
    const d = r.result;
    if (d.exceptionDetails) throw Error(d.exceptionDetails.exception?.description || d.exceptionDetails.text);
    return d.result.value;
  };
  await cdp("Page.enable"); await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.navigate", { url: pathToFileURL(ART).href });
  await delay(4500);

  console.log("— 准备：清台后摆两只容器 —");
  await ev(`(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));const S=window.__SCENE__;
    document.querySelectorAll("#holders .holder").forEach(h=>S.removeHolder(h.dataset.holder));
    await s(300); S.addHolder("test_tube"); await s(400); S.addHolder("beaker"); await s(600);
    WorldPersist.write("chemLabLocalLibrary", []); return 1;})()`);
  await delay(400);

  /* 真实拖动第一只：位置必须来自用户动作，不能是我们直接改 state 造出来的 */
  const before = await ev(`(()=>{const h=document.querySelectorAll("#holders .holder")[0];
    const b=h.querySelector(".hbox").getBoundingClientRect();
    const sc=document.getElementById("scene").getBoundingClientRect();
    return {key:h.dataset.holder,x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2),left:sc.left,width:sc.width};})()`);
  const want = Math.round(before.left + before.width * 0.32);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: before.x, y: before.y, button: "left", clickCount: 1 });
  for (let i = 1; i <= 6; i++) { await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: before.x + (want - before.x) * i / 6, y: before.y, button: "left" }); await delay(40); }
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: want, y: before.y, button: "left", clickCount: 1 });
  await delay(500);

  const saved = await ev(`(()=>{const S=window.__SCENE__;const b=S.captureBench();
    const fallback={vessels:b.holders.map(h=>({inst:h.inst,substances:[]})),instruments:b.instruments,action:"mix"};
    return {bench:b, sel:(typeof S.selectionSnapshot==="function"?S.selectionSnapshot():fallback)};})()`);
  console.log("  保存前位置：" + JSON.stringify(saved.bench.holders.map(h => [h.key, h.pos.x.toFixed(2), h.pos.y.toFixed(2)])));
  console.log("  selection：" + JSON.stringify(saved.sel));

  console.log("\n— 第 1 段：保存时把快照写进 provenance —");
  const posted = await ev(`(async()=>{
    const res=await fetch("/api/experiments",{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({title:"布局验收",selection:${JSON.stringify(saved.sel)},status:"candidate",provenance:{kind:"manual"}})});
    const body=await res.json();
    const got=WorldPersist.read("chemLabLocalLibrary"); const list=got.ok?got.data:[];
    const rec=list[list.length-1]||{};
    return {ok:res.ok,id:body.id||rec.id,hasBench:!!(rec.provenance&&rec.provenance.bench),
      pos:(rec.provenance&&rec.provenance.bench?rec.provenance.bench.holders:[]).map(h=>[h.key,+h.pos.x.toFixed(2),+h.pos.y.toFixed(2)]),
      sel:rec.selection};})()`);
  check(posted.ok, "保存请求走通（本机兜底）", "id=" + posted.id);
  check(posted.hasBench, "记录里带上了台面快照");
  check(JSON.stringify(posted.pos) === JSON.stringify(saved.bench.holders.map(h => [h.key, +h.pos.x.toFixed(2), +h.pos.y.toFixed(2)])),
    "快照里的坐标与保存时一致", JSON.stringify(posted.pos));

  console.log("\n— 第 2 段：把台面打乱，再走「载入」—");
  const scrambled = await ev(`(()=>{const S=window.__SCENE__;
    S.restoreBench({...S.captureBench(),holders:S.captureBench().holders.map((h,i)=>({...h,pos:{x:8+i*40,y:90}}))},false);
    [...document.querySelectorAll("#holders .holder")].forEach((el,i)=>{el.style.left=(8+i*40)+"%";el.style.top="90%";});
    return S.captureBench().holders.map(h=>[h.key,+h.pos.x.toFixed(2),+h.pos.y.toFixed(2)]);})()`);
  console.log("  打乱后：" + JSON.stringify(scrambled));

  const restored = await ev(`(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));const S=window.__SCENE__;
    const got=WorldPersist.read("chemLabLocalLibrary"); const rec=(got.ok?got.data:[]).slice(-1)[0];
    const btn=document.createElement("button"); btn.dataset.expLoad=rec.id; btn.style.display="none";
    document.body.appendChild(btn); btn.click(); await s(60);
    S.loadExperiment(rec.selection); await s(500);
    const st=S.captureBench();
    const instOf=new Map(st.holders.map(h=>[h.key,h.inst]));
    const dom=[...document.querySelectorAll("#holders .holder")].map(h=>[h.dataset.holder,h.style.left,h.style.top,instOf.get(h.dataset.holder)]);
    return {dom,state:st.holders.map(h=>[h.key,h.inst,+h.pos.x.toFixed(2),+h.pos.y.toFixed(2)]),
      count:document.querySelectorAll("#holders .holder").length, stateCount:st.holders.length,
      offset:st.vesselOffset};})()`);
  console.log("  载入后 style：" + JSON.stringify(restored.dom));
  console.log("  载入后 state：" + JSON.stringify(restored.state));

  /* 期望值按容器种类取：载入时第一只被当成主容器，不占 holder 位，
     编号会重排，用 key 比会错配。 */
  const wantByInst = new Map(saved.bench.holders.map(h => [h.inst, h.pos]));
  check(restored.count === restored.stateCount, "画面上的容器数与 state 一致", restored.count + " / " + restored.stateCount);
  const domOk = restored.dom.every(([, left, top, inst]) => {
    const target = wantByInst.get(inst);
    if (!target) return false;
    return Math.abs(parseFloat(left) - target.x) < 0.05 && Math.abs(parseFloat(top) - target.y) < 0.05;
  });
  check(restored.dom.length > 0 && domOk, "画面上的 left/top 与保存时一致（不是只改了 state）",
    JSON.stringify(restored.dom.map(([k, l, t, i]) => [i, l, t])));
  /* 主容器不占 holder 位：它站在哪由 vesselOffset 决定，编号重排也拿得到 */
  check(JSON.stringify(saved.bench.vesselOffset || null) === JSON.stringify(restored.offset || null),
    "主容器的偏移也回来了", JSON.stringify(restored.offset));

  console.log(fail.length ? "\n结果：FAIL " + fail.length + " 项 —— " + fail.join(" / ") : "\n结果：全部通过");
  process.exit(fail.length ? 1 : 0);
} finally {
  /* 收尾失败不该盖过验收结论：连接已经断了、进程已经退了，两种都是正常结局 */
  try { ws?.close(); } catch { /* 已经断开 */ }
  try { chrome.kill(); } catch { /* 已经退出 */ }
}
