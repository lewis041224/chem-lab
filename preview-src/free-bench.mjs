export function withoutDefaultVessel(html, replaceOnce) {
  const eol = html.includes("\r\n") ? "\r\n" : "\n";
  const edit = (before, after) => {
    html = replaceOnce(html, before.replaceAll("\n", eol), after.replaceAll("\n", eol));
  };

  edit('id="vesselCol">', 'id="vesselCol" hidden>');
  edit('把物质<b>拖到台面上任一容器</b>放置；点选则放入「当前容器」（红环那个，点容器可切换）。',
    '未放容器时，点选物质或拖到台面即可选材。放好容器后，可把物质拖进去，也可以点选物质放入当前容器（红框）。');
  edit('反应区 · 物质拖到容器放置，容器可多个', '反应区 · 按实验需要添加器材或容器');
  edit('beaker:"烧杯 / 容器"};', 'beaker:"烧杯"};');
  /* 裸台面（没摆容器、只有试纸/试液）画的是杯壁，标签就得写「烧杯」。
     原来兜底写「台面」——画面上明明一个杯子，名字却说这是台面，
     学生会以为试纸是浮在桌面上。未知类型才退回这个兜底。 */
  edit('return VESSEL_LABEL[t]||HOLDABLE[t]||"烧杯 / 容器";', 'return VESSEL_LABEL[t]||HOLDABLE[t]||"烧杯";');
  edit('<img class="vskin" id="vskin" alt="" draggable="false">', "");
  edit('const img=el.querySelector(".vskin");', 'let img=el.querySelector(".vskin");');
  edit('if(img) img.removeAttribute("src");', 'if(img) img.remove();');
  edit('if(img && img.getAttribute("src")!==want) img.src=want;', [
    'if(!want) return;',
    '      if(!img){',
    '        img=doc.createElement("img");',
    '        img.className="vskin"; img.id="vskin"; img.alt=""; img.draggable=false;',
    '        img.src=want; el.appendChild(img);',
    '      }else if(img.getAttribute("src")!==want) img.src=want;'
  ].join("\n"));
  edit('const key=skinKeyOf(instId||"beaker"), def=SKIN_DEF[key];', 'const key=skinKeyOf(instId), def=SKIN_DEF[key];');
  edit('function applyRuleScene(rule){', 'function applyRuleScene(rule, placeVessel=true){');
  edit('state.ruleVessel=cfg.vessel||"";', 'if(placeVessel) state.ruleVessel=cfg.vessel||"";');
  edit('if(!cfg) return;\n      state.ruleTools=', 'if(!cfg){ if(placeVessel) clearRuleScene(); return; }\n      state.ruleTools=');
  edit('R15:{vessel:"beaker",tools:[]}', 'R15:{tools:[]}');
  edit('R22:{vessel:"tube",tools:["alcohol_lamp","iron_stand"]}', 'R22:{tools:["alcohol_lamp"]}');
  edit('R23:{vessel:"beaker",tools:["alcohol_lamp"]}', 'R23:{tools:["alcohol_lamp"]}');
  edit('R24:{vessel:"beaker",tools:[]}', 'R24:{vessel:"jar",tools:[]}');
  edit('R20:{vessel:"beaker",tools:["gas_jar"]}', 'R20:{vessel:"jar",tools:[]}');
  edit('/* 兜底：已选的容器类仪器里挑一个，但「已经在台面上单独摆出来的」不算 ——\n         否则点「＋ 放一个容器」放一个坩埚，中央容器也会跟着变成坩埚，看着像放了两个。 */\n      return [...state.instruments].find(id=>HOLDABLE[id]&&!state.holders.some(h=>h.inst===id))||"beaker";',
    'return "";');
  edit('return best?best.key:null;\n    }\n    function highlightContainer',
    'return best?best.key:(!mainVesselType()&&inSceneRect(x,y)?"main":null);\n    }\n    function highlightContainer');
  edit('box.innerHTML=chipsHtml(ids,"main","（空 · 把物质拖到这里）");', [
    'const type=mainVesselType(), col=$("vesselCol");',
    '      col.hidden=!type&&!ids.length;',
    '      col.classList.toggle("bare-bench",!type);',
    '      $("vesselLabel").innerHTML=escS(labelFor(type))',
    '        +(type&&containerKeys().length>1&&state.activeContainer==="main"?\'<span class="cur">当前</span>\':"")',
    '        +(type?\'<button type="button" class="linkbtn remove-center-vessel" data-del-holder="main" aria-label="移除容器" title="移除容器，物质留在台面">×</button>\':"");',
    '      box.innerHTML=chipsHtml(ids,"main","（空 · 把物质拖到这里）");'
  ].join("\n"));
  edit('title="移除容器，里面的物质回到主容器"',
    'title="移除容器，物质移到${escS(containerLabel("main"))}" '
    + 'aria-label="移除这个容器（里面的物质回到${escS(containerLabel("main"))}）"');
  edit('function removeHolder(key){\n      const i=state.holders.findIndex(h=>h.key===key); if(i<0) return false;\n      state.holders.splice(i,1);',
    [
      'function removeHolder(key){',
      '      if(key==="main"){',
      '        const inst=mainInstId();',
      '        if(!inst) return false;',
      '        clearRuleScene();',
      '        state.mainInst="";',
      '        state.mainInstTouched=false;',
      '        if(!state.holders.some(holder=>holder.inst===inst)) state.instruments.delete(inst);',
      '        renderInstruments(); renderSelection(); renderScene();',
      '        return true;',
      '      }',
      '      const i=state.holders.findIndex(h=>h.key===key); if(i<0) return false;',
      '      const previousMain=mainInstId();',
      '      const [removed]=state.holders.splice(i,1);',
      '      if(removed.inst!==previousMain&&!state.holders.some(holder=>holder.inst===removed.inst)) state.instruments.delete(removed.inst);'
    ].join("\n"));
  edit('saveHolders(); syncPlaces(); renderContainers(); renderScene();\n      return true;',
    'saveHolders(); syncPlaces(); renderInstruments(); renderSelection(); renderScene();\n      return true;');
  edit('const vessels=[{inst:mainInstId(),substances:subsOf("main")}];\n      state.holders.forEach(h=>vessels.push({inst:h.inst,substances:subsOf(h.key)}));\n      return {vessels, instruments:[...state.instruments], action:state.action||"mix"};',
    [
      'const inst=mainInstId(), mainSubs=subsOf("main");',
      '      const vessels=inst?[{inst,substances:mainSubs}]:[];',
      '      state.holders.forEach(h=>vessels.push({inst:h.inst,substances:subsOf(h.key)}));',
      '      return {vessels, substances:inst?[]:mainSubs, instruments:[...state.instruments], action:state.action||"mix"};'
    ].join("\n"));
  edit('if(!vessels.length){\n        const top=Array.isArray(selection.substances)?selection.substances.filter(subKnown):[];\n        vessels.push({inst:"beaker",subs:top,pos:null});\n      }',
    [
      'const placed=new Set(vessels.flatMap(v=>v.subs));',
      '      const loose=Array.isArray(selection.substances)?selection.substances.filter(id=>subKnown(id)&&!placed.has(id)):[];',
      '      const first=loose.length?{inst:"",subs:loose}:vessels.shift()||{inst:"",subs:[]};'
    ].join("\n"));
  edit('      const first=vessels[0];\n', '');
  edit('vessels.slice(1).forEach(v=>{', 'vessels.forEach(v=>{');
  edit('if(!k){ flashHint("没放到容器上：拖到试管 / 烧杯 / 坩埚上再松手"); return; }',
    'if(!k){ flashHint("在反应区或容器上松手，放置物质"); return; }');
  edit('placeSubstance(id,holder?holder.dataset.holder:(state.activeContainer||"main"));',
    'placeSubstance(id,holder?holder.dataset.holder:containerOfPoint(e.clientX,e.clientY)||state.activeContainer||"main");');
  edit('if(!el.classList.contains("show")){\n        el.classList.remove("at-vessel")',
    'if(!el.classList.contains("show")||!mainVesselType()){\n        $("dropperFluid").hidden=true;\n        el.classList.remove("at-vessel")');
  edit('      $("vesselLabel").innerHTML=escS(labelFor(vesselType))+(containerKeys().length>1&&state.activeContainer==="main"?\'<span class="cur">当前</span>\':"");\n', '');
  edit('hint.textContent=state.holders.length?"把物质拖到任一容器 · 容器可继续拖动":"从上方仪器台拖入器材，或把物质拖到中央容器";',
    'hint.textContent=(state.holders.length||vesselType)?"把物质拖到台面上的容器":"选取物质，按需添加器材或容器";');
  edit('if(src){ positionLampAt(src); alignVesselToLamp(src); }\n          else if(!vesselMoved()) alignHeatedVessel();',
    'if(src){ positionLampAt(src); if(vesselType) alignVesselToLamp(src); }\n          else if(vesselType&&!vesselMoved()) alignHeatedVessel();');
  edit('applyRuleScene(primary.res.rule);', 'applyRuleScene(primary.res.rule,false);');
  edit('applyRuleScene(res.rule); renderScene(); playDemo(res.rule);', 'applyRuleScene(res.rule,false); renderScene(); playDemo(res.rule);');
  edit('applyRuleScene:(rule)=>SCENE.applyRuleScene(rule), showResult', 'applyRuleScene:(rule,placeVessel)=>SCENE.applyRuleScene(rule,placeVessel), showResult');
  edit('当前容器：${SCENE.containerLabel(state.activeContainer||"main")}', '当前落点：${SCENE.containerLabel(state.activeContainer||"main")}');
  edit('（未放置 · 拖物质到容器）', '（未放置物质）');
  edit('rs.textContent=r.on?`已选中器材「${nm}」· 需要配合容器一起用`:`已取消「${nm}」`;',
    'rs.textContent=r.on?`已选中器材「${nm}」`:`已取消「${nm}」`;');
  edit('rs.textContent=`主容器换成「${nm}」${has?"，里面的物质跟着换过来":""} · 再点别的容器仪器可以同时用两个`;',
    'rs.textContent=`已放置「${nm}」${has?"，已将台面物质放入":""} · 可继续添加容器`;');

  return html;
}
