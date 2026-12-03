> 何时读：写 `deck.html`、做导出；与此无关时跳过。

# deck.html 契约（唯一创作方言）

流程：内容 → 叙事 → 四张卡（`SKILL.md` 二）→ 逐页构图 → 动效（`motion.md`）→ 写 `deck.html` → `audit` → **看截图修正** → `release`。`audit` 通过只证明工程项，不证明好看。命令见 `SKILL.md` 三。

## 一、结构
```html
<link rel="stylesheet" href="web/deck.css">
<script type="application/json" id="deck-meta">{"deck_id","title","audience","goal","core_claim",
  "brief":{"insight":{"believed","evidence","gap"},"concept","constrains":{"image","color","composition","rhythm"},
           "veto":["≥2 条"],"system":{"type_scale","ink","grid","image_world"},"motif":[]},
  "fonts":{"heading","body","number"},"palette"}</script>
<main class="deck"><section class="slide" data-role data-focus data-rationale>…<aside class="notes">备注</aside></section></main>
<script src="web/chart.js"></script><script src="web/deck.js"></script>
```
`.slide` 内元素用 `position:absolute` + px 坐标，坐标系 = `deck-meta.page`（缺省 1280×720；4:3 写 `"page":{"width_px":960,"height_px":720}`；越界或非整数 → 导出前就报错）；安全边建议 ≥ 64 px [注，无机器核验]；每页一个 `h1/h2`；`aside.notes` 进演讲者面板与 PPTX 备注。风格写在 deck 自带 `<style>`，运行时（`web/`）不要改；选择器以 `.slide` 为根，**不要依赖 `.deck`**（运行时把页移入 `.dk-stage`，写在 `.deck` 上的字体会丢，回落 system-ui 并产生 `W-FONT-GENERIC`）。素材放 `assets/`，只读 deck 目录内文件。

## 二、字段表（每个字段都有消费者）
| 字段（写在 `.slide` 或元素上） | 消费者 |
| --- | --- |
| `data-role`（`open｜build｜turn｜breathe｜hold｜close`）`data-focus` `data-rationale`（必填） | 导出进 plan；缺失或非法 → `W-DESIGN` + 该页记 draft → production `E-PENDING`，不再静默当 `build` |
| `data-claim` `data-weight`（整数 1–5，5 = 全稿最重）`data-concept` | plan 页字段；视觉证据报告的 Story Spine 记录（`V-SPINE-FIELDS` `V-SPINE-SHAPE` 只陈述缺失与分布，不判断节奏好坏）；非法 weight 记 `W-DESIGN` 并丢弃 |
| `data-focus-el` `data-temperament` `data-negative` `data-hero-ratio` `data-reading-path` `data-exception` `data-motif` | `designComposition` → 视觉证据报告（只作为“声明”与测量并列，供复核；不再触发按气质分档的阈值判定；写错值记 `W-DESIGN` 并丢弃） |
| `data-transition` `data-transition-why` | `deck.js` 转场；`audit` note |
| `data-m` `data-at` `data-dur` `data-stagger` `data-start` `data-step` `data-dir` `data-drift` `data-ease`（`out｜io｜soft｜lin`）`data-origin`（grow 的变换原点） | `deck.js`；`audit` 实测。**时间字段单位是秒**（`data-at="0.9"` 才是 0.9 s；写 900 会被当成 900 秒） |
| `data-x-type`（`title｜body｜text｜number｜caption｜footer`） | 文字语义角色：缺省 H1/H2 = `title`、其余 `text`；非法值记 `W-DESIGN` 并按缺省处理。角色决定字号下限（`craft.md` 二、`limits.json` `type`） |
| `deck-meta.page` | `deck.js`（舞台 / @page / 总览缩放）、`web_export.py`（视口、截图、PDF）、plan.page、`compiler.py`（页面 EMU）、`verify.py`；`audit` 实测 `.slide` 尺寸 = 解析结果，不符 BLOCK |
| `object-fit`（`cover｜contain｜fill`）`data-fit="stretch"` | 图片 Fit/Fill/Stretch：cover → **fill**（保持比例覆盖，按 `object-position` 裁切）｜contain → **fit**（完整显示，按 `object-position` 对齐，不裁切）｜fill → **stretch**（非等比拉伸，**默认禁止**：须同时写 `data-fit="stretch"`，否则 `E-STRETCH` BLOCK）。比例一致时三者等价。`fit`/`stretch` 与 `data-crop-zoom` 互斥（`E-FIT`）。唯一解释 `geometry.crop_geometry` + `geometry.media_box` |
| `data-asset` `data-rights` `data-duty` `data-x-role` `data-crop-zoom` `data-duotone` | plan 素材登记与 `srcRect`/duotone；`E-ASSET` 等。`generation.brief` 的资产描述契约见 `imagery.md` 二 |
| `data-chart='{"kind","data",…}'` | `chart.js` 画 HTML 视图；导出为原生图表/表格 |
| `data-x="raster｜skip"` | 元素级栅格（披露 `W-RASTER`）｜仅 HTML 保留 |
| `data-bleed` `data-alt` | 出血声明；图片替代文字 |

