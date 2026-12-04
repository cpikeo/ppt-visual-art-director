> 何时读：写 `deck.html`（创作面）时。运行时在 `web/`：`deck.js`（演示）· `chart.js`（图表）· `extract.js`（导出期 DOM 读取）· `deck.css`。起点：`web/template.html`。

# HTML 创作面（唯一创作源）

**画幅契约（全项目唯一）：16:9 · 1280×720 px。** `.slide` 内元素用 `position:absolute` + px 坐标。`deck-meta.page` 可省略；写了就必须恰好是 `{"width_px":1280,"height_px":720}`，否则运行时与导出器都**拒绝**（导出退出码 2），不拉伸、不裁切、不留白。窗口尺寸只改变舞台缩放，不改变 `.slide` 内部画布。

## 一、三种模式（同一份 HTML）
| 模式 | URL | 用途 | 动态能力 |
| --- | --- | --- | --- |
| Design Mode | `?design` | 完整视觉创作：整稿纵向铺开，`G` 切换网格与 96 px 安全边距参考线 | 全部（GSAP、Three.js、Canvas、视频、CSS），随滚动进入视口触发 |
| Presentation Mode | 默认 | 完整动态演示：转场、build 步骤、演讲者面板（`P`）、总览（`O`）、全屏（`F`） | 全部，不受导出技术限制 |
| Export Mode | `?export` | 确定性静态终态（仅导出器使用） | 动效被定格，见下 |

高级 CSS、GSAP、Three.js/WebGL、Canvas、视频、摄影、动态图表都**可以自由使用**；导出能力不约束创作。库与素材必须放在 deck 目录内（导出期不联网，外部请求被拦截并 BLOCK）。

## 二、结构
```html
<script type="application/json" id="deck-meta">{"title","audience","goal","core_claim","palette":[],"brief":{"system":{"color_system":{"data":{"series_map":{},"category_map":{}}}}},"space_fusion":{…}}</script>
<main class="deck"><section class="slide" data-role data-transition data-motion>…<aside class="notes">备注</aside></section></main>
```
`chart.js` 须加载（图表）。`data-step="n"` 构建步；`data-m` 入场动效（`motion.md`）。

## 三、导出确定性协议（Export Mode）
每页：`Deck.show(i)`（终态）→ 等字体与图片解码 → `window.DKExport.settle(i, slideEl)`（作者钩子，可返回 Promise）→ GSAP 有限时间轴 `progress(1)` → CSS/WAAPI 有限动画 `finish()` → 视频 seek 到 `data-export-t`（缺省 0）→ 两帧 rAF → 连续两次截图哈希比较。
- `Math.random` 在 Export Mode 固定种子；`window.__DK_EXPORT === true` 可让生成式画面走确定分支。
- **canvas / video / iframe** 必须声明 `data-freeze="策略名"`（如 `canvas:seeded-static`、`webgl:settle-hook`）。未声明 → 报告 UNVERIFIED（终态无法证明与指定状态一致）。
- 无限循环动画定格在 t=0 → UNVERIFIED（报告写明代表 t=0）。
- 两次截图哈希不同 → UNVERIFIED。
- 作者声明 `data-export="skip"` 的元素不导出；`data-export="raster"` 强制该元素以局部图像进入可编辑 PPTX。

## 四、可编辑 PPTX 的映射（`extract.js`）
| HTML | PPTX |
| --- | --- |
| 文本（含行内样式、`<br>`、列表项、旋转叶子元素） | 原生文本框；字号 px×0.75 = pt；精确行距；中文字体按栈映射（见 `ops.md`） |
| 纯色背景 / 边框 / 圆角 / 圆形 | 原生形状（`rect` `roundRect` `ellipse`），透明度写入 alpha |
| 单个 `linear-gradient` | 原生渐变填充 |
| `<img>`（`object-fit` / `object-position` / 圆角 / 祖先裁剪） | 原生图片 + `srcRect` + 圆角几何 |
| `<table>` | 原生表格（含合并单元格、单元格填充与边框） |
| `[data-chart]`（bar line area pie donut；table 走 `<table>`） | 原生图表；颜色/图例/标签/轴范围取自 `chart.js` 的解析结果 |
| **局部图像（披露）**：`canvas` `video` `iframe` 内联 `svg`、SVG 图片、`background-image`、径向/多层渐变、`::before/::after`、`box-shadow`（仅阴影环）、`filter` / `mix-blend-mode` / `clip-path` / `mask`、复杂 `transform`、渐变文字 | 隔离截图的透明 PNG（own / deep / shadow），名称 `dk-raster:<原因>`，写入报告 `disclosures` |
| **不导出（披露）**：`text-shadow`、`backdrop-filter`、inset 阴影、动画与转场 | 保留可见部分，报告 `W-FX` |

整页单图冒充可编辑页 = `E-FAKE-EDITABLE`（BLOCK）。栈序按 z-index/定位近似，复杂叠放请用截图复看。

## 五、图表（`chart.js`，唯一颜色实现）
`data-chart='{"kind":"bar|line|area|pie|donut|table","unit","legend","data_labels","value_axis":{"min","max"},"palette","color_map","data":{"categories","category_ids","series":[{"id","name","values","unit"}]}}'`。取色优先级：`color_map` ＞ `color_system.data`（按 id，缺 id = `E-CHART`）＞ palette 位置色。系列色与底面对比 < 1.5:1 → `E-CHART`。scatter 等不支持的图表请作者绘制为 SVG（导出为披露的局部图像）。内部画布 640×360（16:9）；**容器不是 16:9 时图表按 contain 等比缩小居中**（V33 案例实测：700×150 的容器只得到约 270×150 的图），请直接把容器设为 16:9。
