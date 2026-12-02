(() => {
  const $ = id => document.getElementById(id);
  const panel = $("benchExplore");
  const toggle = $("labExplore");
  const form = $("exploreForm");
  const question = $("exploreQuestion");
  const feedback = $("exploreFeedback");
  const results = $("exploreResults");
  const lab = window.__CHEM_LAB__;
  const world = window.worldLab;
  const bench = $("labBench");
  const onlineButton = $("exploreAsk");

  const topics = {
    filter: [/粗盐|过滤|滤纸|滤液|除去.*砂|盐.*沙/, /砂|沙|蒸发|杂质/, "比较过滤前后，砂和滤液分别留在哪里。"],
    oxygen: [/制.*氧气|催化|复燃|过氧化氢|带火星/, /氧气|产气|气泡/, "同一段时间内，比较有无催化条件时的产气。"],
    carbon: [/制.*二氧化碳|大理石|石灰石|产.*二氧化碳/, /二氧化碳|集气|产气/, "比较通气前后，接收容器的清晰度。"],
    metal: [/导电|置换|铁.*铜|铜.*铁|铁.*硫酸铜/, /金属|铁片|铜片/, "给铁和铜同样的检测条件，分别记录读数与外观。"],
    acid: [/酸碱|中和|酸性|碱性|指示剂|ph/, /酸|碱|试纸/, "测两份样品转移前后的酸碱性。"],
    solution: [/百分之十|10\s*%|质量分数|配制.*盐水|浓度/, /食盐水|称量|盐水/, "改变用水量，比较天平和质量分数读数。"],
    electrolysis: [/水.*组成|电解|通电.*水|氢气.*氧气|氧气.*氢气/, /电极|两侧气体/, "在同一装置上比较通电前后两侧的气体读数。"],
    combustion: [/盖住|罩住|熄灭|燃烧|火焰|蜡烛|隔绝空气/, /有无空气|点燃/, "同一段时间内，比较盖罩与敞开的虚拟火焰。"],
    co2: [/石灰水|区分.*气体|检验.*二氧化碳|二氧化碳.*浑浊/, /氮气|清晰|通气/, "两份相同的石灰水分别接触两种气体，比较清晰度。"],
    water: [/无水硫酸铜|检验.*水|白色粉末|碰到水.*变色/, /水合|接触水|粉末.*颜色/, "只给一份粉末接触水，比较两份固体的颜色。"],
    salt: [/搅拌|盐.*溶|溶.*盐|溶得.*快/, /溶解|快慢|同样多/, "在同一时刻比较两杯还剩多少没溶的盐。"],
    rust: [/生锈|铁锈|防锈|锈蚀/, /潮湿|干燥|铁钉|保护层/, "经过相同时间后比较干燥与潮湿的铁片。"]
  };
  const custom = {
    substances: ["water","nacl","sio2","fe_wire","cu_sheet","sucrose","glucose","starch","caco3","litmus","acetic_acid"],
    instruments: ["glass_rod","dropper","funnel","scale"].filter(id=>LAB_CORE.INSTRUMENTS.some(item=>item.id===id)),
    vessels: ["beaker","test_tube"],
    actions: ["mix","drop","test"]
  };
  const named = {
    cases: Object.entries(WORLD_CASES).map(([id,item])=>`${id}:${item.title}`),
    substances: custom.substances.map(id=>`${id}:${LAB_CORE.byId(id).name}`),
    instruments: custom.instruments.map(id=>`${id}:${LAB_CORE.instName(id)}`),
    vessels: custom.vessels.map(id=>`${id}:${LAB_CORE.instName(id)}`),
    actions: LAB_CORE.ACTIONS.filter(item=>custom.actions.includes(item.id)).map(item=>`${item.id}:${item.name}`)
  };
  let previousIdea = "";
  let request = 0;

  function element(tag, content) {
    const node = document.createElement(tag);
    node.textContent = content;
    return node;
  }

  function openPanel() {
    panel.hidden = false;
    toggle.setAttribute("aria-expanded","true");
    panel.scrollIntoView({block:"start",behavior:"instant"});
    question.focus({preventScroll:true});
  }

  function closePanel(restoreFocus = true) {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded","false");
    if (restoreFocus) toggle.focus({preventScroll:true});
  }

  function status(message) {
    feedback.textContent = message;
    feedback.hidden = !message;
  }

  function clearResults() {
    results.replaceChildren();
    results.hidden = true;
  }

  function getLocalIdeas(prompt) {
    const fromBench = !prompt;
    const current = lab.taskBench.selectedVessel().substances;
    const ideas = Object.entries(topics).map(([id,[primary,secondary,observe]]) => ({
      id, observe, score: 3 * Number(primary.test(prompt)) + Number(secondary.test(prompt))
    }));
    if (fromBench) {
      const common = {nacl:["salt","solution"],sio2:["filter"],candle:["combustion"],fe_wire:["rust","metal"],
        cu_sheet:["metal"],co2:["co2"],limewater:["co2","carbon"],caco3:["carbon"],h2o2:["oxygen"],
        hcl:["acid"],naoh:["acid"],cuso4_anhydrous:["water"]};
      const matches = current.flatMap(id=>common[id] || []);
      const starters = matches.length ? matches : ["salt","rust"];
      for (const item of ideas) item.score = starters.includes(item.id) ? 3 : 0;
    }
    return ideas.filter(item=>item.score>=3).sort((a,b)=>b.score-a.score).slice(0,2).map(({id,observe})=>({
      case:id, title:WORLD_CASES[id].title, change:WORLD_CASES[id].card, observe
    }));
  }

  function textField(value, max) {
    return typeof value === "string" && value.trim().length <= max ? value.trim() : "";
  }

  function validList(values, allowed, min, max) {
    return Array.isArray(values) && values.length >= min && values.length <= max &&
      values.every(id=>allowed.includes(id)) && new Set(values).size === values.length;
  }

  function parseProposal(message) {
    const invalid = "这次回复没有可放到台面的方案。可以把问题缩小到一个条件，再试一次。";
    let idea;
    try { idea = JSON.parse(message); } catch { throw Error(invalid); }
    if (!idea || typeof idea !== "object" || Array.isArray(idea)) throw Error(invalid);
    const clarify = textField(idea.clarify,150);
    if (clarify) return {clarify};
    const title = textField(idea.title,64);
    const change = textField(idea.change,150);
    const observe = textField(idea.observe,150);
    if (!title || !change || !observe || Boolean(idea.case) === Boolean(idea.setup)) throw Error(invalid);
    if (idea.case && typeof idea.case === "string" && Object.hasOwn(WORLD_CASES,idea.case)) {
      return {title:WORLD_CASES[idea.case].title, change, observe, case:idea.case};
    }
    const setup = idea.setup;
    if (!setup || !Array.isArray(setup.vessels) || setup.vessels.length < 1 || setup.vessels.length > 2 ||
        !validList(setup.instruments,custom.instruments,0,3) || !custom.actions.includes(setup.action)) throw Error(invalid);
    const validVessel = entry=>entry && custom.vessels.includes(entry.vessel) &&
      validList(entry.substances,custom.substances,1,4) && !LAB_CORE.safetyCheck({
        substances:entry.substances, instruments:[entry.vessel,...setup.instruments], action:setup.action
      }).blocked;
    if (!setup.vessels.every(validVessel)) throw Error(invalid);
    return {title,change,observe,setup};
  }

  function showIdea(idea, online) {
    const card = element("article", "");
    card.className = "explore-idea";
    card.append(element("h4",idea.title),element("p",idea.change),element("p","观察什么　" + idea.observe));
    if (idea.setup) {
      const parts = idea.setup.vessels.map(entry=>LAB_CORE.instName(entry.vessel) + "放" + entry.substances.map(id=>LAB_CORE.byId(id).name).join("、"));
      const tools = idea.setup.instruments.map(id=>LAB_CORE.instName(id));
      const action = LAB_CORE.ACTIONS.find(item=>item.id===idea.setup.action).name;
      const expected = element("p",[parts.join("；"),tools.join("、"),action].filter(Boolean).join(" · "));
      expected.className = "explore-setup";
      card.append(expected);
    }
    const load = element("button",idea.case ? "加到台面" : "摆放这组器材");
    load.type = "button";
    load.className = "btn";
    load.dataset.exploreLoad = idea.case || "custom";
    load.addEventListener("click",()=>{
      try {
        if (idea.case) {
          /* 「加到台面」是追加，不清掉学生已经摆好的东西 */
          const error = window.chemLoadExperimentCase(idea.case,true,{reset:false});
          if (error) throw Error(error);
        } else {
          world.prepareExploration(idea);
        }
        previousIdea = idea.title + "：" + idea.change;
        card.remove();
        results.hidden = !results.childElementCount;
        status("");
        closePanel(false);
        if (!idea.case) {
          $("scene").scrollIntoView({block:"start",behavior:"instant"});
          $("btnRun").focus({preventScroll:true});
        }
        $("exploreAgain").hidden = false;
      } catch (error) { status(error.message); }
    });
    card.append(load);
    if (online) card.dataset.origin = "model";
    results.append(card);
    results.hidden = false;
  }

  const again = element("button","接着探索");
  again.id = "exploreAgain";
  again.type = "button";
  again.className = "linkbtn";
  again.hidden = true;
  $("result").after(again);
  again.addEventListener("click",()=>{
    request++;
    question.value = "";
    question.placeholder = "下一轮你想改什么条件？";
    clearResults();
    status("");
    openPanel();
  });

  toggle.addEventListener("click",()=>panel.hidden ? openPanel() : closePanel());
  $("closeExplore").addEventListener("click",()=>closePanel());
  bench.addEventListener("keydown",event=>{
    if (event.key === "Escape" && panel.contains(event.target)) closePanel();
  });
  question.addEventListener("input",()=>{
    request++;
    clearResults();
    status("");
  });
  $("exploreExample").addEventListener("click",()=>{
    question.value = WORLD_CASES.salt.title;
    form.requestSubmit($("exploreSearch"));
  });
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const prompt = question.value.trim();
    const attempt = ++request;
    clearResults();
    status("");
    if (event.submitter !== onlineButton) {
      const ideas = getLocalIdeas(prompt.toLowerCase());
      ideas.forEach(idea=>showIdea(idea,false));
      if (!ideas.length) status("目录还没有贴合的问题。可以让大模型设计，或自己取用器材先试一轮。");
      return;
    }
    if (!lab.state.llmOn || !lab.state.onlineBase) {
      status("启用在线推演后，模型可以参考当前容器和你的问题设计实验。 ");
      const link = element("a","打开大模型设置");
      link.href = "#drawerOnline";
      link.addEventListener("click",event=>{
        event.preventDefault();
        $("labOnline").click();
      });
      feedback.append(link);
      return;
    }
    onlineButton.disabled = true;
    status("正在根据你的问题和当前容器设计实验…");
    try {
      const context = {...world.explorationContext(),options:named,previous_idea:previousIdea};
      const fallback = context.vessel ? "从我选中的容器和已有现象出发，建议一个能接着做的对照。" : "给我一个可以从空台面开始探究的初中化学问题。";
      const response = await lab.askAboutBench(prompt || fallback,context,"explore");
      if (request !== attempt) return;
      const idea = parseProposal(response.state_change);
      status(idea.clarify || "模型建议 · 先想一想你会看到什么，再上台面验证。");
      if (!idea.clarify) showIdea(idea,true);
    } catch (error) {
      if (request === attempt) status(error.message);
    } finally {
      onlineButton.disabled = false;
    }
  });
})();
