import assert from "node:assert/strict";

/* 台面布局：灯与容器的几何量真的进判定（阶段 3）。

   从 verify-load.mjs 拆出（阶段 26）。那个文件已顶到 R5 的 2400 行上限，
   而这段只依赖 CDP 的真实鼠标轨迹与台面 API，不和别的套件共享状态，
   拆完 --layout 仍能单独跑。 */

export async function verifyBenchLayout({ev, click, text, cdp, delay}) {
    /* 先载入一个有灯的场景：空台面上灯是隐藏的，量不到东西，
       那会把「没摆」误判成「量不到」。 */
    await ev("window.chemLoadExperimentCase('R03',true)");
    const api = await ev(`(()=>{
      const f=window.worldLab&&window.worldLab.benchLayout;
      if(typeof f!=="function") return {missing:true};
      const l=f();
      return {missing:false,lamp:!!(l&&l.lamp),vessels:((l&&l.vessels)||[]).length};
    })()`);
    assert.equal(api.missing,false,"台面要能报出自己的布局（worldLab.benchLayout）");
    assert.equal(api.lamp,true,"加热场景里灯要被量到，否则位置判定没有输入");
    assert.ok(api.vessels>=1,"至少要量到一只容器");

    const before = await ev(`(()=>{
      const st=window.__CHEM_LAB__.state;
      const l=window.worldLab.benchLayout();
      const v=l.vessels[0], m=l.lamp;
      return {gapX:Math.round(Math.max(v.x-(m.x+m.w),m.x-(v.x+v.w))),
        gapY:Math.round(m.y-(v.y+v.h)),
        route:window.ApparatusRoles.route(st,l)};
    })()`);
    assert.ok(before.gapX<=40,"自动摆放时灯要贴着容器（实测间隙 "+before.gapX+"px）");
    assert.ok(before.gapY>=-20&&before.gapY<=90,"灯口要在容器底附近（实测 "+before.gapY+"px）");
    assert.equal(before.route.heatPlaced,true,"灯贴着容器，加热成立");
    assert.equal(before.route.heating,true,"加热成立时 heating 也为真");

    /* 把试管拖到画面左侧：灯没跟着走，加热就不该再成立 */
    /* 抓容器本体，避开铁架台那层贴图：它压在玻璃上面（z-index 3），
       中心点经常命中它，拖下去拖的是架子不是容器。 */
    const grip = await ev(`(()=>{
      const h=document.querySelector("#holders .holder");
      h.scrollIntoView({block:"center",behavior:"instant"});
      const b=h.getBoundingClientRect();
      for(const fy of [0.3,0.2,0.4,0.15,0.1]){
        const x=b.x+b.width/2, y=b.y+b.height*fy;
        const at=document.elementFromPoint(x,y);
        if(at&&at.closest(".holder")&&!at.closest(".tool")) return {x:Math.round(x),y:Math.round(y)};
      }
      return null;
    })()`);
    assert.ok(grip,"要能在容器上找到没被装置贴图盖住的抓取点");
    await cdp("Input.dispatchMouseEvent",{x:grip.x,y:grip.y,type:"mouseMoved",button:"none"});
    await cdp("Input.dispatchMouseEvent",{x:grip.x,y:grip.y,type:"mousePressed",button:"left",clickCount:1,buttons:1});
    for (let step=1; step<=8; step++) {
      await cdp("Input.dispatchMouseEvent",{x:grip.x-step*30,y:grip.y,type:"mouseMoved",button:"left",buttons:1});
      await delay(16);
    }
    await cdp("Input.dispatchMouseEvent",{x:grip.x-240,y:grip.y,type:"mouseReleased",button:"left",clickCount:1,buttons:0});
    await delay(200);

    const after = await ev(`(()=>{
      const st=window.__CHEM_LAB__.state;
      const l=window.worldLab.benchLayout();
      const v=l.vessels[0], m=l.lamp;
      return {gapX:Math.round(Math.max(v.x-(m.x+m.w),m.x-(v.x+v.w))),
        route:window.ApparatusRoles.route(st,l)};
    })()`);
    assert.ok(after.gapX>40,"拖开后容器要真的离灯远了（实测 "+after.gapX+"px）");
    assert.equal(after.route.heatPlaced,false,"灯够不着容器，加热不成立");
    assert.equal(after.route.heating,false,"加热不成立时 heating 也要为假");

    await click("#btnRun");
    assert.match(await text("#runState"),/未加热/,"灯不在容器旁，状态行不能报「已执行」");
    assert.match(await text("#result"),/加热源不在容器下方/,"结果卡要说清为什么没结果");
    assert.doesNotMatch(await text("#result"),/硫酸铜晶体加热失水/,"没加热就不能给加热的结论");

    /* 重新摆正：判定要跟着回来，而不是卡在「未加热」 */
    await ev("window.chemLoadExperimentCase('R03',true)");
    await click("#btnRun");
    assert.match(await text("#result"),/硫酸铜晶体加热失水/,"摆正之后要恢复教材结论");
    assert.doesNotMatch(await text("#runState"),/未加热/);

    /* ---- 台面容量：一直加到摆不下为止（阶段 92）-------------------------
       手机（394 宽）只能摆 3 只、桌面（1440）9 只——同一个「添加容器」按钮在两种
       视口下能力不同，因为一只容器宽 78px，而槽位表是百分比，能站几只必须按像素算。
       这里不写死数字，只断言三件事：能摆的就摆上、摆上的不重叠、摆不下时说清为什么。
       写死 3 或 9 会在换视口时变成假红。 */
    const fillBench = `(async()=>{
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const S=window.__SCENE__;
      S.clearRuleScene&&S.clearRuleScene();
      S.containerKeys().filter(k=>k!=="main").forEach(k=>S.removeHolder(k));
      for(const c of [...document.querySelectorAll("#labInstruments [aria-pressed='true']")]) c.click();
      await sleep(500);
      let added=0, lastHint="";
      for(let i=0;i<12;i++){
        const before=document.querySelectorAll("#holders .holder").length;
        const sh=document.getElementById("sceneHint"); if(sh) sh.textContent="";
        document.getElementById("btnAddHolder").click();
        await sleep(420);
        const after=document.querySelectorAll("#holders .holder").length;
        if(after<=before){ lastHint=(sh?sh.textContent:"").trim(); break; }
        added++;
      }
      const boxes=[...document.querySelectorAll("#holders .holder")].map(h=>{
        const b=(h.querySelector(".hbox")||h).getBoundingClientRect();
        return {inst:h.dataset.inst,l:b.left,r:b.right,t:b.top,bt:b.bottom};
      });
      const clash=[];
      for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
        const ox=Math.min(boxes[i].r,boxes[j].r)-Math.max(boxes[i].l,boxes[j].l);
        const oy=Math.min(boxes[i].bt,boxes[j].bt)-Math.max(boxes[i].t,boxes[j].t);
        if(ox>8&&oy>8) clash.push(boxes[i].inst+"↔"+boxes[j].inst);
      }
      return {added, total:boxes.length, clash, lastHint};
    })()`;
    const checkSlots = (got, where) => {
      assert.ok(got.total>=2,where+"空台面至少要能摆两只容器（现在 "+got.total+" 只）");
      assert.deepEqual(got.clash,[],where+"摆上的容器不能互相压住：" + got.clash.join("、"));
      assert.match(got.lastHint,/排满了/,
        where+"摆不下要说清原因，不能静默失败（实际提示：「"+got.lastHint+"」）");
      assert.match(got.lastHint,new RegExp("最多摆 "+got.total+" 只"),
        where+"提示里的只数要和实际摆上的 "+got.total+" 只对得上（实际提示：「"+got.lastHint+"」）");
    };

    const slots = await ev(fillBench);
    checkSlots(slots, "");

    /* 手机视口（394×689）的容量与摆位由 verify-slots-mobile.mjs 单独跑：
       那套是「按手机视口加载页面」，这里只能「桌面页面加载完再切视口」，
       切完 #scene 的宽度还是桌面残留值（实测同样容器能摆 5 只，而真机视口是 3 只），
       量出来的不是手机，是半桌面半手机——不如不测，免得给出假的安全感。 */
    return {gap:before.gapX,moved:after.gapX,slots:slots.total};
}
