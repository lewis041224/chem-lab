// 常驻控制桥：让 agent 直接接管离线产物 page。
//
// 一条会话 = 一个后台进程（serve）+ 若干条客户端命令。
//   node control.mjs serve [--headed] [--width=1440] [--height=1000]   # 后台常驻
//   node control.mjs open <file|url> [--wait=<表达式>] [--settle=900]
//   node control.mjs eval "<js 表达式，可返回 Promise>"
//   node control.mjs click "<css>" | click "text=投放"
//   node control.mjs type "<css>" "<value>"
//   node control.mjs shot [路径]
//   node control.mjs info
//   node control.mjs stop
//
// 依赖：本机 Chrome + Node 内置 WebSocket/fetch（不装任何包）。
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";

const CDP_PORT = Number(process.env.CHEM_CDP_PORT || 9333);
const API_PORT = Number(process.env.CHEM_CONTROL_API || 9411);
const HOME = join(tmpdir(), "chem-controller");
const delay = ms => new Promise(r => setTimeout(r, ms));
const arg = (name, fallback) => {
  const hit = process.argv.find(a => a.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const CHROME = process.env.CHEM_TEST_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

/* ---------------- 浏览器侧 ---------------- */

async function launch() {
  mkdirSync(HOME, { recursive: true });
  const folder = mkdtempSync(join(HOME, "profile-"));
  const headed = process.argv.includes("--headed");
  const child = spawn(CHROME, [
    ...(headed ? [] : ["--headless=new"]),
    "--disable-gpu", "--disable-background-networking", "--hide-scrollbars",
    "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=" + CDP_PORT, "--user-data-dir=" + folder, "about:blank"
  ], { stdio: "inherit" });
  child.on("exit", code => { console.log("Chrome 退出：" + code); process.exit(0); });

  let version;
  for (let i = 0; i < 120; i++) {
    await delay(100);
    version = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then(r => r.json()).catch(() => null);
    if (version) break;
  }
  if (!version) throw Error("Chrome 未开放调试端口 " + CDP_PORT);

  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const page = targets.find(t => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });

  let seq = 0;
  const pending = new Map();
  const errors = [];
  let pageUrl = page.url;
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id) { pending.get(msg.id)?.(msg); pending.delete(msg.id); }
    if (msg.method === "Runtime.exceptionThrown") {
      errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    }
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push(msg.params.args.map(a => a.value || a.description).join(" "));
    }
  };
  const cdp = (method, params = {}) => new Promise((ok, fail) => {
    const id = ++seq;
    pending.set(id, msg => msg.error ? fail(Error(method + " 失败：" + JSON.stringify(msg.error))) : ok(msg.result));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async expression => {
    const res = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (res.exceptionDetails) throw Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  };

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: Number(arg("width", 1440)), height: Number(arg("height", 1000)),
    deviceScaleFactor: 1, mobile: false
  });
  console.log("Chrome " + version.Browser + "，调试端口 " + CDP_PORT);
  return { cdp, ev, errors, chrome: child, folder, setUrl: url => { pageUrl = url; }, getUrl: () => pageUrl };
}

/* ---------------- 命令实现 ---------------- */

