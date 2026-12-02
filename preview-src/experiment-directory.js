(() => {
  const $ = id => document.getElementById(id);
  const drawer = $("drawerCatalog");
  const directory = $("catalog");
  const all = JUNIOR_TOPICS.flatMap(([title, activities]) => activities.map(activity => ({title, activity})));
  const topics = ["必做实验","全部",...JUNIOR_TOPICS.map(([title]) => title)];
  let topic = "必做实验";
  {
    /* 上次停在哪个分类：属于会话偏好，读不到就回到默认，不算错误 */
    const previous = WorldPersist.read(CONTRACTS.STORAGE.curriculumTopic);
    if (previous.ok && typeof previous.data === "string" && topics.includes(previous.data)) topic = previous.data;
  }

  function element(tag, text, className) {
    const entry = document.createElement(tag);
    if (text !== undefined) entry.textContent = text;
    if (className) entry.className = className;
    return entry;
  }

  function button(text, click, className = "btn") {
    const entry = element("button", text, className);
    entry.type = "button";
    entry.addEventListener("click", click);
    return entry;
  }

  function openDirectory() {
    drawer.open = true;
    $("catalogSearch").focus({ preventScroll: true });
  }

  function closeDirectory(returnFocus = false) {
    if (!drawer.open) return;
    drawer.open = false;
    if (returnFocus) $("labDirectory").focus({ preventScroll: true });
  }

  function groupMatches(item) {
    return topic === "全部" || topic === item.title || (topic === "必做实验" && REQUIRED_ACTIVITY.has(item.activity[0]));
  }

  function resultFor(id) {
    return EXPERIMENT_RUNS.rules[id] || EXPERIMENT_RUNS.world[id];
  }

  function nameFor(id) {
    return id === "R02" ? "无水硫酸铜检验液态水"
      : EXPERIMENT_RUNS.rules[id]?.title || WORLD_CASES[id]?.title || id;
  }

  function provenance(run) {
    return run.id ? "实验台规则运行" : "实验台过程模型";
  }

  function addRunResult(parent, id) {
    const run = resultFor(id);
    if (!run) return;
    parent.append(element("p", provenance(run) + " · " + EXPERIMENT_RUNS.recorded, "experiment-provenance"));
    const list = element("ul");
    for (const summary of run.observations) list.append(element("li", summary));
    if (list.childElementCount) parent.append(list);
    if (run.text) parent.append(element("p", run.text));
    if (run.equation) parent.append(element("p", run.equation, "experiment-equation"));
  }

  function load(id, feedback) {
    feedback.hidden = true;
    const error = window.chemLoadExperimentCase(id, true);
    if (error) {
      feedback.textContent = error;
      feedback.hidden = false;
      feedback.scrollIntoView({block:"nearest"});
    } else {
      closeDirectory();
    }
  }

  function loadTask(id) {
    closeDirectory();
    window.worldLab.leave();
    window.worldLab.beginFreeExecution();
    window.chemBenchTasks.switchTo(id);
    $("benchLearning").scrollIntoView({block:"start",behavior:"instant"});
  }

  function example(id, showTitle = true) {
    const entry = element("div", undefined, "curriculum-example");
    const controls = element("div", undefined, "example-controls");
    const feedback = element("p", undefined, "example-feedback");
    feedback.hidden = true;
    feedback.setAttribute("role", "status");
    if (showTitle) entry.append(element("h3", nameFor(id)));
    entry.append(element("p", Object.hasOwn(WORLD_CASES,id) ? "可动手做 · 能观察连续变化" : "规则演示 · 可手动搭台并执行", "example-mode"));
    const lesson = button("只看实验单", () => {
      closeDirectory();
      window.chemLoadExperimentCase(id);
    });
    lesson.dataset.exampleAction = "lesson";
    const materials = button("载入到台面", () => load(id, feedback), "btn primary");
    materials.dataset.exampleAction = "add";
    controls.append(materials, lesson);
    if (Object.hasOwn(CHEM_TASKS, id)) controls.append(button("写观察与解释", () => loadTask(id)));
    const output = element("details", undefined, "saved-observation");
    output.append(element("summary", "查看保存的结果"));
    addRunResult(output, id);
    entry.append(controls, feedback, output);
    return entry;
  }

  function activityGuide(number, guide) {
    const article = element("section", undefined, "activity-guide");
    article.setAttribute("aria-label", "观察图解");
    const figure = element("figure");
    const image = element("img");
    image.src = GUIDE_IMAGES[number];
    image.alt = guide.alt;
    image.loading = "lazy";
    image.width = 704;
    image.height = 256;
    figure.append(image, element("figcaption", guide.caption));
    const evidence = element("h4", "观察与记录");
    const reference = element("details", undefined, "activity-guide-reference");
    reference.append(element("summary", "查看参考判断"), element("p", guide.answer));
    if (guide.source) {
      const link = element("a", guide.source[0]);
      link.href = guide.source[1];
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      reference.append(link);
    }
    article.append(figure, evidence, element("p", guide.observe), element("p", guide.question, "activity-guide-question"), reference);
    return article;
  }

  function activityRow([number, name, ids, description]) {
    const row = element("details", undefined, "curriculum-entry");
    row.dataset.activity = number;
    const heading = element("summary");
    const guide = CLASSROOM_GUIDES[number];
    const status = [
      ids.some(id=>Object.hasOwn(WORLD_CASES,id)) ? "可动手做" : "",
      ids.some(id=>!Object.hasOwn(WORLD_CASES,id)) ? "规则演示" : "",
      guide ? "图解观察" : "",
      REAL_PRACTICE.has(number) ? "实物实践" : ""
    ].filter(Boolean);
    heading.append(
      element("span", String(number).padStart(2, "0"), "activity-number"),
      element("span", name, "activity-name")
    );
    const modes = element("span",undefined,"activity-modes");
    if (REQUIRED_ACTIVITY.has(number)) modes.append(element("span","必做","activity-state"));
    for (const label of status) modes.append(element("span",label,"activity-state"+(ids.length && ["可动手做","规则演示"].includes(label)?" available":"")));
    if (!status.length) modes.append(element("span","待补","activity-state"));
    heading.append(modes);
    row.append(heading);
    const content = element("div", undefined, "curriculum-content");
    content.append(element("p", description));
    if (PARTIAL_ACTIVITY.has(number) && ids.length) content.append(element("p","模拟样例覆盖本项中的个别操作。","example-mode"));
    if (guide) content.append(activityGuide(number, guide));
    for (const id of ids) content.append(example(id));
    row.append(content);
    return row;
  }

  function render() {
    const q = $("catalogSearch").value.trim().toLowerCase();
    const results = all.filter(item => {
      if (!q) return groupMatches(item);
      const [number,title,ids,description] = item.activity;
      const guide = CLASSROOM_GUIDES[number];
      const text = [number, title, item.title, description, guide?.observe, guide?.caption, ...ids.map(id => {
        const run = resultFor(id);
        return [nameFor(id), ...(run?.observations || []), run?.text, id].join(" ");
      })].join(" ").toLowerCase();
      return text.includes(q);
    });
    $("catalogCount").textContent = q ? "全目录匹配 " + results.length + " 项" : "显示 " + results.length + " 项";
    directory.replaceChildren(...results.map(item => activityRow(item.activity)));
    if (!results.length) directory.append(element("p","没有找到实验。试试物质名称或现象。","directory-empty"));
    [...$("curriculumTopics").children].forEach((tab,index) => tab.setAttribute("aria-pressed", String(!q && topics[index] === topic)));
  }

  for (const title of topics) {
    const count = title === "必做实验" ? REQUIRED_ACTIVITY.size : title === "全部" ? all.length : JUNIOR_TOPICS.find(item => item[0] === title)[1].length;
    $("curriculumTopics").append(button(title + " " + count, () => {
      topic = title;
      WorldPersist.write(CONTRACTS.STORAGE.curriculumTopic, topic);
      $("catalogSearch").value = "";
      render();
    }, "curriculum-tab"));
  }
  const supported = all.filter(item => item.activity[2].length).length;
  $("catalogTotal").textContent = all.length;
  $("curriculumCoverage").textContent = all.length + " 项活动 · " + supported + " 项可运行 · "
    + Object.keys(CLASSROOM_GUIDES).length + " 项有图解";
  $("catalogSearch").addEventListener("input", render);
  $("labDirectory").addEventListener("click", () => drawer.open ? closeDirectory(true) : openDirectory());
  $("pickLearningTask").addEventListener("click", openDirectory);
  $("closeCurriculum").addEventListener("click", () => closeDirectory(true));
  drawer.addEventListener("toggle", () => {
    $("labDirectory").setAttribute("aria-expanded", String(drawer.open));
    if (drawer.open && !directory.childElementCount) render();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !drawer.open) return;
    event.stopPropagation();
    closeDirectory(true);
  }, true);

  $("parallelRules").textContent = "规则台实测：两支试管共用一次「混合」执行。A 试管出现浑浊，B 试管的石蕊变红。摆放独立，当前所选的操作共用。";
  $("parallelWorld").textContent = "计时实验实测：同一次推进到时钟 " + EXPERIMENT_RUNS.world.parallel.clock
    + "，" + EXPERIMENT_RUNS.world.parallel.observations.slice(0,2).join("，") + "。各容器的条件可以不同。";
  $("jumpParallel").addEventListener("click", () => {
    $("parallelExample").open = true;
    $("parallelExample").scrollIntoView({ block:"nearest", behavior:"instant" });
    $("parallelExample").querySelector("summary").focus({preventScroll:true});
  });
  $("loadParallel").addEventListener("click", () => {
    const app = window.__CHEM_LAB__;
    const co2 = EXPERIMENT_RUNS.parallel.observations[0].scope;
    const litmus = EXPERIMENT_RUNS.parallel.observations[1].scope;
    closeDirectory();
    window.worldLab.leave();
    window.chemBenchTasks.switchTo("");
    const gasTube = app.addHolder("test_tube");
    const indicatorTube = app.addHolder("test_tube");
    co2.forEach(id => app.placeSubstance(id, gasTube));
    litmus.forEach(id => app.placeSubstance(id, indicatorTube));
    app.setActive(gasTube);
    if (!app.state.instruments.has("dropper")) document.querySelector('[data-inst="dropper"]').click();
    document.querySelector('[data-act="mix"]').click();
    $("runState").textContent = "两支示例试管已就位。点「执行实验」可查看两组现象。";
    $("scene").scrollIntoView({block:"center",behavior:"instant"});
  });

  $("extensionCount").textContent = EXTENSION_RESULTS.length + " 条模拟记录";
  const extensions = $("extensionList");
  for (const id of EXTENSION_RESULTS) {
    const row = element("details", undefined, "extension-entry");
    row.dataset.experiment = id;
    row.append(element("summary", nameFor(id)), example(id, false));
    extensions.append(row);
  }
  render();
})();
