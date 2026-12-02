/* L2.5 · 历史层（History）
   ------------------------------------------------------------------
   只负责一件事：把"过去的状态"用尽量小的代价记住，并能原样取回。

   为什么要单独一层：撤销栈原先由 world-ui.js 直接用
   `history.undo.push(structuredClone(整个现场))` 维护，30 层就是 30 份
   完整世界。它不是不能用，而是有三处代价：
     1. 每次 saveWorkspace 都把 30 份全量 JSON 写进 localStorage；
     2. 栈里混着可重算的派生数据（观察行），存了也用不上；
     3. 没有任何地方能验证"撤销回去的状态与当初是否一致"。

   本层改成"增量链"：
     nodes[0]       必须有完整状态 { full }
     nodes[i≥1]     是 nodes[i-1] → nodes[i] 的差分 { patch }
   取第 i 层 = 从 nodes[0].full 克隆一次，顺序应用 1..i 的差分。

   差分格式（数组，短键，为了体积）：
     ["s", path, value, oldValue]   把 path 处设为 value
     ["d", path, oldValue]          删除 path
     ["l", path, nextLen, prevLen]  数组长度变化
     ["a", path, index, id, value]  在数组 index 处插入一个带 id 的元素
     ["r", path, index, id, value]  删除数组里 id 的那个元素（index 供反向插回）
   反向应用按逆序用 oldValue 回写，因此差分**可逆**：
   撤销靠反向应用算出上一状态，不需要另存一份完整状态。
   注意 value 一律深拷贝——调用方把快照里的 world 拿去就地修改，
   若不拷贝，差分记录的值会跟着活对象一起变，撤销就错了。

   数组怎么记差分：装的若是"带 id 的对象"（容器就是），路径里用 { a: id }
   指向某个元素——插入/删除一个容器只写一条 op，其余元素不用跟着挪。
   以前长度一变就整组替换，"加一只容器"要把五六只容器全写一遍（最坏 137% 体积）。
   没有 id 的数组（如手画导管）仍退回整组替换：它们小，而且不保证唯一。

   本层不认识 world、不碰 DOM、不碰 localStorage；
   只吃"可 JSON 化的普通对象"，吐"同样形状的对象"。
   数据不合法时返回空栈或 null，绝不静默返回错状态。 */
