/* 历史层单测：不依赖浏览器，直接跑 node。
   验证四件事：往返一致、序列化往返、隔离（不被活对象污染）、体积收益。 */
const H = require("./world-history.js");

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log("  ✗ " + name); } };

/* 造一个形状接近真实快照的对象：多容器、含数组与嵌套 */
function makeState(seed) {
  const vessels = [];
  const count = 1 + (seed % 4);
  for (let i = 0; i < count; i++) {
    vessels.push({
      id: "v" + i, type: "beaker", key: "h" + i,
      contents: { water: 20 + (seed % 3), salt: i === 0 ? 3 : 0 },
      gas: i === 1 ? "co2" : null,
      tools: i === 2 ? ["rod"] : [],
      bubbles: seed % 2 === 0, mirrored: [], explicitWater: true,
      unsupported: false
    });
  }
  return {
    world: { vessels, elapsed: seed * 3, tube: { source: "h0", target: "h1", points: [[1, 2], [3, 4]] } },
    measurements: seed % 3 ? { v0: { text: "读数 " + seed, time: seed } } : {},
    bench: { holders: [{ key: "h0", x: seed % 7, y: 3 }], active: "h0" },
    observation: { title: "推进 " + seed, time: String(seed), rows: [{ label: "1", appearance: "a".repeat(40) }] },
    key: "co2", observing: true, preparedCase: { key: "co2", start: { world: { vessels: vessels.slice(0, 1) } } },
    recent: ["步" + seed], roundStart: { world: { elapsed: 0 }, locked: true },
    ruleId: null, guideIndex: 0, guideDone: [], ruleRows: [], ruleDirty: false, explorationPlan: null
  };
}

/* 1. 逐条往返 */
{
  const st = H.stack(30);
  const seq = [];
  for (let i = 0; i < 30; i++) seq.push(makeState(i));
  for (const s of seq) st.push(s);
  ok("层数 30", st.length === 30);
  let mismatched = -1;
  for (let i = 29; i >= 0; i--) {
    const got = st.pop();
    if (!H.equal(got, seq[i])) { mismatched = i; break; }
  }
  ok("逐条 pop 与原始一致（首个不符 #" + mismatched + "）", mismatched === -1);
  ok("pop 空后 length 0", st.length === 0);
}

/* 2. 超深裁剪后仍能从新链头重建 */
{
  const st = H.stack(5);
  const seq = [];
  for (let i = 0; i < 12; i++) { seq.push(makeState(i)); st.push(seq[i]); }
  ok("裁剪到 5 层", st.length === 5);
  let good = true;
  for (let i = 11; i >= 7; i--) {
    if (!H.equal(st.pop(), seq[i])) { good = false; break; }
  }
  ok("裁剪后保留的 5 层仍正确", good);
}

/* 3. 序列化往返 */
{
  const st = H.stack(30);
  const seq = [];
  for (let i = 0; i < 20; i++) { seq.push(makeState(i)); st.push(seq[i]); }
  const pack = JSON.parse(JSON.stringify(st.toJSON()));
  const st2 = H.stack(30);
  st2.load(pack);
  ok("序列化后层数一致", st2.length === st.length);
  let good = true;
  for (let i = 19; i >= 0; i--) if (!H.equal(st2.pop(), seq[i])) { good = false; break; }
  ok("序列化往返逐条一致", good);
}

/* 4. 隔离：push 后修改原对象，历史不应被污染 */
{
  const st = H.stack(30);
  const s1 = makeState(1), s2 = makeState(2);
  st.push(s1);
  s1.world.vessels[0].contents.water = 999;   /* 模拟 world 被就地改 */
  const got = st.pop();
  ok("历史不受活对象修改影响", got.world.vessels[0].contents.water === 21);
  st.push(s2);
  s2.world.elapsed = -1;
  ok("push 后修改不影响已存层", st.pop().world.elapsed === 6);
}

/* 5. 体积收益：贴近真实用法——容器数固定，只有试剂/时间/现象在变 */
{
  const steady = (seed) => {
    const state = makeState(seed);
    const base = makeState(0);                       /* 固定 1 只容器 */
    state.world.vessels = base.world.vessels;
    state.preparedCase = base.preparedCase;
    state.world.vessels[0].contents.water = 20 + (seed % 5);
    state.world.elapsed = seed * 3;
    state.measurements = { v0: { text: "读数 " + seed, time: seed } };
    state.observation.rows[0].appearance = "第 " + seed + " 秒：无明显变化";
    return state;
  };
  const st = H.stack(30);
  for (let i = 0; i < 30; i++) st.push(steady(i));
  const s = st.stats();
  const ratio = (s.deltaBytes / s.fullBytes * 100).toFixed(1);
  console.log("  稳态体积：差分 " + s.deltaBytes + " B / 全量 " + s.fullBytes + " B = " + ratio + "%");
  ok("稳态下差分小于全量的 70%", s.deltaBytes < s.fullBytes * 0.7);

  /* 增删容器是最坏情况：容器内容不变，只有只在/不在变。
     以前按索引记差分，长度一变就整组替换；现在只写插入/删除那一条。 */
  const wobble = H.stack(30);
  const unit = makeState(0).world.vessels[0];
  for (let i = 0; i < 30; i++) {
    const s = makeState(0);
    const count = 1 + (i % 5);
    s.world.vessels = Array.from({ length: count }, (_, n) => ({ ...unit, id: "w" + n, key: "w" + n }));
    wobble.push(s);
  }
  const w = wobble.stats();
  console.log("  增删容器（最坏）：差分 " + w.deltaBytes + " B / 全量 " + w.fullBytes + " B = "
    + (w.deltaBytes / w.fullBytes * 100).toFixed(1) + "%");
  ok("增删容器不再整组替换", w.deltaBytes < w.fullBytes * 0.5);
}

