import assert from "node:assert/strict";

export async function verifyRemoval({ev,dom,tap,click,visible,waitFor,cdp}) {
  const quoted = JSON.stringify;
  const list = "#benchToolList";
  const toolsOnBench = () => ev("window.__SCENE__.benchToolKeys()");
  const bench = () => ev("window.__SCENE__.captureBench()");
  const undo = () => tap("#worldUndo");
  const redo = () => tap("#worldRedo");
  const clear = () => click("#btnClear");
  const inst = id => '[data-inst='+quoted(id)+']';
  const sprite = key => '#scene .tool.show[data-tool='+quoted(key)+']';
  const menuRemove = '.lamp-menu [data-lamp-act="remove"]';

  async function take(id) {
    if (!await visible("#instruments")) await tap("#instrumentTab");
    if (!await visible(inst(id))) await tap("#btnInstMore");
    await tap(inst(id));
  }

  async function removeFromList(key) {
    if (!await dom(list,"e.open")) await tap(list+" > summary");
    await tap(list+' [data-remove-tool='+quoted(key)+']');
  }

  async function drop(id,x,y) {
    return ev(`(()=>{
      const r=document.getElementById('scene').getBoundingClientRect();
      return window.__SCENE__.dropInstrument(${quoted(id)},r.left+r.width*${x},r.top+r.height*${y});
    })()`);
  }

  const catalog = await ev("LAB_CORE.INSTRUMENTS.map(({id})=>({id,container:!!window.__SCENE__.HOLDABLE[id]}))");
  assert.equal(catalog.length,26);
  const direct = [];
  for (const {id,container} of catalog) {
    await clear();
    await take(id);
    if (container) {
      /* 料器分两类：烧杯/试管/坩埚…替换台面中央的主容器；
         玻璃片这类「承托面」（SHEET）不占主容器，点它是在台面上摆一片。 */
      const onBench = await bench();
      if (onBench.mainInst !== id) {
        const holder = (onBench.holders || []).find(h => h.inst === id);
        assert.ok(holder, id + "：承托面要点得出来（台面上得真有一只）");
        await tap(`#holders [data-del-holder="${holder.key}"]`);
        assert.ok(!((await bench()).holders || []).some(h => h.inst === id), id);
        await undo();
        assert.ok(((await bench()).holders || []).some(h => h.inst === id), id);
        await redo();
        assert.ok(!((await bench()).holders || []).some(h => h.inst === id), id);
        continue;
      }
      assert.equal(onBench.mainInst,id);
      await tap('#scene [data-del-holder="main"]');
      assert.equal((await bench()).mainInst,"",id);
      await undo();
      assert.equal((await bench()).mainInst,id);
      await redo();
      assert.equal((await bench()).mainInst,"",id);
      continue;
    }
    assert.ok((await toolsOnBench()).includes(id),id);
    const hits = await dom(sprite(id),`(()=>{
      const r=e.getBoundingClientRect(), stage=document.getElementById('scene').getBoundingClientRect();
      const x=r.x+r.width/2, y=r.y+r.height/2;
      return x>=stage.left&&x<=stage.right&&y>=stage.top&&y<=stage.bottom && document.elementFromPoint(x,y)===e;
    })()`);
    if (hits) {
      await tap(sprite(id));
      assert.equal(await visible(menuRemove),true,id);
      await tap(menuRemove);
      direct.push(id);
    } else {
      await removeFromList(id);
    }
    assert.ok(!(await toolsOnBench()).includes(id),id);
    assert.ok(!(await bench()).instruments.includes(id),id);
    await undo();
    assert.ok((await toolsOnBench()).includes(id),id);
    await redo();
    assert.ok(!(await toolsOnBench()).includes(id),id);
  }
  assert.ok(direct.includes("alcohol_lamp"),"从台面上的酒精灯进入移除菜单");
  assert.ok(direct.some(id=>id!=="alcohol_lamp"),"至少一件普通器材从台面进入移除菜单");

  /* 每种器材都测拖放后的实体和副本，基座先删时其余实例继续以自己的 key 存在。 */
  for (const {id} of catalog.filter(item=>!item.container)) {
    await clear();
    assert.equal(await drop(id,.27,.62),id);
    const copy = await drop(id,.66,.63);
    assert.equal(copy,id+"#2",id);
    await removeFromList(id);
    assert.deepEqual(await toolsOnBench(),[copy],id);
    assert.equal(await visible(sprite(copy)),true,id);
    assert.ok(!(await bench()).placements[id],id);
    await undo();
    assert.deepEqual(await toolsOnBench(),[id,copy],id);
    await redo();
    assert.deepEqual(await toolsOnBench(),[copy],id);
    await take(id);
    assert.deepEqual(await toolsOnBench(),[],id+" 从器材架收起余下的实例");
    assert.deepEqual((await bench()).placements,{},id);
  }

  await clear();
  await take("test_tube");
  await take("alcohol_lamp");
  await tap(sprite("alcohol_lamp"));
  await tap('.lamp-menu [data-lamp-act="toggle"]');
  assert.deepEqual((await bench()).scene.litLamps,["alcohol_lamp"]);
  await removeFromList("alcohol_lamp");
  assert.deepEqual((await bench()).scene.litLamps,[]);
  await undo();
  assert.deepEqual((await bench()).scene.litLamps,["alcohol_lamp"],"撤销时灯焰和实体一起恢复");
  await redo();
  await cdp("Page.reload");
  await waitFor("document.readyState==='complete' && !!document.getElementById('benchToolList')");
  assert.deepEqual(await toolsOnBench(),[],"删除后刷新不可复活");

  await ev("window.chemLoadExperimentCase('R05',true)");
  assert.ok(await ev("!!window.__SCENE__.benchHosePlan()"));
  await removeFromList("stopper_tube");
  assert.equal(await ev("window.__SCENE__.benchHosePlan()"),null,"拆掉单孔塞时自动导管应断开");
  await undo();
  assert.ok(await ev("!!window.__SCENE__.benchHosePlan()"),"一次撤销恢复整套连接");
  const receiver = await ev("window.__SCENE__.benchHosePlan().dst");
  await tap('[data-del-holder='+quoted(receiver)+']');
  assert.equal(await ev("window.__SCENE__.benchHosePlan()"),null,"删除接收瓶时清掉悬空导管");
  await undo();
  assert.ok(await ev("!!window.__SCENE__.benchHosePlan()"));

  await ev("window.chemLoadExperimentCase('R03',true)");
  await removeFromList("alcohol_lamp");
  assert.equal(await visible("#lamp"),false,"移除火源后不该还留一盏替身");

  await clear();
  await take("beaker");
  await take("glass_rod");
  if (!await dom("#worldOperationPanel","e.open")) await click("#worldOperationPanel > summary");
  await waitFor("!!document.querySelector('#worldActions [data-operation=stirring]')");
  await click('#worldActions [data-operation="stirring"]');
  await removeFromList("glass_rod");
  assert.equal(await dom('#worldActions [data-operation="stirring"]',"e.textContent"),null);
  await undo();
  await waitFor("!!document.querySelector('#worldActions [data-operation=stirring]')");
  assert.match(await dom('#worldActions [data-operation="stirring"]',"e.textContent"),/停止/);

  await clear();
  await drop("test_tube",.26,.62);
  await drop("test_tube",.74,.62);
  await take("test_tube");
  assert.equal((await bench()).holders.length,1);
  assert.ok((await bench()).instruments.includes("test_tube"),"收起空同款后，台面上另一只仍参与判定");
  assert.equal(await ev("window.__SCENE__.containerInst('main')"),"");
  return {catalog:catalog.length,containerTypes:13,toolTypes:13,direct,duplicates:true,undoRedo:true,restoredLamp:true,restoredHose:true};
}
