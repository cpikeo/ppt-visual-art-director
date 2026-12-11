# 排印 · 色彩 · 图表（Design Tokens 唯一数值出处）
## §tokens
| 项 | 取值 |
| --- | --- |
| 画布 | 1280×720 px；px = pt×4/3；PPTX 文本 = px×0.75 pt |
| 字阶（modular，比 1.333；= Schema `typography.scale`，容差 ±8%，偏离 `W-TYPE-SCALE` NOTE） | 20 注释｜27 正文｜36 次级标题｜48 主张标题（常规 40–56）｜64 大标题｜85 开场 / 收束｜114｜151｜202 数字承载层（≥200）｜269 |
| 字族 | ≤ 2；每稿 6 种角色：主张标题｜次级标题｜正文｜关键数字｜图表标签｜注释来源 |
| 字重 | 正文区 400 / 600；展示字（≥ 96px）可加第三档 300 或 800 取极端反差 |
| 行距 | 正文 1.6–1.8｜标题 1.15–1.3｜大字展示 1.05–1.2（留内容盒余量，否则 `E-OVERFLOW`） |
| 行长 | 正文 18–26 字（深读 ≤ 32）；标题单行 ≤ 14 字 |
| 字号下限 | 信息性文字 14 pt（`W-TYPE-SIZE` NOTE）；非信息 chrome 12 pt（低于 = UNVERIFIED）；PPTX 图表文字 = max(14, 20×容器宽/640×0.75) pt |
| 对比度 | 正文 ≥ 4.5:1；大字 ≥ 3:1（`W-CONTRAST` 取文字盒真实像素中位数）；强调与主系列图形 ≥ 3:1；退让系列 ≥ 1.5:1 且必须直标；相邻系列 OKLab ΔE ≥ 8；三类色觉缺陷（protan / deutan / tritan）下 ΔE ≥ 5，否则须直标或线型兜底 |
| 色彩预算 | 世界层 70–85%｜结构层 15–25%｜事件层 ≤ 5%、每页 ≤ 1 个主强调；总色相 ≤ 4 |
| 孤字 | 多行文字末行仅 1 字 = `W-ORPHAN` |
## §type 排印（大字每项一条可检查规则）
负字距：≥ 48px 字距 0 至 −2%｜标点悬挂：行首不放 `，。、；：）」』】”`，行末不放 `《“（「`｜数字当图形：衬线或等宽数字、`tabular-nums`、单位降一档同基线、`.nb` 整体保护｜竖排只作点缀（≤ 1 处）｜断行在语义处手动 `<br>`，末行不孤字。汉字与 Latin / 数字间不手加空格。
**中西配对**（须在 `deck-meta.typography` 声明；授权以各项目仓库 LICENSE 为准，**本次未联网复核 = UNVERIFIED**）：
| 组 | 标题 | 正文 | 数字 | PPTX 映射（东亚 / 西文） |
| --- | --- | --- | --- | --- |
| A 编辑 | Noto Serif SC 600 | Noto Sans SC 400 | Noto Serif SC 等宽数字 | SimSun / Microsoft YaHei；Times New Roman / Arial |
| B 全黑体 | Noto Sans SC 600 | Noto Sans SC 400 | JetBrains Mono | Microsoft YaHei；Arial / Consolas |
| C 人文 | LXGW WenKai 400 + Fraunces | Noto Sans SC 400 | Fraunces lining | SimSun；Times New Roman |
| D 思源 | Source Han Serif SC 600 | Source Han Sans SC 400 | IBM Plex Mono | SimSun / Microsoft YaHei；Arial / Consolas |
宋体系无 600 字重，PPTX 会比 HTML 细，须披露；PPTX 不嵌字体（`FONT-SUBSTITUTION` UNVERIFIED）。获取与子集化见 `ops.md` §fonts。
## §color 色彩：推导，不选板
`web/color.js` `derive({brand | samples | material})` 输出 **世界 / 结构 / 事件** 三层 + 分类 / 顺序 / 发散三类数据色板 + 深浅场孪生；`audit()` 自动检查上表阈值。入口：`deck-meta.brief.system.color_system.seed`。图表取色序：`color_map` ＞ `color_system.data`（按稳定 id）＞ `seed` 推导 ＞ 内置默认（仅无输入时，`W-CHART-DEFAULT-PALETTE`）。
明度先于色相；冷暖只用于区分世界层与事件层；浅场事件色要加深；渐变只在有光源 / 材质依据时出现。
## §chart 图表（11 种：bar line area pie donut table + scatter slope dumbbell waterfall heatmap stacked-area）
先问认知任务再选图：读一个数→大数字｜比量级→柱 / 条｜趋势→折线｜构成→堆叠柱 / 饼环（≤ 5 类）｜成对差异→哑铃 / 斜率｜累计变动→瀑布｜两维关系→散点 / 气泡｜矩阵→热力｜构成随时间→堆叠面积。combo 不做：量级 + 比率拆成两张分面图，或作者手绘双轴 SVG（须声明）。
编码诚实：柱 / 面积 / 瀑布从 0 起，截轴写 `value_axis.truncated:true` 并图注；对数轴 `x_axis.scale:"log"` 自动标「对数轴」；数据被轴裁切 = `E-CHART`。强调是减法：1 图 1 结论 `highlight`，其余退到结构层；直标优先于图例；标签贪心避让，保留首 / 末 / 极值 / 强调点。量级单位 `magnitude:"zh"`（万 / 亿）。
**PPTX**：前六种原生；后六种 = 局部图像 + 数据旁路（`W-RASTER chart:<kind>`，SVG 标记数与 spec 数据点数读回，不一致 BLOCK）；作者手绘图表 SVG 必须带 `data-chart-spec`。差异经 `native_diff` 披露（`W-CHART-NATIVE-DIFF`）。标题说发现，图说证据，图注说口径（单位 / 期间 / 分母 / 来源 / 示例声明）。
