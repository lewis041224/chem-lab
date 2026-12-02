/* 手机视口（394×689，真机实测尺寸）下的台面摆位与容量。
   单独成一套，因为它必须「按手机视口加载页面」——在桌面页面上切 Emulation 量不准：
   切完 #scene 的宽度还是桌面残留值（实测同样容器能摆 5 只，真机视口只摆得下 3 只）。

   断言四件事，都是真机暴露过的：
   ① 三套常用装置摆出来的容器互不重叠（91 节：烧杯套在漏斗身上）；
   ② 每只容器的「× / ＋同款」都点得到（87/90/91 节：被器材图盖住，点了没反应）；
   ③ 标签不被台面底边裁掉（91 节：第二三行只剩半截）；
   ④ 摆满之后再点「添加容器」，停在原地并说清「这屏最多摆 N 只」（阶段 92）。
*/
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const ROOT = (process.env.CHEM_ROOT || process.cwd());
const SHOTS = join(ROOT, ".shots", "slots-mobile");
mkdirSync(SHOTS, { recursive: true });
const W = 394, H = 689;
const folder = mkdtempSync(join(tmpdir(), "chem-slots-"));
const chrome = spawn("C://Program Files//Google//Chrome//Application//chrome.exe",
  ["--headless=new", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=" + folder, "about:blank"], { stdio: "ignore" });
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, cdp, ev;
try {
  let port = "";
  for (let n = 0; n < 80 && !port; n++) { await delay(75); try { port = readFileSync(join(folder, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]; } catch { port = ""; } }
  const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  ws = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const p = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { p.get(m.id)?.(m); p.delete(m.id); } };
  cdp = async (m, q = {}) => { const r = await new Promise((res) => { p.set(++id, res); ws.send(JSON.stringify({ id, method: m, params: q })); }); if (r.error) throw Error(JSON.stringify(r.error)); return r.result; };
  ev = async (x) => { const r = await cdp("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) { const d = r.exceptionDetails; throw Error("JS: " + (d.exception?.description || d.text)); } return r.result.value; };
  await cdp("Page.enable"); await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 3.25, mobile: true });
  await cdp("Page.navigate", { url: pathToFileURL(join(ROOT, "chem-lab.html")).href });
  await delay(4500);

  /* 一次量完：横向 + 纵向都重叠才算压住；按钮逐只 elementFromPoint；标签越界 */
  const snap = `(()=>{
    const sc=document.getElementById("scene"), sr=sc?sc.getBoundingClientRect():null;
    const all=[...document.querySelectorAll("#holders .holder")].map(h=>{
      const b=(h.querySelector(".hbox")||h).getBoundingClientRect();
      const lb=h.querySelector(".hlabel"), lr=lb?lb.getBoundingClientRect():null;
      const dead=[];
      for(const btn of h.querySelectorAll(".htools .linkbtn")){
        const r=btn.getBoundingClientRect();
        if(!r.width||!r.height) continue;
        const hit=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
        if(!hit||!(hit===btn||btn.contains(hit)))
          dead.push((btn.textContent||"").trim()+"→"+(hit?hit.tagName+"."+(hit.className||""):"null"));
      }
      return {inst:h.dataset.inst,l:b.left,r:b.right,t:b.top,bt:b.bottom,
              labelBottom:lr?lr.bottom:null, dead};
    });
    const clash=[];
    for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++){
      const ox=Math.min(all[i].r,all[j].r)-Math.max(all[i].l,all[j].l);
      const oy=Math.min(all[i].bt,all[j].bt)-Math.max(all[i].t,all[j].t);
      if(ox>8&&oy>8) clash.push(all[i].inst+"↔"+all[j].inst);
    }
    const dead=all.filter(b=>b.dead.length).map(b=>b.inst+" 的 "+b.dead.join("/")+" 点不到");
    const clipped=sr?all.filter(b=>b.labelBottom!==null&&b.labelBottom>sr.bottom-2)
      .map(b=>b.inst+" 标签底 "+Math.round(b.labelBottom)+" > 台面底 "+Math.round(sr.bottom)):[];
    return {n:all.length, insts:all.map(b=>b.inst), clash, dead, clipped, sceneH:Math.round(sr?sr.height:0)};
  })()`;

  const clearBody = `const sleep=ms=>new Promise(r=>setTimeout(r,ms));
    const S=window.__SCENE__;
    S.clearRuleScene&&S.clearRuleScene();
    S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
    for(const c of [...document.querySelectorAll("#labInstruments [aria-pressed='true']")]) c.click();
    await sleep(500);`;

  const report = { width: W, height: H, rigs: {}, slots: 0, hint: "" };

  /* ①②③ 三套常用装置 */
  for (const name of ["加热装置", "导气收集", "过滤"]) {
    const r = await ev(`(async()=>{
      ${clearBody}
      const item=[...document.querySelectorAll(".ui-rig")].find(x=>x.textContent.trim().startsWith("${name}"));
      if(!item) return {err:"没有这套装置"};
      item.click();
      await sleep(2400);
      return ${snap};
    })()`);
    assert.ok(!r.err, name + "：台面上要能找到这套装置（" + (r.err || "") + "）");
    assert.ok(r.n >= 1, name + "：摆完至少要有一只容器（现在 " + r.n + " 只）");
    assert.deepEqual(r.clash, [], name + "：容器不能互相压住（" + r.clash.join("、") + "）");
    assert.deepEqual(r.dead, [], name + "：容器的「×」和「＋同款」必须点得到（" + r.dead.join("；") + "）");
    assert.deepEqual(r.clipped, [], name + "：标签不能超出台面底边（" + r.clipped.join("；") + "）");
    report.rigs[name] = r.n;
  }

  /* ④ 摆满：能摆的摆上、不重叠、摆不下有话说 */
  const full = await ev(`(async()=>{
    ${clearBody}
    for(let i=0;i<12;i++){
      const before=document.querySelectorAll("#holders .holder").length;
      const sh=document.getElementById("sceneHint"); if(sh) sh.textContent="";
      document.getElementById("btnAddHolder").click();
      await sleep(420);
      if(document.querySelectorAll("#holders .holder").length<=before){
        return Object.assign(${snap},{stopped:true,hint:(sh?sh.textContent:"").trim()});
      }
    }
    return Object.assign(${snap},{stopped:false,hint:""});
  })()`);
  assert.equal(full.stopped, true, "一直点「添加容器」总要有停下来的时候（12 次都没停说明没有上限）");
  assert.ok(full.n >= 2, "手机上台面至少要能摆两只容器（现在 " + full.n + " 只）");
  assert.deepEqual(full.clash, [], "摆满时容器不能互相压住（" + full.clash.join("、") + "）");
  assert.deepEqual(full.dead, [], "摆满时每只容器的按钮都要点得到（" + full.dead.join("；") + "）");
  assert.deepEqual(full.clipped, [], "摆满时标签不能超出台面（" + full.clipped.join("；") + "）");
  assert.match(full.hint, /排满了/, "摆不下要说清原因，实际提示：「" + full.hint + "」");
  assert.match(full.hint, new RegExp("最多摆 " + full.n + " 只"),
    "提示里的只数要和实际摆上的 " + full.n + " 只对得上，实际提示：「" + full.hint + "」");
  report.slots = full.n;
  report.hint = full.hint;

  /* 执行实验结果卡：手机宽度下不能横向溢出 */
  const card = await ev(`(async()=>{
    const sleep=ms=>new Promise(r=>setTimeout(r,ms));
    const btn=document.getElementById("btnRun");
    if(!btn) return {err:"没有执行按钮"};
    btn.click(); await sleep(1800);
    const el=document.getElementById("result");
    const over=el&&el.scrollWidth>el.clientWidth+2?{sw:el.scrollWidth,cw:el.clientWidth}:null;
    return {over, doc:{sw:document.documentElement.scrollWidth, cw:document.documentElement.clientWidth}};
  })()`);
  assert.ok(!card.err, "结果卡：" + (card.err || ""));
  assert.equal(card.over, null, "结果卡在 394 宽下不能横向溢出：" + JSON.stringify(card.over));
  assert.ok(card.doc.sw <= card.doc.cw + 2, "整页在手机宽度下不能横向滚动（" + card.doc.sw + " > " + card.doc.cw + "）");

  const shot = await cdp("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, "bench-" + W + "x" + H + ".png"), Buffer.from(shot.data, "base64"));
  console.log(JSON.stringify(report));
} finally {
  /* 页面崩了或 Chrome 先退出时 close 会抛「连接已关闭」；这时异常没有信息量，
     真正的原因在上面那条 assert 的报错里，这里再抛只会把结论盖掉。 */
  try { ws?.close(); } catch { /* 连接已断开，无需处理 */ }
  chrome.kill();
}