/* 6. 相同状态不入栈（空操作不占层） */
{
  const st = H.stack(30);
  const a = makeState(3);
  st.push(a); st.push(a); st.push(a);
  ok("重复状态只记一层", st.length === 1);
}

/* 7. 交替 push/pop（模拟撤销后新分支） */
{
  const st = H.stack(30);
  const seq = [];
  for (let i = 0; i < 6; i++) { seq.push(makeState(i)); st.push(seq[i]); }
  st.pop(); st.pop();
  const branch = makeState(99);
  st.push(branch);
  ok("撤销后再推入按新链尾算差分", H.equal(st.pop(), branch));
  ok("继续撤销回到第 3 层", H.equal(st.pop(), seq[3]));
}

/* 8. 增删容器：按 id 记差量，不整组替换。
   这是上一版最贵的一笔——容器数一变就把所有容器重写一遍（最坏 137%）。 */
{
  const base = makeState(0);                       /* 1 只容器 */
  const grown = makeState(0);
  grown.world.vessels = [
    ...base.world.vessels,
    { id: "v9", type: "tube", key: "h9", contents: { water: 8 }, gas: null, tools: [] }
  ];
  const patch = H.diff(base, grown);
  const ops = patch.map(op => op[0]);
  ok("增容器只写一条插入", ops.filter(op => op === "a").length === 1 && ops.every(op => op === "a"));
  ok("插入按 id 定位（路径带 @）", JSON.stringify(patch[0][1]) === JSON.stringify(["world", "vessels"]));
  ok("插对了位置", H.equal(H.apply(base, patch), grown));
  ok("插入可逆", H.equal(H.revert(grown, patch), base));

  const shrunk = H.diff(grown, base);
  ok("删容器只写一条删除", shrunk.length === 1 && shrunk[0][0] === "r");
  ok("删除保留了被删的容器（撤销要插回去）", shrunk[0][4] && shrunk[0][4].id === "v9");
  ok("删除可逆", H.equal(H.revert(base, shrunk), grown));

  /* 体积：插入一只容器不应把已有容器全写一遍 */
  const fullBytes = JSON.stringify(grown.world.vessels).length;
  const patchBytes = JSON.stringify(patch).length;
  console.log("  加一只容器：差分 " + patchBytes + " B / 整组 " + fullBytes + " B = "
    + (patchBytes / fullBytes * 100).toFixed(1) + "%");
  ok("加一只容器明显小于整组替换", patchBytes < fullBytes * 0.9);
}

/* 9. 改中间那只容器：路径按 id 指过去，前面的元素挪没挪都不影响 */
{
  const before = makeState(3);
  const after = makeState(3);
  after.world.vessels[1].contents.water = 777;
  const patch = H.diff(before, after);
  ok("改中间容器按 id 记路径", JSON.stringify(patch[0][1]).includes('"a"'));
  ok("改中间容器可正放", H.equal(H.apply(before, patch), after));
  ok("改中间容器可反放", H.equal(H.revert(after, patch), before));
}

/* 10. 顺序被重排：表达不了就退回整组替换，但必须仍然正确 */
{
  const before = makeState(2);
  const after = JSON.parse(JSON.stringify(before));
  after.world.vessels.reverse();
  const patch = H.diff(before, after);
  ok("重排退回整组替换", patch.length === 1 && patch[0][0] === "s");
  ok("重排后仍能正确重放", H.equal(H.apply(before, patch), after));
}

/* 11. 撤到底再推：链尾重建过之后，按 id 的差量仍然对得上 */
{
  const st = H.stack(30);
  const states = [];
  for (let i = 0; i < 5; i++) {
    const s = makeState(0);
    s.world.vessels = [
      ...makeState(0).world.vessels,
      ...Array.from({ length: i }, (_, n) => ({ id: "x" + n, type: "cup", key: "k" + n, contents: { water: n } }))
    ];
    states.push(s);
    st.push(s);
  }
  st.pop(); st.pop();
  const branch = makeState(0);
  branch.world.vessels = [{ id: "y1", type: "jar", key: "hy", contents: {} }];
  st.push(branch);
  ok("增删之后再开分支仍正确", H.equal(st.pop(), branch));
  ok("分支之后继续撤销正确", H.equal(st.pop(), states[2]));
}

/* 12. 坏差分：整链不可信时宁可空栈，也不要"半个撤销栈" */
{
  const pack = { limit: 30, nodes: [
    { full: makeState(1) },
    { patch: [["s", ["world", "elapsed"], 9, 3]] },
    { patch: [["x", ["world"], 1]] }          /* 未知操作：重放必然失败 */
  ] };
  const st = H.stack(30);
  const layers = st.load(JSON.parse(JSON.stringify(pack)));
  ok("坏差分包加载返回 0 层", layers === 0 && st.length === 0);
}

console.log("\n通过 " + pass + " / 失败 " + fail);
process.exit(fail ? 1 : 0);
