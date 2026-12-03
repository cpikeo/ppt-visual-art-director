---
name: ppt-visual-art-director
description: 做/评审演示（汇报、路演、发布、融资、品牌、产品、学术、展览）：先定受众、洞察、叙事与原创视觉概念，再做艺术指导（构图、色彩、光影、材质、图片资产），以 HTML 为唯一源，导出 Web、PDF、展示版与可编辑 PPTX。不做纯文案、Word，也不改既有 PPTX（可读其内容当素材重做）。
version: 28.0.0
---

# PPT 视觉艺术指导

内容决定形式，关系决定构图，概念决定视觉语言，色彩建立世界，光影塑造空间，材质建立真实，细节服务整体。每个元素要有存在理由：删除 ＞ 合并 ＞ 简化 ＞ 复用 ＞ 新增。
**HTML（`deck.html`）是唯一创作源**；`scripts/` 是内部导出器。信息不全按最小假设推进，不补造数字，缺口写进 `aside.notes` 与交付回复，不中途提问。

标注：**[机]** 脚本可验证的工程事实｜**[测]** 脚本测得的事实与代理量（不是评价）｜**[人]** 看过真实渲染的人 / AI 判断并签收。

**三层边界（不得互相替代）**：① **设计判断** = 理解内容后的创造与取舍，不能由公式、阈值、关键词代替，原创性、叙事、审美只有 [人] 能过；② **事实测量** = `review_signals.py` `design_report.py`，只陈述「事实 → 证据 → 位置 → 复核问题」，不阻断、不改稿、没有信号不等于合格；③ **工程验证** = Schema、几何、引用、资源、图表口径、OOXML、完整性、哈希、渲染对照，才有 PASS / BLOCK / UNVERIFIED。

## 一、执行链与按需阅读

理解任务 → 设计策略 → 视觉概念 → 设计系统 → 整稿规划 → 艺术指导（含图片资产）→ 执行编排 → 编译导出 → 真实验收 → 交付。上层问题不用下层装饰修补；系统成立即停，两轮无实质改善交给人。

| 任务 | 读 |
| --- | --- |
| 评审、专项（配色、某页、动效） | `review.md`；动效加 `motion.md` |
| 新建演示（默认） | `design.md` `web.md` `motion.md`；有图加 `imagery.md`；图表/字体/配色加 `craft.md` |
| 导出 / 发行 / 字体与材质落地 / 诊断码 | `ops.md` |

不相关的参考不加载。单页、微调、专项评审直接做，不建四卡。

## 二、四张卡与「风格词 → 决策」

| 卡 | 内容 | 落点 |
| --- | --- | --- |
| Insight | believed / evidence（分清事实｜推断｜观点）/ gap | `brief.insight` |
| Concept | 概念怎样约束图像、色彩、构图、节奏；≥2 条可观察否决项 | `brief.concept` `constrains` `veto` |
| System | 字阶、墨阶、网格、图像世界；母题 | `brief.system` `brief.motif` |
| Story Spine | 逐页 role / claim / weight(1–5) | `data-role` `data-claim` `data-weight` |

「高级、奢华、极简、未来感、艺术感、电影感、先锋、国际化」不是方案。写进概念前先转成决策：**主体是什么｜画面怎样组织｜主体与背景什么关系｜重心在哪｜光从哪来｜材质如何呈现｜色彩怎样分配｜冲突怎样建立｜怎样避开行业默认视觉**。概念候选 ≥ 2，且差异落在隐喻、主体、构图、空间、色彩、光影、材质、图像叙事上（`design.md` 二）；只换色、字体、背景图不算不同。**概念四测**与整稿四问见 `design.md`，不在此重复。

## 三、运行协议：THINK → BUILD → VERIFY

- **THINK**：想清四卡，淘汰候选并写弃选理由。
- **BUILD**：**样页先行**——先渲染 `open`、全稿最密的 `build`、`turn`（≤3 页全部），校准字阶、墨阶、光向再展开。技术限制改变设计方向（图表降级、材质栅格化、字体被替换）时如实写进交付回复并给替代，不静默降级。
- **VERIFY**：工程（`audit` / `release`）｜视觉证据（已生成 ≠ 已渲染 ≠ 已观察 ≠ 已评审）｜专业评审（`review.md`）。发现实质缺陷 → 判因 → 定点修 → 只复看受影响页。

测量状态：`MEASURED｜UNAVAILABLE｜NOT_APPLICABLE｜ERROR`；无法可靠测量就明说。

## 四、命令（唯一出处）

页面几何写在 `deck-meta.page`（缺省 1280×720，96 px/in；自定义 320–4096）。只放行本地资源。

```bash
pip install -r requirements.txt && npm ci && npx playwright install chromium
npm run doctor                                           # 浏览器起不来 = UNVERIFIED，退出码 4
node scripts/web_export.mjs audit deck.html --shots DIR  # 0 PASS｜1 BLOCK｜4 UNVERIFIED，然后看图
node scripts/release.mjs deck.html --out dist/NAME [--vector-pdf]
npm run contract:check                                   # web/ 生成块与 limits.json 是否漂移
```
本机没有 LibreOffice 时加 `--allow-unverified libreoffice`：对照记为 UNVERIFIED 并写入 limitations。

## 五、验收

检查项 **PASS｜BLOCK｜UNVERIFIED**；发行门禁 **PASS｜PASS_WITH_LIMITATIONS｜BLOCKED**。UNVERIFIED 永远不是 PASS；PowerPoint 实机未验证时必须如实写 UNVERIFIED。口径只在 `ops.md`，看图顺序与交付回复在 `review.md`。

## 六、唯一权威来源（Single Source of Truth）

同一规则只有一个定义，其他语言读共享数据或生成块；必须两语言各算的，由 `dev/tests/vectors.json` 对拍。

| 内容 | 唯一权威 | 消费方式 |
| --- | --- | --- |
| 全局数值：画布、单位（EMU/pt）、色彩系数、字阶、对比度、图表契约、阈值 | `scripts/limits.json` | Python 经 `contract.py` 读；Node 直接读；**浏览器经 `web/` 生成块**（`npm run contract` 生成，`contract:check` / `audit` 检漂移，禁止手改） |
| 数据结构与字段约束 | `scripts/plan.schema.json` | `model.load_plan` |
| 图片资产描述契约（字段、各类必填、可推导项） | `scripts/asset_types.json` | `imagery.derive_asset_brief` |
| 设计判断与艺术指导 | 本文件 + `references/` | 人读 |
| 发行状态 | `scripts/gate.mjs` | `release.mjs` |
| 页面几何、图片 Fit/Fill/Stretch、字号、图表映射 | `geometry.py` `typography.py` `chart_model.py`（`model.py` 重新导出，旧接口不变） | compile / checks / verify |
| 两语言必须各实现的计算（页面解析、相对亮度、对比度） | `page.mjs` ↔ `geometry.py`，`chart.js` ↔ `color.py` | `dev/tests/vectors.json` |

`references/` 只解释判断，不存数值。机器只验证可测量的事实，不输出美学分数。
