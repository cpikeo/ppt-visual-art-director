---
name: ppt-visual-art-director
description: 做 / 评审演示（汇报、路演、发布、复盘、融资）。先定受众、洞察、叙事与原创视觉概念，以 HTML 为唯一创作源，交付动态网页演示（16:9，运动语法、演讲者工具、沉浸全屏），并由同一份 HTML 导出 Web、像素一致 PDF、展示版 PPTX（整页图像，不可编辑）、原生可编辑 PPTX（元素级分级，不整页截图）。不适用于纯文案、Word 排版；不提供独立的原生 PPTX 起稿，也不改既有 PPTX（要改稿：先把内容重建为 HTML）。
version: 24.0.0
---

# PPT 视觉艺术指导

**Design with Space. Material with Credibility. Motion with Purpose.** 背景是环境不是装饰，3D 是空间与结构不是立体效果，材质来自光与形体的关系不是滤镜，运动是时间与叙事不是特效。每个元素要有存在理由，删除 ＞ 合并 ＞ 简化 ＞ 复用 ＞ 新增。

**HTML 是唯一创作源**，四种交付：Web（`deck.html`）｜PDF（逐页无损 PNG 图像页，文字不可选）｜展示版 PPTX（同一批 PNG，不可编辑）｜可编辑 PPTX（原生文本/形状/图片/表格/图表，复杂 CSS 仅局部栅格并披露）。PDF 与展示版 PPTX 用**同一批 PNG**，与独立再渲染的基准逐像素比对（只对同一渲染环境成立）；可编辑 PPTX 不承诺跨渲染器一致，差异实测披露；PowerPoint 未实机验证即 UNVERIFIED。`compile.py` 是内部导出引擎，不是第二个创作入口。

**AI 判断**（概念、取舍）；**脚本算术与事实**（网格、对比度、框高、对象、字节）；**人签收**。信息不全按最小假设推进，写进 `open_questions`，不补造数字，不中途提问。

## 一、先判任务，只读需要的

| 任务 | 做法 | 只读 |
| --- | --- | --- |
| 评审、专项（配色、某页、动效） | 只答被问的 | `review.md`；动效加 `motion.md` |
| 新建演示（默认） | 判断链 → 写 `deck.html` → `audit` → **看图**修正 | `design.md` `web.md` `motion.md`；有图加 `imagery.md`；图表/排版加 `craft.md` |
| 要 PDF / PPTX / 下载 | `release.mjs` | `web.md` 三～六节 |

按需：字段与素材 `elements.md`；诊断码、退出码、能力边界 `ops.md`。字段以 `scripts/plan.schema.json` 为准，图表缺省只看 `scripts/limits.json` 的 `chart.contract`。

## 二、判断链（新建）

内容理解 → 叙事 → 视觉概念 → 视觉系统 → 页面架构 → 视觉编排 → 真实渲染 → 整稿校准 → **停止**（系统成立即停；两轮无实质改善交给人）。上层问题不用下层装饰修补：

| 层级 | 回答什么 | 落点 |
| --- | --- | --- |
| 视觉世界 | 受众与主张；洞察（观众原以为什么，证据说明什么）；概念、否决项；光、景别、材质、色域 | `audience` `goal` `core_claim` `brief.*` |
| 章节节奏 | 谁最重、何处停顿与转折 | `role` `rhythm` |
| 页面构成 | 先看到什么、凭什么、放弃什么；空白的功能 | `focus` `composition` `composition_rationale` |
| 局部执行 | 字体、墨阶、裁切、标注、材质 | 元素字段（`craft.md`） |

风格词不是方案；概念须追溯到洞察、换主题就不成立。**交付前四问**：第一眼是什么、凭什么？删掉每个图形元素后重心与读序还成立吗？图、背景、字是否同一个“场”（光向、明度结构、边界语言）？概念换主题还成立吗？答不出回上一层。**机器检查不替代艺术判断：必须看真实渲染页。**

## 三、命令（细节见 `web.md` 三）

画布唯一 **16:9 = 1280×720 px**，字号 pt = px×0.75。运行时 `web/` 随 deck 使用、不要改。**默认只放行本地资源**：远程字体/图片/CSS 的请求会被中止并使 `audit` BLOCK，先落到 deck 目录 `assets/`。

```bash
pip install -r requirements.txt && npm ci && npx playwright install chromium
node scripts/web_export.mjs audit deck.html --shots DIR   # 0 PASS｜1 BLOCK｜4 UNVERIFIED
node scripts/release.mjs deck.html --out dist/NAME        # 四种交付 + 生产站点审计 + 核验 + 门禁 + SHA-256
```

图表数值轴：非负数据从 0 起，含负值取整齐下界（`chart.contract`，HTML、PPTX、核验同源）。

## 四、验收

对象核对、渲染核对、人的判断，三层不合并成分数。检查项只有 **PASS｜BLOCK｜UNVERIFIED**，UNVERIFIED 永远不是 PASS；发行门禁 **PASS｜PASS_WITH_LIMITATIONS｜BLOCKED**，规则只在 `ops.md`。没做的核验不说成做了；看图顺序、“不能说”清单、交付回复见 `review.md`。
