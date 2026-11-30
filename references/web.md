> 何时读：写 deck.html、跑导出与发行；何时不读：任务与此无关时跳过。

# Web Presentation：工程契约与跨格式发行

新建整稿的默认交付是一个 `deck.html`（+ `assets/`）。**HTML 是唯一创作源**；Python 引擎（`plan.json → .pptx`）只作为导出引擎，不提供独立的原生起稿/改稿入口。四种交付：Web 演示、PDF（像素）、展示版 PPTX（整页图像，不可编辑）、可编辑 PPTX（原生对象）。

## 一、流程（每步只回答自己层级的问题）

内容理解 → 叙事 → 视觉概念（`design.md`）→ 视觉系统（字体、色彩、母题）→ 逐页构图 → 动态艺术指导（`motion.md`）→ 写 `deck.html` → `audit` → 看截图修正 → 导出 PDF/PPTX → `web_verify.py` → 签收。`audit` 通过只证明工程项，不证明好看。

## 二、deck.html 契约

```html
<link rel="stylesheet" href="web/deck.css">                      <!-- 路径按实际 -->
<script type="application/json" id="deck-meta">{deck_id,title,audience,goal,core_claim,brief:{insight,concept,veto[]},fonts,palette}</script>
<main class="deck">
  <section class="slide" data-role="open|build|turn|breathe|hold|close" data-focus data-concept data-rationale data-transition>
    <h1|h2 data-m="rise" data-at=".2">…</h1> … <aside class="notes">演讲备注</aside>
  </section>
</main>
<script src="web/contract.js"></script><script src="web/chart.js"></script><script src="web/deck.js"></script>
```
- 画布 **1280×720 px**（= 13.333×7.5 in，96 px = 1 in，字号 pt = px×0.75）。运行时整体缩放，布局只在 1280×720 内思考；安全边 ≥ 64 px，右下角 ≥ 1151,651 留给页码类信息。
- 每页一个 `h1/h2`（大纲、读屏、PPTX 标题占位符）；`data-role` `data-focus` 必填，对应 plan 的 `role` `focus`；`aside.notes` 进入演讲者面板与 PPTX 备注。
- **设计意图（v25，写在 `.slide` 上，导出进 `plan.composition`，`release` 的 design 步骤据此核对；写错的值记 `W-DESIGN` 并丢弃，不静默生效）**：
  `data-claim`（页论断）｜`data-focus-el="id"`（主角元素的 HTML id，须是文字/图/图表）｜`data-temperament="open|immersive|editorial|architectural|museum|dense|dramatic"`｜`data-negative="role[:位置]"`（role：`focus|group|pause|direction|image_text`）｜`data-hero-ratio="3"`（主角:最重配角 ≥ 1）｜`data-reading-path="id1,id2"`｜`data-exception="…"`（有意打破网格/规则的理由）｜`data-motif="母题1,母题2"`（汇入 `brief.motif`）。[机]
  **production 默认**：`data-focus` / `data-rationale` 缺失、deck-meta 受众/目标/主张/brief 仍是「未声明」→ `E-PENDING` → release `BLOCKED`；`--draft` 才退回草稿口径。
- 自由构图：`.slide` 内元素用 `position:absolute` + px 坐标；本页的视觉概念写进 `data-concept`，取舍写进 `data-rationale`。风格由 deck 自带 `<style>`，运行时只管引擎。
- 运行时（只读 `web/deck.js`，勿改）：键盘 ←→/空格/Home/End/数字⏎，O 总览，P 演讲者面板（备注、计时、下一页），F 全屏，B 黑屏，? 帮助；触摸滑动；`#页码` + localStorage 刷新恢复；`inert`/`aria-live`；`Deck.show(i)` 终态（QA 与导出用）。
- 素材来源：`<img>` 或背景元素写 `data-asset='{"source","reference","generation":{tool,prompt,brief},"used_as_evidence"}'`、`data-rights`、`data-duty`、`data-x-role`；导出时逐字进入 plan（`sha256` 由真实字节计算），栅格化不改写来源；生成图不能作证据。
- 图表：`<div data-chart='{"kind":"bar|line|table|…","data":…}'>`，**HTML 视图由 `web/chart.js` 用同一份 JSON 画（bar/line/table；其余 kind 由 deck 自画）**，数据、系列色、图例与 PPTX 同源；导出时整块变成原生图表/表格。缺省值（`data_labels` `legend` 色序 `color_map` 单位 轴起点 高亮退隐色）只来自 `limits.json` 的 `chart.contract`（`web/contract.js` 由它生成）；HTML 解析一次（`DeckChart.resolve`），导出把解析结果显式写进 plan，PPTX 不再推导。HTML 画出 bar/line/area/pie/donut/scatter/table；stacked、combo、横向折线暂不支持，`chart.js` 写 `data-chart-error`，`audit` BLOCK（不得静默空白）。字段名见 `plan.schema.json` 的 `chart`。

