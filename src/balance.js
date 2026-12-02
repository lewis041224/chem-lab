/* 化学方程式配平：按元素守恒解整数系数，不靠手写。
 *
 * 为什么需要它：推断层以前每类算子都在方程末尾写「（未配平）」——学生正在学配平，
 * 拿到的却是一条自己配不平的方程。手写系数也能改，但十来个算子、上百种物质组合，
 * 迟早漏一个；而且换一种物质就得重算一遍。
 *
 * 这里只做三件事：解析化学式 → 列元素守恒方程 → 解出最小正整数系数。
 * 有多个独立解时（例如 C + O₂ 可以配成 CO 与 CO₂ 的任意混合）返回 null，
 * 交给调用方保留「未配平」——歧义方程不该替学生选定一种。
 *
 * 依赖：无。放在最前面，推断层直接用它。
 */
(function () {
  "use strict";

  const SUBS = "₀₁₂₃₄₅₆₇₈₉";
  const plain = text => String(text || "").replace(/[₀-₉]/g, ch => String(SUBS.indexOf(ch)));
  const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));

  /* ---- 化学式 → 元素计数 ------------------------------------------------
     CaCO₃ / Al₂(SO₄)₃ / CuSO₄·5H₂O / CH₃COOH 都要认。
     结晶水按「整段合并」处理：配平时水的 H、O 照样参与守恒，不能丢。 */
  function countOf(formula) {
    const text = plain(formula).replace(/\s+/g, "");
    if (!text) return null;
    const total = {};
    for (const part of text.split("·")) {
      const lead = /^(\d+)/.exec(part);
      const times = lead ? Number(lead[1]) : 1;
      const body = part.slice(lead ? lead[0].length : 0);
      const one = parseBody(body);
      if (!one) return null;
      for (const [el, n] of Object.entries(one)) total[el] = (total[el] || 0) + n * times;
    }
    return total;

    function parseBody(seg) {
      let i = 0;
      const group = end => {
        const out = {};
        while (i < seg.length && seg[i] !== end) {
          if (seg[i] === "(" || seg[i] === "[") {
            const close = seg[i] === "(" ? ")" : "]";
            i++;
            const inner = group(close);
            if (inner === null) return null;
            i++;
            const n = readNumber();
            for (const [el, k] of Object.entries(inner)) out[el] = (out[el] || 0) + k * n;
          } else if (/[A-Z]/.test(seg[i])) {
            let el = seg[i++];
            while (i < seg.length && /[a-z]/.test(seg[i])) el += seg[i++];
            out[el] = (out[el] || 0) + readNumber();
          } else {
            /* 未知符号（电荷、状态标记）跳过，不在这里报错 */
            i++;
          }
        }
        return out;
      };
      const readNumber = () => {
        let raw = "";
        while (i < seg.length && /[0-9]/.test(seg[i])) raw += seg[i++];
        return raw ? Number(raw) : 1;
      };
      const result = group(null);
      return result && Object.keys(result).length ? result : null;
    }
  }

  /* ---- 有理数：只用整数对手，避免浮点在消元中把 1/3 变成 0.333… -------- */
  const frac = (n, d = 1) => {
    if (d < 0) { n = -n; d = -d; }
    const g = gcd(n, d) || 1;
    return [n / g, d / g];
  };
  const add = (a, b) => frac(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
  const mul = (a, b) => frac(a[0] * b[0], a[1] * b[1]);
  const div = (a, b) => frac(a[0] * b[1], a[1] * b[0]);
  const neg = a => [-a[0], a[1]];
  const isZero = a => a[0] === 0;

  /* ---- 求解 A·x = 0 的最小正整数解 -------------------------------------
     高斯-约当消元到行最简形；自由变量多于一个说明方程有多个独立解，
     返回 null（例如 C + O₂ → CO + CO₂，配平比例不唯一）。 */
  function nullVector(rows, cols) {
    const M = rows.map(row => row.map(cell => frac(cell)));
    const pivotOf = [];
    let r = 0;
    for (let c = 0; c < cols && r < M.length; c++) {
      let p = r;
      while (p < M.length && isZero(M[p][c])) p++;
      if (p === M.length) continue;
      [M[r], M[p]] = [M[p], M[r]];
      const inv = frac(M[r][c][1], M[r][c][0]);
      M[r] = M[r].map(cell => mul(cell, inv));
      for (let k = 0; k < M.length; k++) {
        if (k === r || isZero(M[k][c])) continue;
        const factor = M[k][c];
        M[k] = M[k].map((cell, j) => add(cell, neg(mul(factor, M[r][j]))));
      }
      pivotOf[r] = c;
      r++;
    }
    const isPivot = new Array(cols).fill(false);
    pivotOf.forEach(c => { isPivot[c] = true; });
    const free = [];
    for (let c = 0; c < cols; c++) if (!isPivot[c]) free.push(c);
    if (free.length !== 1) return null;
    const x = new Array(cols).fill(frac(0));
    x[free[0]] = frac(1);
    for (let k = 0; k < pivotOf.length; k++) {
      const c = pivotOf[k];
      x[c] = neg(M[k][free[0]]);
    }
    /* 有理数 → 整数：乘分母最小公倍数，再除以最大公约数 */
    let lcm = 1;
    for (const v of x) lcm = Math.abs(lcm * v[1]) / (gcd(lcm, v[1]) || 1);
    let nums = x.map(v => (v[0] * lcm) / v[1]);
    const g = nums.reduce((acc, n) => gcd(acc, n), 0) || 1;
    nums = nums.map(n => n / g);
    if (nums.some(n => n <= 0)) return null;
    return nums;
  }

  /* ---- 文字方程：适合直接写进结果卡 -----------------------------------
     "CaCO₃ + HCl" / "CaCl₂ + H₂O + CO₂↑" → "CaCO₃ + 2HCl → CaCl₂ + H₂O + CO₂↑"
     认不出的式、或配平有多解，返回 null，让调用方保留原文。 */
  const STATE_MARK = /([↑↓])$/;

  function splitSide(text) {
    return String(text || "").split(/\s*\+\s*/).map(part => part.trim()).filter(Boolean)
      .map(part => {
        const mark = STATE_MARK.exec(part);
        const body = mark ? part.slice(0, -1) : part;
        /* 调用方可能已经写了系数（旧代码里手写的 2AgNO₃），解析时剥掉 */
        const lead = /^(\d+)(?=[A-Z(])/.exec(body);
        return {
          body: lead ? body.slice(lead[0].length) : body,
          mark: mark ? mark[1] : "",
          times: lead ? Number(lead[1]) : null
        };
      });
  }

  function equation(leftText, rightText) {
    const left = splitSide(leftText);
    const right = splitSide(rightText);
    if (!left.length || !right.length) return null;
    const species = [...left, ...right];
    const counts = species.map(s => countOf(s.body));
    if (counts.some(c => !c)) return null;
    const elements = [...new Set(counts.flatMap(c => Object.keys(c)))];
    const rows = elements.map(el => species.map((s, i) => {
      const n = counts[i][el] || 0;
      return i < left.length ? n : -n;
    }));
    const coeffs = nullVector(rows, species.length);
    if (!coeffs) return null;
    const show = (s, n) => (n === 1 ? "" : String(n)) + s.body + s.mark;
    const leftText2 = left.map((s, i) => show(s, coeffs[i])).join(" + ");
    const rightText2 = right.map((s, i) => show(s, coeffs[left.length + i])).join(" + ");
    return leftText2 + " → " + rightText2;
  }

  /* 给推断层用：配不平就照原样写，并把「未配平」说清楚（不静默） */
  function soft(leftText, rightText) {
    return equation(leftText, rightText) || (leftText + " → " + rightText + "（未配平）");
  }

  window.ChemBalance = { countOf, equation, soft };
})();
