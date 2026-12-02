import assert from "node:assert/strict";
import { spawn,spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { verifyGasDemonstrations } from "./verify-demo.mjs";
import { loadPhenomenaDatabase } from "../phenomena-db/pack.mjs";
import { ablateRule, ablateModels, demoAblations } from "./ablation-matrix.mjs";
import { verifyFixtures } from "./verify-fixtures.mjs";
import { verifyRemoval } from "./verify-removal.mjs";
import { verifyCoverage } from "./verify-coverage.mjs";
import { verifySubstances } from "./verify-substances.mjs";
import { verifyGuards } from "./verify-guards.mjs";
import { verifyRateConditions } from "./verify-rates.mjs";
import { verifyBenchLayout } from "./verify-layout.mjs";
import { verifyMobileViews } from "./verify-mobile-views.mjs";
import { verifyShelf } from "./verify-shelf.mjs";
import { verifyBenchTools } from "./verify-tools.mjs";

const folder = mkdtempSync(join(tmpdir(), "chem-intro-browser-"));
const browser = spawn(process.env.CHEM_TEST_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
  "--headless=new", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0",
  "--user-data-dir=" + folder, "about:blank"
], {stdio:"ignore"});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let ws;
let proxy;
let studyService;

try {
  let port;
  for (let n=0; n<80 && !port; n++) {
    await delay(75);
    /* 端口文件可能还没生成，轮询期间读不到是预期状态，不是错误 */
    try { port = readFileSync(join(folder,"DevToolsActivePort"),"utf8").split(/\r?\n/)[0]; } catch { port = ""; }
  }
  assert.ok(port, "Chrome port");
  const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  ws = new WebSocket(tabs.find(tab => tab.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve,reject) => { ws.onopen = resolve; ws.onerror = reject; });

  let id = 0;
  const pending = new Map();
  const requests = [];
  const requestMethods = [];
  const errors = [];
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.id) {
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    }
    if (msg.method === "Network.requestWillBeSent" && /^https?:/.test(msg.params.request.url)) {
      requests.push(msg.params.request.url);
      requestMethods.push([msg.params.request.method,new URL(msg.params.request.url).pathname]);
    }
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push(msg.params.args.map(arg => arg.value || arg.description).join(" "));
  };
  async function cdp(method, params = {}) {
    const result = await new Promise(resolve => {
      pending.set(++id,resolve);
      ws.send(JSON.stringify({id,method,params}));
    });
    if (result.error) throw Error(JSON.stringify(result.error));
    return result.result;
  }
  async function ev(expression) {
    const result = await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const quoted = JSON.stringify;
  const dom = (selector, expression) => ev("(()=>{const e=document.querySelector("+quoted(selector)+");return e ? ("+expression+") : null;})()");
  const visible = selector => dom(selector, `e.checkVisibility() && !Array.from((function*(){
    for(let node=e.parentElement;node;node=node.parentElement) yield node;
  })()).some(node=>node.matches('details:not([open])') && !node.querySelector(':scope > summary')?.contains(e))`);
  const text = selector => dom(selector, "e.innerText || e.textContent");
  async function tap(selector) {
    const collapsed = await dom(selector, `(()=>{
      const containers=[];
      for(let parent=e.parentElement;parent;parent=parent.parentElement) {
        if (!parent.matches('#labMenu,#benchActions,#benchExtras,#worldLessonDetails,#uiRecordMore,#uiShelfMore') || parent.open) continue;
        if (!parent.querySelector(':scope > summary').contains(e)) containers.unshift(parent.id);
      }
      return containers;
    })()`);
    for (const parent of collapsed || []) await tap("#"+parent+" > summary");
    /* 滚动要下一帧才落到布局上：同一帧里 scrollIntoView 完就取 rect，
       拿到的是滚动前的坐标，点击会落在旧位置（动作条收起会改页面高度，
       这类点击因此时灵时不灵）。先滚、等一帧、再算点。 */
    await dom(selector, `(()=>{e.scrollIntoView({block:"center",behavior:"instant"});return 1;})()`);
    await delay(16);
    for (let attempt=0; attempt<24; attempt++) {
      const point = await dom(selector, `(()=>{
        const r=e.getBoundingClientRect();
        const x=r.x+r.width/2, y=r.y+r.height/2;
        if (x<0 || y<0 || x>innerWidth || y>innerHeight) { e.scrollIntoView({block:"center",behavior:"instant"}); return null; }
        return e.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
      })()`);
      if (point) {
        await cdp("Input.dispatchMouseEvent",{...point,type:"mousePressed",button:"left",clickCount:1});
        await cdp("Input.dispatchMouseEvent",{...point,type:"mouseReleased",button:"left",clickCount:1});
        return;
      }
      await delay(40);
    }
    throw Error("Cannot click "+selector);
  }
  const snap = async filename => {
    const result = await cdp("Page.captureScreenshot",{format:"png"});
    writeFileSync(join(folder,filename+".png"),Buffer.from(result.data,"base64"));
  };
  async function startStudyApi(llm = {}) {
    const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name])=>!name.startsWith("CHEM_LAB_LLM_")));
    studyService = spawn(process.env.CHEM_TEST_PYTHON || (process.platform==="win32" ? "D:/programapps/python/python.exe" : "python3"),
      ["-B",fileURLToPath(new URL("./serve-study.py",import.meta.url)),"--port","0"],{
        env:{...cleanEnv,...llm,PYTHONUTF8:"1",CHEM_LAB_EXPERIMENTS_DB:join(folder,"experiments.sqlite3")},
        stdio:["ignore","pipe","pipe"]
      });
    let log = "";
    studyService.stdout.on("data",data=>{log += data.toString();});
    studyService.stderr.on("data",data=>{log += data.toString();});
    for (let i=0; i<80; i++) {
      await delay(50);
      const address = log.match(/API listening on (http:\/\/127\.0\.0\.1:\d+)\//)?.[1];
      if (address) return address;
      if (studyService.exitCode !== null) break;
    }
    throw Error("Local study API did not start.\n"+log);
  }
  const unified=process.argv.includes("--unified");
  const ablation=process.argv.includes("--ablation");
  /* --mobile-views 走手机版独立产物：竖屏单视图只注入 chem-lab-mobile.html */
  const mobileViews=process.argv.includes("--mobile-views");
  /* CHEM_ARTIFACT：消融时指向临时产物，不动正式的三份文件 */
  const artifact = process.env.CHEM_ARTIFACT
    ? process.env.CHEM_ARTIFACT
    : fileURLToPath(new URL(mobileViews ? "../chem-lab-mobile.html" : unified ? "../chem-lab.html" : "../chem-lab-learning-preview.html", import.meta.url));
  const copy = join(folder, "offline.html");
  const probe=process.argv.includes("--db-probe");
  const helpProxy=process.argv.includes("--help-proxy");
  const explore=process.argv.includes("--explore");
  const library=process.argv.includes("--library") ? await startStudyApi() : null;
  /* 指定了 CHEM_ARTIFACT 就一律打开本地产物：否则 --library 会把页面指向内置服务上的
     正式文件，消融注入根本不生效，套件全绿也说明不了任何事。 */
  const liveURL=ablation || process.env.CHEM_ARTIFACT ? undefined
    : library ? library+"/chem-lab-learning-preview.html" : process.env.CHEM_TEST_URL;
  const baselineData=loadPhenomenaDatabase();
  let version=baselineData.version;
  if (probe) {
    const database=join(folder,"observations.probe.sqlite3");
    copyFileSync(fileURLToPath(new URL("../phenomena-db/phenomena.sqlite3",import.meta.url)),database);
    const db=new DatabaseSync(database);
    try {
      db.exec(`
        UPDATE model_condition SET threshold=100 WHERE signal_id='cloudy';
        UPDATE model_signal SET label='气泡（库修改验收）' WHERE id='bubbles';
        UPDATE phenomenon SET label='白色沉淀（库修改验收）' WHERE id='precipitate';
        UPDATE case_material SET quantity=8 WHERE case_id='filter' AND material_id='sand';
        UPDATE case_step SET title='两组通气（库修改验收）' WHERE case_id='co2' AND ordinal=0;
      `);
    } finally { db.close(); }
    version=loadPhenomenaDatabase(database).version;
    assert.notEqual(version,baselineData.version);
    const job=spawnSync(process.execPath,["--no-warnings",fileURLToPath(new URL("./build.mjs",import.meta.url))],{
      env:{...process.env,CHEM_PHENOMENA_DB:database,CHEM_PREVIEW_OUTPUT:copy}, encoding:"utf8"
    });
    assert.equal(job.status,0,job.stderr);
  } else copyFileSync(artifact,copy);
  const mobile=process.argv.includes("--mobile") || mobileViews;
  const width=mobile?390:1440;
  await cdp("Page.enable"); await cdp("Runtime.enable"); await cdp("Network.enable");
  if (library || ablation) await cdp("Network.setBlockedURLs",{urls:["http://127.0.0.1:8799/*"]});
  if (!liveURL && !helpProxy && !explore) await cdp("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await cdp("Emulation.setDeviceMetricsOverride",{width,height:mobile?844:1000,deviceScaleFactor:1,mobile});
  await cdp("Page.navigate",{url:liveURL || pathToFileURL(copy).href});

  async function waitFor(expression) {
    /* 80×40ms=3.2s 在串行全量（30 个套件连续起 Chrome）下会偶发超时：
       controls 等「慢放 1/4」、tubes 等接线坐标都红过，单独跑却全绿。
       放宽到 160×40ms=6.4s，只改等待上限，不改任何断言口径。 */
    for(let index=0;index<160;index++) { if(await ev(expression)) return; await delay(40); }
    throw Error("Timeout: "+expression+"\n"+errors.join("\n"));
  }
  const click = selector => dom(selector,"e.click()");
  const set = (selector,value) => dom(selector,"(e.value="+quoted(value)+",e.dispatchEvent(new Event('change',{bubbles:true})))");
  const choose = index => dom("#activeVessel","(e.selectedIndex="+(index+1)+",e.dispatchEvent(new Event('change')))");
  const inventory = () => dom("#worldContents","e.textContent");
  /* 台面不再有「推进 1 / 10 / 60」：时间由操作后自动结算（settle），学生
     不需要拨时钟。测试要造时序时走同一个内部入口 worldLab.advance，
     断言仍看台面文本；慢放里的「下一帧」是另一套，用 nextFrame()。 */
  const tick = duration => ev(`window.worldLab.advance(${duration})`);
  const nextFrame = () => click('[data-time="1"]');
  /* 慢放不再有独立演示条：进度与步骤说明写回台面状态行 #runState，形如「慢放 2/4 · ② …」。
     步进也借台面自己的「推进 1」，不再是专用按钮。 */
  const demoAt = async () => {
    const found=(await text("#runState")).match(/慢放 (\d+)\/(\d+)/);
    return found ? found[1]+" / "+found[2] : "";
  };
  const demoLive = async () => (await ev("document.documentElement.dataset.demoActive"))==="true";
  const operation = action => click(`[data-operation="${action}"]`);
  const measure = tool => click(`[data-measure="${tool}"]`);
  async function transfer(to,kind,fraction="1") {
    const key=await dom("#activeVessel","e.value");
    const options=await dom("#worldDestination","Array.from(e.options,o=>o.value)");
    const fromIndex=await dom("#activeVessel","e.selectedIndex-1");
    const toIndex=to < fromIndex ? to+1 : to;
    assert.ok(key && options[toIndex], "missing destination for "+kind);
    await set("#worldDestination",options[toIndex]);
    await set("#worldFraction",fraction);
    await click(`[data-transfer="${kind}"]`);
    assert.match(await text("#worldStatus"), /通路已连接|转移到同一台面/);
  }

  const expected = {
    filter:[["water","nacl","sio2"],[]],
    oxygen:[["h2o2","mno2"],["h2o2"],[],[]],
    carbon:[["caco3","hcl"],[],["limewater"]],
    metal:[["fe_wire"],["cu_sheet"],["cuso4_solution"]],
    acid:[["hcl"],["naoh"]],
    solution:[["water","nacl"]],
    electrolysis:[["water"]],
    combustion:[["candle"],["candle"]],
    co2:[["co2"],["n2"],["limewater"],["limewater"]],
    water:[["water"],["cuso4_anhydrous"],["cuso4_anhydrous"]],
    salt:[["water","nacl"],["water","nacl"]],
    rust:[["fe_wire","water"],["fe_wire"]]
  };

  const runModel = {
    filter: async () => {
      await operation("stirring"); await tick(10); await transfer(1,"filter");
      assert.match(await inventory(),/滤纸截留：细砂 3 g/);
      assert.match(await text("#worldLiveResult"),/滤纸截留 细砂 3 g/);
      await choose(1);
      assert.match(await inventory(),/已溶解食盐 3 g/);
      await click("#worldUndo"); assert.match(await inventory(),/容器内：空/);
      await click("#worldRedo"); assert.match(await inventory(),/已溶解食盐 3 g/);
    },
    oxygen: async () => {
      await transfer(2,"link"); await choose(1); await transfer(3,"link"); await tick(10);
      await choose(2); assert.match(await inventory(),/瓶内气体：氧气 1 相对量/);
      await measure("splint"); assert.match(await text("#worldStatus"),/复燃/);
      await choose(3); assert.match(await inventory(),/瓶内气体：氧气 0\.08 相对量/);
    },
    carbon: async () => {
      await transfer(1,"link"); await tick(10); await choose(1); await transfer(2,"bubble"); await tick(10);
      await choose(2); await click("#worldRecord");
      assert.match(await text("#worldEvents"),/白色浑浊/);
    },
    metal: async () => {
      await measure("circuit"); assert.match(await text("#worldStatus"),/指示灯亮/);
      await choose(1); await measure("circuit"); assert.match(await text("#worldStatus"),/指示灯亮/);
      await choose(2); await transfer(0,"pour",".5"); await transfer(1,"pour"); await tick(10);
      await choose(0); await click("#worldRecord"); assert.match(await text("#worldEvents"),/红棕色附着物/);
      await choose(1); await click("#worldRecord"); assert.doesNotMatch(await dom("#worldEvents li:last-child","e.textContent"),/红棕色附着物/);
    },
    acid: async () => {
      await measure("ph"); assert.match(await text("#worldStatus"),/酸性/);
      await transfer(1,"pour"); await tick(10); await choose(1); await measure("ph");
      assert.match(await text("#worldStatus"),/近中性/);
    },
    solution: async () => {
      await operation("stirring"); await tick(10); await measure("scale");
      assert.match(await text("#worldStatus"),/盐水质量分数 10%/);
    },
    electrolysis: async () => {
      await operation("powered"); await tick(10);
      assert.match(await inventory(),/氢气 5 相对量，氧气 2\.5 相对量/);
    },
    combustion: async () => {
      await operation("burning"); await choose(1); await operation("burning"); await operation("shaded"); await tick(10);
      assert.equal(await ev("document.querySelectorAll('#scene .case-particle.flame').length"),1);
    },
    co2: async () => {
      await transfer(2,"bubble"); await choose(1); await transfer(3,"bubble");
      for (let elapsed=0;elapsed<3;elapsed++) await tick(1);
      const rows=await ev("[...document.querySelectorAll('#worldLiveResult li')].map(el=>el.innerText)");
      assert.match(rows[2],/可见气泡 · 有白色浑浊/);
      assert.match(rows[3],/可见气泡/);
      assert.doesNotMatch(rows[3],/浑浊/);
      assert.equal(await ev("document.querySelectorAll('[data-phenomena~=bubbles][data-phenomena~=cloudy]').length"),1);
      await choose(2); await click("#worldRecord"); assert.match(await text("#worldEvents"),/白色浑浊/);
      await choose(3); await click("#worldRecord"); assert.doesNotMatch(await dom("#worldEvents li:last-child","e.textContent"),/白色浑浊/);
      if (mobile) await dom("#worldLiveResult","e.scrollIntoView({block:'start',behavior:'instant'})");
      else await ev("window.scrollTo(0,0)");
      await snap("database-rehearsal");
      await tick(10);
      const later=await ev("[...document.querySelectorAll('#worldLiveResult li')].map(el=>el.innerText)");
      assert.match(later[2],/有白色浑浊/);
      assert.doesNotMatch(later[2],/气泡/);
    },
    water: async () => {
      await transfer(1,"dropper",".1"); await tick(10); await choose(1); await click("#worldRecord");
      assert.match(await text("#worldEvents"),/粉末出现蓝色/);
      await choose(2); assert.match(await inventory(),/无水硫酸铜/);
    },
    salt: async () => {
      await operation("stirring"); await tick(1); const stirred=await inventory();
      await choose(1); assert.notEqual(await inventory(),stirred);
      assert.match(stirred,/已溶解食盐 0\.7 g/);
      assert.match(await inventory(),/已溶解食盐 0\.19 g/);
    },
    rust: async () => {
      await tick(10); await click("#worldRecord"); assert.match(await text("#worldEvents"),/锈迹/);
      await choose(1); await click("#worldRecord"); assert.doesNotMatch(await dom("#worldEvents li:last-child","e.textContent"),/锈迹/);
    }
  };

  function assertMaterials(actual, groups, checkVessels = false) {
    /* 布景可以多摆一只空的接收瓶（排水集气）；空容器不承载物质，不参与比对 */
    const filled = actual.filter(vessel => vessel.materials.length);
    assert.deepEqual(filled.map(v=>v.materials.slice().sort()),groups.filter(v=>v.length).map(v=>v.slice().sort()));
    for (const vessel of actual) {
      assert.deepEqual(vessel.chips.slice().sort(),vessel.materials.slice().sort());
      assert.equal(vessel.chipsInView,true,"material label outside the canvas: "+vessel.key);
      if (checkVessels) assert.equal(vessel.vesselInView,true,"container outside the canvas: "+JSON.stringify(vessel));
    }
  }

  const snapshot = () => ev(`(()=>{
    const scene=window.__SCENE__;
    const canvas=document.querySelector("#scene").getBoundingClientRect();
    return scene.containerKeys().flatMap(key=>{
      const materials=scene.subsOf(key);
      if(!scene.containerInst(key)&&!materials.length)return [];
      const chips=[...document.querySelectorAll("#scene [data-chip-key]")].filter(el=>el.dataset.chipKey===key);
      const box=scene.fxTargets(key)?.vessel?.getBoundingClientRect();
      return [{key,materials,chips:chips.map(el=>el.dataset.chipSub),
        vesselInView:!!box && box.width>0 && box.height>0 && box.top>=canvas.top-1 && box.bottom<=canvas.bottom+1,
        span:box ? [Math.round(box.top-canvas.top),Math.round(box.bottom-canvas.top),Math.round(canvas.height)] : null,
        chipsInView:chips.every(el=>{
          const r=el.getBoundingClientRect();
          return r.width>0 && r.height>0 && r.left+r.width/2>=canvas.left &&
            r.right-r.width/2<=canvas.right && r.top+r.height/2>=canvas.top && r.bottom-r.height/2<=canvas.bottom;
        })
      }];
    });
  })()`);

  await waitFor("document.readyState==='complete' && !!window.chemLoadExperimentCase");
  assert.equal(await ev("document.documentElement.dataset.phenomenaDb"),version);
  /* 演示与清台是常用按钮：常驻、同一行、不藏在折叠层里 */
  const quickbar=await ev(`(()=>{
    const bar=document.querySelector('.bench-quickbar');
    if(!bar) return null;
    const demo=document.getElementById('btnDemo'), clear=document.getElementById('btnClear');
    if(!bar.contains(demo)||!bar.contains(clear)) return null;
    const a=demo.getBoundingClientRect(), b=clear.getBoundingClientRect();
    return {sameRow:Math.abs(a.top-b.top)<4, visible:demo.checkVisibility()&&clear.checkVisibility(),
      demo:demo.textContent.trim(), clear:clear.textContent.trim(), extras:!!document.getElementById('benchExtras')};
  })()`);
  assert.ok(quickbar,"演示与清台应并排在常驻的一行里");
  assert.equal(quickbar.sameRow,true,"演示与清台必须同一行");
  assert.equal(quickbar.visible,true,"演示与清台不该折叠起来");
  assert.equal(quickbar.demo,"演示");
  assert.equal(quickbar.clear,"清台");
  assert.equal(quickbar.extras,false,"「更多台面工具」不再包着这两个按钮");
  if (!await dom("#drawerCatalog","e.open")) await tap("#labDirectory");
  await tap("#curriculumTopics button:nth-child(2)");
  const routes=await ev(`[
    ...JUNIOR_TOPICS.flatMap(([,items])=>items).flatMap(([number,,ids])=>ids.map((id,index)=>({id,row:'[data-activity="'+number+'"]',index}))),
    ...EXTENSION_RESULTS.map(id=>({id,row:'[data-experiment="'+id+'"]',index:0}))
  ]`);
  /* 54 个目录示例 + 13 个扩展实验 = 67 条用例；增删 curriculum.js 里的 ids 要同步这个数。
     14（CO₂通入水）与 26（CO₂与 NaOH）本轮补上 R36 / R37，原来是「只有图解」。 */
  assert.equal(routes.length,67);
  await tap("#closeCurriculum");
  const checked = new Set();

  async function load(route, reset=true) {
    if (reset) await click("#btnClear");
    if (route.row.startsWith("[data-activity")) {
      if (!await dom("#drawerCatalog","e.open")) await tap("#labDirectory");
    }
    else {
      await tap("#labSaved");
      await waitFor("document.querySelector('#drawerLibrary').open");
    }
    if (!await dom(route.row,"e.open")) await tap(route.row+" > summary");
    const examples = await ev("document.querySelectorAll("+quoted(route.row+" .curriculum-example")+").length");
    assert.ok(examples>route.index);
    const button = route.row + (route.row.startsWith("[data-activity") ? " .curriculum-content" : "")
      + ' > .curriculum-example:nth-of-type('+(route.index+1)+') [data-example-action="add"]';
    await tap(button);
  }

  /* 酸碱指示剂：七组台面组合（全部用试管）+ 引擎侧显色。
     R12–R14 原本把容器写死成 beaker，学生拿试管装同样的东西就匹配不上、
     提示还说「多选了试纸」；这里坚持用试管，正是守着「指示剂不看容器形状」这条判据。 */
  async function verifyIndicator() {
    const cases = [
      ["hcl", "litmus", "酸使石蕊变红"],
      ["naoh", "litmus", "碱使石蕊变蓝"],
      ["naoh", "phenolphthalein", "碱使酚酞变红"],
      ["hcl", "ph_paper", "pH 试纸测酸"],
      ["naoh", "ph_paper", "pH 试纸测碱"],
      ["hcl", "litmus_paper", "石蕊试纸测酸"],
      ["naoh", "litmus_paper", "石蕊试纸测碱"]
    ];
    const rows = [];
    for (const [sub, agent, expect] of cases) {
      await tap("#btnClear");
      await ev(`(()=>{const v=document.getElementById('holderType');
        v.value='test_tube'; v.dispatchEvent(new Event('change',{bubbles:true}));
        document.getElementById('btnAddHolder').click(); return true;})()`);
      await tap("#reagentTab");
      await tap(`[data-sub="${sub}"]`);
      await tap(`[data-sub="${agent}"]`);
      await tap('[data-act="mix"]');
      await tap("#btnRun");
      const title = (await text("#result h3")).trim();
      assert.equal(title, expect, `${sub}+${agent} 应命中「${expect}」`);
      rows.push({sub, agent, title});
    }
    /* 引擎侧：显色必须和检测器同源。曾经 litmusRed 只认 carbonic，
       稀盐酸里加石蕊照样「液体清澈」，和「石蕊遇酸变红」直接矛盾。 */
    const engine = await ev(`(()=>{
      const E=WorldEngine;
      const probe=(adds,carbonic=0)=>{
        const w=E.createWorld(); const v=E.find(w,E.vessel(w,'tube'));
        E.attach(v,'ph'); adds.forEach(([id,q])=>E.add(v,id,q));
        if (carbonic) v.carbonic=carbonic;
        E.tick(w,1);
        const dye=E.indicatorOf(v);
        return {describe:E.describe(v),ph:E.measure(v,'ph'),tone:dye?dye.tone:"",text:dye?dye.text:""};
      };
      return {
        酸:probe([["acid",2],["litmus",1]]),
        碱:probe([["base",2],["litmus",1]]),
        中性:probe([["water",2],["litmus",1]]),
        通二氧化碳:probe([["water",2],["litmus",1]],1),
        酚酞遇碱:probe([["base",2],["phenolphthalein",1]]),
        试纸遇酸:probe([["acid",2],["phPaper",1]])
      };
    })()`);
    assert.match(engine.酸.describe, /紫色石蕊变红/);
    assert.match(engine.酸.ph, /酸性/);
    assert.match(engine.碱.describe, /紫色石蕊变蓝/);
    assert.match(engine.碱.ph, /碱性/);
    assert.match(engine.中性.describe, /仍为紫色/);
    assert.match(engine.中性.ph, /近中性/);
    assert.match(engine.通二氧化碳.describe, /紫色石蕊变红/, "溶入二氧化碳的水显酸性，石蕊要变红");
    assert.match(engine.通二氧化碳.ph, /酸性/);
    assert.match(engine.酚酞遇碱.describe, /酚酞变红/);
    assert.match(engine.试纸遇酸.describe, /pH 试纸约 1–2/);
    return {cases: rows.length, engine};
  }

  /* 速率条件：催化剂、加热只影响快慢，缺了仍然命中，但结论要说「变慢」。
     规则判定和过程模型读的是同一张 rate_factor 表，这里同时核对两侧口径。 */

  /* 规则页的「话」与「画面」：结论说火焰熄灭 / 表面变黑 / 油层消失 / 排水集气时，
     台面必须真的有这些对象，并且执行后状态跟着变。 */
  async function verifyBenchObjects() {
    const openRule = async id => {
      await tap("#btnClear");
      await ev(`(()=>{ window.worldLab.leave(); window.worldLab.showRule(${quoted(id)},true); window.worldLab.prepareRule(${quoted(id)}); return true; })()`);
      await delay(150);
    };
    const count = selector => ev(`document.querySelectorAll(${quoted("#scene " + selector)}).length`);
    /* 世界状态读落盘包：它就是"撤销栈与工作区"共用的那一份快照，
       比从界面上猜更直接——结论到底有没有写进模型，这里一读便知。 */
    const worldOf = () => ev(`(()=>{
      const pack=JSON.parse(localStorage.getItem("chemWorld.workspace.v1")||"null");
      const vessels=(pack&&pack.current&&pack.current.world&&pack.current.world.vessels)||[];
      return vessels.map(v=>({contents:v.contents,surface:v.surface,layers:v.layers,
        extinguished:v.extinguished,burning:v.burning}));
    })()`);
    /* 执行后演示还会重画几次场景；等它稳定，再按最近一次现象重建对象层后断言 */
    const execute = async () => {
      await tap("#btnRun");
      await delay(300);
      await ev("window.__SCENE__.renderScene()");
    };

    await openRule("R20");
    await snap("objects-R20-before");
    assert.equal(await count(".bench-candle"), 1, "R20 台面要有一只蜡烛");
    assert.equal(await count(".bench-candle.lit"), 1, "R20 布景里蜡烛应燃着");
    assert.equal(await ev(`document.getElementById("scene").classList.contains("bench-hosed")`), false, "没有导管的规则不应带导管标记");
    await execute();
    await snap("objects-R20-after");
    assert.equal(await count(".bench-candle.out"), 1, "执行后蜡烛应熄灭");
    assert.equal(await count(".bench-candle.lit"), 0, "熄灭后不应还有火焰");
    assert.equal((await worldOf())[0].extinguished, 1, "「熄灭」要写进世界状态：只画一条标记，推进时间火焰就会自己复燃");
    /* 反向验证：推进一个时间单位，世界重算派生标记，熄灭必须还在。
       以前这里会复燃——规则只往台面记标记，世界的 extinguished 一直是 0。 */
    await tick(1);
    await delay(260);
    assert.equal(await count(".bench-candle.out"), 1, "推进时间后熄灭状态应保持，不能自己复燃");
    const extinguished = await text("#result h3");

    await openRule("R22");
    await snap("objects-R22-before");
    assert.equal(await count(".bench-wire"), 1, "R22 台面要有一根铁丝");
    assert.equal(await count(".bench-wire.oxidized"), 0);
    await execute();
    await snap("objects-R22-after");
    assert.equal(await count(".bench-wire.oxidized"), 1, "加热后铁丝表面应出现氧化层");
    assert.equal((await worldOf())[0].surface.film, 1, "表面氧化膜要记在世界状态上（覆盖率 0→1），不是布景自己记账");
    await tap("#worldUndo");
    await delay(260);
    await ev("window.__SCENE__.renderScene()");
    assert.equal(await count(".bench-wire.oxidized"), 0, "撤销后氧化层应消失（世界退回去，画面跟着退）");
    assert.equal((await worldOf())[0].surface.film, 0, "撤销后表面状态也要退回去");

    await openRule("R30");
    await snap("objects-R30-before");
    assert.equal(await count(".bench-organic"), 1, "R30 台面要有上层酯液");
    assert.equal(await count(".bench-organic.cleared"), 0);
    assert.equal(await count(".bench-aqueous"), 1, "R30 下层水相要画出来，否则只剩一条悬空色带");
    assert.ok(await ev(`parseFloat(getComputedStyle(document.querySelector("#scene .bench-organic")).height) > 4`), "酯层应有可见高度");
    assert.ok(await ev(`parseFloat(getComputedStyle(document.querySelector("#scene .bench-aqueous")).height) > 10`), "水相应占住液面下部");
    const esterBefore = await worldOf();
    assert.ok(esterBefore[0].layers.organic > 0, "台面有乙酸乙酯，世界里就该有一层有机层");
    await execute();
    await snap("objects-R30-after");
    assert.equal(await count(".bench-organic.cleared"), 1, "水解后油层应消失");
    assert.equal(await count(".bench-aqueous"), 1, "水解后水相仍在，画面不应整支变空");
    assert.ok(await ev(`parseFloat(getComputedStyle(document.querySelector("#scene .bench-aqueous")).height) > 10`), "水解后水相仍保持液面高度");
    const esterAfter = await worldOf();
    assert.equal(esterAfter[0].layers.organic, 0, "水解把有机层消耗完，世界里的有机层必须归零");
    assert.ok(!(esterAfter[0].contents.ethylAcetate > 0), "水解后酯应被消耗，不能只把油层画没");
    assert.ok((esterAfter[0].contents.neutralSalt || 0) > 0, "水解应生成盐（而不是凭空少掉一层）");
    /* 产物必须上台面：盐和乙醇在模型里有名字，台面就也得有。
       以前 toNative 查不到这两样的原生材质，静默丢掉——执行完 R30，
       模型说管里有水、盐、乙醇三样，台面清单只有一个"水"。
       注意 R30 的酯在附加容器里（不是 main），所以按全部容器取清单。 */
    const benchSubs = () => ev(`window.__SCENE__.containerKeys().flatMap(k=>window.__SCENE__.subsOf(k))`);
    const produced = await benchSubs();
    assert.ok(produced.includes("neutral_salt"), "水解生成的盐要出现在台面清单里");
    assert.ok(produced.includes("ethanol"), "水解生成的乙醇要出现在台面清单里");
    assert.equal(await ev(`LAB_CORE.byId("ethanol").name`), "乙醇", "台面要认得乙醇这个名字，不能显示成原始 id");
    assert.equal(await ev(`LAB_CORE.byId("neutral_salt").phase`), "液", "盐溶液要按液体着色，否则液面会塌下去");
    await tap("#worldUndo");
    await delay(260);
    await ev("window.__SCENE__.renderScene()");
    assert.equal(await count(".bench-organic.cleared"), 0, "撤销后油层应回来");
    assert.ok((await worldOf())[0].layers.organic > 0, "撤销后世界里的有机层也要回来");
    const reverted = await benchSubs();
    assert.ok(!reverted.includes("ethanol"), "撤销后产物应从台面清单退出，不能留在画面上");
    assert.ok(reverted.includes("ethyl_acetate"), "撤销后酯要回到台面清单");

    /* 模型层的两件事必须自己成立，不能只在"执行规则"这条路上成立 */
    const oxide = await ev(`(()=>{
      const w=WorldEngine.createWorld();
      const hot=WorldEngine.find(w,WorldEngine.vessel(w,"tube"));
      WorldEngine.add(hot,"iron",1); WorldEngine.attach(hot,"warmer"); WorldEngine.toggle(hot,"warm");
      const wet=WorldEngine.find(w,WorldEngine.vessel(w,"tube"));
      WorldEngine.add(wet,"iron",1); WorldEngine.add(wet,"water",10);
      WorldEngine.attach(wet,"warmer"); WorldEngine.toggle(wet,"warm");
      WorldEngine.tick(w,3);
      return {hot:WorldEngine.filmOf(hot),wet:WorldEngine.filmOf(wet),desc:WorldEngine.describe(hot)};
    })()`);
    assert.ok(oxide.hot > .9, "受热的铁在空气里应长出氧化膜");
    assert.equal(oxide.wet, 0, "泡在水里的铁不接触空气，不应生成氧化膜");
    assert.match(oxide.desc, /金属表面发黑/);

    const ester = await ev(`(()=>{
      const w=WorldEngine.createWorld();
      const tube=WorldEngine.find(w,WorldEngine.vessel(w,"tube"));
      WorldEngine.add(tube,"water",8); WorldEngine.add(tube,"ethylAcetate",2); WorldEngine.add(tube,"base",2);
      const before={organic:WorldEngine.organicOf(tube),desc:WorldEngine.describe(tube)};
      WorldEngine.tick(w,10);
      return {before,organic:WorldEngine.organicOf(tube),salt:WorldEngine.amount(tube.contents,"neutralSalt"),
        ester:WorldEngine.amount(tube.contents,"ethylAcetate"),desc:WorldEngine.describe(tube)};
    })()`);
    assert.ok(ester.before.organic > 0 && /油状液体/.test(ester.before.desc), "加了乙酸乙酯就该看到一层油状液体");
    assert.equal(ester.organic, 0, "碱存在时酯层会被水解消耗掉");
    assert.ok(ester.salt > 0 && ester.ester <= 0, "水解应生成盐并把酯消耗完");
    assert.match(ester.desc, /油层已消失/);

    await openRule("R05");
    await snap("objects-R05-before");
    assert.equal(await count(".bench-water"), 1, "R05 接收瓶里应有水");
    assert.equal(await count(".bench-water.low"), 0);
    assert.equal(await count(".hbox.jar.inverted"), 1, "排水法的集气瓶应倒扣，瓶口朝下");
    assert.equal(await count(".bench-trough"), 1, "倒扣的瓶口要浸在水槽里");
    assert.equal(await count("#benchHose .hose-outer"), 1, "R05 装置之间应有一根导管");
    assert.ok(await ev(`document.getElementById("scene").classList.contains("bench-hosed")`), "有导管时场景要打上标记，单孔塞装饰不再单独悬空");
    assert.ok(await ev(`document.getElementById("scene").classList.contains("bench-inverted")`), "有倒扣瓶时场景要打上水槽标记，托盘水槽不再单独摆");
    assert.equal(await count(".bench-stopper"), 1, "试管口应盖上塞子，导管从塞子穿出");
    /* 清单由台面变化事件刷新，晚一拍到；等它出现再断言 */
    await waitFor(`(()=>{const l=document.getElementById("tubeList");
      return !l.hidden && l.open && /自动接上/.test(l.textContent) && !!l.querySelector("li button");})()`);
    const hose = await ev(`(()=>{
      const p=document.querySelector("#scene #benchHose .hose-outer");
      if(!p) return null;
      const b=p.getBBox();
      const end=p.getPointAtLength(p.getTotalLength());
      const jar=document.querySelector("#scene .hbox.jar.inverted");
      const world=document.getElementById("sceneWorld").getBoundingClientRect();
      const j=jar.getBoundingClientRect();
      return {len:Math.round(p.getTotalLength()),w:Math.round(b.width),h:Math.round(b.height),
        endY:Math.round(end.y),jarBottom:Math.round(j.bottom-world.top),jarTop:Math.round(j.top-world.top)};
    })()`);
    assert.ok(hose && hose.len > 60, "导管应有实际长度");
    assert.ok(hose.w > 40, "导管应横跨两只容器之间");
    assert.ok(hose.endY > hose.jarBottom - 12 && hose.endY < hose.jarBottom + 4,
      `导管应从水槽里向上插进倒扣的瓶口（末端 ${hose.endY}，瓶口 ${hose.jarBottom}）`);
    assert.ok(hose.endY > hose.jarTop && hose.endY < hose.jarBottom,
      "导管末端要在瓶口里侧，不能停在瓶底外侧");
    const stand = await ev(`(()=>{
      const stand=document.querySelector("#scene .tool[data-tool=iron_stand]").getBoundingClientRect();
      const jar=document.querySelector("#scene .hbox.jar.inverted").getBoundingClientRect();
      return {overlap:stand.right>jar.left+2 && stand.left<jar.right-2,
        hidden:document.getElementById("scene").classList.contains("bench-stand-away")};
    })()`);
    assert.equal(stand.hidden,stand.overlap,"铁架台只在与集气瓶横向重叠时隐藏");
    await execute();
    await snap("objects-R05-after");
    assert.equal(await count(".bench-water.low"), 1, "排水集气后水位应下降");
    assert.equal(await count("#benchHose .hose-outer"), 1, "执行后导管仍应在位");

    /* 世界层同一套机制：排水集气让瓶内水位下降，CO₂ 让火焰熄灭 */
    const drain = await ev(`(()=>{
      const w=WorldEngine.createWorld();
      const src=WorldEngine.find(w,WorldEngine.vessel(w,"tube"));
      const jar=WorldEngine.find(w,WorldEngine.vessel(w,"jar"));
      WorldEngine.add(src,"peroxide",6); WorldEngine.add(src,"catalyst",1);
      WorldEngine.add(jar,"water",15);
      WorldEngine.linkGas(src,jar);
      WorldEngine.tick(w,6);
      return {water:WorldEngine.amount(jar.contents,"water"),collected:jar.collected,desc:WorldEngine.describe(jar)};
    })()`);
    assert.ok(drain.water < 15 && drain.collected > 0, "排水集气应把瓶里的水排出去");
    assert.match(drain.desc, /水位下降/);

    const putOut = await ev(`(()=>{
      const w=WorldEngine.createWorld();
      const jar=WorldEngine.find(w,WorldEngine.vessel(w,"jar"));
      WorldEngine.add(jar,"wax",2);
      WorldEngine.toggle(jar,"burning");
      WorldEngine.add(jar,"co2",2);
      WorldEngine.tick(w,1);
      return {burning:jar.burning,extinguished:jar.extinguished,desc:WorldEngine.describe(jar)};
    })()`);
    assert.equal(putOut.burning, false, "CO₂ 进入后火焰应熄灭");
    assert.match(putOut.desc, /火焰已熄灭/);

    /* 自由摆放：器材「单孔塞与导管」本身就是导管，台面上另有装水的集气瓶，
       就该把两只容器连起来，而不是摆成两个互不相干的玻璃杯 */
    await tap("#btnClear");
    await ev(`(()=>{
      const scene=window.__SCENE__, lab=window.__CHEM_LAB__;
      const tube=scene.addHolder("test_tube");
      const jar=scene.addHolder("gas_jar");
      lab.updateBenchContents([[tube,["kmno4"]],[jar,["water"]]]);
      lab.state.instruments.add("stopper_tube");
      scene.renderScene();
      return true;
    })()`);
    await delay(150);
    assert.equal(await count("#benchHose .hose-outer"), 1, "自由摆放里放了单孔塞与导管，应把发生容器和集气瓶连起来");
    assert.equal(await count(".hbox.jar.inverted"), 1, "装了水的集气瓶接上导管就是排水法，瓶子应倒扣");
    assert.equal(await count(".bench-trough"), 1, "自由摆放的倒扣瓶口也要浸在水槽里");
    assert.equal(await count(".bench-water"), 1, "倒扣瓶里要看出装了水，否则瓶口泡在水里却是个空瓶");
    assert.equal(await ev(`(()=>{const l=document.querySelector("#scene .hbox.jar .liquid");return !l||getComputedStyle(l).display==="none";})()`), true, "倒扣瓶的通用液面要藏起来，避免翻转后叠成两层");
    await snap("objects-free-hose");

    /* 收集信号：引擎只说「这只瓶开始收集了」，台面据此把水位降下来、水槽水位抬上去 */
    const jarKey = await ev(`document.querySelector("#scene .hbox.jar").closest(".holder").dataset.holder`);
    await ev(`window.__SCENE__.noteBenchEffect(${JSON.stringify(jarKey)},"gas_collect")`);
    await delay(100);
    assert.equal(await count(".bench-water.low"), 1, "收到收集信号后倒扣瓶水位应下降");
    assert.equal(await count(".bench-trough.filled"), 1, "排出的水进了水槽，盆里水位应抬起来");

    await ev(`(()=>{window.__CHEM_LAB__.state.instruments.delete("stopper_tube"); window.__SCENE__.renderScene(); return true;})()`);
    await delay(100);
    assert.equal(await count("#benchHose .hose-outer"), 0, "撤掉单孔塞与导管后连线应消失");
    assert.equal(await count(".hbox.jar.inverted"), 0, "撤掉导管后瓶子应恢复正放");
    assert.equal(await ev(`(()=>{const l=document.querySelector("#scene .hbox.jar .liquid");return l&&getComputedStyle(l).display!=="none";})()`), true, "恢复正放后通用液面要重新显示");

    /* 自动接上的导管也要拆得掉：它没有画线记录，以前只出现在画面上，
       清单里永远是空的，学生找不到任何撤掉它的地方 */
    await ev(`(()=>{window.__CHEM_LAB__.state.instruments.add("stopper_tube");window.__SCENE__.renderScene();return true;})()`);
    await delay(200);
    assert.equal(await count("#benchHose .hose-outer"), 1, "重新放回单孔塞与导管后应再连上");
    await waitFor(`(()=>{const l=document.getElementById("tubeList");
      return !l.hidden && l.open && /自动接上/.test(l.textContent) && !!l.querySelector("li button");})()`);
    await ev(`(()=>{document.getElementById("tubeList").open=true;return true;})()`);
    await tap("#tubeList li:first-child button");
    await waitFor("document.querySelectorAll('#benchHose .hose-outer').length === 0");
    assert.match(await text("#tubeStatus"), /已拆除/);
    assert.equal(await count(".hbox.jar.inverted"), 0, "拆掉导管后集气瓶应恢复正放");
    assert.equal(await ev(`(()=>{const el=document.getElementById("benchTrough");return !el||getComputedStyle(el).display==="none";})()`), true, "拆掉导管后水槽应收起");
    /* 拆也得能撤回：hoseOff 跟着台面快照走，撤销后导管与世界层的连接一起回来 */
    await tap("#worldUndo");
    await waitFor(`document.querySelectorAll("#benchHose .hose-outer").length === 1`);
    assert.equal(await count(".hbox.jar.inverted"), 1, "撤销后倒扣的集气瓶应回来");

    /* 拆除得一眼看得见：工具栏常驻按钮、导管上点得到的叉、清单里像按钮的「拆除」。
       只有清单一种入口时，管子明明在台面上，学生还是要翻折叠块才找得到。 */
    await waitFor(`(()=>{const l=document.getElementById("tubeList");return !l.hidden&&!!l.querySelector("li button");})()`);
    assert.ok(await ev(`(()=>{const b=document.getElementById("removeTube");
      return !!b&&!b.hidden&&/拆除导管/.test(b.textContent)&&b.getBoundingClientRect().width>40;})()`),
      "有导管时工具栏要常驻「拆除导管」按钮");
    assert.ok(await ev(`(()=>{const g=document.querySelector("#benchHose .hose-x");
      const hit=g&&g.querySelector(".hose-x-hit")?.getBoundingClientRect();
      return !!hit&&hit.width>=24&&hit.height>=24;})()`),
      "导管上要有一个点得到的拆除叉");
    assert.equal(await ev(`(()=>{const cs=getComputedStyle(document.querySelector("#tubeList li button"));
      return parseFloat(cs.borderTopWidth)>=1;})()`), true,
      "清单里的「拆除」要画成按钮，不是一行灰字");

    await tap("#removeTube");
    await waitFor("document.querySelectorAll('#benchHose .hose-outer').length === 0");
    assert.match(await text("#tubeStatus"), /已拆除/);
    assert.equal(await ev(`document.getElementById("removeTube").hidden`), true, "拆完没有导管了，按钮应收起");

    await openRule("R05");
    await waitFor(`document.querySelectorAll("#benchHose .hose-x").length === 1`);
    await tap("#benchHose .hose-x");
    await waitFor("document.querySelectorAll('#benchHose .hose-outer').length === 0");
    assert.match(await text("#tubeStatus"), /已拆除/);
    assert.equal(await count(".hbox.jar.inverted"), 0, "从导管上的叉拆除后，集气瓶也要恢复正放");

    /* 换到别的实验：倒扣、水槽、导管都要收回去，不能留在台面上 */
    await openRule("R22");
    assert.equal(await count("#scene .hbox.jar.inverted"), 0, "换实验后不应还留着倒扣的集气瓶");
    assert.equal(await ev(`(()=>{const el=document.getElementById("benchTrough");return !el||getComputedStyle(el).display==="none";})()`), true, "换实验后水槽应收起");
    assert.equal(await count("#benchHose .hose-outer"), 0, "换实验后导管应收起");

    return { benchObjects: true, extinguished, drained: drain.collected };
  }

  /* ---- 撤销栈：增量链是否真的"等价于全量快照" --------------------
     单测能证明算法，这里要证明"接到界面后仍然对"：真实操作 → 撤销 →
     画面和状态回到上一刻 → 重做 → 又回到当下。
     另外三项是数据分类的验收：快照里世界本体不含呈现字段、观察行不落盘、
     落盘历史是差分而不是 30 份全量。 */
  async function verifyHistory() {
    const openRule = async id => {
      await tap("#btnClear");
      await ev(`(()=>{ window.worldLab.leave(); window.worldLab.showRule(${quoted(id)},true); window.worldLab.prepareRule(${quoted(id)}); return true; })()`);
      await delay(150);
    };
    const count = selector => ev(`document.querySelectorAll(${quoted("#scene " + selector)}).length`);
    const execute = async () => {
      await tap("#btnRun");
      await delay(300);
      await ev("window.__SCENE__.renderScene()");
    };
    const readPack = () => ev(`(()=>{
      const raw = localStorage.getItem("chemWorld.workspace.v1");
      if (!raw) return null;
      const pack = JSON.parse(raw);
      const undoNodes = pack.history?.undo?.nodes || [];
      const vessels = pack.current?.world?.vessels || [];
      const uiFields = ${JSON.stringify(["key", "mirrored", "unsupported", "explicitWater"])};
      return {
        schema: pack.schema,
        undoNodes: undoNodes.length,
        redoNodes: (pack.history?.redo?.nodes || []).length,
        hasPatch: undoNodes.some(node => Array.isArray(node.patch)),
        bytes: raw.length,
        fullEstimate: JSON.stringify(pack.current).length * Math.max(1, undoNodes.length),
        observationKeys: Object.keys(pack.current?.observation || {}),
        leakedUi: vessels.flatMap(v => uiFields.filter(f => Object.hasOwn(v, f))),
        vesselCount: vessels.length,
        vesselUiGroups: Object.keys(pack.current?.vesselUi || {}).length,
        sceneKeys: Object.keys(pack.current?.bench?.scene || {}),
        effects: Object.fromEntries(Object.entries(pack.current?.bench?.scene?.effects || {})
          .map(([key, tags]) => [key, tags]))
      };
    })()`);

    await openRule("R20");
    await waitFor("document.querySelectorAll('#scene .bench-candle.lit').length === 1");
    const initialBench = await snapshot();
    const sceneBefore = await ev("window.__SCENE__.captureBench().scene");

    /* --- 布景与世界同源：撤销要能把画面一起退回去 ---
       执行后蜡烛熄灭，世界状态 extinguished=true；撤销之后世界说没熄灭，
       画面就必须重新点燃。以前 benchEffects 只加不减、也不进快照，
       结果是"模型退回去了、画面没退回去"，蜡烛再也点不着。 */
    await execute();
    await waitFor("document.querySelectorAll('#scene .bench-candle.out').length === 1");
    assert.equal(await count(".bench-candle.lit"), 0, "执行后蜡烛应熄灭");
    const putOut = await readPack();
    assert.ok(putOut.sceneKeys.includes("effects"), "台面快照应带上现象标记（scene.effects）");
    assert.ok((putOut.effects && Object.keys(putOut.effects).length) > 0, "熄灭这件事应落进台面快照");
    assert.ok(putOut.sceneKeys.includes("ruleLit"), "台面快照应带上布景标记（ruleLit 等），否则撤销后装置消失");

    await tap("#worldUndo");
    await delay(260);
    await ev("window.__SCENE__.renderScene()");
    assert.equal(await count(".bench-candle.out"), 0, "撤销后不应还留着熄灭状态");
    assert.equal(await count(".bench-candle.lit"), 1, "撤销后蜡烛应重新点燃（画面跟世界一起退回）");
    assert.deepEqual(await ev(`Object.keys(window.__CHEM_LAB__.state.benchEffects||{})`), [],
      "撤销后派生的现象标记应被撤掉，而不是留在台面上");
    assert.deepEqual(await ev("window.__SCENE__.captureBench().scene"), sceneBefore,
      "撤销后整套布景状态（点燃/烧黑/导管/接收瓶）应与执行前逐字段一致");

    /* 推进时钟做证据：数值确定、由世界状态算出，不受布景重绘影响。
       计时面板收在 <details> 里，先展开再点，否则按钮没有布局盒。 */
    await ev(`(()=>{const panel=document.getElementById("worldOperationPanel"); if(panel) panel.open=true; return !!panel;})()`);
    await delay(120);
    /* 标签由「模拟时钟 20」变成「帧 3/3 · 时钟 20」之后，不能再把非数字全删了
       再拼——那会把帧号也算进时钟（帧 3/3 · 时钟 10 → 3310）。只取「时钟」后面那截。 */
    const clock = async () => {
      const raw = String(await ev(`document.getElementById("worldTime").textContent`));
      const hit = raw.match(/时钟\s*([\d.]+)/);
      const value = Number(hit ? hit[1] : NaN);
      return Number.isFinite(value) ? value : 0;
    };
    /* 台面没有「推进」按钮了，造时序走内部入口（与「完成这一步」同一条路）。 */
    const advance = async () => { await tick(10); await delay(260); };

    const clock0 = await clock();
    assert.equal(clock0, 0, "载入实验后时钟应为 0，实际 " + clock0);
    await advance();
    const clock1 = await clock();
    await advance();
    const clock2 = await clock();
    assert.ok(clock1 > clock0 && clock2 > clock1, `推进后时钟应递增：${clock0} → ${clock1} → ${clock2}`);

    /* 观察卡：只存壳，行由 readRows 重算 */
    const observed = await readPack();
    assert.ok(observed && observed.observationKeys.length > 0, "推进观察后应有一张观察卡快照");
    assert.ok(observed.observationKeys.includes("title") && observed.observationKeys.includes("time"),
      "观察卡应保留标题与时刻，实际字段 " + observed.observationKeys.join(","));
    assert.ok(!observed.observationKeys.includes("rows"), "观察行是派生数据，不应落盘");

    /* --- 落盘包：差分 + 分类 --- */
    const pack = await readPack();
    assert.ok(pack, "工作区应已落盘");
    assert.equal(pack.schema, 5, "快照结构版本应为 5（撤销差分按 id 记增删、船只新增 surface/layers）");
    assert.ok(pack.undoNodes >= 2, `撤销栈应有多层，实际 ${pack.undoNodes}`);
    assert.ok(pack.hasPatch, "撤销栈应存差分（patch），而不是每层完整快照");
    assert.deepEqual(pack.leakedUi, [], "落盘的容器不应带 key/mirrored/unsupported/explicitWater");
    assert.ok(pack.vesselCount > 0 && pack.vesselUiGroups >= 1, "呈现字段应搬到 vesselUi 分组里，而不是丢掉");
    console.log("   历史包 " + pack.undoNodes + " 层 / " + pack.bytes + " B（全量估算 "
      + pack.fullEstimate + " B）");

    /* --- 撤销：时钟回到上一步 --- */
    await tap("#worldUndo");
    await delay(260);
    assert.match(await text("#worldStatus"), /已撤销上一步/);
    assert.equal(await clock(), clock1, "撤销一次应回到第一次推进后的时钟");
    assert.equal(await ev(`document.getElementById("worldUndo").disabled`), false, "还有更早的步骤可撤销");

    /* --- 重做：回到当下 --- */
    await tap("#worldRedo");
    await delay(260);
    assert.match(await text("#worldStatus"), /已重做上一步/);
    assert.equal(await clock(), clock2, "重做后应回到最近一次的时钟");

    /* --- 撤销回到推进之前：台面应与载入时一模一样 --- */
    await tap("#worldUndo");
    await delay(200);
    await tap("#worldUndo");
    await delay(220);
    assert.equal(await clock(), 0, "撤销到推进之前，时钟应回到 0");
    assert.match(await text("#worldStatus"), /已撤销上一步/);
    const restoredBench = await snapshot();
    assert.ok(restoredBench.length > 0, "撤销后台面不应空掉（容器 key 要挂得回来）");
    assert.deepEqual(restoredBench, initialBench, "撤销回到推进前，台面应与载入时一致");

    /* 容器没丢 key：还能继续推进，时钟继续走 */
    await advance();
    assert.equal(await clock(), clock1, "撤销回去之后仍应能继续推进同一个数量的时间");

    /* --- 刷新：差分链要能从落盘包原样恢复（序列化 → 解包 → 重放） --- */
    const beforeReload = await readPack();
    await cdp("Page.reload");
    await waitFor(`document.readyState==='complete' && /\\d/.test(document.getElementById("worldTime").textContent)`);
    await delay(320);
    assert.equal(await clock(), clock1, "刷新后应恢复到最后一次推进后的时钟");
    const afterReload = await readPack();
    assert.equal(afterReload.undoNodes, beforeReload.undoNodes,
      `刷新后撤销层数应保留（${beforeReload.undoNodes} → ${afterReload.undoNodes}）`);
    await tap("#worldUndo");
    await delay(240);
    assert.equal(await clock(), 0, "刷新后仍能撤销到推进前");
    await tap("#worldRedo");
    await delay(240);
    assert.equal(await clock(), clock1, "刷新后仍能重做回推进后");

    /* --- 旧版本存档：schema 4、容器上没有 surface/layers，必须还能打开 ---
       新增的两组领域状态靠 hydrate() 补零，不靠"猜历史"；反过来，新数据被旧版本
       读到由 schema 号挡住（>当前版本整包丢弃），这一半不需要在这里测。 */
    await ev(`(()=>{
      const pack=JSON.parse(localStorage.getItem("chemWorld.workspace.v1"));
      pack.schema=4;
      (pack.current.world.vessels||[]).forEach(vessel=>{ delete vessel.surface; delete vessel.layers; });
      localStorage.setItem("chemWorld.workspace.v1",JSON.stringify(pack));
      return true;
    })()`);
    await cdp("Page.reload");
    await waitFor(`document.readyState==='complete' && !!window.worldLab`);
    await delay(320);
    const compat = await readPack();
    assert.ok(compat.vesselCount > 0, "旧版本存档应能恢复出容器，而不是整包丢弃");
    assert.equal(await clock(), clock1, "旧版本存档恢复后时钟应保持");
    const defaults = await ev(`(()=>{
      const pack=JSON.parse(localStorage.getItem("chemWorld.workspace.v1"));
      return pack.current.world.vessels.map(vessel=>[vessel.surface,vessel.layers]);
    })()`);
    assert.ok(defaults.every(([surface]) => surface && surface.film === 0), "旧包缺 surface 时按 0 补，不猜历史");
    assert.ok(defaults.every(([, layers]) => layers && layers.organic === 0), "旧包缺 layers 时按 0 补");

    /* --- 一路撤销到底：不崩、按钮最终禁用 --- */
    for (let i = 0; i < 40; i++) {
      if (await ev(`document.getElementById("worldUndo").disabled`)) break;
      await tap("#worldUndo");
      await delay(80);
    }
    assert.equal(await ev(`document.getElementById("worldUndo").disabled`), true, "撤销到底后按钮应禁用");
    const redoBack = await ev(`document.getElementById("worldRedo").disabled`);
    assert.equal(redoBack, false, "撤销到底后应能重做");

    return { history: true, layers: pack.undoNodes, bytes: pack.bytes, fullEstimate: pack.fullEstimate };
  }


  async function verifyStudy() {
    await tap("#labDirectory");
    const rows = await ev("[...document.querySelectorAll('.curriculum-entry')].map(row=>row.querySelector('.activity-modes').innerText)");
    assert.equal(rows.length,35);
    assert.ok(rows.every(row=>/可动手做|规则演示|图解观察|实物实践/.test(row)));
    for (const label of ["可动手做","规则演示","图解观察","实物实践"]) assert.ok(rows.some(row=>row.includes(label)));
    await tap("#closeCurriculum");
    const expectedObservations = {
      filter:/滤纸截留/,oxygen:/带火星木条复燃/,carbon:/有白色浑浊/,metal:/红棕色附着物/,
      acid:/近中性/,solution:/盐水质量分数 10%/,electrolysis:/2∶1/,combustion:/可见火焰/,
      co2:/有白色浑浊/,water:/粉末出现蓝色/,salt:/已溶盐/,rust:/出现锈迹/
    };
    const kinds = new Set();
    for (const route of routes) {
      if (kinds.has(route.id)) continue;
      await load(route);
      assert.equal(await ev("document.querySelectorAll('#worldSteps button').length"),3,route.id);
      const before = await ev("window.__SCENE__.captureBench()");
      await click("#worldGuideDemo");
      assert.equal(await demoAt(),"1 / 4",route.id);
      for (let index=2; index<=4; index++) {
        await nextFrame();
        assert.equal(await demoAt(),index+" / 4",route.id+" "+await text("#runState"));
      }
      if (Object.hasOwn(expected,route.id)) {
        assert.match(await text("#worldLiveResult"),expectedObservations[route.id],route.id);
      } else {
        const rule = baselineData.rules.find(entry=>entry.id===route.id);
        assert.equal(await text("#result h3"),rule.title,route.id);
        const recorded = await text("#result");
        /* 试纸类规则说的是纸面变色，不是「溶液变红」：同一份词表在
           scene（读数）与结果卡（chips）各有一处，这里按规则里的试纸物质取对应说法。
           非试纸场景仍要求现象库的公共标签，不放松。 */
        const paperWord={"ph_paper":{color_red:"pH 试纸显橙红",color_blue:"pH 试纸显蓝绿"},
          "litmus_paper":{color_red:"石蕊试纸变红",color_blue:"石蕊试纸变蓝"}};
        const paperId=rule.substances.find(id=>paperWord[id]);
        const labelOf=tag=>(paperId&&paperWord[paperId][tag])||baselineData.phenomena[tag].label;
        assert.ok(rule.tags.every(tag=>recorded.includes(labelOf(tag))),route.id);
      }
      await ev("window.__CHEM_LAB__.demoStep(-1)");
      assert.equal(await demoAt(),"3 / 4",route.id);
      await click("#btnDemo");
      assert.deepEqual(await ev("window.__SCENE__.captureBench()"),before,route.id);
      /* 快速栏「演示」对过程模型条目也要能演。以前它只走 LAB_CORE 规则判定，
         12 条里 8 条回「这个组合没有预制过程，可点「执行实验」看结论」——
         同一个按钮在 oxygen/co2 上碰巧命中规则能演、在 filter/rust 上不能，
         学生分不清是「这条实验不支持」还是「坏了」。 */
      if (Object.hasOwn(expectedObservations,route.id)) {
        await click("#btnDemo");
        assert.equal(await demoLive(),true,route.id+" 慢放应能开始");
        assert.match(await demoAt(),/^[12] \/ 4$/,route.id+" 演示步进");
        assert.match(await text("#runState"),/慢放 [12]\/4 · (第 [12] 步|[①②])/,route.id+" 慢放步骤文案");
        await click("#btnDemo");
        assert.deepEqual(await ev("window.__SCENE__.captureBench()"),before,route.id+" 演示后还原");
        /* 「执行实验」同理：以前它走 LAB_CORE，12 条里 7 条回
           「无法推演 · 本地规则未收录这个组合」。现在按过程模型推进一步，
           必须真的多出一条观察。这一步会改台面，所以放在还原断言之后。 */
        const liveBefore = await text("#worldLiveResult");
        await click("#btnRun");
        assert.notEqual(await text("#worldLiveResult"),liveBefore,route.id+" 执行实验应产生观察");
        assert.doesNotMatch(await text("#runState"),/无法推演/,route.id);
      }
      kinds.add(route.id);
    }
    /* 目录与扩展共 67 条用例，去重后 49 个唯一条目（本轮补 R36 / R37 各一条） */
    assert.equal(kinds.size,49);
    await load(routes.find(route=>route.id==="co2"));
    await click("#worldLocateStep");
    assert.equal(await ev("document.querySelectorAll('[data-guide-target=receiver]').length"),1);
    assert.equal(await ev("document.activeElement.id"),"worldBenchAction");
    await tap("#worldHelp > summary");
    assert.match(await text("#worldHelpLocal"),/石灰水/);
    await dom("#worldHelpQuestion","e.value='为什么两组都有气泡？'");
    await click("#worldHelpForm button");
    assert.match(await text("#worldHelpReply"),/大模型设置/);
    await snap("guided-bench");

    await load(routes.find(route=>route.id==="salt"));
    await click("#worldCompareLink");
    await click("#worldStartRound");
    await operation("stirring"); await tick(1);
    await dom("#worldRoundNote","(e.value='第一轮用 20 g 水。',e.dispatchEvent(new Event('input')))");
    await click("#worldSaveRound");
    assert.match(await text("#worldRoundCount"),/1 轮/);
    await click("#worldNewRound");
    assert.match(await text("#worldTime"),/ 0$/);
    await click("[data-item=water]");
    await dom("#worldQuantity","e.value=5");
    await click("#worldAdd");
    assert.match(await inventory(),/水 25 g/);
    await click("#worldUndo"); assert.match(await inventory(),/水 20 g/);
    await click("#worldRedo"); assert.match(await inventory(),/水 25 g/);
    await operation("stirring"); await tick(1); await click("#worldSaveRound");
    assert.match(await text("#worldRoundCount"),/2 轮/);
    const comparison = await text("#worldRoundComparison");
    assert.match(comparison,/水 20 g/);
    assert.match(comparison,/水 25 g/);
    assert.match(comparison,/经过 1 个时间单位/);
    assert.match(comparison,/第一轮用 20 g 水/);
    const visibleContents = async () => (await snapshot()).map(({span,...vessel})=>vessel);
    const finished = await visibleContents();
    await cdp("Page.reload");
    await waitFor("document.readyState==='complete' && document.querySelector('#worldTime').textContent.endsWith(' 1')");
    assert.deepEqual(await visibleContents(),finished);
    await click("#worldCompareLink");
    assert.equal(await text("#worldRoundComparison"),comparison);
    await click("#worldUndo");
    assert.match(await text("#worldTime"),/ 0$/);
    await click("#worldRedo");
    assert.match(await text("#worldTime"),/ 1$/);
    await snap("round-comparison");
    await tap("#labSaved");
    await waitFor("document.querySelector('#drawerLibrary').open");
    await tap("#savedRounds > summary");
    await tap("#savedRoundList > button:first-child");
    assert.match(await text(".bench-saved-round"),/水 20 g/);
    assert.match(await text(".bench-saved-round"),/水 25 g/);
    assert.deepEqual(await visibleContents(),finished,"reading saved comparisons preserves the bench");
    await tap("#uiLibraryClose");

    const beforeNative = (await snapshot()).length;
    await set("#holderType","test_tube");
    await tap("#btnAddHolder");
    assert.equal((await snapshot()).length,beforeNative+1);
    await tap("#worldUndo");
    assert.equal((await snapshot()).length,beforeNative);
    await tap("#worldRedo");
    assert.equal((await snapshot()).length,beforeNative+1);

    await load(routes.find(route=>route.id==="acid"));
    await click("#worldCompareLink"); await click("#worldStartRound");
    await measure("ph"); await choose(1); await measure("ph"); await click("#worldSaveRound");
    assert.match(await text("#worldRoundComparison"),/酸性/);
    assert.match(await text("#worldRoundComparison"),/碱性/);

    /* 步骤走完后再点「执行实验」：台面确实没有新变化，状态行不能还报「推进一步」，
       否则学生以为实验卡住了又一直在推进。 */
    await ev("window.chemLoadExperimentCase('filter',true)");
    for (let index=0; index<7; index++) await click("#btnRun");
    assert.match(await text("#runState"),/没有新变化/,"末步不应再报推进");

    /* 「只看实验单」= 台面没摆器材：卡片要照实说缺什么、从哪补，不能回
       「无法推演 · 本地规则未收录这个组合」把学生推去开在线模型——那和状态行
       的「缺器材」自相矛盾。 */
    await ev("window.chemLoadExperimentCase('filter',false)");
    await click("#btnRun");
    assert.match(await text("#runState"),/缺器材/);
    assert.match(await text("#result"),/还缺器材/,"缺器材时结果卡照实写");
    assert.match(await text("#result"),/载入到台面/);
    assert.doesNotMatch(await text("#result"),/无法推演/);

    /* 容器上的「×」会连物质一起移除，但「已载入 2 只容器」不会自己改：
       台面少一只后每一步都缺器材，学生只会以为实验坏了。状态行要说清剩几只、从哪恢复。 */
    await ev("window.chemLoadExperimentCase('filter',true)");
    await ev("document.querySelectorAll('[data-del-holder]')[1].click()");
    assert.match(await text("#runState"),/只剩 1 只容器/);
    assert.match(await text("#runState"),/载入到台面/);

    /* 加一根导管不等于把体系封死：R03 加热硫酸铜接了「单孔塞与导管」，
       旧判据把它当密闭体系，直接回「危险后果演示 · 密闭受热」，教材现象和
       方程全丢。导管本身就是导气出口，必须仍走规则结论；
       同时塞子要插在管口，不能飘在旁边当摆件。 */
    await ev("window.chemLoadExperimentCase('R03',true)");
    await ev("document.querySelector('[data-inst=stopper_tube]').click()");
    const stopperBox = await ev(`(()=>{
      const t=document.querySelector('.tool[data-tool=stopper_tube]').getBoundingClientRect();
      /* 参照用 .hbox（瓶身）而不是 .holder：管口在瓶身顶部，而 holder 还把下方
         名称 / 试剂行算进去。加热时瓶身会被 --drop-y 单独下沉去贴合火焰
         （world.css 的 .lamp-under .hbox），holder 不动，拿 holder.top 当管口会虚高。 */
      const v=document.querySelector('#holders .holder .hbox').getBoundingClientRect();
      return {gap:Math.abs((t.left+t.width/2)-(v.left+v.width/2)),dy:(t.top+t.height)-v.top};
    })()`);
    assert.ok(stopperBox.gap<24,"塞子要插在管口，不能飘着（横向差 "+stopperBox.gap+"px）");
    assert.ok(stopperBox.dy>-6&&stopperBox.dy<28,"塞子要压住管口（纵向差 "+stopperBox.dy+"px）");
    await click("#btnRun");
    assert.equal(await text("#runState"),"已执行 · 规则结论");
    assert.match(await text("#result"),/硫酸铜晶体加热失水/);
    assert.doesNotMatch(await text("#result"),/密闭受热/);
    return kinds.size;
  }

  /* 器材语义：判定只问角色，不问 id。
     这一层是「结构」，所以只允许一张表；行为侧不许再出现 id 白名单。
     断言先于实现写好：表没挂上时这里必须红，否则加了也没人看守。 */
  async function verifyApparatusRoles() {
    const table = await ev(`(()=>{
      const insts=(typeof LAB_CORE!=="undefined"&&LAB_CORE.INSTRUMENTS||[]).map(i=>i.id);
      const A=window.ApparatusRoles;
      if(!A) return {missing:true};
      return {missing:false, roleNames:A.ROLES.slice(), insts,
        rows:insts.map(id=>({id,roles:A.rolesOf(id)})),
        orphan:Object.keys(A.TABLE).filter(id=>!insts.includes(id))};
    })()`);
    assert.equal(table.missing,false,"要把器材语义表挂成 window.ApparatusRoles，判定才能问角色");
    assert.deepEqual(table.roleNames,["heat","hold","vent","collect","measure","assist"],
      "角色词表固定六类，否则各处会各自发明名字");
    assert.equal(table.insts.length,26,"器材盘是 26 件");
    assert.deepEqual(table.rows.filter(row=>!row.roles.length).map(row=>row.id),[],
      "每件器材都要有角色：缺一件，判定就会静默退回白名单");
    assert.deepEqual(table.orphan,[],"表里不能留已下架的器材");

    /* 角色不能靠名字猜：抽六件查语义 */
    const roles = await ev(`(()=>{const f=id=>window.ApparatusRoles.rolesOf(id);
      return {lamp:f("alcohol_lamp"),tube:f("test_tube"),stopper:f("stopper_tube"),
        jar:f("gas_jar"),thermo:f("thermometer"),stand:f("iron_stand")};})()`);
    assert.ok(roles.lamp.includes("heat"),"酒精灯是加热源");
    assert.ok(!roles.tube.includes("heat"),"试管不是加热源");
    assert.ok(roles.stopper.includes("vent"),"单孔塞与导管是导气出口");
    assert.ok(roles.jar.includes("collect"),"集气瓶是接收容器");
    assert.ok(roles.thermo.includes("measure"),"温度计是测量件");
    assert.ok(roles.stand.includes("assist"),"铁架台是辅助件");

    /* 通路判定：同样一套判定，跑在没写进任何白名单的容器上也要成立 */
    const route = await ev(`(()=>{const A=window.ApparatusRoles;
      const j=ids=>A.route({instruments:ids,action:"heat"});
      return {tube:j(["test_tube","alcohol_lamp"]),
        tubeVent:j(["test_tube","stopper_tube","alcohol_lamp"]),
        tubeCollect:j(["test_tube","stopper_tube","gas_jar","alcohol_lamp"]),
        flaskVent:j(["conical_flask","drying_tube","alcohol_lamp"])};})()`);
    assert.equal(route.tube.venting,false,"试管加灯、没有出口，不该判成导气");
    assert.equal(route.tubeVent.venting,true,"接上导管就有出口");
    assert.deepEqual(route.tubeCollect.collects,["gas_jar"],"导管另一头接集气瓶才叫收集");
    assert.equal(route.flaskVent.venting,true,"锥形瓶接干燥管同样算出口——判定不是 id 白名单");

    /* 真实界面：结论要随器材变，但不许把教材结论挤掉 */
    await ev("window.chemLoadExperimentCase('R03',true)");
    await click("#btnRun");
    const plain = await text("#result");
    assert.doesNotMatch(plain,/经导管/,"没接导管时不该凭空说气体被导出");

    await ev("document.querySelector('[data-inst=stopper_tube]').click()");
    await click("#btnRun");
    const vented = await text("#result");
    assert.match(vented,/硫酸铜晶体加热失水/,"接了导管仍要给教材结论");
    assert.match(vented,/经导管/,"结果要跟着器材变：接上导管就得说气体从管口排出");

    await ev("document.querySelector('[data-inst=gas_jar]').click()");
    await click("#btnRun");
    const collected = await text("#result");
    assert.match(collected,/集气瓶/,"再加集气瓶，结果要说清由谁收集");
    assert.doesNotMatch(collected,/密闭受热/,"有导管就不是密闭体系");
    return {roles:table.insts.length, venting:true, collecting:true};
  }

  async function verifyApparatus() {
    const scenario = id => routes.find(route=>route.id===id);
    async function seeScenario(id) {
      await load(scenario(id));
      await waitFor("document.querySelector('#worldTitle').textContent === WORLD_CASES["+quoted(id)+"].title");
      await dom("#scene","e.scrollIntoView({block:'start',behavior:'instant'})");
    }
    const links = () => ev("JSON.parse(document.querySelector('.world-apparatus').dataset.connections || '[]')");
    const tools = () => ev("JSON.parse(document.querySelector('.world-apparatus').dataset.tools || '[]')");
    const hasTool = name => `JSON.parse(document.querySelector('.world-apparatus').dataset.tools || '[]').some(item=>item.parts.includes(${quoted(name)}))`;
    const connected = count => `JSON.parse(document.querySelector('.world-apparatus').dataset.connections || '[]').length===${count}`;
    async function tapInPlace(selector) {
      const point = await dom(selector,`(()=>{
        const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
        return e.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
      })()`);
      if (!point) { await tap(selector); return; }
      await cdp("Input.dispatchMouseEvent",{...point,type:"mousePressed",button:"left",clickCount:1});
      await cdp("Input.dispatchMouseEvent",{...point,type:"mouseReleased",button:"left",clickCount:1});
    }
    await load(scenario("co2"));
    await tap("#worldLocateStep");
    const anotherJar=await dom("#worldDestination","e.options[1].value");
    await set("#worldDestination",anotherJar);
    await tap('[data-transfer="bubble"]');
    assert.match(await text("#worldBenchFeedback"),/集气瓶.*没有液体.*试管/);
    await tap("#worldHelp > summary");
    assert.match(await text("#worldHelpLocal"),/没有液体.*接收容器改为试管/);
    await tap("#worldBenchAction");
    await waitFor(connected(1));
    await tap("#worldBenchAction");
    try { await waitFor(connected(2)); }
    catch (error) {
      throw Error([error.message,await text("#worldBenchStepTitle"),await text("#worldBenchFeedback"),await text("#worldStatus"),
        JSON.stringify(await links()),await dom("#scene","JSON.stringify(e.getBoundingClientRect())")].join("\n"));
    }
    assert.ok((await links()).every(link=>link.immersed && !link.flowing));
    const gap=await ev(`(()=>{
      const surface=document.querySelector(".world-apparatus");
      const cap=JSON.parse(surface.dataset.connections)[0].from;
      return Math.abs(surface.getBoundingClientRect().top+cap[1]
        - document.querySelector(".holder[data-rig-vessel=jar] .hbox").getBoundingClientRect().top);
    })()`);
    assert.ok(gap<=4,"tube seal meets the bottle rim");
    assert.match(await text("#worldBenchAction"),/完成这一步（3）/);
    await tap("#worldBenchAction");
    assert.match(await text("#worldTime"),/ 3$/);
    await waitFor(`(${connected(2)})&&JSON.parse(document.querySelector('.world-apparatus').dataset.connections).every(link=>link.flowing)`);
    assert.match(await text("#worldBenchEvidence"),/可见气泡.*白色浑浊/s);
    assert.match(await text("#worldLiveResult"),/生成碳酸钙沉淀/);
    assert.equal(await ev("document.querySelectorAll('#scene [data-chip-sub=caco3]').length"),0);

    const target=(await snapshot())[2].key;
    const rect=await dom('.holder[data-holder="'+target+'"] .hbox', `(()=>{
      e.scrollIntoView({block:"center",behavior:"instant"});
      const rect=e.getBoundingClientRect();
      return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
    })()`);
    const old=await links();
    await cdp("Input.dispatchMouseEvent",{...rect,type:"mousePressed",button:"left",clickCount:1});
    for (let n=1;n<=6;n++) {
      await cdp("Input.dispatchMouseEvent",{x:rect.x+n*4,y:rect.y-n*3,type:"mouseMoved",button:"left",buttons:1});
    }
    await cdp("Input.dispatchMouseEvent",{x:rect.x+24,y:rect.y-18,type:"mouseReleased",button:"left",clickCount:1});
    await waitFor(`JSON.parse(document.querySelector('.world-apparatus').dataset.connections)[0].to[0] > ${old[0].to[0]+10}`);
    assert.equal((await links())[0].to[0] > old[0].to[0],true,"delivery tube follows the moved glass");

    await tap("#worldGuideDemo");
    await nextFrame(); await nextFrame();
    /* 演示态不锁台面：执行按钮照常留着（以前这里钉的是 false）。 */
    assert.equal(await visible("#btnRun"),true,
      "演示中执行按钮要留着：台面不锁死，动手即可接管");
    /* 慢放没有自己的控制条了：唯一的开关就是台面上那个按钮，
       慢放中它写「停止慢放」，退出也点它。 */
    assert.equal(await text("#btnDemo"),"停止慢放","慢放不该被「推进 1」顺手收掉");
    /* 这一条钉的是本轮的口径本身：页面上只有一套控件。
       把独立演示条加回来，它会立刻红。 */
    assert.equal(await ev("document.getElementById('demoBar')"),null,
      "慢放不该再有独立控制条：台面那套控件就是它的控件");
    /* 慢放里按「推进 1」是走一步，不能落到台面的推进时间上。
       落到那儿会先 stopDemo（attempt 的接管逻辑），慢放当场消失——
       所以钉的是「还在慢放」，而不是时钟数字：过程模型的布景本身会走时间。 */
    const stepBefore = await demoAt();
    await nextFrame();
    assert.equal(await ev("document.documentElement.dataset.demoActive"),"true",
      "慢放里「推进 1」应当走一步而不是接管台面");
    assert.notEqual(await demoAt(),stepBefore,
      "「推进 1」在慢放里要真的前进一步，实际：" + await demoAt());

    /* 演示中真拖一次器材：位置变化不算接管，演示必须还在。
       拖动松手会调 syncFromBench，那里以前把「台面变了」一律当成接管，
       于是用户看到的是「拖动就退出」。位置不是实验内容，不该打断演示。 */
    const holderBox = await ev(`(()=>{const h=document.querySelector("#holders .holder");
      if(!h) return null; const r=h.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2,left:Math.round(r.x)};})()`);
    if (holderBox) {
      await cdp("Input.dispatchMouseEvent",{x:holderBox.x,y:holderBox.y,type:"mousePressed",button:"left",clickCount:1});
      for (let n=1;n<=8;n++)
        await cdp("Input.dispatchMouseEvent",{x:holderBox.x+n*10,y:holderBox.y,type:"mouseMoved",button:"left",buttons:1});
      await cdp("Input.dispatchMouseEvent",{x:holderBox.x+80,y:holderBox.y,type:"mouseReleased",button:"left",clickCount:1});
      await delay(300);
      assert.equal(await ev("document.documentElement.dataset.demoActive"),"true",
        "演示中挪器材位置不该退出演示：位置不是实验内容，拖一下就没了等于又锁回去");
      assert.equal(await ev(`(()=>{const h=document.querySelector("#holders .holder");
        return h?Math.round(h.getBoundingClientRect().x):null;})()`) > holderBox.left+30, true,
        "拖动要真的生效，不能拿「拖不动」换一个「不退出」");
    }

    await snap("apparatus-gas");
    await tap("#btnDemo");
    /* 标签现在可能是「帧 2/2 · 时钟 3」：以「时钟 3」结尾才是时钟本身的值 */
    assert.match(await text("#worldTime"),/时钟 3$/);
    await tap("#worldBenchAction");
    await waitFor(connected(1));
    assert.equal(await ev("document.querySelectorAll('.case-particle.bubbles').length"),1);
    await tap("#worldBenchAction");
    await waitFor(connected(0));
    assert.equal(await ev("document.querySelectorAll('.case-particle.bubbles').length"),0);
    assert.match(await text("#worldBenchEvidence"),/白色浑浊/);

    await tap("#btnClear"); await tap("#labDirectory");
    const co2=scenario("co2");
    if (!await dom(co2.row,"e.open")) await tap(co2.row+" > summary");
    await tap(co2.row+' .curriculum-example:nth-of-type('+(co2.index+1)+') [data-example-action="lesson"]');
    await tap("#worldLocateStep");
    assert.match(await text("#worldBenchStepDetail"),/集气瓶.*试管.*澄清石灰水/);
    await tap("#worldBenchAction");
    assert.equal(await ev("document.activeElement.dataset.item"),"jar");

    await seeScenario("filter");
    await waitFor(hasTool("rod"));
    await operation("stirring"); await tick(10); await transfer(1,"filter");
    await waitFor("JSON.parse(document.querySelector('.world-apparatus').dataset.transfer || '{}').kind==='filter'");
    assert.match(await text("#worldLiveResult"),/滤纸截留 细砂 3 g/);
    await choose(1); await operation("warm"); await tick(1);
    await waitFor(hasTool("warmer"));
    assert.equal(await visible(".case-particle.steam"),true);
    await snap("apparatus-filter");

    await seeScenario("water");
    await waitFor(hasTool("dropper"));
    await transfer(1,"dropper",".1"); await tick(10);
    assert.equal(await ev("document.querySelectorAll('.case-particle.blue').length"),1);
    assert.match(await text("#worldBenchEvidence"),/粉末出现蓝色/);

    await seeScenario("electrolysis");
    try { await waitFor(hasTool("electrodes")); }
    catch(error) {
      throw Error([error.message,await text("#worldTitle"),await text("#worldTools"),
        await text("#worldStatus"),JSON.stringify(await tools()),
        await dom(".world-apparatus","JSON.stringify({hidden:e.hidden,rect:e.getBoundingClientRect()})")].join("\n"));
    }
    assert.equal(await ev("document.querySelectorAll('.electrode-bubbles').length"),0);
    await operation("powered"); await tick(1); await tick(1);
    assert.equal(await ev("document.querySelectorAll('.electrode-bubbles.hydrogen i').length"),4);
    assert.equal(await ev("document.querySelectorAll('.electrode-bubbles.oxygen i').length"),2);
    await snap("apparatus-electrolysis");

    await seeScenario("combustion");
    await waitFor(hasTool("candle"));
    await operation("burning"); await choose(1); await operation("burning"); await operation("shaded");
    await waitFor(hasTool("cover"));
    await tick(10);
    assert.equal(await ev("document.querySelectorAll('.case-particle.flame').length"),1);

    await seeScenario("acid"); await waitFor(hasTool("ph")); await measure("ph");
    assert.match(await text("#worldLiveResult"),/酸性/);
    await seeScenario("metal"); await waitFor(hasTool("circuit"));
    await measure("circuit"); assert.match(await text("#worldStatus"),/指示灯亮/);
    await seeScenario("solution"); await waitFor(hasTool("scale"));
    assert.ok((await tools()).some(vessel=>vessel.parts.includes("scale")));

    await seeScenario("oxygen");
    await transfer(2,"link"); await choose(1); await transfer(3,"link"); await tick(1);
    await waitFor(connected(2));
    assert.ok((await links()).every(link=>!link.immersed));
    await waitFor(hasTool("clamp")); await waitFor(hasTool("splint"));
    await seeScenario("carbon");
    await transfer(1,"link"); await tick(10); await choose(1); await transfer(2,"bubble"); await tick(1);
    await waitFor(connected(2));
    assert.equal((await links()).filter(link=>link.immersed).length,1);
    assert.match(await text("#worldBenchEvidence"),/白色浑浊/);
    await seeScenario("salt");
    await waitFor(hasTool("rod")); await operation("stirring"); await tick(1);
    assert.equal(await ev("document.querySelectorAll('.case-particle.whirl').length"),1);
    await seeScenario("rust");
    try { await waitFor(hasTool("metal")); }
    catch(error) {
      throw Error([error.message,await text("#worldTitle"),await text("#worldContents"),
        JSON.stringify(await tools()),await dom(".world-apparatus","JSON.stringify({hidden:e.hidden,rect:e.getBoundingClientRect()})")].join("\n"));
    }
    await tick(10);
    assert.equal(await ev("document.querySelectorAll('.case-particle.rust').length"),1);

    await load(scenario("R09")); await tap("#btnRun"); await tap("#reagentTab"); await tap('[data-sub="water"]');
    assert.equal(await visible("#worldStaleResult"),true);
    await tap('#scene [data-del-sub="water"]');
    await tap("#btnRun");
    assert.equal(await visible("#worldStaleResult"),false);
    return {guided:true,movingConnections:true,isolatedDemo:true,chemicalLabels:true,matchingEffects:true};
  }

  async function verifyBenchControls() {
    const scenario = id => routes.find(route=>route.id===id);
    async function selfAssemble(id) {
      await tap("#btnClear");
      await tap("#labDirectory");
      const route = scenario(id);
      if (!await dom(route.row,"e.open")) await tap(route.row+" > summary");
      await tap(route.row+' .curriculum-example:nth-of-type('+(route.index+1)+') [data-example-action="lesson"]');
    }
    const stored = () => ev("localStorage.getItem('chemWorld.workspace.v1')");
    await selfAssemble("co2");
    const before = await stored();
    assert.deepEqual(await snapshot(),[]);
    await tap("#worldGuideDemo");
    /* 演示条是点击后异步重画的：立刻读会读到上一轮的 "4 / 4" */
    await waitFor("document.querySelector('#runState').textContent.includes('慢放 1/4')");
    /* 分帧进度条 + 帧控件。两件事得一起成立：
         · 帧条一格一帧，格数 = 帧数，点哪格回哪帧；
         · 台面上没有按秒推进的按钮了（「一共就几张图」，拨时钟换不来新画面），
           慢放里只剩「下一帧 / 上一帧 / 暂停」这三个播放控件。 */
    assert.equal(await visible("#demoFrames"), true, "慢放要有分帧进度条");
    assert.equal(await ev("document.querySelectorAll('#demoFrames button').length"), 4,
      "进度条的格数要等于帧数");
    assert.equal(await ev("document.querySelectorAll('#demoFrames button.on').length"), 1,
      "刚进慢放只该亮第一格");
    assert.equal(await ev("document.querySelectorAll('#demoFrames button.current').length"), 1);
    assert.equal(await text('[data-time="1"]'), "下一帧", "慢放里那颗按钮就是下一帧");
    assert.equal(await ev("document.querySelectorAll('[data-time=\"10\"],[data-time=\"60\"]').length"), 0,
      "台面不该再有「推进 10 / 60」：时间不由学生拨");
    assert.equal(await visible("#worldBack"), true, "慢放要有「上一帧」");
    assert.equal(await ev("document.getElementById('worldBack').disabled"), true,
      "第一帧没有上一帧可退");
    assert.deepEqual((await snapshot()).map(v=>v.materials),[["co2"],["n2"],["limewater"],["limewater"]]);
    assert.equal(await stored(),before,"temporary cases do not overwrite the real workspace");
    assert.equal(await ev("document.activeElement.id"),"worldPlay");
    await cdp("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39});
    await cdp("Input.dispatchKeyEvent",{type:"keyUp",key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39});
    await waitFor("document.querySelector('#runState').textContent.includes('慢放 2/4')");
    assert.equal(await ev("document.querySelectorAll('#demoFrames button.on').length"), 2,
      "走一帧，进度条要跟着亮到第二格");
    assert.equal(await ev("document.getElementById('worldBack').disabled"), false);
    /* 回退两条路：按钮退一步、点格子直接跳。两条都只回帧，不倒拨时钟。 */
    const clockAt = await text("#worldTime");
    await tap("#worldBack");
    await delay(300);
    assert.equal(await demoAt(), "1 / 4", "「上一帧」要真的退回去");
    assert.equal(await ev("document.querySelectorAll('#demoFrames button.on').length"), 1);
    assert.equal(await text("#worldTime"), clockAt, "退帧不该倒拨模拟时钟");
    await tap("#demoFrames button:nth-child(2)");
    await delay(300);
    assert.equal(await demoAt(), "2 / 4", "点第 2 格要直接回到第 2 帧");
    assert.equal(await ev("document.querySelectorAll('#demoFrames button.on').length"), 2);
    await nextFrame();
    assert.equal(await ev("document.querySelectorAll('.case-particle.bubbles').length"),2);
    await nextFrame();
    assert.match(await text("#worldPlay"),/继续慢放/);
    await tap("#btnDemo");
    assert.deepEqual(await snapshot(),[]);
    assert.equal(await stored(),before);
    assert.equal(await visible("#demoFrames"), false, "退出慢放，进度条要一并收起来");
    assert.equal(await ev("document.querySelectorAll('#demoFrames button').length"), 0,
      "退出慢放后不该把上一场的格子留着");
    /* 慢放一退出，整条播放控件就收起：台面平时没有时间控件可点。 */
    assert.equal(await visible(".world-clock"), false, "退出慢放，播放控件整条收起");
    assert.equal(await visible("#worldBack"), false, "退出慢放，「上一帧」跟着收起");
    assert.equal(await ev("document.getElementById('clockFrames')"), null,
      "时钟帧条已随「时间推进」一起删掉");
    assert.equal(await ev("document.activeElement.id"),"worldGuideDemo");
    if (mobile) {
      await tap("#worldGuideDemo");
      await tap('.lab-jumps a[href="#labShelf"]');
      assert.equal(await demoLive(),false);
      assert.deepEqual(await snapshot(),[]);
    }

    /* 演示中动手 = 接管：把 inert 加回去、或把 #btnRun 藏起来，这条立刻红。 */
    await tap("#worldGuideDemo");
    await waitFor("document.querySelector('#runState').textContent.includes('慢放 1/4')");
    await tap("#btnRun");
    assert.equal(await demoLive(), false,
      "演示中点「执行实验」应当结束演示、把台面交还，而不是点了没反应");
    await tap("#btnClear");

    await selfAssemble("R09");
    await tap("#worldGuideDemo");
    await waitFor("document.querySelector('#runState').textContent.includes('慢放 1/4')");
    await nextFrame(); await nextFrame(); await nextFrame();
    assert.match(await text("#result"),/二氧化碳的检验/);
    await tap("#btnDemo");
    assert.deepEqual(await snapshot(),[]);

    await load(scenario("co2"));
    await tap("#worldBenchAction"); await tap("#worldBenchAction"); await tap("#worldBenchAction");
    await tap("#worldSteps > button:first-child");
    assert.match(await text("#worldBenchAction"),/已在通气/);
    await tap("#worldBenchAction"); await tap("#worldBenchAction");
    assert.match(await text("#worldBenchAction"),/完成这一步（3）/);
    assert.match(await text("#worldTime"),/ 3$/);
    await tap("#worldBenchAction");
    await tap("#worldBenchAction"); await tap("#worldBenchAction"); await tap("#worldBenchAction");
    assert.equal(await text("#worldBenchAction"),"查看本次观察");
    await tap("#worldBenchAction");
    assert.equal(await ev("document.activeElement.id"),"worldLiveResult");

    /* 分装的气瓶 + 接收液：执行实验要给导气对照，不能只报「无法推演」。
       这一套是「用石灰水区分气体」的核心形态——气体在集气瓶、石灰水在试管，
       单容器规则永远凑不成一条，所以按世界模型的通气结果逐组判定。 */
    await load(scenario("co2"));
    await tap("#btnRun");
    await waitFor("document.querySelector('#result h3')?.textContent.includes('导气对照')");
    const gasCard = await text("#result");
    assert.match(gasCard,/集气瓶 1（二氧化碳）→ 试管 1（澄清石灰水）/);
    assert.match(gasCard,/由澄清变浑浊/);
    assert.match(gasCard,/保持澄清/);
    assert.doesNotMatch(gasCard,/无法推演/);
    assert.match(await text("#runState"),/2 组导气对照/);
    assert.equal(await ev("!!document.getElementById('btnSaveExperiment')"),true,"导气对照能存成一条多组记录");

    /* 保存的是两组，不是一条单容器记录：拦下 POST 看真正要写进库的 payload */
    await ev(`window.__origFetch=window.fetch.bind(window);window.__savedPayload=null;
      window.fetch=(url,init)=>{
        if(String(url).split(/[?#]/)[0].endsWith("/api/experiments")&&init&&init.method==="POST"){
          window.__savedPayload=JSON.parse(init.body);
          return Promise.resolve(new Response(JSON.stringify({id:"probe",status:"candidate"}),{status:200,headers:{"Content-Type":"application/json"}}));
        }
        return window.__origFetch(url,init);
      };`);
    await tap("#btnSaveExperiment");
    assert.equal(await visible("#saveMask"),true);
    await tap("#btnSaveExpConfirm");
    await waitFor("!!window.__savedPayload");
    assert.equal(await ev("window.__savedPayload.result.level"),"process");
    assert.equal(await ev("window.__savedPayload.result.pairs.length"),2);
    assert.equal(await ev("window.__savedPayload.provenance.kind"),"process");
    assert.equal(await ev("window.__savedPayload.result.pairs[0].receiver"),"limewater");
    await ev("window.fetch=window.__origFetch");

    /* 换成紫色石蕊：变红的是 CO₂ 那一组，N₂ 那一组仍为紫色。
       容器 key 会随载入次数递增，不能写死 h3/h4，按「装着石灰水的容器」找。 */
    await load(scenario("co2"));
    const litmusKeys = await ev(`(()=>{const S=window.__SCENE__;
      const keys=S.containerKeys().filter(k=>S.subsOf(k).includes("limewater"));
      keys.forEach(k=>{S.setActive(k);S.removeSubFrom("limewater",k);S.placeSubstance("litmus",k);});
      window.worldLab.syncFromBench();window.__receivers=keys;return keys;})()`);
    assert.equal(litmusKeys.length,2);
    await tap("#btnRun");
    await waitFor("document.querySelector('#result h3')?.textContent.includes('紫色石蕊试液')").catch(async error=>{
      throw Error(error.message+"｜台面="+JSON.stringify(await snapshot())
        +"｜preview="+JSON.stringify(await ev("(()=>{const r=window.worldLab.gasPreview(3);return r&&{reason:r.reason,pairs:(r.pairs||[]).map(p=>[p.dstKey,p.receiver])};})()"))
        +"｜结果="+await text("#result"));
    });
    const litmusCard = await text("#result");
    assert.match(litmusCard,/紫色石蕊变红/);
    assert.match(litmusCard,/仍为紫色/);
    assert.doesNotMatch(litmusCard,/石灰水由澄清变浑浊/);
    /* 液体有 .5s 的颜色过渡：直接读会读到过渡起点，等它到位再断言 */
    await waitFor(`(()=>{const el=document.querySelector('[data-holder="'+window.__receivers[0]+'"] .liquid');
      return !!el&&getComputedStyle(el).backgroundColor==='rgb(217, 91, 106)';})()`).catch(async error=>{
      throw Error(error.message+"｜染色="+await ev(`(()=>{const k=window.__receivers[0];const el=document.querySelector('[data-holder="'+k+'"] .liquid');return {k,bg:el?getComputedStyle(el).backgroundColor:null,eff:Array.from(window.__CHEM_LAB__.state.benchEffects[k]||[])};})()`));
    });
    await delay(700);
    assert.notEqual(await ev(`getComputedStyle(document.querySelector('[data-holder="'+window.__receivers[1]+'"] .liquid')).backgroundColor`),
      "rgb(217, 91, 106)","N₂ 那一管不能跟着变红");

    /* 换成水：肉眼看不见变化，结论必须说清「只能靠 pH」 */
    await load(scenario("co2"));
    await ev(`(()=>{const S=window.__SCENE__;
      const keys=S.containerKeys().filter(k=>S.subsOf(k).includes("limewater"));
      keys.forEach(k=>{S.setActive(k);S.removeSubFrom("limewater",k);S.placeSubstance("water",k);});
      window.worldLab.syncFromBench();window.__receivers=keys;return keys;})()`);
    await tap("#btnRun");
    await waitFor("document.querySelector('#result h3')?.textContent.includes('通入水')");
    const waterCard = await text("#result");
    assert.match(waterCard,/没有可见变化/);
    assert.match(waterCard,/弱酸性/);
    assert.doesNotMatch(waterCard,/变浑浊/);

    /* 没有接收液时不编结论：等级仍是「无法推演」，但要说清缺哪一边，不再推给在线模型 */
    await ev(`(()=>{const S=window.__SCENE__;
      const keys=window.__receivers||S.containerKeys().filter(k=>S.subsOf(k).includes("water"));
      keys.forEach(k=>{S.setActive(k);S.removeSubFrom("water",k);});
      window.worldLab.syncFromBench();return keys;})()`);
    await tap("#btnRun");
    await waitFor("document.querySelector('#result h3')?.textContent.includes('还差接收液')");
    const emptyCard = await text("#result");
    assert.match(emptyCard,/无法推演/);
    assert.doesNotMatch(emptyCard,/在线增强/);
    assert.match(emptyCard,/放一支试管/);
    assert.match(await text("#runState"),/无法推演/);
    assert.equal(await ev("!!document.getElementById('btnSaveExperiment')"),false,"没有结论的对照不保存");

    await tap("#btnClear");
    await waitFor("window.worldLab.gasPreview(3) === null");

    await load(scenario("filter"));
    await tap("#worldBenchAction");
    assert.equal(await ev("document.querySelectorAll('.case-particle.whirl').length"),1);
    await tap("#worldSteps > button:first-child");
    assert.match(await text("#worldBenchAction"),/已搅拌/);
    await tap("#worldBenchAction");
    assert.equal(await ev("document.querySelectorAll('.case-particle.whirl').length"),1);
    assert.match(await text("#worldBenchAction"),/完成这一步（10）/);

    await selfAssemble("electrolysis");
    await tap("#worldBenchAction");
    /* 引导步骤把焦点推到试剂上是异步的（重排试剂架后才 focus）；
       失败时把当时焦点和引导文案一起打出来，便于判断是没聚焦还是步进错了 */
    await waitFor("document.activeElement.dataset.item === 'cup'").catch(async error => {
      throw Error(error.message + "｜焦点=" + await ev(`(document.activeElement.id||document.activeElement.tagName)+"/"+(document.activeElement.dataset.item||"")`)
        + "｜引导=" + await text("#worldBenchAction") + "｜台面=" + JSON.stringify(await snapshot()));
    });
    await tap('#worldShelf [data-item="cup"]');
    await tap("#worldBenchAction");
    assert.equal(await ev("document.activeElement.id"),"worldQuantity");
    assert.match(await text("#worldDoseLabel"),/水/);
    assert.match(await text("#worldTime"),/ 0$/);
    await tap("#worldAdd");
    await tap("#worldBenchAction");
    assert.match(await text("#worldTime"),/ 1$/);
    await tap("#worldBenchAction");
    await waitFor("document.activeElement.dataset.item === 'electrodes'");
    await tap('#worldShelf [data-item="electrodes"]');
    assert.match(await text('#worldShelf [data-item="electrodes"]'),/移除/);
    await tap("#worldBenchAction"); await tap("#worldBenchAction");
    assert.equal(await ev("document.querySelectorAll('.electrode-bubbles').length"),2);
    await tap('#worldShelf [data-item="electrodes"]');
    assert.equal(await ev("document.querySelectorAll('.electrode-bubbles').length"),0);
    await tap("#worldUndo");
    assert.equal(await ev("document.querySelectorAll('.electrode-bubbles').length"),2);
    return {emptyBenchDemo:true,revisitDoesNotReverse:true,emptyCupCannotAdvance:true,targetedEquipment:true,removalAndUndo:true};
  }

  async function verifyOfflineAssets() {
    await tap("#labDirectory");
    const activities = await ev("Object.keys(CLASSROOM_GUIDES)");
    assert.equal(activities.length,14);
    for (const number of activities) {
      const activity = '[data-activity="'+number+'"]';
      const guide = activity+" .activity-guide";
      await tap(activity+" > summary");
      await waitFor("document.querySelector("+quoted(guide+" img")+")?.complete && document.querySelector("+quoted(guide+" img")+")?.naturalWidth > 0");
      assert.equal(await dom(guide+" img","e.naturalHeight"),256,number);
      /* 2026-12-01 起图解统一压成 WebP（体积降 79%），这里就认 webp，不接受退回 png：
         若哪天有人删了 assets-webp.json，这条会红，正好提醒压缩没生效。 */
      assert.ok(await dom(guide+" img","e.alt.length > 10 && e.src.startsWith('data:image/webp;base64,')"),number);
      assert.match(await text(activity+" > summary"),/图解观察/,number);
      assert.equal(await dom(guide+" details","e.open"),false,number);
      await tap(guide+" details > summary");
      assert.ok((await text(guide+" details p")).length>20,number);
      await tap(activity+" > summary");
    }
    assert.ok(await ev("document.documentElement.scrollWidth <= innerWidth + 1"));
    await tap("#closeCurriculum");
    const selfTest=await ev("window.__CHEM_LAB__.selfTest()");
    assert.deepEqual(selfTest.failed,[]);
    assert.equal(selfTest.total,24);
    assert.equal(selfTest.passed,selfTest.total);
    return {activities:activities.length,selfTests:selfTest.passed};
  }

  async function verifyPersonalLibrary() {
    await tap("#labOnline");
    await set("#onlineBase",library);
    assert.equal(await ev("window.__CHEM_LAB__.state.onlineBase"),library,"the fixture uses its isolated library");
    await load(routes.find(route=>route.id==="R09"));
    await tap("#btnRun");
    assert.match(await text("#result"),/二氧化碳的检验/);
    await tap('[data-sub="water"]');
    /* 台面改动了：杯子上的读数要让位（它说的是改动前那杯东西），
       但「保存用」的结论不能跟着作废——保存记的是得出结论那一刻的台面。
       两者混在一起，就会存出一条有台面、没结论的空记录，载入时只会说
       「该记录没有保存结果」。所以这里既不藏按钮，也不让它默默存错：
       按钮还在，下面一句说明它存的是哪一刻。 */
    assert.equal(await dom("#btnSaveExperiment","e.disabled"),false,"还能保存，但要说清保存的是哪一刻的台面");
    assert.match(await text("#saveExpStaleNote"),/得出这条结论时的台面/,"保存按钮上方要说明保存的是那一刻的台面");
    await tap("#btnSaveExperiment");
    assert.doesNotMatch(await dom("#saveExpTitle","e.value"),/蒸馏水/);
    await dom("#saveExpTitle","e.value='全量验收记录'");
    await tap("#btnSaveExpConfirm");
    await waitFor("document.querySelector('#saveMask').hidden");

    await load(routes.find(route=>route.id==="co2"));
    await tick(1);
    assert.equal(await visible("#worldLiveResult"),true);
    await tap("#labSaved");
    await tap("#personalLabLibrary > summary");
    await waitFor("document.querySelector('#libraryList').innerText.includes('全量验收记录')");
    await tap("#libraryList [data-exp-detail]");
    assert.doesNotMatch(await text("#libraryDetail"),/蒸馏水/);
    await tap("#libraryList [data-exp-load]");
    try {
      await waitFor("document.querySelector('#result h3')?.textContent.includes('二氧化碳的检验')");
    } catch (error) {
      /* 载入链路跨了本地服务、场景恢复、结果渲染三层，超时只说「等不到」没法定位，
         把三层各自的状态一起抛出来 */
      throw new Error([error.message,
        "结果区："+await text("#result"),
        "世界实时结论可见："+String(await visible("#worldLiveResult")),
        "库状态文字："+await text("#libraryStatusText"),
        "运行状态："+await text("#runState"),
        "最后请求："+JSON.stringify(requestMethods.slice(-8))].join("\n"));
    }
    assert.equal(await visible("#result"),true,"stored result is visible after leaving timed observation");
    assert.equal(await dom("#uiLibrary","e.hidden"),true,"载入后要回到台面，资料浮层不能还盖在上面");
    assert.equal(await visible("#worldLiveResult"),false);
    assert.equal((await snapshot()).flatMap(vessel=>vessel.materials).includes("water"),false);

    /* 清台之后「那一刻的台面」也没了：结果区必须回到「还没有执行结果」，
       连保存按钮一起收走，否则又能存一条没有结论的空记录。 */
    await tap("#btnClear");
    await tick(1);
    assert.equal(await ev("!!document.querySelector('#btnSaveExperiment')"),false,"清台后不该还留着保存按钮");
    assert.match(await text("#result"),/还没有执行结果/);

    /* 顶上那个菜单第一次点完就合上了，第二次要把它重新展开才能点到「已保存实验」。
       这段撤销流程以前从没跑到过（载入那步一直红在前面），所以这条一直没暴露。 */
    if (!await dom("#labMenu","e.open")) await tap("#labMenu summary");
    await tap("#labSaved");
    await tap("#libraryList [data-exp-withdraw]");
    try {
      await waitFor("document.querySelectorAll('#libraryList [data-exp-row]').length === 0");
    } catch (error) {
      throw Error([error.message,await text("#libraryStatusText"),await text("#runState"),JSON.stringify(requestMethods)].join("\n"));
    }
    await set("#libraryStatus","all");
    await waitFor("document.querySelector('#libraryList').innerText.includes('已撤回')");
    assert.ok(requests.every(url=>new URL(url).origin===library));
    assert.equal(requests.filter(url=>url.endsWith("/api/infer")).length,0);
  }

  async function verifyHelpProxy() {
    const received = [];
    let rejectReply = false;
    proxy = createServer(async (request,response) => {
      response.setHeader("access-control-allow-origin","*");
      response.setHeader("access-control-allow-headers","content-type");
      response.setHeader("content-type","application/json");
      if (request.method === "OPTIONS") { response.writeHead(204).end(); return; }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      if (request.url !== "/v1/chat/completions") { response.writeHead(404).end("{}"); return; }
      received.push(JSON.parse(Buffer.concat(chunks).toString()));
      const answer = {tags:["bubbles"],substance_ids:["co2"],state_change:"可先比较通气前后。",basis:"检查试管的清晰度。",safety:{level:"safe"},confidence:.9,need_check:true};
      const value = rejectReply ? {...answer,tags:["outside_vocabulary"]} : answer;
      response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}]}));
    });
    await new Promise(resolve => proxy.listen(0,"127.0.0.1",resolve));
    const address = await startStudyApi({
      CHEM_LAB_LLM_BASE_URL:"http://127.0.0.1:"+proxy.address().port+"/v1",
      CHEM_LAB_LLM_API_KEY:"synthetic-chem-study-token",CHEM_LAB_LLM_MODEL:"synthetic-model"
    });
    await load(routes.find(route=>route.id==="co2"));
    await click("#worldLocateStep");
    await click("[data-transfer=bubble]"); await tick(1);
    await click("#labOnline");
    await set("#onlineBase",address);
    await click("#llmOn");
    await waitFor("window.__CHEM_LAB__.state.llmOn");
    await click("#worldHelp > summary");
    await dom("#worldHelpQuestion","e.value='这支试管为什么还没有浑浊？'");
    await click("#worldHelpForm button");
    await waitFor("document.querySelector('#worldHelpReply').textContent.startsWith('在线参考')");
    assert.equal(received.length,1);
    const modelRequest = received[0];
    const body = JSON.parse(modelRequest.messages[1].content.split("\n").slice(1).join("\n"));
    assert.match(modelRequest.messages[0].content,/回答当前卡点/);
    assert.match(body.question,/试管/);
    assert.match(body.context.experiment,/石灰水/);
    assert.ok(body.context.vessel.name);
    assert.ok(body.context.operations.some(operation=>operation.includes("通入")));
    assert.doesNotMatch(JSON.stringify(body),/synthetic-chem-study-token/);
    rejectReply = true;
    await click("#worldHelpForm button");
    await waitFor("!document.querySelector('#worldHelpForm button').disabled");
    assert.match(await text("#worldHelpReply"),/未通过校验|响应失败|502|llm_invalid_output/);
    assert.match(await text("#worldHelpLocal"),/最近操作/);
    assert.equal(received.length,2);
  }

  async function verifyExploration() {
    const vessels = () => ev(`window.__SCENE__.captureBench().holders.map(holder=>({
      ...holder,materials:window.__SCENE__.subsOf(holder.key)
    }))`);
    assert.equal(await visible("#benchExplore"),false);
    /* 动作条默认展开：产品意图是「打开就看见能做什么」，
       所以这里断言可见；下面再验证它仍可收起、可重新展开。 */
    assert.equal(await visible("#actions"),true);
    assert.equal(await visible("#labOnline"),false);
    assert.equal(await visible("#btnRun"),true);
    await tap("#labExplore");
    await tap("#exploreSearch");
    assert.equal(await ev("document.querySelectorAll('#exploreResults article').length"),2);
    assert.deepEqual(await vessels(),[]);
    await tap("#closeExplore");
    /* 收起 → 动作条应消失；再点开 → 应回来。两条都测，避免「藏了标题就算常驻」 */
    await tap("#benchActions > summary");
    assert.equal(await visible("#actions"),false);
    await tap("#benchActions > summary");
    assert.equal(await visible("#actions"),true);
    await tap('[data-act="drop"]');
    /* 选中动作不再收起动作条：同一时刻只有一个动作是「正在施加」，其余仍要可切换 */
    assert.equal(await visible("#actions"),true);
    assert.match(await text("#benchActionName"),/滴加/);
    await cdp("Runtime.evaluate",{expression:"scrollTo(0,0)"});
    await snap("explore-default");
    await set("#holderType","beaker");
    await tap("#btnAddHolder");
    await tap('[data-sub="water"]');
    const original = await vessels();
    assert.equal(original.length,1);
    assert.deepEqual(original[0].materials,["water"]);
    await tap("#labExplore");
    assert.equal(await ev("document.activeElement.id"),"exploreQuestion");
    await cdp("Input.insertText",{text:"盖住蜡烛会发生什么？"});
    await tap("#exploreSearch");
    assert.match(await text("#exploreResults"),/火焰/);
    assert.deepEqual(await vessels(),original);
    await tap("#exploreExample");
    await waitFor("document.querySelector('[data-explore-load=salt]') !== null");
    await tap('[data-explore-load="salt"]');
    assert.equal(await visible("#benchExplore"),false);
    assert.equal(await ev("window.worldLab.activity()"),"salt");
    assert.deepEqual((await snapshot()).map(entry=>entry.materials),[["water"],["water","nacl"],["water","nacl"]]);
    assert.equal(await visible("#worldSteps"),false);
    assert.equal(await visible("#worldBenchAction"),true);
    await tap("#worldBenchAction");
    assert.equal(await ev("document.querySelectorAll('.case-particle.whirl').length"),1);

    const received = [];
    const executions = [];
    let reply = {title:"用糖和细砂试着比较",change:"给两只烧杯加同样的水，分别放蔗糖与细砂。",observe:"比较杯底有没有固体留下。",
      setup:{vessels:[{vessel:"beaker",substances:["water","sucrose"]},{vessel:"beaker",substances:["water","sio2"]}],instruments:["glass_rod"],action:"mix"}};
    proxy = createServer(async (incoming,response) => {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      assert.equal(incoming.url,"/v1/chat/completions");
      const modelRequest = JSON.parse(Buffer.concat(chunks).toString());
      const input = JSON.parse(modelRequest.messages[1].content.split("\n").slice(1).join("\n"));
      const exploring = input.study_mode === "explore";
      (exploring ? received : executions).push(modelRequest);
      const finding = input.substances.some(item=>item.id==="sucrose") ? "杯底未见蔗糖颗粒。" : "杯底仍可见细砂。";
      const value = {tags:["unknown"],substance_ids:[],state_change:exploring ? JSON.stringify(reply) : finding,basis:"可以比较固体变化。",safety:{level:"safe"},confidence:.8,need_check:true};
      response.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}]}));
    });
    await new Promise(resolve=>proxy.listen(0,"127.0.0.1",resolve));
    const address = await startStudyApi({CHEM_LAB_LLM_BASE_URL:"http://127.0.0.1:"+proxy.address().port+"/v1",
      CHEM_LAB_LLM_API_KEY:"synthetic-exploration-test-token",CHEM_LAB_LLM_MODEL:"synthetic-model"});
    await tap("#exploreAgain");
    await cdp("Input.insertText",{text:"换成糖和沙子可以怎么比较？"});
    await tap("#exploreAsk");
    assert.match(await text("#exploreFeedback"),/打开大模型设置/);
    await tap("#exploreFeedback a");
    assert.equal(await dom("#drawerOnline","e.open"),true);
    await set("#onlineBase",address);
    await click("#llmOn");
    await waitFor("window.__CHEM_LAB__.state.llmOn");
    const beforeProposal = await vessels();
    await tap("#exploreAsk");
    await waitFor("!document.querySelector('#exploreAsk').disabled");
    assert.ok(await visible('[data-explore-load="custom"]'),await text("#exploreFeedback"));
    assert.deepEqual(await vessels(),beforeProposal);
    assert.equal(received.length,1);
    const input = JSON.parse(received[0].messages[1].content.split("\n").slice(1).join("\n"));
    assert.equal(input.study_mode,"explore");
    assert.match(input.question,/糖和沙/);
    assert.match(input.context.previous_idea,/搅拌/);
    assert.match(input.context.vessel.contents,/盐/);
    assert.ok(input.context.operations.some(row=>row.includes("搅拌")));
    assert.ok(input.context.options.substances.includes("sucrose:蔗糖"));
    assert.match(received[0].messages[0].content,/只能提供一个/);
    assert.doesNotMatch(JSON.stringify(input),/synthetic-exploration-test-token/);
    await snap("explore-model-proposal");
    await tap('[data-explore-load="custom"]');
    assert.equal(await visible("#benchExplore"),false);
    const applied = await vessels();
    assert.deepEqual(applied.slice(0,3),beforeProposal);
    assert.deepEqual(applied.slice(3).map(entry=>entry.materials),[["water","sucrose"],["water","sio2"]]);
    assert.equal(await ev("window.__CHEM_LAB__.state.action"),"mix");
    assert.equal(await ev("window.worldLab.activity()"),undefined);
    assert.match(await text("#worldExplorationObservation"),/固体/);
    assert.equal(await ev("document.querySelectorAll('#worldExplorationGroups button').length"),2);
    await tap("#worldUndo");
    assert.deepEqual(await vessels(),beforeProposal);
    assert.equal(await ev("window.worldLab.activity()"),"salt");
    assert.equal(await visible("#worldExplorationPlan"),false);
    await tap("#worldRedo");
    assert.deepEqual(await vessels(),applied);
    assert.equal(await visible("#worldExplorationPlan"),true);
    await tap("#worldExplorationGroups button:first-child");
    await tap("#btnRun");
    /* 蔗糖溶于水现在有本地结论（溶解算子）：探索组一不该再花钱调模型，
       卡片直接给「蔗糖溶于水」。以前这一组必须等 LLM 回「杯底未见蔗糖颗粒」。 */
    await waitFor("document.querySelector('#result').textContent.includes('蔗糖溶于水')");
    await tap("#worldExplorationGroups button:last-child");
    await tap("#btnRun");
    await waitFor("document.querySelector('#result').textContent.includes('杯底仍可见细砂')");
    assert.equal(executions.length,1,
      "只有没有本地结论的那一组（水 + 细砂）才该请求模型判读");

    await tap("#exploreAgain");
    await cdp("Input.insertText",{text:"换一个没有的材料"});
    reply.setup.vessels[0].substances = ["water","fictional_reagent"];
    await tap("#exploreAsk");
    await waitFor("document.querySelector('#exploreFeedback').textContent.includes('没有可放到台面的方案')");
    assert.equal(await visible("#exploreResults"),false);
    assert.deepEqual(await vessels(),applied);
    const nextInput = JSON.parse(received[1].messages[1].content.split("\n").slice(1).join("\n"));
    assert.match(nextInput.context.vessel.observation,/仍可见细砂/);
    reply = {clarify:"你想改变试剂种类还是用量？"};
    await tap("#exploreAgain");
    await tap("#exploreAsk");
    await waitFor("document.querySelector('#exploreFeedback').textContent.includes('还是用量')");
    assert.equal(received.length,3);
    const fromBench = JSON.parse(received[2].messages[1].content.split("\n").slice(1).join("\n"));
    assert.match(fromBench.question,/从我选中的容器和已有现象出发/);
    assert.deepEqual(await vessels(),applied);
    assert.ok(requests.every(url=>new URL(url).origin===address || liveURL && new URL(url).origin===new URL(liveURL).origin));
  }

  async function verifyUnifiedBench() {
    const capture = () => ev("window.__SCENE__.captureBench()");
    const materials = () => ev("window.__SCENE__.containerKeys().filter(key=>window.__SCENE__.containerInst(key)).map(key=>window.__SCENE__.subsOf(key))");
    const openLesson = async id => {
      const route = routes.find(route=>route.id===id);
      await tap(route.row.startsWith("[data-activity") ? "#labDirectory" : "#labSaved");
      if (!await dom(route.row,"e.open")) await tap(route.row+" > summary");
      await tap(route.row+' .curriculum-example:nth-of-type('+(route.index+1)+') [data-example-action="lesson"]');
    };
    const searchShelf = value => dom("#search",`(e.value=${quoted(value)},e.dispatchEvent(new Event('input',{bubbles:true})))`);
    assert.deepEqual(await materials(),[]);
    assert.equal(await visible("#worldTitlePanel"),false);
    const experiment = routes.find(route=>route.id==="co2");
    await load(experiment);
    await waitFor(`document.activeElement.id==='scene' && !document.querySelector('#drawerCatalog').open && !document.querySelector('#stageLoadStatus').hidden`);
    assert.match(await text("#stageLoadStatus"),/已载入.*石灰水.*器材和试剂/);
    assert.deepEqual(await materials(),expected.co2);
    const stageTop = await dom("#scene","e.getBoundingClientRect().top");
    assert.ok(stageTop >= 0 && stageTop < (mobile ? 490 : 510),"the loaded stage is visible after the drawer closes");
    await tap("#worldUndo");
    assert.deepEqual(await materials(),[]);
    assert.equal(await visible("#stageLoadStatus"),false);
    await set("#holderType","beaker");
    for (let n=0;n<2;n++) {
      await tap("#btnAddHolder");
      await searchShelf("蒸馏水");
      await tap('[data-sub="water"]');
      await searchShelf("氯化钠");
      await tap('[data-sub="nacl"]');
    }
    assert.deepEqual(await materials(),[["water","nacl"],["water","nacl"]]);
    await choose(0);
    await tap("#instrumentTab");
    if (!await visible('[data-inst="glass_rod"]')) await tap("#btnInstMore");
    await tap('[data-inst="glass_rod"]');
    const original = await capture();
    await openLesson("salt");
    await waitFor("document.activeElement.id==='worldTitle'");
    await delay(70);
    assert.equal(await ev("document.activeElement.id"),"worldTitle","closing the library keeps focus on the lesson");
    assert.equal(await dom("#worldLessonDetails","e.open"),true);
    assert.deepEqual(await capture(),original,"opening a lesson is read-only for the bench");
    assert.equal(await text("#btnRun"),"执行实验");
    assert.equal(await visible("#btnRun"),true);
    assert.equal(await visible("#benchActions > summary"),true);
    await tap("#worldShelfPanel > summary");
    assert.equal(await visible('#worldShelf [data-item="sand"]'),true,"the lesson leaves off-topic materials available");
    await tap("#worldBenchAction");
    /* 搅拌粒子是动作结算之后由 paint() 画的，不是点击同步产物。
       原来点完立刻数 .whirl，正好踩在「结算已推进、重绘还没跑」的空窗上，
       全量回归（32 个套件连着跑、机器有负载）时会偶发 0。
       这里最多等 1500ms 让它画出来——判据不变：搅拌必须能在台面上看见，
       只是不再要求「点完那一毫秒就看见」。真画不出来照样失败。
       窗口取 1500ms 而不是 800ms：后台标签页会节流 rAF（约 1s 一次），
       800ms 可能刚好卡在两次重绘之间，仍然偶发。 */
    let whirl = 0;
    for (let n = 0; n < 75 && whirl !== 1; n++) {
      whirl = await ev("document.querySelectorAll('.case-particle.whirl').length");
      if (whirl !== 1) await delay(20);
    }
    assert.equal(whirl,1,"legacy shelf tool works with the guide engine");
    await tap("#worldBenchAction");
    assert.match(await text("#worldLiveResult"),/未溶盐/);
    const elapsed = await text("#worldTime");
    assert.match(elapsed,/时钟 [1-9]/);
    assert.equal(await text("#btnRun"),"执行实验");

    const beforeLoad = await capture();
    /* 目录里的「载入到台面」现在会先收台；这里测的是「规则预置叠加到现有
       台面」这条能力本身，直接走追加分支（reset:false）。 */
    await ev("window.chemLoadExperimentCase('R09',true,{reset:false})");
    await delay(120);
    const added = await capture();
    assert.deepEqual(added.holders.slice(0,2),beforeLoad.holders,"rule preset keeps pre-existing positions");
    assert.deepEqual((await materials()).slice(0,2),[["water","nacl"],["water","nacl"]]);
    assert.equal(await visible("#worldUndo"),true);
    await tap("#worldUndo");
    assert.deepEqual(await capture(),beforeLoad);
    assert.equal(await ev("window.worldLab.activity()"),"salt");
    await tap("#worldRedo");
    assert.deepEqual((await capture()).holders,added.holders);
    await set("#activeVessel",added.holders.at(-1).key);

    const beforeRead = await capture();
    await openLesson("salt");
    assert.deepEqual(await capture(),beforeRead);
    await tap("#benchActions > summary");
    await tap('[data-act="drop"]');
    await tap("#btnRun");
    assert.match(await text("#result h3"),/二氧化碳的检验/);
    assert.equal(await ev("window.worldLab.activity()"),"salt");
    assert.equal(await text("#worldTime"),elapsed);
    assert.equal(await ev("document.querySelectorAll('.case-particle.whirl').length"),1);
    await snap("unified-bench");
    const beforeClose = await capture();
    await tap("#leaveWorldTask");
    assert.deepEqual(await capture(),beforeClose,"dismissing guidance leaves all objects and their positions");
    assert.equal(await visible("#worldTitlePanel"),false);

    if (liveURL) for (const name of ["chem-lab.html","chem-lab-learning-preview.html","chemistry-learning-ui.html"]) {
      const endpoint = new URL(name+"?from=entry#drawerCatalog",liveURL).href;
      await cdp("Page.navigate",{url:endpoint});
      await waitFor(`location.href===${quoted(endpoint)} && document.readyState==='complete'
        && !!document.getElementById('uiLibrary') && !document.getElementById('uiLibrary').hidden`);
      assert.equal(await ev("document.querySelectorAll('#sceneWorld').length"),1);
      assert.equal(await dom("#drawerCatalog","e.open"),true,"the directory link works with a restored workspace");
      assert.equal(await visible(experiment.row+" > summary"),true,"the direct link shows an actionable directory");
      await load(experiment,false);
      await waitFor(`document.activeElement.id==='scene' && document.getElementById('uiLibrary').hidden
        && document.querySelector('#stageLoadStatus').textContent.includes('石灰水')`);
      await delay(70);
      assert.equal(await ev("document.activeElement.id"),"scene","closing the library keeps focus on the loaded bench");
      assert.deepEqual(await materials(),expected.co2);
    }
  }

  async function verifyAblation() {
    const ruleResults=[];
    /* 消融要靠「从课程目录里载入这条规则」来复现，没有目录入口的规则测不了。
       新增的 R31–R34（试纸类）只做了台面规则，没挂课程示例，这里跳过并记下 id，
       而不是拿 undefined 去 load——那样报的是 route.row 读属性失败，看不出真正原因。 */
    const skipped=[];
    for (const rule of baselineData.rules) {
      const route=routes.find(entry=>entry.id===rule.id);
      if (!route) { skipped.push(rule.id); continue; }
      await load(route);
      ruleResults.push(await ev(`(${ablateRule})(${quoted(rule)})`));
    }
    if (skipped.length) console.log("消融跳过（无目录入口）", skipped.join(","));
    const processResults=await ev(`(${ablateModels})()`);
    const demoResults=[];
    const runDemo=async sampleKey=>{
      await tap("#worldGuideDemo");
      const frames=[];
      for (let step=0;step<4;step++) {
        if (step) {
          if (step && (await demoAt()) === "4 / 4") break;
          await tick(1);
        }
        const appearance=await ev(`(()=>{
          const scene=window.__SCENE__;
          const sample=${quoted(sampleKey)};
          return {sample:scene.subsOf(sample), rows:[...document.querySelectorAll('#worldLiveResult li')].map(e=>e.textContent),
            particles:[...document.querySelectorAll('#scene .case-particle')].map(e=>e.className).sort()};
        })()`);
        frames.push({position:await demoAt(),refused:await text("#worldBenchFeedback"),...appearance});
      }
      if (await demoLive()) await tap("#btnDemo");
      return frames;
    };
    for (const [id,[role,material]] of Object.entries(demoAblations)) {
      await load(routes.find(route=>route.id===id));
      const sample=(await snapshot())[role];
      assert.ok(sample.materials.includes(material),id+": ablation input missing from baseline");
      const baseline=await runDemo(sample.key);
      await ev(`window.__CHEM_LAB__.updateBenchContents([[${quoted(sample.key)},${quoted(sample.materials.filter(value=>value!==material))}]])`);
      const trials=await runDemo(sample.key);
      assert.ok(!(await snapshot())[role].materials.includes(material));
      demoResults.push({id,role,material,baseline,trials});
    }
    const result={width,version,ruleResults,processResults,demoResults,errors,requests};
    const report=process.env.CHEM_ABLATION_OUTPUT || join(folder,"ablation.json");
    writeFileSync(report,JSON.stringify(result,null,2));
    for (const records of [ruleResults,processResults,demoResults]) {
      /* 规则条数跟着「有目录入口的规则」走，不再写死 30：
         新增规则如果没挂课程示例，断言就会指向错误的数字。 */
      const expected = records===ruleResults ? baselineData.rules.filter(rule=>routes.some(route=>route.id===rule.id)).length : 12;
      assert.equal(records.length,expected);
    }
    assert.deepEqual(errors,[]);
    const lookup = "http://127.0.0.1:8799/api/experiments/lookup";
    assert.deepEqual([...new Set(requests)].filter(url=>url!==lookup),[]);
    console.log(JSON.stringify({width,version,rules:ruleResults.length,ruleTrials:ruleResults.flatMap(row=>row.trials).length,
      models:processResults.length,modelTrials:processResults.flatMap(row=>row.trials).length,demos:demoResults.length,
      blockedLookupAttempts:requests.filter(url=>url===lookup).length,report}));
  }

  async function verifyDrawnTubes() {
    const tapPoint = async ({x,y})=>{
      if (mobile) {
        await cdp("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
        await cdp("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      } else {
        await cdp("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x,y});
        await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x,y});
      }
    };
    const port = key=>dom('.holder[data-holder="'+key+'"] .hbox',`(()=>{
      const r=e.getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+Math.min(12,r.height/3)};
    })()`);
    const corner = (x,y)=>dom("#scene",`(()=>{
      const r=e.getBoundingClientRect(); return {x:r.left+r.width*${x},y:r.top+r.height*${y}};
    })()`);
    const paths = ()=>ev(`JSON.parse(document.querySelector('.world-apparatus').dataset.connections || '[]').filter(line=>line.drawn)`);
    const waitForPaths = count=>waitFor(`JSON.parse(document.querySelector('.world-apparatus').dataset.connections || '[]').filter(line=>line.drawn).length===${count}`);
    const inView = ()=>dom("#scene",`e.scrollIntoView({block:"center",behavior:"instant"})`);
    const pressKey = async (key,code,windowsVirtualKeyCode)=>{
      await cdp("Input.dispatchKeyEvent",{type:"rawKeyDown",key,code,windowsVirtualKeyCode});
      await cdp("Input.dispatchKeyEvent",{type:"keyUp",key,code,windowsVirtualKeyCode});
    };

    await tap("#drawTube");
    assert.match(await text("#tubeStatus"),/两只容器/);
    await load(routes.find(route=>route.id==="co2"));
    const [co2,n2,first,second]=(await snapshot()).map(entry=>entry.key);
    await tap("#drawTube"); await inView();
    await tapPoint(await port(co2));
    await tapPoint(await port(co2));
    assert.match(await text("#tubeStatus"),/不同的容器/);
    await tapPoint(await port(second));
    await waitForPaths(1);
    const curved = (await paths())[0];
    assert.deepEqual(curved.keys,[co2,second]);
    assert.equal(curved.path.length,2,"the default route needs only two ports");
    assert.deepEqual([curved.arc[0],curved.arc[3]],curved.path);
    assert.ok(curved.arc.slice(1,3).every(point=>point[1]<Math.min(curved.from[1],curved.to[1])),"the default tube arches above both ports");
    assert.equal(curved.tip[0],curved.to[0]);
    assert.ok(curved.tip[1]>curved.to[1],"the tube enters through the mouth and dips vertically into the liquid");

    await tap("#drawTube"); await inView();
    await tapPoint(await port(n2));
    await tapPoint(await corner(.44,.23));
    await tapPoint(await corner(.38,.32));
    await pressKey("Backspace","Backspace",8);
    await tapPoint(await port(first));
    await waitForPaths(2);
    const secondLine = (await paths()).find(line=>line.keys[0]===n2);
    assert.equal(secondLine.path.length,3,"Backspace drops only the last corner");
    assert.equal(secondLine.arc,null,"an explicit corner keeps the user's own route");
    assert.deepEqual(secondLine.keys,[n2,first]);
    await tap("#drawTube"); await inView();
    await tapPoint(await port(co2));
    await pressKey("Escape","Escape",27);
    assert.equal(await dom("#drawTube","e.getAttribute('aria-pressed')"),"false");
    assert.equal((await paths()).length,2);

    await tap("#worldUndo"); await waitForPaths(1);
    await tap("#worldRedo"); await waitForPaths(2);
    await cdp("Page.reload");
    await waitFor("document.readyState==='complete' && !!window.worldLab");
    await waitForPaths(2);
    await set("#activeVessel",first);
    await tap("#btnRun");
    const rows = await ev("Array.from(document.querySelectorAll('#worldLiveResult li'), e=>e.innerText)");
    assert.doesNotMatch(rows[2],/白色浑浊/);
    assert.match(rows[3],/白色浑浊/);
    await waitFor("JSON.parse(document.querySelector('.world-apparatus').dataset.connections).filter(line=>line.drawn&&line.flowing).length===2");

    await inView();
    const dragFrom = await port(first);
    const oldLine = (await paths()).find(line=>line.keys[0]===n2);
    await cdp("Input.dispatchMouseEvent",{...dragFrom,type:"mousePressed",button:"left",clickCount:1});
    for (let count=1;count<=6;count++) {
      await cdp("Input.dispatchMouseEvent",{x:dragFrom.x+count*3,y:dragFrom.y-count*2,type:"mouseMoved",buttons:1});
    }
    await cdp("Input.dispatchMouseEvent",{x:dragFrom.x+18,y:dragFrom.y-12,type:"mouseReleased",button:"left",clickCount:1});
    await waitFor(`JSON.parse(document.querySelector('.world-apparatus').dataset.connections).find(line=>line.keys?.[0]===${quoted(n2)}).to[0] > ${oldLine.to[0]+7}`);
    assert.deepEqual((await paths()).find(line=>line.keys[0]===n2).path[1],oldLine.path[1]);
    await inView(); await snap("drawn-tubes");

    /* 不点 summary：新导管出现时清单会自己摊开（world-tubing.js refreshList），
       再点一次等于把清单收起来，里面的「拆除」按钮就点不到了。
       测试要守的是「清单里能拆掉这一根」，不是「summary 能折叠」。 */
    assert.equal(await ev(`(()=>{const l=document.getElementById("tubeList");
      if(!l.open) l.open=true;
      return Boolean(l.querySelector("li button"));})()`),true,"清单里应有可点的拆除按钮");
    await tap("#tubeList li:first-child button");
    await waitForPaths(1);
    assert.deepEqual((await paths())[0].keys,[n2,first]);
    await tap("#worldUndo"); await waitForPaths(2);

    await tap("#btnClear");
    const [emptyJar,emptyTube] = await ev(`(()=>{
      const scene=window.__SCENE__; const jar=scene.addHolder("gas_jar"), tube=scene.addHolder("test_tube");
      scene.renderScene(); return [jar,tube];
    })()`);
    await tap("#drawTube"); await inView();
    await tapPoint(await port(emptyJar)); await tapPoint(await port(emptyTube));
    await waitForPaths(1);
    assert.match(await text("#tubeStatus"),/加好气体和接收液/);
    assert.equal((await paths())[0].flowing,false);
    await ev(`window.__CHEM_LAB__.updateBenchContents([[${quoted(emptyJar)},["co2"]],[${quoted(emptyTube)},["limewater"]]])`);
    await set("#activeVessel",emptyTube);
    await tap("#btnRun");
    assert.match(await text("#worldLiveResult"),/白色浑浊/);
    return {defaultArc:true,corner:true,cancel:true,explicitFlow:true,dragFollows:true,undoReload:true,buildBeforeFilling:true};
  }

  if (probe) {
    await load(routes.find(route=>route.id==="co2"));
    await tap("#worldGuideDemo");
    await nextFrame();
    assert.match(await text("#runState"),/两组通气（库修改验收）/);
    await nextFrame();
    assert.ok(await ev("document.querySelectorAll('#scene .case-particle.bubbles i').length") >= 6);
    assert.match(await text("#worldLiveResult"),/气泡（库修改验收）/);
    assert.equal(await ev("document.querySelectorAll('.case-particle.cloudy').length"),0);
    await tap("#btnDemo");
    await transfer(2,"bubble"); await tick(1);
    assert.match(await text("#worldLiveResult"),/气泡（库修改验收）/);
    assert.doesNotMatch(await text("#worldLiveResult"),/有白色浑浊/);
    assert.equal(await ev("document.querySelectorAll('.case-particle.cloudy').length"),0);
    assert.ok(await ev("document.querySelectorAll('.case-particle.bubbles').length>0"));
    await load(routes.find(route=>route.id==="filter"));
    await operation("stirring"); await tick(10); await transfer(1,"filter");
    assert.match(await text("#worldLiveResult"),/滤纸截留 细砂 8 g/);
    await load(routes.find(route=>route.id==="R09"));
    await tap("#btnRun");
    assert.match(await text("#result"),/白色沉淀（库修改验收）/);
    assert.equal(loadPhenomenaDatabase().version,baselineData.version);
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[]);
    console.log(JSON.stringify({dbProbe:true,version,thresholdChanged:true,evidenceChanged:true,caseChanged:true,ruleLabelChanged:true,folder}));
    process.exitCode=0;
  } else if (helpProxy) {
    await verifyHelpProxy();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,helpProxy:true,folder}));
  } else if (explore) {
    await verifyExploration();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,progressiveDisclosure:true,localExploration:true,onlineExploration:true,preservedBench:true,rejectedUnknownMaterial:true,folder}));
  } else if (unified) {
    await verifyUnifiedBench();
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,manualAssembly:true,independentLesson:true,ruleAndProcessOnOneBench:true,loadRevealsBench:true,undo:true,directEntries:liveURL?3:1,folder}));
  } else if (ablation) {
    await verifyAblation();
  } else if (process.argv.includes("--tubes")) {
    const result = await verifyDrawnTubes();
    assert.deepEqual(errors,[]);
    if (!liveURL) assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...result,folder}));
  } else if (library) {
    await verifyPersonalLibrary();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,personalLibrary:true,snapshotMatchesResult:true,fromTimedObservation:true,folder}));
  } else if (process.argv.includes("--mobile-views")) {
    const result = await verifyMobileViews({ev, tap, text, waitFor, delay});
    assert.deepEqual(errors,[],"页面不能有运行时异常");
    console.log(JSON.stringify({width,...result,folder}));
  } else if (process.argv.includes("--assets")) {
    const result = await verifyOfflineAssets();
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...result,folder}));
  } else if (process.argv.includes("--controls")) {
    const status = await verifyBenchControls();
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--apparatus")) {
    const status = await verifyApparatus();
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--tools")) {
    const status = await verifyBenchTools({ev, tap, text, waitFor, delay, cdp});
    assert.deepEqual(errors,[],"页面不能有运行时异常");
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--shelf")) {
    const status = await verifyShelf({ev, tap, text, waitFor, delay});
    assert.deepEqual(errors,[],"页面不能有运行时异常");
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--layout")) {
    const status = await verifyBenchLayout({ev, click, text, cdp, delay});
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--roles")) {
    const status = await verifyApparatusRoles();
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--coverage")) {
    const status = await verifyCoverage({ev,click,delay});
    assert.deepEqual(errors,[],"页面不能有运行时异常");
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--guards")) {
    const status = await verifyGuards({ev, tap, text, click, delay});
    assert.deepEqual(errors,[],"页面不能有运行时异常");
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--removal")) {
    const status = await verifyRemoval({ev,dom,tap,click,visible,waitFor,cdp});
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--substances")) {
    const status = await verifySubstances({ev,click,delay});
    assert.deepEqual(errors,[],"页面不能有运行时异常");
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--fixtures")) {
    const status = await verifyFixtures({ev,dom,click,cdp,delay});
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--study")) {
    const demonstrations = await verifyStudy();
    assert.deepEqual(errors,[]);
    /* 过程模型条目「判不出」时，结果卡会顺手查一次已保存实验
       （/api/experiments/lookup），本地没有服务就只是失败一次——这是底版既有
       的行为，不是新增的联网。除这条查询外，离线仍要求零请求。 */
    assert.deepEqual(requests.filter(url=>!/\/api\/experiments\/lookup$/.test(url)),[]);
    console.log(JSON.stringify({width,demonstrations,directory:35,roundComparison:true,reload:true,folder}));
  } else if (process.argv.includes("--demo")) {
    await verifyGasDemonstrations({routes, load, ev, tap, text, waitFor, tick, nextFrame, quoted, snapshot, demoLive, runModel, delay});
    assert.deepEqual(errors,[]);
    if (liveURL) {
      assert.ok(requests.includes(liveURL));
      assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    } else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,version,gasDemonstrations:true,url:liveURL,folder}));
  } else if (process.argv.includes("--rates")) {
    const status = await verifyRateConditions({ev, tap, text, load, routes});
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--indicator")) {
    const status = await verifyIndicator();
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--objects")) {
    const status = await verifyBenchObjects();
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else if (process.argv.includes("--history")) {
    const status = await verifyHistory();
    assert.deepEqual(errors,[]);
    if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
    else assert.deepEqual(requests,[]);
    console.log(JSON.stringify({width,...status,folder}));
  } else {

  for(const route of routes) {
    await load(route);
    const current=await snapshot();
    if (Object.hasOwn(expected,route.id)){
      assert.equal(await visible("#worldTitlePanel"),true,route.id);
      assert.match(await text("#runState"),/已载入/);
      assertMaterials(current,expected[route.id],true);
      if (!checked.has(route.id)) {
        if (route.id === "filter") await snap("filter-loaded");
        await runModel[route.id]();
        checked.add(route.id);
      }
    } else {
      const rule=await ev(`LAB_CORE.RULES.find(entry=>entry.id===${quoted(route.id)})`);
      assertMaterials(current,[rule.substances]);
      assert.equal(await ev("window.__CHEM_LAB__.state.action"),rule.actions[0]);
      await tap("#btnRun");
      assert.equal(await text("#result h3"),rule.title,[route.id,await text("#runState"),await text("#result"),...errors].join("\n"));
    }
  }
  assert.equal(checked.size,12);
  const filter=routes.find(route=>route.id==="filter");
  const electrolysis=routes.find(route=>route.id==="electrolysis");
  const oxygen=routes.find(route=>route.id==="oxygen");
  await load(filter);
  /* 台面非空时点「载入到台面」：旧版会被容器上限挡回来，得先点一次清台
     再点一次载入。现在载入自己先收台，一次点完。 */
  const beforeSwitch=await snapshot();
  await load(electrolysis,false);
  assert.match(await text("#stageLoadStatus"),/已清空原台面/);
  const switched=await snapshot();
  assert.ok(switched.length>0);
  assert.notDeepEqual(switched,beforeSwitch,"载入新实验应换掉原台面");
  await load(oxygen,false);
  assert.equal(await dom(oxygen.row+" .example-feedback:not([hidden])"),null,"台面非空也应直接载入，不再要求先清台");
  assert.match(await text("#stageLoadStatus"),/已清空原台面/);
  assert.ok((await snapshot()).length>0);
  assert.equal(await ev("document.querySelectorAll('#sceneWorld').length"),1);
  assert.deepEqual(errors,[]);
  if (liveURL) assert.ok(requests.every(url=>new URL(url).origin===new URL(liveURL).origin));
  else assert.deepEqual(requests,[]);
  console.log(JSON.stringify({width,version,offline:!liveURL,loaded:routes.length,modelOperations:checked.size,autoClearOnLoad:true,folder}));
  }
} finally {
  studyService?.kill();
  proxy?.close();
  ws?.close();
  browser.kill();
}