`audit` 的文本溢出为 BLOCK，且不看 `overflow` 取值：绝对定位文本框内容超出自身框或舞台（含默认 `overflow:visible`）即报。装不下先删字、扩框、拆页，不缩字号。
`production`（release 默认）：`data-focus`/`data-rationale` 缺失，或 deck-meta 仍是「未声明」→ `E-PENDING` BLOCKED。“形”问题（过短、复制、缺卡片字段）只给 note；质量由 [人] 签收。`--draft` 才退回草稿口径。
**图表**：宿主宽高比取 16:9（内部画布 640×360，其余比例按 meet 居中留边，图左缘就不再对齐版面轴）。`kind` ∈ bar｜line｜area｜pie｜donut｜scatter｜table；HTML 视图由 `chart.js` 与导出共用同一份 JSON 与 `limits.json` 契约（缺省色序、标签、图例、轴起点）。stacked、combo、横向折线不画：`data-chart-error` → `audit` BLOCK。字段名见 `plan.schema.json` 的 `chart`（内部中间契约，不是创作面）。

## 三、运行时
键盘 ←→/空格/Home/End/数字⏎，O 总览，P 演讲者面板，F 全屏，B 黑屏；触摸滑动；`#页码` 刷新恢复；`Deck.show(i)` 终态（QA 与导出用）。

## 四、元素级导出（唯一口径）
| HTML | PPTX | PDF 位图 | 说明 |
| --- | --- | --- | --- |
| 文字（`<b><em><span>` 逐 run 样式、对齐） | 原生文本框 | 同一批 PNG | `<br>` = 段落；框宽放大 2%（单行 8%）防换行差异 |
| 背景/边框/圆角/椭圆；线性渐变（2 色或多色） | 原生形状；渐变 `gsLst` | 同上 | 4 边同色 → 描边 |
| `box-shadow` | 原生 `outerShdw`（单层外阴影） | 同上 | 内阴影、多层叠加仍丢弃并记 `W-SHADOW` |
| `<img>` cover / contain / 声明的 stretch；CSS 背景图（仅 cover） | 原生图片（fill=`srcRect` 裁切、fit=内接绘制框、stretch=铺满框；`data-crop-zoom` 仅 fill） | 同上 | png/jpg/webp 原生；svg/gif/圆角图/越界图/`object-fit:none｜scale-down` 栅格并记 `W-RASTER` |
| `data-chart` | 原生图表/表格 | 同上 | |
| `<svg><canvas>` `filter` `backdrop-filter` `mix-blend-mode` `clip-path` `mask`、斜切/3D 变换、`data-x=raster` | **仅该元素**栅格（2× PNG，透明底）+ `W-RASTER` | 同上 | 不可编辑，报告逐项列出 |
| `text-shadow` `text-decoration` | 丢弃 + `W-SHADOW` `W-DECOR` | 保留 | 无原生等价 |
| 动画、转场、交互 | 终态 | 终态 | |

绝不整页截图当 PPTX（`verify` 检查无 ≥ 90% 页面的图片）。页码：HTML 页码类信息自己画；可编辑 PPTX 仍默认隐藏页码（页码占位符映射**尚未实现**）。

## 五、能力边界（原样告知用户）
- PPTX 与 HTML 的换行、字重、行高可能有像素级差异；渲染还原核验口径见 `ops.md` 一、五。
- PDF 位图：与展示版 PPTX 同一批无损 PNG，文字不可选；与独立再渲染的基准逐像素比对（只对同一渲染环境成立）。PDF 矢量（`--vector-pdf`）：Chromium 打印，有文字层与大纲，与位图基线做 SSIM 对拍，不合格则丢弃并回退位图 PDF。
- 不支持：动画/转场导出、字体嵌入（本地化流程见 `ops.md` 四）、SVG 原生矢量导入。
- 图表：HTML 创作面只画 bar｜line｜area｜pie｜donut｜scatter｜table；plan 层的堆叠、百分比堆叠、组合（`plan.schema.json`）不是创作面，HTML 写了会 `data-chart-error`。无：双数值轴、瀑布、桑基、甘特、气泡、雷达、趋势线。
- 页面几何：无 JavaScript 回退时舞台沿用 CSS 默认 1280 px 宽（4:3 / 自定义页面的内容仍可读，但背景铺到默认宽度）；图表宿主固定 16:9 meet 居中（任何页面比例下图形不变形，只是留边）。
- `data-crop-zoom` 的 `srcRect`：LibreOffice 7.4.7 还原失败（实测 SSIM 0.434），PowerPoint 未验证；要稳定外观请预裁素材（`imagery.md` 五）。
- 未验证：PowerPoint 实机、Safari、Firefox（一律 `UNVERIFIED`）。

## 六、v29 字段（均有消费者）
| 字段 | 消费者 |
| --- | --- |
| `deck-meta.brief.system.color_system` | `color.color_system_problems`（`E-C-*` / `W-C-*`）、`chart.js` 与 `color.resolve_chart_colors`（图表取色）；结构见 `plan.schema.json` `colorSystem` |
| `data.series[].id` / `data.category_ids`（图表 JSON 内） | 图表颜色按 id 取（`series_map` / `category_map`）；声明了 data 映射却缺 id → `E-CHART-COLOR` / `data-chart-error` BLOCK |
| `.slide[data-motion]`（`stillness｜hybrid｜motion`） | `deck.js`（stillness 不创建动画）、`audit`（枚举与矛盾检查） |
| `[data-mi]`（`focus｜reveal｜compare｜quantify｜connect｜transform｜orient｜atmosphere`） | `audit`（枚举 BLOCK，缺省 NOTE）；`motion.md` |
| `[data-mstate]`（运行时写入，作者不要写） | `deck.js` 生命周期；`audit` 中断稳定性实测 |
