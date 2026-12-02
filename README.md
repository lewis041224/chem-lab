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
chem-lab.html      构建产物，即完整应用
src/               构建源码（Node.js）
  build.mjs        入口：读底版 HTML + 逐层打补丁，输出单文件
  view-coords.mjs  摆位坐标口径
  canvas-sheet.mjs 画布尺寸与平移
  bench-fit.js     容器缩放与避让
  patches/         各功能的补丁片段
  verify-*.mjs     验收脚本（用 Chrome DevTools 协议驱动）
docs/              设计与实现文档
```

## 自行构建

需要 Node.js 22 以上。

```bash
node src/build.mjs
```

构建产物写在项目根目录。源码里的路径通过环境变量 `CHEM_ROOT` 指定，默认取当前工作目录：

```bash
CHEM_ROOT=/path/to/project node src/build.mjs
```

`src/build.mjs` 需要一份底版 HTML 作为输入，以及 `src/assets-webp.json` 里的图片映射表。**原始摄影素材未包含在本仓库中**，因此缺少底版时构建会失败；仓库里的 `chem-lab.html` 已是可直接使用的成品。

## 说明

- 页面状态（摆放、存档）保存在浏览器本地存储，不上传任何服务器。
- 同一份 HTML 在不同设备上互不影响。