## 三、命令（Node ≥ 20；`npm ci`；`npx playwright install chromium`（Playwright 精确锁 1.65.1）；`pip install -r requirements.txt`，渲染核对另装 `requirements-render.txt` 与 LibreOffice）

```bash
node scripts/web_export.mjs audit deck.html --shots DIR       # 静态审计 + 真实键盘通关 + 375/768/1440 + 帧间隔，输出 PASS/WARN/BLOCK
node scripts/web_export.mjs shots deck.html --shots DIR       # 终态无损 PNG + baseline.json（逐页 SHA-256）：PDF 与展示版 PPTX 的唯一像素来源
node scripts/web_export.mjs pdf deck.html out.pdf --from-shots DIR        # 把这批 PNG 原样装成 16:9 图像页；缺省 --from-shots 时先渲染一次
node scripts/web_export.mjs pptx-image deck.html out.pptx --from-shots DIR # 展示版 PPTX：每页同一张 PNG，不可编辑
node scripts/web_export.mjs pptx deck.html out.pptx --assets DIR           # 可编辑 PPTX：终态 DOM → plan.json（内部中间契约）→ compile.py --web
node scripts/release.mjs deck.html --out dist/NAME [--allow-unverified libreoffice] [--powerpoint-evidence FILE] [--design-signoff FILE] [--draft]   # 四种交付 + design 步骤（design-report.json / contact-sheet.png / grayscale-sheet.png）+ 核验 + 门禁 + SHA256SUMS + 静态下载页
node scripts/design_report.py --plan plan.json --shots DIR --out DIR   # design 步骤单独运行：只量事实（占用率/最大连续空白/版面签名/主角重量比/灰度层级/跨页重复），产出「待人看的页与数字依据」
npm run doctor   # 环境自检；浏览器起不来 = 环境 UNVERIFIED（退出码 4），不是稿件 BLOCK
python scripts/web_verify.py --pptx … --manifest … --pdf … --image-pptx … --image-pptx-report … --shots DIR --render-pptx --out DIR2 --json r.json
```
没有矢量 PDF 开关：PDF 只有像素一致模式；不再提供经 Chromium 打印排版的矢量 PDF。`plan` 子命令只输出内部中间产物（调试用），不是创作入口。

**写出规则**（Web 与 Python 同一口径）：输出不得是符号链接/目录/输入文件、扩展名必须匹配；已存在默认不覆盖，只有用户明确要求才加 `--force`（脚本从不替用户追加）；pptx 先在暂存目录完成 plan→compile，全部成功后才原子放入，失败不改动任何已有文件；退出码 2 = 输入/路径错误。图片只从 deck 目录内读取，远程 URL 不抓取。
CJK 字体缺失时 audit 报 `WARN`（PDF/展示版 PPTX 取决于渲染机；可编辑 PPTX 取决于目标机）。无头 Linux 缺系统库时先装 Chromium 依赖（`npx playwright install --with-deps chromium`）。

## 四、元素级导出策略（唯一口径）

