# 化学实验台

一个可交互的化学实验台页面：在台面上摆放试管、烧杯、酒精灯等器材，加入试剂观察现象，拖动空白处可以平移整张台面。整个应用是**单个 HTML 文件**，不依赖网络、不需要安装，离线可用。

## 直接使用

**手机或电脑直接用浏览器打开：<https://lewis041224.github.io/chem-lab/>**

这是 GitHub Pages 托管的在线版本，不需要下载、不用登录、不分安卓还是 iPhone。

也可以下载单文件离线使用：`chem-lab.html` 就是完整应用（约 3 MB，图片与脚本都已内联）。

- 电脑：双击用浏览器打开。
- 手机：下载后**用浏览器打开**。注意不要用微信内置阅读器打开——它不执行页面脚本，只会显示一片空白。若系统提示无权访问，把文件先移到「下载」目录再打开。
- 下载直链：<https://raw.githubusercontent.com/lewis041224/chem-lab/main/chem-lab.html>

## 目录结构

```
chem-lab.html                 构建产物，即完整应用（图片与脚本已内联）
index.html                    Pages 入口，跳到 chem-lab.html
baseline/
  chem-lab-standalone.html    构建底版：页面骨架 + 内联底图（9.2 MB）
phenomena-db/                 现象规则库，构建时打成脚本内联进产物
preview-src/                  构建源码
  build.mjs                   入口：读底版 + 逐层打补丁
  patches/                    各功能的补丁片段（场景、台面、界面）
  visual-artwork/             现象示意图（含 raw/ 原始摄影）
  activity-artwork/           活动配图
  assets-webp.json            sha1 → WebP 替换表
  verify-*.mjs                验收脚本（用 Chrome DevTools 协议驱动）
docs/                         设计与实现文档
```

## 素材清单与用途

| 素材 | 体积 | 用途 | 构建必需 |
|---|---|---|---|
| `baseline/chem-lab-standalone.html` | 9.2 MB | 构建底版。页面骨架、DOM 结构、底版脚本与内联底图都在这里；`build.mjs` 在它上面逐层打补丁 | 是 |
| `preview-src/assets-webp.json` | 1.8 MB | 图片替换表，key 是原图的 sha1，value 是 WebP 的 base64。构建时把 8.96 MB 的图压到 1.91 MB，**缺它产物会大 7 MB** | 是 |
| `preview-src/activity-artwork/` | 184 KB | 活动与实验单的配图，构建时按文件名打进 `guideImages` | 是 |
| `phenomena-db/` | 309 KB | 现象规则库（反应现象、气体制备、物质语义）。构建时序列化成 `worldDatabaseScript()` 内联 | 是 |
| `preview-src/visual-artwork/` | 11 MB | 现象示意图（CuO+HCl、Fe+HCl、CuSO₄+NaOH 等 6 张）。供在线推演服务 `serve-llm.mjs` 读取，把图转 base64 塞进结果卡的 `visual.image` | 否 |
| `preview-src/visual-artwork/raw/` | 9.7 MB | 上面那批示意图的原始摄影（9 张 PNG），保留下来是为了以后重出图不必重新拍摄或生成 | 否 |

`visual-artwork` 与 `raw/` 不参与静态构建，只在「启用在线推演」时才用得到；如果只是要跑这份单文件应用，可以不下。

## 自行构建

需要 Node.js 22 以上，无第三方依赖。

```bash
node preview-src/build.mjs
```

产物写回仓库根目录的 `chem-lab.html`（同时会生成 `chem-lab-learning-preview.html`、`chemistry-learning-ui.html`、`chem-lab-mobile.html` 三份同哈希副本，**只有第一个是交付件**）。

底版默认取仓库内的 `baseline/chem-lab-standalone.html`；要换底版就传位置参数：

```bash
node preview-src/build.mjs /path/to/other-baseline.html
```

构建成功后会打印 `Baseline sha256` / `Preview sha256` / `HTML bytes`。要确认自己构建的产物与仓库里的成品一致，比对文件哈希即可：

```bash
node -e "const c=require('crypto'),f=require('fs');console.log(c.createHash('sha256').update(f.readFileSync('chem-lab.html')).digest('hex'))"
```

## 说明

- 页面状态（摆放位置、存档）保存在浏览器本地存储，不上传任何服务器。
- 同一份 HTML 在不同设备上互不影响。
- 「保存到我的实验」会把当前台面快照（器材位置、朝向、加热状态）一并存进记录的 `provenance.bench`；在「我的实验」里点载入，器材会回到保存时的位置，而不是默认槽位。
