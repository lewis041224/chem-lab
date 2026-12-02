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

**改源码不需要在本地构建。** 仓库配了 `.github/workflows/build.yml`：只要 `preview-src/`、
`phenomena-db/`、`baseline/` 里有变动，Actions 会在云端跑 `build.mjs`，把新的
`chem-lab.html` 提交回去，Pages 随即更新。整个流程在网页上完成，不用装 Node。

想在本地构建（或改 CI 配置）时，见下。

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

## 接上大模型（让 AI 参与推演）

页面本身是纯静态的，`/infer` 这个后端由 `preview-src/serve-llm.mjs` 提供，只用 Node 内置模块，无第三方依赖。

```bash
# 本机：页面与端点在同一个端口，没有跨域
LLM_API_KEY=sk-你的key \
LLM_UPSTREAM=https://api.deepseek.com \
LLM_MODEL=deepseek-chat \
node preview-src/serve-llm.mjs --static
```

打开 `http://127.0.0.1:8799`，在页面里 **更多 → 大模型设置** 启用「在线推演」，代理地址填 `http://127.0.0.1:8799`。

- 不给 `LLM_UPSTREAM` 时是纯本地知识端点：只答已收录的组合，其余回「没有可靠依据，不做猜测」。这不是故障。
- key 只从环境变量读（`LLM_API_KEY` / `OPENAI_API_KEY` / `DEEPSEEK_API_KEY` 任一），**不要写进命令行参数**——命令会留在 shell 历史与进程列表里。
- 上游是任何 OpenAI 兼容接口（DeepSeek / 通义 / Kimi / OpenAI），末尾的 `/chat/completions` 会自动补。

## 部署到公网

本地 `127.0.0.1` 只能在本机打开；要让别人（或别的 AI 平台）直接访问，需要一个常驻的 Node 服务。仓库带 `render.yaml`，一键部署：

```
https://render.com/deploy?repo=https://github.com/lewis041224/chem-lab
```

授权 GitHub 后填入自己的 `LLM_API_KEY`，得到 `https://<名字>.onrender.com`，页面和 `/infer` 同域，代理地址填这个域名即可。

服务读取 `PORT` 与 `HOST` 两个环境变量（本地默认 `127.0.0.1:8799`，云上由平台注入）。启动命令就一句 `node preview-src/serve-llm.mjs --static --host=0.0.0.0`，没有依赖要装。

免费实例闲置会休眠，首次访问需等 30–60 秒；实验库存成容器内的 `.data/experiments.json`，重新部署会清空——要长期保存请换成数据库。

## 说明

- 页面状态（摆放位置、存档）保存在浏览器本地存储，不上传任何服务器。
- 同一份 HTML 在不同设备上互不影响。
- 「保存到我的实验」会把当前台面快照（器材位置、朝向、加热状态）一并存进记录的 `provenance.bench`；在「我的实验」里点载入，器材会回到保存时的位置，而不是默认槽位。
