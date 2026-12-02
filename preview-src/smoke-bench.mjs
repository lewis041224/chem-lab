/* 台面几何冒烟：47 个条目逐个载入，量容器 / 标签 / 装置 / 器材的矩形，
   报告越界、互相重叠、被台面裁切。只读——载入的是既有条目，不改任何状态。

   为什么要单独一个脚本：目视截图只能看到当前这一帧，而「放大 1.6 倍 +
   缩放绕盒底 + 拖动夹紧」这类改动，问题往往只在某几条规则里出现。
   这里把 47 条一次跑完，输出机器可读的问题清单。 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const RULES = Array.from({ length: 35 }, (_, i) => "R" + String(i + 1).padStart(2, "0"));
const SCENES = ["co2", "filter", "oxygen", "carbon", "metal", "acid",
  "solution", "electrolysis", "combustion", "water", "salt", "rust"];
const IDS = [...RULES, ...SCENES];
const MOBILE = process.argv.includes("--mobile");
const VIEW = MOBILE ? { width: 390, height: 844 } : { width: 1440, height: 1000 };

const folder = mkdtempSync(join(tmpdir(), "chem-smoke-"));
const chrome = spawn(process.env.CHEM_TEST_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
  "--headless=new", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0",
  "--user-data-dir=" + folder, "about:blank"
], { stdio: "ignore" });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

/* 一条探针：返回台面尺寸与各元素的矩形（相对台面左上角）。
   label 是容器下方那块文字区，「它被裁掉」比「容器被裁掉」更常见。 */
const PROBE = `(() => {
  const scene = document.querySelector("#scene");
  if (!scene) return null;
  const sb = scene.getBoundingClientRect();
  const box = el => {
    const b = el.getBoundingClientRect();
    return [Math.round(b.left - sb.left), Math.round(b.top - sb.top),
      Math.round(b.right - sb.left), Math.round(b.bottom - sb.top)];
  };
  const holders = [...document.querySelectorAll("#holders .holder")].map(h => ({
    id: h.dataset.holder || h.dataset.key || "",
    name: (h.querySelector(".hlabel b") || {}).textContent || "",
    box: box(h),
    hbox: h.querySelector(".hbox") ? box(h.querySelector(".hbox")) : null,
    label: h.querySelector(".hlabel") ? box(h.querySelector(".hlabel")) : null
  }));
  const tools = [...document.querySelectorAll("#sceneWorld .tool.show")].map(t => ({
    tool: t.dataset.tool, box: box(t), left: t.style.left
  }));
  return {
    w: Math.round(sb.width), h: Math.round(sb.height),
    zoom: getComputedStyle(scene).getPropertyValue("--bench-zoom").trim(),
    vc: document.querySelector("#vesselCol .vessel")
      ? box(document.querySelector("#vesselCol .vessel")) : null,
    holders, tools
  };
})()`;

/* 塞子、滴管是「装到容器上」的器材，和容器重叠是它们存在的形式，
   不算压住；酒精灯、水槽这类摆件才该检查。 */
const ASSEMBLY = new Set(["stopper_tube", "dropper"]);
const overlap = (a, b) => {
  const x = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const y = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return x > 2 && y > 2 ? x * y : 0;
};

let ws;
try {
  let port = "";
  for (let n = 0; n < 80 && !port; n++) {
    await delay(75);
    try { port = readFileSync(join(folder, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]; } catch { port = ""; }
  }
  if (!port) throw Error("Chrome 未就绪");
  const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  ws = new WebSocket(tabs.find(tab => tab.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.id) { pending.get(msg.id)?.(msg); pending.delete(msg.id); }
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.text);
  };
  const cdp = (method, params = {}) => new Promise(resolve => {
    pending.set(++id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  }).then(msg => { if (msg.error) throw Error(JSON.stringify(msg.error)); return msg.result; });
  const ev = async expression => {
    const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { ...VIEW, deviceScaleFactor: 1, mobile: MOBILE });
  await cdp("Page.navigate", { url: pathToFileURL(join(process.cwd(), "chem-lab.html")).href });
  for (let n = 0; n < 100; n++) {
    await delay(100);
    if (await ev("!!document.querySelector('#scene')")) break;
  }
  await delay(800);

  const report = [];
  for (const caseId of IDS) {
    await ev(`(()=>{window.chemLoadExperimentCase(${JSON.stringify(caseId)},true);return 1})()`);
    await delay(750);
    const m = await ev(PROBE);
    if (!m) { report.push({ id: caseId, problems: ["台面未渲染"] }); continue; }
    const problems = [];
    const S = [0, 0, m.w, m.h];
    const hs = m.holders;

    for (const h of hs) {
      if (h.box[3] > m.h + 1) problems.push(`标签超出下沿 ${h.box[3] - m.h}px（${h.name || h.id} box=${h.box} scene=${m.w}x${m.h}）`);
      if (h.box[1] < -1) problems.push(`超出上沿 ${-h.box[1]}px（${h.name || h.id}）`);
      if (h.box[0] < -1 || h.box[2] > m.w + 1) problems.push(`横向出界（${h.name || h.id}）`);
      if (h.hbox && (h.hbox[0] < -1 || h.hbox[2] > m.w + 1)) problems.push(`装置横向出界（${h.name || h.id}）`);
      if (h.label && overlap(h.label, [0, 0, m.w, m.h]) < (h.label[2] - h.label[0]) * (h.label[3] - h.label[1]) - 4) {
        problems.push(`名称被台面裁切（${h.name || h.id}）`);
      }
    }
    for (let i = 0; i < hs.length; i++) {
      for (let j = i + 1; j < hs.length; j++) {
        const a = hs[i].label || hs[i].box, b = hs[j].label || hs[j].box;
        const area = overlap(a, b);
        if (area > 40) problems.push(`名称互相重叠 ${area}px²（${hs[i].name || i} / ${hs[j].name || j}）`);
      }
    }
    for (const t of m.tools) {
      if (!t.box[2] && !t.box[0]) continue;
      /* 贴图四周有透明边，用外框判断会天天误报；只报「明显跑出去」的。 */
      if (t.box[0] < -14 || t.box[2] > m.w + 14) {
        problems.push(`器材 ${t.tool} 横向出界 ${t.box[0] < -14 ? t.box[0] : t.box[2] - m.w}px`);
      }
      if (t.box[1] < -14 || t.box[3] > m.h + 14) {
        problems.push(`器材 ${t.tool} 纵向出界 ${t.box[1] < -14 ? t.box[1] : t.box[3] - m.h}px`);
      }
      if (t.tool === "iron_stand") continue;              /* 架子刻意与容器并排 */
      if (ASSEMBLY.has(t.tool)) continue;                 /* 装到容器上的器材 */
      if (!t.box[2] || !t.box[3]) continue;
      for (const h of hs) {
        const area = overlap(t.box, h.box);
        if (area > 400) problems.push(`器材 ${t.tool} 压住容器 ${area}px²（${h.name || h.id}）`);
      }
    }
    if (!S[2]) problems.push("台面宽度为 0");
    report.push({ id: caseId, zoom: m.zoom, holders: hs.length, problems });
  }

  const bad = report.filter(r => r.problems.length);
  console.log(JSON.stringify({
    width: VIEW.width,
    checked: report.length,
    clean: report.length - bad.length,
    problems: bad,
    runtimeErrors: errors
  }, null, 2));
  if (bad.length) process.exitCode = 1;
} finally {
  ws?.close();
  chrome.kill();
}
