# 花木二维码 · Blossom QR Code（Web 移植版）

把二维码的暗色模块"种"成一棵体素花木：树冠 = 花瓣、中心 = 树干、外围 = 草地；
亮模块保持平坦土路。点击画面在 **3D 等轴测** 与 **平面俯视（扫码）** 间平滑切换。
移植自 [enzomanuelmangano/demos · cherry-blossom-qrcode](https://github.com/enzomanuelmangano/demos/tree/main/src/animations/cherry-blossom-qrcode)
（原项目为 React Native + WebGPU；本移植移除了苦力怕爆破彩蛋，新增四套花木主题、像素风 UI 与空岛底座、
中国传统色深背景、花瓣飘落氛围与分享链接）。

- 介绍文章（灵感 / 适配 / 功能 / 原理）：**[ARTICLE.md](ARTICLE.md)**
- 部署托管指南：**[DEPLOY.md](DEPLOY.md)**

## 运行

双击 `index.html` 即可（经典脚本 + 内嵌 QR 编码器，无任何网络依赖）。

- 需要 **Chrome / Edge 113+**（或开启 WebGPU 的 Safari 18+ / Firefox）
- 也可以通过任意静态服务器访问：`npx serve .`
- **线上托管必须 HTTPS**（WebGPU 仅在安全上下文可用），见 DEPLOY.md

## 功能

- **四套花色主题**（色相互异：粉/白绿/蓝紫/金），底部面板即时切换，页面底色随主题过渡
- **颜色自定义**：页面 / 地面 / 树干 / 花叶 四路 hex 输入，实时生效
- **空岛底座**：类 Minecraft 悬浮岛体素（草皮下泥土与岩石逐层收窄）
- **像素风**：Fusion Pixel 开源像素字体（OFL）、硬边像素粒子、DPR 锁 1 + pixelated 渲染
- **点击画面**：3D 视角 ⇄ 平面扫码视图（压平后花瓣氛围淡出，只留纯净明暗对比）
- **实时内容**：输入框即改即重建（上限 41×41 网格，超长给出提示）
- **分享链接**：内容实时同步到 `?text=` 参数，"复制分享链接"一键带走

## 文件结构

```
index.html            页面骨架（全屏画布 + 底部浮窗面板）
css/style.css         像素风样式（页面底色/前景色随主题联动过渡）
assets/fonts/         Fusion Pixel 像素字体（OFL，© TakWolf & 缝合像素）
js/vendor/qrcode.js   qrcode-generator 1.4.4（MIT, © Kazuhiko Arase）
js/themes.js          4 套花色主题色卡 + packTheme 打包
js/scene.js           QR 布尔矩阵 + 体素生成（地面/树干/花冠穹顶/空岛底座）
js/shaders.js         WGSL：天空 / 地面软阴影 / 方块 / 像素花瓣飘落
js/renderer.js        WebGPU 管线、缓冲、自适应构图帧循环
js/main.js            UI 装配（预设 / 颜色自定义 / 输入 / 分享 / 降级提示）
tests/                冒烟测试 + 无头渲染验证 + QR 解码验证
```

## 主题色卡

| # | 主题 | 花冠主色 | 背景（极浅静区档） |
|---|------|---------|-------------------|
| 0 | 樱花 | `#B34061` 玫粉 | 浅藕 `#F6E3E9` |
| 1 | 梨花 | `#758663` 白瓣青萼 | 浅蟹壳青 `#E3EDE6` |
| 2 | 蓝花楹 | `#8F7FD0` 蓝紫 | 浅月白 `#E6F2F5` |
| 3 | 秋日银杏 | `#9C741A` 藏红花金 | 浅枯黄 `#F3E4C2` |

四套主题色相互异（粉 / 白绿 / 蓝紫 / 金）。背景选自《中国传统色彩》图典数据集
（[zerosoul/chinese-colors](https://github.com/zerosoul/chinese-colors)）的浅雅色档，
UI 文字随主题切换为对应的深色墨系。
所有 hex 经 `/255` 归一后进入原项目的 **ACES filmic ×1.05 + gamma 2.2** 输出管线
（原项目源码常量即同一取值空间，如樱花玫粉 `0.70,0.25,0.38 ≈ #B34061`）。

### 可扫性设计（经自动化验证）

- 土路（QR 亮模块）顶面保持 ≥ ~0.93 输出亮度
- 花木（QR 暗模块）顶面按主题压暗；白花系用"阴影下的花瓣色"档位保色相、保对比
- 花瓣顶面亮度抖动 ±3.5%——过大的抖动会把最浅花瓣推过二值化阈值
- 体素映射对 z 轴做了镜像，保证平面视图方向与 QR 矩阵一致（否则是镜像图，解码器不认）
- 验证方式：无头 Edge + CDP 截图 → 逐模块与矩阵比对（0/625 错误）→ 区域 Otsu 二值化 →
  jsQR 解码，**四套主题全部还原出 `https://frostpolaris.cn`**

## 测试

```bash
node tests/smoke.cjs            # 无头冒烟：QR/体素/色卡/WGSL 静态检查
node tests/cdp-check.cjs <msedge.exe> [port] [query]   # 真实 WebGPU 渲染 + 截图
node tests/decode-screenshot.cjs tests/screenshot-theme_*.png  # 解码验证
node tests/diag-sample.cjs <png>   # 逐模块保真度诊断
```

## 项目计划（后续主题）

为保持色相互异，当前仅保留四套。以下备选已纳入计划，按同一 schema 加入
`js/themes.js` 即可生效（加入前跑一遍 `tests/` 验证可扫性）：

- [ ] 桃花 / 杏花 / 海棠 / 玉兰 —— 本轮精简移除，色系与现有主题相近；
      需要时可直接从 git 历史找回配色数据
- [ ] 李花 —— 白瓣微绿萼，紫红叶芽点缀树冠边缘
- [ ] 紫荆 —— 满枝紫红小花（可考虑更碎的花冠噪声）
- [ ] 黄花风铃木 —— 金黄喇叭花 + 先花后叶的深褐枝干
- [ ] 丁香 —— 淡紫圆锥花序，灰绿叶片草地
- [ ] 梅花 —— 疏影横斜：降低花冠密度参数、加深枝干占比（需要小幅调整生成器）

## 与原项目的差异

| 项 | 原项目 | 本移植 |
|----|--------|--------|
| 运行时 | React Native + react-native-webgpu | 纯浏览器 WebGPU |
| 苦力怕/爆破/触觉 | 有（长按触发完整时间线） | 移除 |
| 调色板 | WGSL 硬编码常量 | Palette uniform（34×vec4），切主题零重编译 |
| 底座 | 单层平板 | 类 Minecraft 空岛体素（草皮/泥土/岩石逐层收窄） |
| 背景 | 浅灰 `#f7f7f7` | 中国传统色浅雅档（兼作扫码静区），随主题联动 |
| UI | RN 组件 | 像素字体 + 硬边框 Minecraft 风；全屏画布 + 底部浮窗 |
| 花瓣氛围 | 无 | 160 实例像素方块粒子，纯 GPU，扫码时淡出 |
| 分享 | 无 | `?text=` 参数 + 一键复制链接 |
| QR 上限 | 建议 ≤41×41 | 强制 ≤41×41（v6），超出给出提示 |

## 许可

- 本移植代码遵循原仓库许可；QR 编码器为 MIT（见 `js/vendor/qrcode.js` 文件头）
