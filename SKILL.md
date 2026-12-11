---
name: ppt-visual-art-director
description: 制作、改稿或评审 PPT / PPTX / 演示文稿（路演、融资、汇报、发布会、答辩、展览）。先定洞察与原创视觉概念，再做构图、排印、配色、图像与图表；以 deck.html 为唯一源，导出可编辑 PPTX、图像型 PPTX、PDF（仅 16:9）。不做纯文案与 Word，不直接改既有 PPTX。Use for slide decks, pitch decks.
version: 46.0.0
---
# PPT 视觉艺术指导
**不变量**：`deck.html` 唯一源｜16:9 · 1280×720（否则退出码 2）｜机器只报告可测量事实：PASS / BLOCK / UNVERIFIED（UNVERIFIED ≠ PASS）｜数据真实，生成图不作证据，柱从 0 起｜三格式各自验证、事务发布｜数值只有一个出处，其余写「见 §id」。
**必读集**：本文件 → `design-core.md` → `craft.md`。其余卡片命中触发词才读，按 `§锚点`：
| 触发词 | 卡片 |
| --- | --- |
| 图表、数据、色板、小倍数 | `chart.md` |
| 字体、配对、中西混排 | `type.md` |
| 叙事、页序、证据 | `narrative.md` |
| 图片、背景、提示词、probe | `imagery.md` |
| 融合、割裂、拼贴 | `space-fusion.md` |
| 导出、命令、诊断码、既有 PPTX | `ops.md` |
| 评审、验收、交付回复 | `review.md` |
| 动效、3D、冻结（`data-scene` 才加载） | `extensions/motion-3d/` |
## 路径
1. **THINK 一张卡**：洞察｜候选表｜tokens｜Story Spine（design-core §concept）。
2. **BUILD** 全稿一次生成（原型 `web/archetypes.css`，锚点 `web/gold.html`，冷启动 `web/template.html`）；> 12 页或首建视觉世界先出 3 页样页。
3. **一次导出** `python scripts/export.py all deck.html --out dist`（附彩色 + 灰度 contact sheet）。
4. **至多一轮定点修复**（须有证据链，review §chain）。信息不足按默认假设写入 `aside.notes`，不提问；禁止重复分析与无目标修改。
权威：枚举、字段、图种 → `schemas/deck.schema.json`；数值 → `craft.md` §tokens；诊断码 → `references/tables.generated.md`。
