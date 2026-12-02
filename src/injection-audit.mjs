/* 注入审计：不改动 build.mjs，只生成一份带序号计数的临时构建脚本。
   用法：
     node injection-audit.mjs record            # 记录全部注入点
     node injection-audit.mjs skip <seq[,seq]>  # 跳过指定序号，看是否还能构建
   环境：AUDIT_OUT 指定 JSON 输出路径。 */
import { readFileSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = new URL("./", import.meta.url);
const tag = (process.env.SKIP_INJECTS || "all").replace(/[^\d]/g, "_");
const temp = new URL("./.audit-build-" + tag + ".mjs", here);
const src = readFileSync(new URL("./build.mjs", here), "utf8");

const original = `function replaceOnce(source, anchor, replacement) {
  const start = source.indexOf(anchor);
  if (start === -1 || source.indexOf(anchor, start + anchor.length) !== -1) {
    throw new Error("预览基线缺少唯一锚点 " + anchor);
  }
  return source.slice(0, start) + replacement + source.slice(start + anchor.length);
}`;

if (!src.includes(original)) throw new Error("build.mjs 的 replaceOnce 已变，审计脚本需要同步");

const instrumented = `let __seq = 0;
const __audit = [];
const __skip = new Set((process.env.SKIP_INJECTS || "").split(",").filter(Boolean).map(Number));
let __brokeAt = 0;
function replaceOnce(source, anchor, replacement) {
  const seq = ++__seq;
  const start = source.indexOf(anchor);
  const dup = start === -1 ? false : source.indexOf(anchor, start + anchor.length) !== -1;
  const missing = start === -1 || dup;
  const skipped = __skip.has(seq);
  if (!missing && !skipped) {
    __audit.push({ seq, skipped: false, hit: true, anchor: anchor.slice(0, 90), len: anchor.length });
    return source.slice(0, start) + replacement + source.slice(start + anchor.length);
  }
  __audit.push({ seq, skipped, hit: !missing, dup, broke: skipped && missing, anchor: anchor.slice(0, 90), len: anchor.length });
  if (skipped) {
    if (missing && !__brokeAt) __brokeAt = seq;
    return source;
  }
  throw new Error("AUDIT_MISSING " + seq + " " + anchor.slice(0, 60));
}
process.on("exit", () => {
  if (process.env.AUDIT_OUT) writeFileSync(process.env.AUDIT_OUT, JSON.stringify({ total: __seq, brokeAt: __brokeAt, entries: __audit }, null, 1));
});`;

writeFileSync(temp, src.replace(original, instrumented).replace(
  'if (process.env.CHEM_PREVIEW_OUTPUT) writeFileSync(process.env.CHEM_PREVIEW_OUTPUT,html,"utf8");',
  'if (process.env.CHEM_PREVIEW_OUTPUT && process.env.CHEM_PREVIEW_OUTPUT !== "-") writeFileSync(process.env.CHEM_PREVIEW_OUTPUT,html,"utf8");'
), "utf8");

const [mode = "record", list = ""] = process.argv.slice(2);
const target = fileURLToPath(temp);
const workdir = fileURLToPath(here);
try {
  execFileSync(process.execPath, [target], {
    cwd: workdir,
    env: {
      ...process.env,
      SKIP_INJECTS: mode === "skip" ? list : "",
      AUDIT_OUT: process.env.AUDIT_OUT || "",
      CHEM_PREVIEW_OUTPUT: process.env.AUDIT_HTML || process.env.CHEM_PREVIEW_OUTPUT || "/tmp/audit-build.html"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  console.log("BUILD OK seq=" + (mode === "skip" ? list : "all"));
} catch (error) {
  const text = String((error.stderr || "") + "\n" + (error.stdout || ""));
  const missing = /AUDIT_MISSING (\d+)/.exec(text);
  const line = text.split("\n").map(s => s.trim()).find(s => /Error|error/.test(s)) || text.trim().slice(0, 200);
  console.log("BUILD FAIL " + (missing ? "brokeAt=" + missing[1] : "unknown") + " :: " + line.slice(0, 160));
} finally {
  if (existsSync(temp)) unlinkSync(temp);
}