async function run(browser, cmd, args, opts = {}) {
  const { cdp, ev, errors } = browser;

  if (cmd === "open") {
    const target = args[0];
    if (!target) throw Error("需要文件路径或 URL");
    const url = /^(https?|file|data):/.test(target) ? target : pathToFileURL(resolve(target)).href;
    await cdp("Page.navigate", { url });
    browser.setUrl(url);
    await delay(Number(opts.settle ?? 900));
    if (opts.wait) {
      let hit = false;
      for (let i = 0; i < 120 && !hit; i++) { hit = Boolean(await ev(opts.wait).catch(() => false)); if (!hit) await delay(50); }
      if (!hit) return { ok: false, out: "等待条件超时：" + opts.wait };
    }
    const info = await ev("({title:document.title,size:[innerWidth,innerHeight],ready:document.readyState})");
    return { ok: true, out: "已打开 " + info.title + "（" + info.size.join("×") + "）\n" + url };
  }

  if (cmd === "eval") {
    const value = await ev(args.join(" "));
    return { ok: true, out: typeof value === "string" ? value : JSON.stringify(value, null, 2), errors };
  }

  if (cmd === "click") {
    const sel = args[0];
    if (!sel) throw Error("需要选择器");
    const point = await ev(`(()=>{
      const sel=${JSON.stringify(sel)};
      const pool='button,summary,a,label,li,[role="button"],[role="tab"],.chip,.tab';
      let e;
      if(sel.startsWith('text=')){
        const want=sel.slice(5).trim();
        const nodes=[...document.querySelectorAll(pool)].filter(n=>n.checkVisibility());
        e=nodes.filter(n=>(n.innerText||'').trim()===want).pop()
          ||nodes.filter(n=>(n.innerText||'').trim().includes(want)).pop();
      } else e=document.querySelector(sel);
      if(!e)throw Error('未找到可点击元素：'+sel);
      e.scrollIntoView({block:'center',behavior:'instant'});
      const r=e.getBoundingClientRect();
      const x=r.x+r.width/2,y=r.y+r.height/2;
      return {x,y,covered:!e.contains(document.elementFromPoint(x,y)),label:(e.innerText||e.value||'').trim().slice(0,40)};
    })()`);
    await cdp("Input.dispatchMouseEvent", { x: point.x, y: point.y, type: "mousePressed", button: "left", clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { x: point.x, y: point.y, type: "mouseReleased", button: "left", clickCount: 1 });
    await delay(Number(opts.settle ?? 140));
    return { ok: true, out: "已点击「" + point.label + "」" + (point.covered ? "（中心点被遮挡，按坐标派发）" : ""), errors };
  }

  /* 真实鼠标拖动：按下 → 多次移动 → 抬起。合成 PointerEvent 能过掉
     setPointerCapture 那条路，验证不了「学生真的拖不动」这类问题。 */
  if (cmd === "drag") {
    const [sel, dxRaw, dyRaw] = args;
    if (!sel) throw Error("需要选择器");
    const dx = Number(dxRaw || 0), dy = Number(dyRaw || 0);
    const point = await ev(`(()=>{
      const e=document.querySelector(${JSON.stringify(sel)}); if(!e)throw Error('未找到：'+${JSON.stringify(sel)});
      const r=e.getBoundingClientRect();
      const fx=Number(${JSON.stringify(opts.fx ?? 0.5)}), fy=Number(${JSON.stringify(opts.fy ?? 0.5)});
      const x=r.x+r.width*fx, y=r.y+r.height*fy;
      return {x,y,top:(document.elementFromPoint(x,y)||{}).className||''};
    })()`);
    await cdp("Input.dispatchMouseEvent", { x: point.x, y: point.y, type: "mouseMoved", button: "none" });
    await cdp("Input.dispatchMouseEvent", { x: point.x, y: point.y, type: "mousePressed", button: "left", clickCount: 1, buttons: 1 });
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      await cdp("Input.dispatchMouseEvent", { x: point.x + dx * i / steps, y: point.y + dy * i / steps, type: "mouseMoved", button: "left", buttons: 1 });
      await delay(16);
    }
    await cdp("Input.dispatchMouseEvent", { x: point.x + dx, y: point.y + dy, type: "mouseReleased", button: "left", clickCount: 1, buttons: 0 });
    await delay(Number(opts.settle ?? 200));
    return { ok: true, out: "已从 (" + Math.round(point.x) + "," + Math.round(point.y) + ") 拖 " + dx + "," + dy + "，按下处元素：" + point.top, errors };
  }

  if (cmd === "type") {
    const [sel, value] = args;
    await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)throw Error('未找到');
      e.focus();e.value=${JSON.stringify(value)};
      e.dispatchEvent(new Event('input',{bubbles:true}));
      e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    return { ok: true, out: "已写入 " + sel };
  }

  if (cmd === "shot") {
    const out = resolve(args[0] || join(HOME, "shot-" + Date.now() + ".png"));
    mkdirSync(dirname(out), { recursive: true });
    const clip = opts.clip ? (([x, y, width, height]) => ({ x, y, width, height, scale: Number(opts.scale || 2) }))(opts.clip.split(",").map(Number)) : undefined;
    const res = await cdp("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) });
    writeFileSync(out, Buffer.from(res.data, "base64"));
    return { ok: true, out };
  }

  if (cmd === "rect") {
    const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(args[0])});
      if(!e)throw Error('未找到');const b=e.getBoundingClientRect();
      return [Math.max(0,b.x-8),Math.max(0,b.y-8),b.width+16,b.height+16].map(Math.round)})()`);
    return { ok: true, out: r.join(",") };
  }

  if (cmd === "info") {
    const info = await ev(`({title:document.title,url:location.href,size:[innerWidth,innerHeight],
      globals:Object.keys(window).filter(k=>/CHEM|worldLab|LAB_CORE|SCENE/.test(k)),
      text:document.body.innerText.replace(/\\n{2,}/g,'\\n').slice(0,700)})`);
    return { ok: true, out: JSON.stringify(info, null, 2) };
  }

  if (cmd === "wait") {
    for (let i = 0; i < 200; i++) { if (await ev(args[0]).catch(() => false)) return { ok: true, out: "条件成立" }; await delay(50); }
    return { ok: false, out: "超时：" + args[0] };
  }

  throw Error("未知命令：" + cmd);
}

/* ---------------- 服务模式 ---------------- */

if (process.argv[2] === "serve") {
  const browser = await launch();
  const server = createServer(async (req, res) => {
    if (req.method !== "POST") { res.writeHead(200).end("chem-controller alive"); return; }
    let body = "";
    req.on("data", c => { body += c; });
    req.on("end", async () => {
      let payload = {};
      /* 客户端只发 JSON，解析失败按空对象处理：命令缺参数会走下面的未知命令分支，不吞业务错误 */
      try { payload = JSON.parse(body || "{}"); } catch {}
      if (payload.cmd === "stop") {
        res.writeHead(200).end(JSON.stringify({ ok: true, out: "已停止" }));
        setTimeout(() => process.exit(0), 200);
        return;
      }
      try {
        const result = await run(browser, payload.cmd, payload.args || [], payload.opts || {});
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: false, out: "失败：" + e.message }));
      }
    });
  });
  server.listen(API_PORT, "127.0.0.1", () => console.log("控制服务 " + API_PORT + " 就绪"));
  process.on("SIGTERM", () => {
    /* 退出清理：Chrome 可能已被用户关掉，kill 失败不影响本进程退出 */
    try { browser.chrome.kill(); } catch {}
    process.exit(0);
  });
  await new Promise(() => {});
}

/* ---------------- 客户端 ---------------- */

else {
  const [cmd, ...rest] = process.argv.slice(2).filter(a => !a.startsWith("--"));
  const opts = {
    wait: arg("wait"), settle: arg("settle"), clip: arg("clip"), scale: arg("scale"), fx: arg("fx"), fy: arg("fy")
  };
  if (!cmd) {
    console.log("用法：node control.mjs serve | open <file> | eval <js> | click <sel> | type <sel> <v> | shot [p] | info | stop");
    process.exit(0);
  }
  const alive = await fetch(`http://127.0.0.1:${API_PORT}/`).then(r => r.text()).catch(() => "");
  if (!alive) { console.error("控制服务未运行，先在后台执行：node control.mjs serve"); process.exit(1); }
  const res = await fetch(`http://127.0.0.1:${API_PORT}/`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ cmd, args: rest, opts })
  }).then(r => r.json());
  console.log(res.out);
  if (res.errors?.length) console.error("页面异常：\n" + res.errors.join("\n"));
  if (!res.ok) process.exitCode = 1;
}
