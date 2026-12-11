---
name: ppt-visual-art-director
description: 制作、改稿或评审 PPT / PPTX / 演示文稿（路演、融资、汇报、发布会、答辩、展览）。先定洞察与原创视觉概念，再做构图、排印、配色、图像与图表；以 deck.html 为唯一源，导出可编辑 PPTX、图像型 PPTX、PDF（仅 16:9）。不做纯文案与 Word，不直接改既有 PPTX。Use for slide decks, pitch decks.
version: 45.0.0
---
# PPT 视觉艺术指导
**不变量**：`deck.html` 唯一创作源｜16:9 · 1280×720（非 16:9 拒绝，退出码 2）｜机器只报告可测量事实，状态 PASS / BLOCK / UNVERIFIED（另有 NOTE），UNVERIFIED 永不等于 PASS｜数据真实，生成图不作证据，柱从 0 起（截轴必须声明）｜三种导出各自验证、事务式发布｜每个数值只有一个出处，其余写「见 §id」。
**必读集（常驻）**：本文件 → `references/design-core.md` → `references/craft.md`。其余是卡片，**命中触发词才读，按 `§锚点` 读小节**：
| 触发词 | 卡片 |
| --- | --- |
| 图片、背景、提示词、生成图 | `imagery.md` |
| 融合、割裂、拼贴、六种关系 | `space-fusion.md` |
| 导出、字体落地、诊断码、既有 PPTX、serve | `ops.md` |
| 评审、验收、交付回复 | `review.md` |
| 动效、3D、冻结（可选扩展） | `extensions/motion-3d/` |
## 标准路径
1. **THINK 一张卡**：Insight｜候选方向表｜System tokens｜Story Spine（见 design-core §concept）。
2. **BUILD** 全稿一次生成（从 `web/archetypes.css` 选原型；风格锚点 `web/gold.html`；冷启动 `web/template.html`）。页数 > 12 或首次建立视觉世界，才先出 3 页样页。
3. **一次导出**：`python scripts/export.py all deck.html --out dist`（附全稿 contact sheet 彩色 + 灰度，一次性复看）。
4. **至多一轮定点修复**（须有缺陷证据链，见 review §chain），交付。
信息不足按默认假设推进并写入 `aside.notes`，不提问。禁止：重复分析、无目标修改、为分数改文案、无证据链的返工。轻量任务（单页、微调）直接改并只导出受影响格式。
## 命令
`pip install -e . && python -m playwright install chromium`｜`python scripts/export.py --doctor`｜`python scripts/export.py all|editable-pptx|image-pptx|pdf deck.html --out dist [--screenshots]`｜`--prompt brief.json` 编译图像提示词。退出码 0 无 BLOCK｜1 阻断｜2 输入错误｜4 环境不可验证。
## 权威
版本、枚举、字段、图种、诊断码 → `schemas/deck.schema.json`；表格由 `dev/gen_tables.py` 生成。数值（字阶、对比度、色彩预算）→ `craft.md` Design Tokens。
