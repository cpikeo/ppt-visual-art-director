> 触发：字体、配对、中西混排。授权以各项目 LICENSE 为准（本包不作授权断言）。
# 字体配对（须在 `deck-meta.typography` 声明）
| 组 | 标题 | 正文 | 数字 | PPTX 映射（东亚 / 西文） | 缺失回退链 |
| --- | --- | --- | --- | --- | --- |
| A 编辑 | Noto Serif SC 600 | Noto Sans SC 400 | Noto Serif SC 等宽数字 | SimSun / Microsoft YaHei；Times New Roman / Arial | Source Han Serif SC → Songti SC → SimSun → serif |
| B 全黑体 | Noto Sans SC 600 | Noto Sans SC 400 | JetBrains Mono | Microsoft YaHei；Arial / Consolas | Source Han Sans SC → PingFang SC → Microsoft YaHei → sans-serif |
| C 人文 | LXGW WenKai 400 + Fraunces | Noto Sans SC 400 | Fraunces lining | SimSun；Times New Roman | Songti SC → SimSun → serif |
| D 思源 | Source Han Serif SC 600 | Source Han Sans SC 400 | IBM Plex Mono | SimSun / Microsoft YaHei；Arial / Consolas | Noto Serif / Sans SC → 系统黑 / 宋 |
**披露**：宋体系无 600 字重，PPTX 比 HTML 细；PPTX 不嵌字体，映射与回退写入 `aside.notes`，目标机字体 = UNVERIFIED（`FONT-SUBSTITUTION`）。获取与子集化见 `ops.md` §fonts。
**基线与光学**：8px 基线网格对正文与图表标签；展示字（≥ 96px）逐行光学对齐（引号、圆形、斜笔画微出格），字距 0 至 −2%；中西文同行时以汉字定行高，Latin 小字不上浮；数字与单位同基线、单位降一档。
