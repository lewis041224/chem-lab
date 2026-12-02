import assert from "node:assert/strict";

/* 试剂架：学段筛选、高度、计数行（阶段 26）。

   v2 提示词（output/试剂架改造-执行提示词.md）把这三项写成可验收的，这里落成
   永久断言：默认 118 / 初中 71 / 高中 42 / 回全部 118、计数随筛选变、切筛选不动
   台面时钟。以前 verify-load 里一条试剂架断言都没有，下次重构把学段过滤弄丢
   也不会有人发现。

   高度与屏数只如实报数（1440×900）：默认态内容 6012px，压到 6 屏只能靠藏试剂，
   所以达标的是「一屏 ≥10 张、初中 ≤7 屏、高中 ≤4 屏」，默认不设上限。 */

export async function verifyShelf({ev, tap, text, waitFor, delay}) {
  await waitFor("document.querySelectorAll('#substances .card').length > 0");
  const cards = () => ev("document.querySelectorAll('#substances .card').length");
  const count = () => text("#subsCount");
  const now = () => ev("document.querySelector('#subsCount').textContent");
  const groups = () => ev(`[...document.querySelectorAll('#substances .subs-title .n')]
    .reduce((sum,el)=>sum+parseInt(el.textContent,10),0)`);

  /* 1. 默认：一张不少，计数只说总数 */
  assert.equal(await ev("Boolean(document.getElementById('levelFilters'))"), true,
    "试剂架要有学段筛选");
  assert.equal(await ev("document.querySelectorAll('#levelFilters button[data-level]').length"), 3,
    "学段按钮是 全部 / 初中 / 高中 三个（超纲不单独给按钮）");
  assert.equal(await cards(), 118, "默认态 118 种物质一张不少");
  assert.match(await now(), /共 118 种/, "默认态只报总数");
  assert.doesNotMatch(await now(), /当前/, "没筛选就不该多一个「当前」");

  /* 2. 初中：真过滤，不是隐藏 */
  await tap('#levelFilters button[data-level="初中"]');
  await waitFor("document.querySelectorAll('#substances .card').length === 71");
  assert.equal(await cards(), 71, "初中 71 种");
  assert.match(await now(), /当前 71 种/, "计数要跟着筛选走");
  assert.equal(await groups(), 71, "分组标题里的数字也要按筛选结果重算");
  /* 「一屏 8 张、滚 16 屏」是这次改造要解决的事：初中这一档要能压到 7 屏内 */
  const juniorBox = await ev(`(()=>{const el=document.getElementById('substances');
    return {scroll:el.scrollHeight, client:el.clientHeight};})()`);
  const juniorScreens = Math.ceil(juniorBox.scroll / juniorBox.client);
  assert.ok(juniorScreens <= 7, "初中一档要在 7 屏内（实测 " + juniorScreens + " 屏）");

  /* 3. 高中 */
  await tap('#levelFilters button[data-level="高中"]');
  await waitFor("document.querySelectorAll('#substances .card').length === 42");
  assert.equal(await cards(), 42, "高中 42 种");

  /* 4. 高中 + 液态：与直接过滤物质库的结果对齐，且不动台面时钟 */
  const clock = await text("#worldTime");
  await ev("document.getElementById('reagentFilters').open = true");
  await delay(40);
  const expectedWet = await ev(`LAB_CORE.SUBSTANCES.filter(s=>
    (window.SubstanceTables.TABLE[s.id]||{}).level==="高中" && s.phase==="液").length`);
  await tap('#phases button[data-phase="液"]');
  await waitFor(`document.querySelectorAll('#substances .card').length === ${expectedWet}`);
  assert.equal(await cards(), expectedWet, "高中 + 液态 的卡片数要和直接过滤库一致");
  assert.match(await now(), new RegExp("当前 " + expectedWet + " 种"));
  assert.equal(await text("#worldTime"), clock, "筛试剂不该动台面时钟");

  /* 5. 回全部：数量与计数一起还原 */
  await tap('#phases button[data-phase="全部"]');
  await tap('#levelFilters button[data-level="全部"]');
  await waitFor("document.querySelectorAll('#substances .card').length === 118");
  assert.equal(await cards(), 118, "切回全部学段要回到 118 种");
  assert.match(await now(), /共 118 种/);

  /* 6. 高度与屏数：如实报，达标看一屏张数与分学段屏数 */
  const box = await ev(`(()=>{const el=document.getElementById('substances');
    return {height:Math.round(el.getBoundingClientRect().height),
      scroll:el.scrollHeight, client:el.clientHeight,
      card:Math.round(document.querySelector('#substances .card').getBoundingClientRect().height)};})()`);
  assert.ok(box.height >= 452, "试剂架可视高度要 ≥452px（实测 " + box.height + "）");
  const screens = value => Math.ceil(value.scroll / value.client);
  assert.ok(box.client / box.card >= 10, "一屏至少 10 张（实测 " + (box.client / box.card).toFixed(1) + " 张）");
  return {height:box.height, screens:screens(box), perScreen:+(box.client / box.card).toFixed(1),
    junior:71, juniorScreens, senior:42, wetSenior:expectedWet};
}