| HTML | PPTX | PDF | 说明 |
| --- | --- | --- | --- |
| 文字（含 `<b>` `<em>` `<span>` 逐 run 颜色/字重/字号/字体/斜体/透明度/字距；对齐含 justify） | 原生文本框 | 位图 | `<br>` = 段落；行高换算为倍数；框宽放大 2%（单行 8%）防换行差异 |
| 背景色 / 边框 / 圆角 / 椭圆 | 原生形状 | 位图（同一批 PNG） | 单边边框 → 细矩形；四边同色 → 描边 |
| 线性渐变（≥3 色取首末色，写 `W-GRADIENT`） | 原生渐变 | 位图（同一批 PNG） | |
| `<img>` cover + `object-position` / CSS `background-image:url` | 原生图片（cover 裁切） | 位图 | png/jpg/webp 原生；svg/gif/avif/读不到/越出 deck 目录的图 → **该元素栅格并记 `W-RASTER`，不跳过** |
| `data-chart` | 原生图表/表格 | 位图（同一批 PNG） | |
| `<svg>` `<canvas>` `filter` `backdrop-filter` `mix-blend-mode` `clip-path` `mask` 缩放/斜切/镜像/组合/3D 变换（纯旋转除外：叶子元素原生旋转，旋转的容器与图片栅格） 圆角图片 复杂渐变 `data-x="raster"` | **仅该元素**栅格（2× PNG，透明底）+ `W-RASTER` | 位图 | 不可编辑；报告逐项列出 |
| `data-x="skip"` | 跳过 | 保留 | 仅 HTML 的装饰 |
| `box-shadow` `text-shadow` `text-decoration` | 丢弃 + `W-SHADOW`/`W-DECOR` | 保留 | 无原生等价 |
| 动画、转场、构建步骤、交互 | 终态 | 终态 | 不支持，不假装 |

**绝不整页截图当 PPTX**（`web_verify.py` 检查：无 ≥90% 页面的图片）。`--web` 只把 `E-OVERLAP` `E-PAGE` 降为 SOFT（版面权威是已验收的 HTML），页码默认隐藏，其余 compile 校验不变；12pt 以下等 `W-PT` 仍提示。

每个源元素在 manifest 里都有 `result`：`native`｜`raster`｜`downgraded`（保留原生对象但丢了阴影/装饰/渐变）｜`skipped`（`data-x=skip`）｜`dropped`（无法转换，如 `data-chart` JSON 无效；`web_verify.py` 判 BLOCK）。`sel` 记源元素选择器，`text_len` 供 PDF 文字量核对。不可见元素（`display:none`、opacity≈0、零尺寸）不是内容，不入清单。

## 五、能力边界（必须原样告知用户）

- PPTX 与 HTML 的**换行、字重、行高**可能有像素级差异；未装字体被替换。本包只能做对象级（几何、文本、类型）核验；**渲染还原需 LibreOffice 或 PowerPoint 实机**，否则 `UNVERIFIED`。
- **PDF 与展示版 PPTX**：同一批 2×/3× 无损 PNG（`shots` 写出，`--from-shots` 装配，SHA-256 逐页可查）。PDF 文字不可选中、不可矢量编辑；展示版 PPTX 不可编辑。“一致”只对应**同一渲染环境**（同一 Chromium、视口、DPR、字体、图片、动画终态）：`web_verify.py` 逐页栅格化 PDF 与**独立再渲染一次**的基准逐像素比对（目标差异像素 0），并解包展示版 PPTX 核对原始图像 SHA-256、像素尺寸、页数与顺序。不同设备、播放器的显示差异未验证，不得说成已验证。
- 无：动画/转场导出、嵌入字体、SVG 原生矢量导入、阴影/发光/混合模式原生化（OOXML 本身支持 outerShdw / 多色 gsLst / prstGeom，v25 **尚未**接通，见 CHANGELOG「未完成」）。
- **PyMuPDF（AGPL）可选**：缺失时 PDF 封装无损核验用 pypdf（嵌入图逐像素 = 基准），PPTX 渲染对照用 pypdfium2（阈值不变）；PDF「第二渲染器栅格化」记 UNVERIFIED（允许例外，写入 limitations）。
- 页码：导出强制隐藏页码（`page_numbers.hide` 全页）；下方「右下 ≥ 1151,651 留给页码」只对**不导出**页码的纯 HTML 演示有意义。

## 六、验收口径

状态、退出码与发行门禁只在 `ops.md` 定义（PASS｜BLOCK｜UNVERIFIED；PASS｜PASS_WITH_LIMITATIONS｜BLOCKED）。交付回复列：做了什么、`audit` 与门禁结果、栅格/降级清单、UNVERIFIED 项。
