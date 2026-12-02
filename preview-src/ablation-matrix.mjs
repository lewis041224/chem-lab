// These functions run inside the browser containing the shipped, offline workbench.
export function ablateRule(rule) {
  const scene = window.__SCENE__;
  const lab = window.__CHEM_LAB__;
  const bench = scene.captureBench();
  const selected = bench.active;
  const sample = scene.containerInst(selected);
  const picture = key => {
    const target = scene.fxTargets(key);
    const appearance = node => {
      if (!node) return null;
      const style = getComputedStyle(node);
      return [style.display,style.height,style.backgroundColor];
    };
    return {liquid:appearance(target?.liquid),solid:appearance(target?.solid),
      particles:[...(target?.fx.children || [])].map(node=>node.className),
      flame:!document.getElementById("lamp").hidden};
  };
  /* 判定要取"点下去那一刻"的台面：执行可能真的改变台面（试剂被消耗干净，
     比如酯水解后管里只剩水），执行后再判就是另一个问题了。
     结果卡显示的本来就是点击时的判定，这里跟它保持一致。 */
  const selection = () => {
    const key = lab.state.activeContainer;
    return {key, subs:scene.subsOf(key), vessel:scene.containerInst(key),
      instruments:[...lab.state.instruments], action:lab.state.action};
  };
  const read = judged => {
    const keys = scene.containerKeys();
    const key = lab.state.activeContainer;
    const result = document.getElementById("result");
    const pick = judged || selection();
    const resolve = LAB_CORE.resolve({
      substances:pick.subs, vessel:pick.vessel,
      instruments:pick.instruments, action:pick.action
    },{llmEnabled:false});
    return {
      outcome:resolve.rule?.id || resolve.level,
      slowed:Boolean(resolve.slowed),
      slowEffects:resolve.slowEffects || [],
      title:result.querySelector("h3")?.textContent || "",
      status:document.getElementById("runState").textContent,
      displayedExpected:result.querySelector("h3")?.textContent === rule.title,
      staleNotice:!document.getElementById("worldStaleResult").hidden,
      picture:picture(key),
      sample:scene.containerInst(key),
      vessels:keys.filter(key=>scene.containerInst(key)).map(key=>[scene.containerInst(key),scene.subsOf(key)])
    };
  };
  const execute = () => { const judged=selection(); document.getElementById("btnRun").click(); return read(judged); };
  const trials = [];
  const before = picture(selected);
  const baseline = execute();
  const trial = (kind,id,edit) => {
    const changed = structuredClone(bench);
    edit(changed);
    lab.restoreBench(bench,false);
    execute();
    lab.restoreBench(changed,false);
    trials.push({kind,id,...execute()});
  };
  for (const id of rule.substances) trial("removeMaterial",id,changed=>{
    changed.substances = changed.substances.filter(value=>value!==id);
    delete changed.subPlace[id];
  });
  for (const id of rule.instruments) trial("removeInstrument",id,changed=>{
    changed.instruments = changed.instruments.filter(value=>value!==id);
    if (sample !== id) return;
    const replacement = id === "beaker" ? "test_tube" : "beaker";
    const holder = changed.holders.find(holder=>holder.key===selected);
    if (holder) holder.inst = replacement;
    else changed.mainInst = replacement;
    if (!changed.instruments.includes(replacement)) changed.instruments.push(replacement);
  });
  for (const action of rule.actions.slice(1)) trial("allowedAction",action,changed=>{ changed.action = action; });
  if (rule.actions.includes("mix") && rule.instruments.includes("dropper")) {
    trial("mixWithoutDropper","dropper",changed=>{
      changed.action = "mix";
      changed.instruments = changed.instruments.filter(id=>id!=="dropper");
    });
  }
  const other = ["mix","test","drop","assemble"].find(action=>!rule.actions.includes(action));
  trial("changeAction",other,changed=>{ changed.action = other; });

  if (rule.instruments.includes(sample) && ["test_tube","beaker","cold_beaker","gas_jar"].includes(sample)) {
    trial("wrongVessel",sample,changed=>{
      const inst = sample === "beaker" ? "test_tube" : "beaker";
      const key = "h" + ++changed.holderSeq;
      changed.holders.push({key,inst,pos:{x:75,y:68}});
      if (!changed.instruments.includes(inst)) changed.instruments.push(inst);
      for (const id of rule.substances) changed.subPlace[id] = [key];
      changed.active = key;
    });
  }
  lab.restoreBench(bench,false);
  return {id:rule.id,title:rule.title,before,baseline,trials};
}

