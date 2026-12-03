---
name: ppt-visual-art-director
description: 做/评审演示（汇报、路演、发布、融资）：先定受众、洞察、叙事与视觉概念，以 HTML 为唯一源，导出 Web、PDF（位图/矢量）、展示版与可编辑 PPTX。不做纯文案、Word，也不改既有 PPTX（可读其内容当素材重做）。
version: 27.0.0
---

# PPT 视觉艺术指导

背景是环境，3D 是空间与结构，材质来自光与形体的关系，运动是叙事。每个元素要有存在理由：删除 ＞ 合并 ＞ 简化 ＞ 复用 ＞ 新增。
**HTML（`deck.html`）是唯一创作源**；`scripts/` 里的 Python 引擎是内部导出器。信息不全按最小假设推进，不补造数字，缺口写进 `aside.notes` 与交付回复，不中途提问。

标注：**[机]** 脚本可验证的工程事实｜**[测]** 脚本测得的事实与代理量（不是评价）｜**[人]** 看过真实渲染的人 / AI 判断并签收。

**三层边界（不得互相替代）**：① **设计判断** = AI 理解内容后的创造与取舍，人最终签收，不能由公式、阈值、关键词或面积比例代替；② **事实测量** = `review_signals.py`（含由 `brief_lint.py` 一次扫描得到的字段信号）`design_report.py`（含渲染图像素测量），只陈述“事实 → 证据 → 位置 → 复核问题”，永不阻断、永不改稿、没有信号也不等于合格；③ **工程验证** = Schema、几何、引用、资源、图表口径、OOXML、PPTX 完整性、哈希与渲染核验，才有 PASS / BLOCK / UNVERIFIED。原创性、叙事、审美只有 [人] 能过。

## 一、先判任务，只读需要的

| 任务 | 读 |
| --- | --- |
| 评审、专项（配色、某页、动效） | `review.md`；动效加 `motion.md` |
| 新建演示（默认） | `design.md` `web.md` `motion.md`；有图加 `imagery.md`；图表/字体/配色加 `craft.md` |
| 导出 / 发行 / 字体与材质落地 / 诊断码 | `ops.md` |

## 二、判断链与四张卡（写进 `deck-meta` 与各页 `data-*`）

内容 → 叙事 → 概念 → 系统 → 页面 → 渲染 → 整稿校准 → **停止**（系统成立即停；两轮无实质改善交给人）。上层问题不用下层装饰修补。

| 卡 | 内容 | 落点 |
| --- | --- | --- |
| Insight | believed（观众原以为）/ evidence（可核对的依据，并分清**事实｜推断｜观点**；有数字或具名实体更好，定性证据同样成立）/ gap | `brief.insight` |
| Concept | 概念怎样约束图像、色彩、构图、节奏；≥2 条可观察的否决项 | `brief.concept` `brief.constrains` `brief.veto` |
| System | 字阶、墨阶、网格、图像世界；母题 | `brief.system` `brief.motif` |
| Story Spine | 逐页 role / claim / weight(1–5) | `data-role` `data-claim` `data-weight` |

风格词不是方案；概念必须追溯到洞察，换主题就不成立。**概念四测**（`design.md` 二）：反事实｜惯例｜同构｜不可替代，任一不过回 Insight 卡。**交付前四问**：第一眼是什么、凭什么？删掉每个图形元素后重心与读序还成立吗？图、背景、字是同一个“场”吗？概念换主题还成立吗？答不出回上一层。[人]

## 二·补、运行协议：THINK → BUILD → VERIFY

- **THINK**：先把 Insight / Concept / System / Spine 想清楚再动手。概念至少拿出两个**真正不同**的方向（不是同一想法换措辞），用概念四测淘汰，把弃选理由写进 `brief.concept`。单页、微调、专项评审等简单任务直接做，不建四卡。
- **BUILD**：**样页先行**——先写并渲染 `open`、全稿最密的一页 `build`、`turn`（≤ 3 页的稿全部），看图校准字阶、墨阶、母题与主光向，再展开其余页，返工发生在 3 页而不是整稿。技术限制会改变设计方向时（图表降级、材质栅格化、字体被替换），如实写进交付回复并给出可行替代，不静默降级。
- **VERIFY**：三层各自独立。工程（`audit` / `release`：PASS｜BLOCK｜UNVERIFIED）｜视觉证据（`release.json` 的 `design.visual_evidence`：generation `GENERATED`，render `RENDERED｜RENDER_FAILED`，review `NOT_OBSERVED｜REVIEWED｜UNVERIFIED`；**已生成 ≠ 已渲染 ≠ 已观察 ≠ 已评审**）｜专业评审（`review.md`）。发现实质缺陷 → 判因 → 定点修 → 只复看受影响页；没有实质缺陷就停。

测量统一状态：`MEASURED｜UNAVAILABLE｜NOT_APPLICABLE｜ERROR`——无法可靠测量就明说，不用默认值或伪精确数字顶替。

## 三、命令（唯一出处）

页面几何写在 `deck-meta.page`（`{"width_px","height_px"}`，96 px/in）：缺省 16:9 = 1280×720，4:3 = 960×720，自定义 320–4096 px；Schema → HTML 运行时 → 抽取 → Plan → PPTX → PDF → 核验共用这一份。只放行本地资源（远程字体/图片/CSS 会被中止并使 `audit` BLOCK）。

```bash
pip install -r requirements.txt && npm ci && npx playwright install chromium
npm run doctor                                          # 环境自检；浏览器起不来 = UNVERIFIED，退出码 4
node scripts/web_export.mjs audit deck.html --shots DIR # 0 PASS｜1 BLOCK｜4 UNVERIFIED，然后看图
node scripts/release.mjs deck.html --out dist/NAME [--vector-pdf]   # 全部交付 + 核验 + 门禁 + SHA-256
# 本机没有 LibreOffice（doctor 提示 MISSING）时加 --allow-unverified libreoffice：PPTX 真实渲染对照记为 UNVERIFIED 并写入 limitations，而不是整包 BLOCKED 拿不到文件
```

## 四、验收

检查项 **PASS｜BLOCK｜UNVERIFIED**；发行门禁 **PASS｜PASS_WITH_LIMITATIONS｜BLOCKED**。UNVERIFIED 永远不是 PASS。口径只在 `ops.md`，看图顺序与交付回复在 `review.md`。

**契约出处**：数值只在 `scripts/limits.json`，数据结构只在 `scripts/plan.schema.json`，共享计算（页面几何 `resolve_page`、图片 Fit/Fill/Stretch `crop_geometry` + `media_box`、字号、图表映射）只在 `scripts/model.py`（Node 侧页面镜像 `scripts/page.mjs`，由开发仓库的 `dev/tests` 对拍；本发行包不含测试与评估）；HTML 运行时、PPTX 编译、审计、核验只消费它们，`references/` 只解释判断。文字按语义角色（title｜text｜caption｜footer｜number）取下限，见 `craft.md` 二。