const WorldHistory = (() => {
  "use strict";

  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

  function isObject(value) {
    return !!value && typeof value === "object";
  }

  /* 元素身份：id 允许数字或字符串，统一按字符串比。
     没有 id 的数组（手画导管、纯值数组）不参与按身份比对。 */
  const idOf = value => isObject(value) && !Array.isArray(value)
    && (typeof value.id === "string" || typeof value.id === "number") ? String(value.id) : null;
  const isIdPath = segment => isObject(segment) && !Array.isArray(segment) && hasOwn(segment, "a");
  const indexOfId = (array, id) => array.findIndex(value => idOf(value) === String(id));

  /* structuredClone 不可用时（老浏览器）退回 JSON 深拷贝：
     本层只处理可 JSON 化的状态，两者等价。 */
  function clone(value) {
    if (value === undefined || value === null) return value;
    if (typeof structuredClone === "function") return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function equal(a, b) {
    if (a === b) return true;
    if (!isObject(a) || !isObject(b)) return Number.isNaN(a) && Number.isNaN(b);
    const aArray = Array.isArray(a);
    if (aArray !== Array.isArray(b)) return false;
    if (aArray) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!equal(a[i], b[i])) return false;
      return true;
    }
    const aKeys = Object.keys(a);
    if (aKeys.length !== Object.keys(b).length) return false;
    for (const key of aKeys) {
      if (!hasOwn(b, key) || !equal(a[key], b[key])) return false;
    }
    return true;
  }

  /* ---- 差分 -------------------------------------------------------- */

  function diffInto(prev, next, path, out) {
    if (equal(prev, next)) return;
    if (!isObject(prev) || !isObject(next) || Array.isArray(prev) !== Array.isArray(next)) {
      out.push(["s", path, clone(next), clone(prev)]);
      return;
    }
    if (Array.isArray(prev)) {
      diffArray(prev, next, path, out);
      return;
    }
    for (const key of Object.keys(prev)) {
      if (!hasOwn(next, key)) out.push(["d", path.concat(key), clone(prev[key])]);
    }
    for (const key of Object.keys(next)) {
      if (!hasOwn(prev, key)) out.push(["s", path.concat(key), clone(next[key]), undefined]);
      else diffInto(prev[key], next[key], path.concat(key), out);
    }
  }

  /* 带 id 的数组：按身份比对，增删各写一条 op，其余元素不用跟着挪。
     其余情况（元素没有 id / id 重复 / 顺序被重排）退回整组替换——
     重排用插入删除表达不出来（会重放出另一个顺序），宁可多写几个字节，
     也不能生成一条重放之后对不上的差分。 */
  function diffArray(prev, next, path, out) {
    const prevIds = prev.map(idOf), nextIds = next.map(idOf);
    const unique = ids => new Set(ids).size === ids.length;
    if (prevIds.every(Boolean) && nextIds.every(Boolean) && unique(prevIds) && unique(nextIds)) {
      const prevSet = new Set(prevIds), nextSet = new Set(nextIds);
      const keptPrev = prevIds.filter(id => nextSet.has(id));
      const keptNext = nextIds.filter(id => prevSet.has(id));
      if (keptPrev.join("\u0000") === keptNext.join("\u0000")) {
        const prevById = new Map(prev.map((value, index) => [prevIds[index], value]));
        const nextById = new Map(next.map((value, index) => [nextIds[index], value]));
        /* 先删后插：删除按原下标从后往前（前面的下标不受影响），
           插入按目标下标从前往后（每插一条，后面的目标位置刚好落到位）。 */
        for (let i = prev.length - 1; i >= 0; i--) {
          if (!nextSet.has(prevIds[i])) out.push(["r", path, i, prevIds[i], clone(prev[i])]);
        }
        for (let i = 0; i < next.length; i++) {
          if (!prevSet.has(nextIds[i])) out.push(["a", path, i, nextIds[i], clone(next[i])]);
        }
        for (const id of nextIds) {
          if (prevSet.has(id)) diffInto(prevById.get(id), nextById.get(id), path.concat({ a: id }), out);
        }
        return;
      }
    }
    out.push(["s", path, clone(next), clone(prev)]);
  }

  /* ---- 应用（正向 / 反向）------------------------------------------- */

  function diff(prev, next) {
    const out = [];
    diffInto(prev, next, [], out);
    return out;
  }

  /* 路径段可能是普通键/下标，也可能是 { a: id }（按身份指到数组元素）。
     重放是拿"当前状态"走一遍，所以只认身份，不依赖元素现在排第几个。 */
  function childAt(node, segment) {
    return isIdPath(segment) ? node[indexOfId(node, segment.a)] : node[segment];
  }

  function containerAt(root, path, stopAt) {
    let node = root;
    for (let i = 0; i < stopAt; i++) node = childAt(node, path[i]);
    return node;
  }

  function applyInto(root, patch, reverse) {
    const steps = reverse ? patch.slice().reverse() : patch;
    for (const entry of steps) {
      const [op, path] = entry;
      const last = path[path.length - 1];
      if (op === "s") {
        /* 必须克隆：这个值会被后续差分继续就地修改，
           若直接引用，存下来的旧值也会跟着变（撤销就还原不回去了）。 */
        const value = clone(reverse ? entry[3] : entry[2]);
        if (!path.length) { root = value; continue; }
        const parent = containerAt(root, path, path.length - 1);
        if (isIdPath(last)) {
          const index = indexOfId(parent, last.a);
          if (index < 0) throw new Error("差分指向的容器已不存在：" + last.a);
          parent[index] = value;
        } else parent[last] = value;
        continue;
      }
      if (op === "d") {
        const parent = containerAt(root, path, path.length - 1);
        if (isIdPath(last)) {
          const index = indexOfId(parent, last.a);
          if (reverse && index >= 0) parent.splice(index, 1, clone(entry[2]));
        } else if (reverse) parent[last] = clone(entry[2]);
        else delete parent[last];
        continue;
      }
      if (op === "l") {
        containerAt(root, path, path.length).length = reverse ? entry[3] : entry[2];
        continue;
      }
      if (op === "a" || op === "r") {
        const [, , index, id, value] = entry;
        const parent = containerAt(root, path, path.length);
        if (!Array.isArray(parent)) throw new Error("差分的数组路径不指向数组：" + JSON.stringify(path));
        if (op === "a") {
          if (reverse) {
            const at = indexOfId(parent, id);
            if (at >= 0) parent.splice(at, 1);
          } else parent.splice(index, 0, clone(value));
        } else if (reverse) parent.splice(index, 0, clone(value));
        else {
          const at = indexOfId(parent, id);
          if (at < 0) throw new Error("要删除的元素已经不在数组里：" + id);
          parent.splice(at, 1);
        }
        continue;
      }
      throw new Error("未知的差分操作：" + op);
    }
    return root;
  }

  function apply(prev, patch) {
    return applyInto(clone(prev), patch, false);
  }

  function revert(next, patch) {
    return applyInto(clone(next), patch, true);
  }

  /* ---- 栈 ----------------------------------------------------------
     对外语义与原实现一致：push(状态) / pop() → 状态 / length。
     区别只在内部：存差分，pop 后靠重建拿状态，不另存完整副本。 */
  function stack(depth, serialized) {
    const limit = Math.max(1, Number(depth) || 30);
    let nodes = [];
    let tailState;      /* 链尾完整状态缓存：push 算差分要用 */
    let tailBytes = 0;

    function rebuild(index) {
      if (!nodes.length) return undefined;
      const state = clone(nodes[0].full);
      for (let i = 1; i <= index; i++) applyInto(state, nodes[i].patch, false);
      return state;
    }

    function trim() {
      while (nodes.length > limit) {
        const dropped = nodes.shift();
        if (nodes.length) {
          /* 新链头必须带完整状态：用旧链头 + 被丢掉的差分重建 */
          const head = dropped.full !== undefined ? dropped.full : dropped.state;
          nodes[0] = { full: applyInto(clone(head), nodes[0].patch, false) };
        }
        tailBytes -= dropped.bytes || 0;
      }
    }

    function push(state) {
      if (state === undefined) return nodes.length;
      const copy = clone(state);
      if (!nodes.length) {
        nodes = [{ full: copy, bytes: 0 }];
        tailState = copy;
        return nodes.length;
      }
      const patch = diff(tailState, copy);
      /* 与上一条完全一致：不入栈。撤销两次等于撤销一次，行为不变，
         但省掉一整层——真实操作里"点了但没变"很常见。 */
      if (!patch.length) return nodes.length;
      const bytes = JSON.stringify(patch).length;
      nodes.push({ patch, bytes, state: copy });
      tailBytes += bytes;
      tailState = copy;
      trim();
      return nodes.length;
    }

    function pop() {
      if (!nodes.length) return undefined;
      const state = rebuild(nodes.length - 1);
      const dropped = nodes.pop();
      tailBytes -= dropped.bytes || 0;
      if (!nodes.length) { tailState = undefined; return state; }
      tailState = rebuild(nodes.length - 1);
      return state;
    }

    function clear() {
      nodes = [];
      tailState = undefined;
      tailBytes = 0;
    }

    function toJSON() {
      if (!nodes.length) return { limit, nodes: [] };
      return {
        limit,
        nodes: nodes.map((node, index) =>
          index === 0 ? { full: clone(node.full) } : { patch: node.patch })
      };
    }

    function load(data) {
      clear();
      if (!data) return 0;
      /* 旧格式（裸数组）：每条都是完整状态，逐条重建差分。 */
      if (Array.isArray(data)) {
        for (const state of data) push(state);
        return nodes.length;
      }
      const source = Array.isArray(data.nodes) ? data.nodes
        : Array.isArray(data.undo) ? data.undo : [];
      if (!source.length) return 0;
      const head = source[0];
      if (!head || head.full === undefined) return 0; /* 没有基准，整链不可信 */
      nodes = [{ full: clone(head.full), bytes: 0 }];
      tailState = clone(head.full);
      try {
        for (const node of source.slice(1)) {
          if (!node || !Array.isArray(node.patch)) continue;
          const patch = clone(node.patch);
          const bytes = JSON.stringify(patch).length;
          tailState = applyInto(clone(tailState), patch, false);
          nodes.push({ patch, bytes, state: tailState });
          tailBytes += bytes;
        }
      } catch {
        /* 有一条差分重放不上（版本不同、写坏了），整链就不可信：
           清空重来，让调用方从"没有历史"开始——半个撤销栈比没有更危险。 */
        clear();
        return 0;
      }
      trim();
      return nodes.length;
    }

    /* 体积对照：layers 层现在的差分总字节 vs 若按全量存的估算字节。 */
    function stats() {
      const fullOne = nodes.length ? JSON.stringify(nodes[0].full).length : 0;
      return {
        layers: nodes.length,
        deltaBytes: tailBytes,
        fullBytes: fullOne * nodes.length,
        headBytes: fullOne
      };
    }

    return {
      push, pop, clear, toJSON, load, stats,
      get length() { return nodes.length; }
    };
  }

  return Object.freeze({ stack, diff, apply, revert, equal, clone });
})();

/* 浏览器里作为全局；node 里可被单测直接 require（本层不依赖 DOM）。 */
if (typeof window !== "undefined") window.WorldHistory = WorldHistory;
if (typeof module !== "undefined" && module.exports) module.exports = WorldHistory;