export function ablateModels() {
  const engine = WorldEngine;
  const process = (spec,skip) => {
    const world = engine.createWorld();
    const roles = spec.vessels.map(([type,materials,tools])=>{
      const vessel = engine.find(world,engine.vessel(world,type));
      for (const [id,amount] of Object.entries(materials)) engine.add(vessel,id,amount);
      tools.forEach(tool=>engine.attach(vessel,tool));
      return vessel;
    });
    const trace = [];
    const errors = [];
    const readings = [];
    const present = () => roles.map(vessel=>({
      type:vessel.type, contents:{...vessel.contents}, gas:{...vessel.gas}, residue:{...vessel.residue}, bubbles:vessel.bubbles,
      electrodeGas:{...vessel.electrodeGas}, depositedCopper:vessel.depositedCopper, burning:vessel.burning,
      stirring:vessel.stirring, warm:vessel.warm, powered:vessel.powered, signals:WorldPhenomena.match(vessel).map(signal=>signal.id)
    }));
    for (const [index,op] of spec.steps.flatMap(step=>step.operations).entries()) {
      if (index===skip) continue;
      const [kind,from,to,fraction=1] = op;
      const a = roles[from], b = roles[to];
      try {
        if (kind==="wait") engine.tick(world,from);
        else if (kind==="measure") readings.push({index,from,kind:to,text:engine.measure(a,to)});
        else if (kind==="toggle" && !a[to]) engine.toggle(a,to);
        else if (kind==="stop") engine.stopGas(a);
        else if (kind==="link") engine.linkGas(a,b);
        else if (kind==="bubble") engine.bubble(a,b);
        else if (["pour","filter","dropper"].includes(kind)) engine.pour(a,b,fraction,kind==="filter",kind==="dropper");
      } catch (error) {
        errors.push({index,op,message:error.message});
      }
      trace.push({index,elapsed:world.elapsed,roles:present()});
    }
    return {elapsed:world.elapsed,escaped:world.escaped,roles:present(),errors,readings,trace};
  };

  return Object.entries(WORLD_STARTS).map(([id,setup])=>{
    const trials = [];
    for (const [role,[,materials,tools]] of setup.vessels.entries()) {
      for (const material of Object.keys(materials)) {
        const spec = structuredClone(setup);
        delete spec.vessels[role][1][material];
        trials.push({kind:"removeMaterial",role,item:material,...process(spec)});
      }
      for (const tool of tools) {
        const spec = structuredClone(setup);
        spec.vessels[role][2] = tools.filter(entry=>entry!==tool);
        trials.push({kind:"removeTool",role,item:tool,...process(spec)});
      }
    }
    for (const [index,op] of setup.steps.flatMap(step=>step.operations).entries()) {
      trials.push({kind:"skipOperation",index,op,...process(setup,index)});
    }
    return {id,title:WORLD_CASES[id].title,baseline:process(setup),trials};
  });
}

export const demoAblations = {
  acid:[0,"hcl"], carbon:[0,"caco3"], co2:[0,"co2"], combustion:[1,"candle"], electrolysis:[0,"water"],
  filter:[0,"water"], metal:[0,"fe_wire"], oxygen:[0,"mno2"], rust:[0,"water"], salt:[0,"nacl"],
  solution:[0,"nacl"], water:[0,"water"]
};
