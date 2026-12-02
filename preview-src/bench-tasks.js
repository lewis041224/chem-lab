(() => {
  const workbench = document.getElementById("chemFreeWorkspace");
  if (!workbench) return;
  const $ = id => document.getElementById(id);
  const engine = window.__CHEM_LAB__.taskBench;
  const empty = () => ({ trials: [], trialHistory: [], prediction: "", notes: "", choice: "", transfer: "", submitted: false });
  const frameNames = ["开始", "同一中间时点", "充分等待后"];
  /* R 类记录：读写失败只影响"下次还能不能看到做题记录"，不打断当前实验，
     因此这里不弹持久化告警——但失败原因仍由 WorldPersist 分类保留。 */
  const storageKey = CONTRACTS.STORAGE.taskRecords;
  let records = {};
  {
    const stored = WorldPersist.read(storageKey);
    if (stored.ok && stored.data && typeof stored.data === "object") records = stored.data;
  }
  let key;
  let task = null;
  let record = null;
  let activeTrial = null;

  $("scene").closest(".zone").before($("taskAction"));
  const runButton = $("btnRun");

  function save() {
    if (!task) return;
    /* 同上：记录写失败不阻断实验 */
    WorldPersist.write(storageKey, records);
  }

  function options(select, emptyLabel, items) {
    select.replaceChildren(new Option(emptyLabel, ""), ...Object.entries(items).map(([id, label]) => new Option(label, id)));
  }

  function status(text) {
    $("taskFeedback").textContent = text;
    $("runState").textContent = text;
  }

  function readyToSubmit() {
    const evidence = record.trials;
    if (key === "co2") return ["co2", "n2"].every(gas => evidence.some(trial => trial.variant === gas));
    if (key === "salt") return ["rest", "stir"].every(variant =>
      evidence.some(trial => trial.variant === variant && trial.seen.includes(1)));
    return evidence.length > 0;
  }

  function updateEvidence() {
    const list = $("taskTrials");
    list.replaceChildren(...record.trials.map(trial => {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = trial.label;
      const summary = trial.seen
        ? trial.seen.slice().sort().map(frame => frameNames[frame] + "：" + saltFrame(trial.variant, frame).text).join("；")
        : trial.observation;
      row.append(name, document.createTextNode(" · " + summary));
      return row;
    }));
    const canSubmit = readyToSubmit();
    $("taskAnswer").hidden = !canSubmit;
    $("undoTaskTrial").disabled = !record.trialHistory.length;
    $("taskReview").hidden = !record.submitted;
    $("taskTransfer").hidden = !record.submitted;
    $("taskReview").textContent = record.submitted
      ? (record.choice === "correct" ? "你选的判断与本题观察一致。"
        : "对照上面的记录，检查你的判断是否由观察支持。") + " " + task.reference
      : "";
  }

  function missingEvidence() {
    if (key === "co2") return "这一轮已记录。请换另一种气体再做一轮。";
    if (key === "salt") return "切换到「同一中间时点」记录晶体，然后比较另一种操作。";
    return "记录粉末的颜色变化，再提交判断。";
  }

  function idHasItems(items, needed) {
    return needed.every(item => items.includes(item));
  }

  function prepare() {
    const vessel = engine.selectedVessel();
    const operation = $("taskOperation").value;
    if (!task.vessel.includes(vessel.inst)) {
      status("请在台面上点选本轮使用的容器。查看提示可以确认需要的器材。");
      return null;
    }
    if (!idHasItems(vessel.substances, task.required)) {
      status("当前容器里的材料还不完整。检查材料是否都进了同一个容器。");
      return null;
    }
    const variants = task.variants.filter(item => vessel.substances.includes(item));
    if ((task.variants.length && variants.length !== 1)
      || vessel.substances.length !== task.required.length + variants.length) {
      status("这轮含有额外物质。只保留本次要检验的一种样品与必要材料。");
      return null;
    }
    if (!task.allowed.includes(operation)) {
      status("请选择符合本题的操作，再执行。");
      return null;
    }
    const tools = operation === "stir" ? ["glass_rod"] : task.tools || [];
    if (!idHasItems(vessel.instruments, tools)) {
      status(operation === "stir" ? "先把玻璃棒放到台面，再做搅拌。" : "台面还缺一件完成该操作所需的工具。");
      return null;
    }
    return { vessel, operation, variant: variants[0], instruments: [...new Set([vessel.inst, ...vessel.instruments])] };
  }

  function remember(trial) {
    const previous = record.trials;
    const next = structuredClone(previous);
    const entry = structuredClone(trial);
    const position = next.findIndex(item => item.variant === entry.variant);
    if (position < 0) next.push(entry);
    else {
      if (entry.seen && next[position].seen) entry.seen = [...new Set([...next[position].seen, ...entry.seen])];
      next[position] = entry;
    }
    if (JSON.stringify(next) === JSON.stringify(previous)) return;
    record.trialHistory.push(previous);
    if (record.trialHistory.length > 12) record.trialHistory.shift();
    record.trials = next;
    record.submitted = false;
    updateEvidence();
    save();
  }

  function saltFrame(variant, frame) {
    if (frame === 0) return { grains: 10, text: "杯底可见盐晶体" };
    if (frame === 2) return { grains: 0, text: "看不到盐晶体，液体澄清" };
    return variant === "stir" ? { grains: 2, text: "还可见少量盐晶体" } : { grains: 7, text: "仍可见较多盐晶体" };
  }

  function showSalt(frame) {
    if (!activeTrial) return;
    const prepared = prepare();
    if (!prepared || prepared.operation !== activeTrial.variant || prepared.vessel.key !== activeTrial.key) {
      activeTrial = null;
      $("taskTimeline").hidden = true;
      status("操作条件有变，请执行一轮新的模拟。");
      return;
    }
    const view = saltFrame(activeTrial.variant, frame);
    if (!activeTrial.seen.includes(frame)) activeTrial.seen.push(frame);
    engine.paint([], view.grains);
    $("taskTimeline").querySelectorAll("button").forEach(button =>
      button.setAttribute("aria-pressed", String(Number(button.dataset.taskFrame) === frame)));
    remember(activeTrial);
    status(frameNames[frame] + "，" + view.text + "。"
      + (readyToSubmit() ? " 两轮的共同观察已齐，可以填写实验单。" : " " + missingEvidence()));
  }

  function run() {
    $("taskTimeline").hidden = true;
    activeTrial = null;
    const prepared = prepare();
    if (!prepared) return;
    const { vessel, operation, variant, instruments } = prepared;
    if (key === "salt") {
      activeTrial = { key: vessel.key, variant: operation, label: task.operations[operation], seen: [] };
      $("taskTimeline").hidden = false;
      showSalt(0);
      return;
    }
    if (key === "co2") {
      const positive = variant === "co2";
      const result = positive ? engine.resolve(vessel.substances, instruments, "mix", vessel.inst) : null;
      if (positive && result?.rule?.id !== "R09") {
        status("当前装置没有匹配到石灰水检验，检查容器和物质摆放。");
        return;
      }
      engine.paint(["bubbles", ...(result?.rule?.tags || [])]);
      remember({
        variant, label: positive ? "通入二氧化碳" : "通入氮气",
        observation: positive ? "通气时有气泡，液体由澄清变浑浊" : "通气时有气泡，液体保持澄清"
      });
    } else {
      const result = engine.resolve(vessel.substances, instruments, "drop", vessel.inst);
      if (result?.rule?.id !== "R02") {
        status("当前装置没有匹配到滴水检验，检查滴加器具和物质摆放。");
        return;
      }
      engine.paint(result.rule.tags, null, "drop");
      remember({ variant: "water", label: "滴加试样", observation: "白色固体粉末变蓝" });
    }
    status(readyToSubmit() ? "所需实验已记录。请写下观察和判断。" : missingEvidence());
  }

  function switchTo(next) {
    if (key === next) return;
    save();
    key = next;
    task = CHEM_TASKS[key] || null;
    activeTrial = null;
    $("taskTimeline").hidden = true;
    $("benchTask").hidden = $("taskAction").hidden = $("taskEvidence").hidden = !task;
    runButton.textContent = "执行实验";
    $("benchLearningTitle").textContent = task?.title || "本题实验单";
    $("benchLearning").dataset.activeTask = task ? key : "";
    /* 会话级意图：这次选了哪个任务。关掉标签页就该忘掉。 */
    WorldPersist.writeSession(CONTRACTS.STORAGE.sessionPicker, task ? key : "");
    if (!task) return;
    record = records[key] = { ...empty(), ...records[key] };
    $("taskPrompt").textContent = task.prompt;
    $("taskHintText").textContent = task.hint;
    $("taskHint").open = false;
    $("taskReference").open = false;
    $("taskReferenceSetup").textContent = task.referenceSetup;
    $("taskReferenceAnswer").textContent = task.reference;
    options($("taskOperation"), "按自由操作执行", task.operations);
    $("taskOperation").value = "";
    options($("taskInference"), "请选择你的判断", task.choices);
    $("taskNotes").value = record.notes;
    $("taskInference").value = record.choice;
    $("taskPrediction").value = record.prediction;
    $("taskTransferNote").value = record.transfer;
    $("taskTransferPrompt").textContent = task.transfer[0];
    $("taskTransferReference").textContent = task.transfer[1];
    $("taskTransfer").open = false;
    $("taskTransfer").querySelector("details").open = false;
    updateEvidence();
    $("taskFeedback").textContent = record.trials.length ? "可回看已记录的观察，也可继续做下一轮。" : "选好本题的容器和操作，点台面上的「执行实验」。";
  }

  runButton.addEventListener("click", event => {
    if (!task || !$("taskOperation").value) return;
    event.stopImmediatePropagation();
    run();
  }, true);

  function clearTimeline() {
    activeTrial = null;
    $("taskTimeline").hidden = true;
  }

  $("taskOperation").addEventListener("change", () => {
    clearTimeline();
    const guided = Boolean($("taskOperation").value);
    runButton.textContent = guided ? "执行本题操作" : "执行实验";
    $("runState").textContent = guided ? "将对当前容器执行本题操作。" : "取用试剂，选择操作后执行。";
  });

  $("actions").addEventListener("click", event => {
    if (!task || !event.target.closest("[data-act]")) return;
    const operation = $("taskOperation");
    operation.value = "";
    operation.dispatchEvent(new Event("change"));
  });

  $("taskTimeline").addEventListener("click", event => {
    const button = event.target.closest("[data-task-frame]");
    if (button) showSalt(Number(button.dataset.taskFrame));
  });
  $("undoTaskTrial").addEventListener("click", () => {
    if (!task || !record.trialHistory.length) return;
    record.trials = record.trialHistory.pop();
    record.submitted = false;
    activeTrial = null;
    $("taskTimeline").hidden = true;
    updateEvidence();
    save();
    $("taskFeedback").textContent = "已撤回上一次观察记录。可以在当前台面继续做。";
  });

  for (const [id, field] of [["taskPrediction", "prediction"], ["taskTransferNote", "transfer"]]) {
    $(id).addEventListener("input", () => {
      record[field] = $(id).value;
      save();
    });
  }

  $("taskAnswer").addEventListener("input", () => {
    record.notes = $("taskNotes").value;
    record.choice = $("taskInference").value;
    record.submitted = false;
    $("taskNotes").setCustomValidity("");
    $("taskReview").hidden = true;
    save();
  });

  $("taskAnswer").addEventListener("submit", event => {
    event.preventDefault();
    if (!readyToSubmit()) return;
    if (!record.notes.trim()) {
      $("taskNotes").setCustomValidity("请先写下你观察到的变化。");
      $("taskNotes").reportValidity();
      return;
    }
    record.submitted = true;
    updateEvidence();
    save();
  });

  $("btnClear").addEventListener("click", () => {
    if (!task) return;
    activeTrial = null;
    $("taskTimeline").hidden = true;
    status("台面已清空。本题已经记录的观察仍在实验单里。");
    save();
  });

  window.addEventListener("pagehide", save);
  window.chemBenchTasks = { switchTo };

  $("leaveLearningTask").addEventListener("click", () => switchTo(""));
  let selected = "";
  {
    const picker = WorldPersist.readSession(CONTRACTS.STORAGE.sessionPicker);
    if (picker.ok && typeof picker.data === "string") selected = picker.data;
  }
  switchTo(Object.hasOwn(CHEM_TASKS, selected) ? selected : "");

  {
    /* 上一轮课程的存档：没有就整块不显示，不是错误 */
    const storedRounds = WorldPersist.read(CONTRACTS.STORAGE.learningRounds);
    const rounds = (storedRounds.ok && storedRounds.data?.rounds) || [];
    const items = rounds.filter(item => item?.guess || item?.evidence || item?.original);
    for (const [index, item] of items.entries()) {
      const row = document.createElement("li");
      row.textContent = ["第 " + (index + 1) + " 轮", item.guess, item.evidence?.a, item.evidence?.b, item.revisions?.at(-1) || item.original].filter(Boolean).join(" · ");
      $("priorLesson").querySelector("ol").append(row);
    }
    $("priorLesson").hidden = !items.length;
  }
})();
