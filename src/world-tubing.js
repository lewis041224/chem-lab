(() => {
  const $ = id => document.getElementById(id);
  const stage = $("scene");
  const toggle = $("drawTube");
  const status = $("tubeStatus");
  const list = $("tubeList");
  const removeButton = $("removeTube");
  const scene = window.__SCENE__;
  const lab = window.worldLab;
  let draft;

  const containers = () => scene.containerKeys().filter(key=>scene.containerInst(key));
  function detail(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function stagePoint(event) {
    const bounds = $("sceneWorld").getBoundingClientRect();
    return [(event.clientX-bounds.left)/bounds.width,(event.clientY-bounds.top)/bounds.height];
  }

  function portAt(event) {
    const {clientX:x,clientY:y} = event;
    let best, distance = Infinity;
    for (const key of containers()) {
      const box = scene.fxTargets(key)?.vessel?.getBoundingClientRect();
      if (!box?.height || x<box.left-9 || x>box.right+9 || y<box.top-12 || y>box.bottom+7) continue;
      const candidate = Math.hypot(x-box.left-box.width/2,y-box.top-Math.min(18,box.height/2));
      if (candidate < distance) { best=key; distance=candidate; }
    }
    return best;
  }

  function finish(message = "") {
    draft = undefined;
    delete stage.dataset.drawingTube;
    toggle.setAttribute("aria-pressed","false");
    toggle.textContent = "画导管";
    lab.previewTube();
    detail(message);
  }

  function updatePreview() {
    if (draft) lab.previewTube({...draft,ports:containers()});
  }

  toggle.addEventListener("click",()=>{
    if (draft) { finish(); return; }
    if (containers().length < 2) {
      detail("放好两只容器后就能画导管。");
      return;
    }
    draft = {source:null,points:[],pointer:null};
    stage.dataset.drawingTube = "";
    toggle.setAttribute("aria-pressed","true");
    toggle.textContent = "取消画线";
    detail("点击气源容器作为起点。");
    updatePreview();
  });

  stage.addEventListener("pointerdown",event=>{
    if (draft) event.stopImmediatePropagation();
  },true);
  stage.addEventListener("pointermove",event=>{
    if (!draft?.source) return;
    draft.pointer = stagePoint(event);
    const hover = portAt(event);
    draft.hover = hover===draft.source ? null : hover;
    updatePreview();
  });
  stage.addEventListener("pointerleave",()=>{
    if (!draft) return;
    draft.pointer = null;
    draft.hover = null;
    updatePreview();
  });
  stage.addEventListener("click",event=>{
    if (!draft) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const port = portAt(event);
    if (!draft.source) {
      if (!port) { detail("请先点一只容器作为气源。"); return; }
      draft.source = port;
      detail("点击接收容器完成连接。点空白处加转折，Esc 取消。");
    } else if (port) {
      let message;
      try { message = lab.connectDrawnTube(draft.source,port,draft.points); }
      catch (error) { detail(error.message); return; }
      finish();
      /* 刚接上的导管就在下面这份清单里，别让学生自己去找入口 */
      list.open = true;
      refreshList();
      detail(message);
      return;
    } else {
      draft.points.push(stagePoint(event));
    }
    draft.pointer = stagePoint(event);
    updatePreview();
  },true);

  document.addEventListener("keydown",event=>{
    if (!draft || event.target.closest("input, textarea, select, [contenteditable=true]")) return;
    if (event.key==="Escape") { event.preventDefault(); finish(); }
    else if (event.key==="Backspace" && draft.points.length) {
      event.preventDefault();
      draft.points.pop();
      detail("已撤掉上一处转折。点击接收容器完成连接。");
      updatePreview();
    }
  });

  /* 台面上的导管有两种来源：学生画的（有画线记录，能直接删），和装置自己接上的
     （规则布景的、或「单孔塞与导管」+ 装了水的集气瓶自动连的）。后者以前只出现在
     画面上、没有任何拆除入口——看得见却拆不掉。这里把两种都列出来，各走各的拆法。 */
  function tubesOnBench() {
    const tubes = lab.drawnTubes().map(({source,target})=>({source,target,auto:false,
      name:scene.containerLabel(source)+" → "+scene.containerLabel(target)}));
    const plan = scene.benchHosePlan?.();
    if (plan && plan.src && plan.dst && !plan.drawn) {
      tubes.push({source:plan.src,target:plan.dst,auto:true,
        name:scene.containerLabel(plan.src)+" → "+scene.containerLabel(plan.dst)});
    }
    return tubes;
  }

  function removeTube(tube) {
    if (tube.auto) {
      const done = scene.detachBenchHose?.();
      refreshList();
      detail(done ? "已拆除「"+tube.name+"」的导管。换容器或重新载入装置会自动接回。"
                  : "这根导管已经不在了，台面已刷新。");
    } else {
      lab.removeDrawnTube(tube.source,tube.target);
      refreshList();
      detail("已拆除「"+tube.name+"」的导管。");
    }
  }

  function refreshList() {
    const tubes = tubesOnBench();
    const signature = JSON.stringify(tubes);
    if (list.dataset.tubes !== signature) {
      const before = list.dataset.tubes;
      if (!draft && before !== undefined) detail("");
      list.dataset.tubes = signature;
      list.hidden = !tubes.length;
      /* 工具栏里的入口与清单同生共死：台面有导管就能点，没有就不占位置 */
      if (removeButton) {
        removeButton.hidden = !tubes.length;
        removeButton.textContent = tubes.length > 1 ? "拆除导管（"+tubes.length+"）" : "拆除导管";
      }
      /* 台面上刚多出一根导管（画的或装置自动接的）就把清单摊开一次：
         管子看得见、拆它的地方却收在折叠块里，等于没有入口 */
      if (tubes.length && (before === undefined || before === "[]")) list.open = true;
      list.querySelector("summary span").textContent = String(tubes.length);
      list.querySelector("ul").replaceChildren(...tubes.map(tube=>{
        const row = document.createElement("li");
        const name = document.createElement("span");
        name.className = "tube-name";
        name.textContent = tube.name + (tube.auto ? "（自动接上）" : "");
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "linkbtn tube-remove-row";
        remove.textContent = "拆除";
        remove.setAttribute("aria-label","拆除导管 "+tube.name);
        remove.addEventListener("click",()=>{
          removeTube(tube);
          toggle.focus({preventScroll:true});
        });
        row.append(name,remove);
        return row;
      }));
    }
    if (draft?.source && !containers().includes(draft.source)) finish("起点容器已移除。可以重新画导管。");
  }

  /* 工具栏按钮：只有一根就直接拆，多根时打开清单让人挑。按钮本身常驻可见，
     不需要先找到下面那个折叠块。 */
  removeButton?.addEventListener("click",()=>{
    const tubes = tubesOnBench();
    if (!tubes.length) { detail("台面上现在没有导管。"); return; }
    if (tubes.length === 1) { removeTube(tubes[0]); return; }
    list.open = true;
    detail("台面上有 "+tubes.length+" 根导管，在下面清单里选一根拆除。");
    list.querySelector("li button")?.focus({preventScroll:true});
  });

  stage.addEventListener("bench-tubes-change",refreshList);
  stage.addEventListener("bench-hose-removed",event=>{
    refreshList();
    detail("已拆除「"+(event.detail?.name||"台面上的导管")+"」的导管。换容器或重新载入装置会自动接回。");
  });
  new MutationObserver(()=>{
    if (draft && document.documentElement.dataset.demoActive) finish();
  }).observe(document.documentElement,{attributes:true,attributeFilter:["data-demo-active"]});
  refreshList();
})();
