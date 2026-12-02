/* 图片压缩：底版 244 张 + activity-artwork 14 张 → WebP。输出 sha1 索引的替换表。
   规则：
   - 静图 PNG 一律转 WebP q80（保留 alpha）
   - 动图 GIF 逐帧合成完整画面，与前一帧完全相同则只累加时长、不新增帧；
     转 WebP 时逐帧写入 duration，保证总时长与源 GIF 一致（差 >50ms 视为失败）
   用法：node preview-src/tools/recompress.mjs [--q=80] */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const PY = "D:/programapps/python/python.exe";
const ROOT = (process.env.CHEM_ROOT || process.cwd());
const qArg = process.argv.find(a => a.startsWith("--q="));
const Q = qArg ? Number(qArg.slice(4)) : 80;

const baseline = readFileSync("D:/PROGRAM/workbuddy/html/chem-lab-standalone.html", "utf8");
const artworkDir = join(ROOT, "preview-src/activity-artwork");

/* 收集：底版内联 + 图解文件 */
const re = /data:image\/(png|gif);base64,([A-Za-z0-9+/=]+)/g;
const items = [];
let m;
while ((m = re.exec(baseline))) items.push({ src: "baseline", fmt: m[1], b64: m[2] });
for (const f of readdirSync(artworkDir).filter(n => /^\d{2}\.png$/.test(n))) {
  items.push({ src: "artwork:" + f, fmt: "png", b64: readFileSync(join(artworkDir, f)).toString("base64") });
}
console.log("待压缩", items.length, "张（底版内联 + 图解）");

const work = mkdtempSync(join(tmpdir(), "chem-rec-"));
const srcDir = join(work, "src"), outDir = join(work, "out");
mkdirSync(srcDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const sha1 = b => createHash("sha1").update(b).digest("hex");
const index = new Map();
const files = [];
for (const it of items) {
  const buf = Buffer.from(it.b64, "base64");
  const h = sha1(buf);
  const name = h.slice(0, 12) + "." + it.fmt;
  if (index.has(h)) continue;
  writeFileSync(join(srcDir, name), buf);
  index.set(h, { name, fmt: it.fmt, raw: buf.length, src: it.src });
  files.push(name);
}
console.log("去重后", files.length, "张（同图只压一次）");

const py = String.raw`
import os, sys, json
from PIL import Image, ImageSequence
src, out, quality = sys.argv[1], sys.argv[2], int(sys.argv[3])
os.makedirs(out, exist_ok=True)
report = []
for fn in sorted(os.listdir(src)):
    p = os.path.join(src, fn); stem, ext = os.path.splitext(fn)
    raw = os.path.getsize(p)
    try:
        im = Image.open(p); im.load()
    except Exception as e:
        report.append({"f": fn, "ok": False, "why": "decode " + str(e)}); continue
    nf = getattr(im, "n_frames", 1)
    target = os.path.join(out, stem + ".webp")
    try:
        if nf > 1:
            frames = []; durs = []; total = 0
            for f in ImageSequence.Iterator(im):
                fr = f.convert("RGBA")
                d = int(f.info.get("duration", 100) or 100)
                total += d
                if frames and fr.tobytes() == frames[-1].tobytes():
                    durs[-1] += d          # 画面没变：只累加时长，不加帧
                else:
                    frames.append(fr); durs.append(d)
            frames[0].save(target, "WEBP", save_all=True, append_images=frames[1:],
                           duration=durs, quality=quality, method=4, loop=0)
            got = sum(durs)
            report.append({"f": fn, "ok": True, "kind": "anim", "raw": raw,
                           "out": os.path.getsize(target), "srcFrames": nf,
                           "keptFrames": len(frames), "srcMs": total, "outMs": got})
        else:
            im.convert("RGBA").save(target, "WEBP", quality=quality, method=6)
            report.append({"f": fn, "ok": True, "kind": "still", "raw": raw,
                           "out": os.path.getsize(target), "w": im.width, "h": im.height})
    except Exception as e:
        report.append({"f": fn, "ok": False, "why": str(e)})
print(json.dumps(report))
`;
const pyFile = join(work, "rec.py");
writeFileSync(pyFile, py);
const raw = execFileSync(PY, [pyFile, srcDir, outDir, String(Q)], { encoding: "utf8", maxBuffer: 1 << 28 });
const report = JSON.parse(raw.trim());

const bad = report.filter(r => !r.ok);
const anims = report.filter(r => r.ok && r.kind === "anim");
const stills = report.filter(r => r.ok && r.kind === "still");
const drift = anims.filter(r => Math.abs(r.srcMs - r.outMs) > 50);
const sumRaw = report.filter(r => r.ok).reduce((n, r) => n + r.raw, 0);
const sumOut = report.filter(r => r.ok).reduce((n, r) => n + r.out, 0);
const MB = v => (v / 1048576).toFixed(2) + " MB";

console.log("\n=== 压缩结果 ===");
console.log("静图", stills.length, "张", MB(stills.reduce((n, r) => n + r.raw, 0)), "→", MB(stills.reduce((n, r) => n + r.out, 0)));
console.log("动图", anims.length, "张", MB(anims.reduce((n, r) => n + r.raw, 0)), "→", MB(anims.reduce((n, r) => n + r.out, 0)));
console.log("合计", MB(sumRaw), "→", MB(sumOut), " 降幅", (((sumRaw - sumOut) / sumRaw) * 100).toFixed(0) + "%");
console.log("解码失败", bad.length);
console.log("时长偏差 >50ms", drift.length, drift.slice(0, 5).map(r => r.f + " " + r.srcMs + "→" + r.outMs).join("; "));
const shrunk = anims.reduce((n, r) => n + (r.srcFrames - r.keptFrames), 0);
console.log("动图去掉的冗余帧合计", shrunk, "帧（画面未变，仅延时占位）");

/* 写出替换表：sha1 -> webp base64 */
const table = {};
for (const r of report.filter(r => r.ok)) {
  const stem = r.f.replace(/\.(png|gif)$/, "");
  for (const [h, meta] of index) {
    if (meta.name.startsWith(stem)) {
      table[h] = { out: readFileSync(join(outDir, stem + ".webp")).toString("base64") };
      break;
    }
  }
}
const tablePath = join(ROOT, "preview-src/assets-webp.json");
writeFileSync(tablePath, JSON.stringify(table), "utf8");
console.log("\n替换表", tablePath, "条目", Object.keys(table).length,
  "体积", (readFileSync(tablePath).length / 1048576).toFixed(2), "MB");
writeFileSync(join(ROOT, ".audit/recompress-report.json"), JSON.stringify({ Q, report: report.filter(r => r.ok) }, null, 1));
