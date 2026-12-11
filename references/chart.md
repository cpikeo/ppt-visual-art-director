> 触发：图表、数据、色板、小倍数。字段权威 = Schema `chart_spec`；取色与调整实现 = `web/chart-core.js`。
# 图表
## §pick 先问认知任务
读一个数→大数字｜比量级→柱 / 条｜趋势→折线｜构成→堆叠柱 / 饼环（≤ 5 类）｜成对差异→哑铃 / 斜率｜累计变动→瀑布｜两维关系→散点 / 气泡｜矩阵→热力｜构成随时间→堆叠面积｜多组同构比较→小倍数。combo 不做：拆成两张分面图，或作者手绘双轴 SVG（须 `data-chart-spec`）。
## §axis 坐标轴与标签（可检查）
坐标轴只留基线与短刻度；网格墨色 ≤ 12%；单位只放轴端（图上「单位：x」），不进每个刻度。数据标签必留 首 / 末 / 极值 / 强调点，与图形 ≥ 4px，压图标签用底面色描边（halo），数字 tabular、单位降一档。柱 / 面积 / 瀑布从 0 起，截轴写 `value_axis.truncated:true` 并图注；对数轴自动标「对数轴」；数据被轴裁切 = `E-CHART`。
## §story 一图一结论
`highlight`（其余退到结构层，退让系列必须直标：`legend:"direct"`）＋ `annotation`（点 callout 或区间，一句话结论取代图例阅读）。标题说发现，图说证据，图注说口径（单位 / 期间 / 分母 / 来源 / 示例声明）。
## §sort 排序
bar 默认按值降序（`sort:"auto"`），时间序列（年 / 季 / 月 / M1…）保持时间序；其余 `sort:"none"`。
## §multiples 小倍数与 sparkline
并排同构图用同一 `scale_group`（共享数值轴，先并集再 nice）；每格只标首 / 末 / 极值，强调色全组 ≤ 1。sparkline = 小容器 line + `legend:false` + `data_labels:"highlight"`。构图用 `arch-multiples-2x3`。
## §palette 三类色板（`derive()` 产出，深浅孪生）
**分类**（≤ 6，明度 ±.06 交错，色相序按 CVD 最优；不达标的色对须直标 / 线型）｜**顺序**（单色相明度渐变，表示量）｜**发散**（两端相反色相 + 中性中点，表示偏离基准）。强调是减法：灰化其余，只留一个主强调。
## §twin 深浅孪生映射
`color_system.data.series_map = {dark:{id:#hex}, light:{id:#hex}}`；`derive()` 后用 `DeckColor.seriesMap(result, ids)` 生成。图表按底面明度自选一侧；`color_map` 与映射都以 **id** 为键（name 仅兜底）。
## §pptx 原生与旁路
原生：bar line area pie donut table + scatter（XY）+ stacked-area + waterfall（透明基底堆叠柱）。局部图像 + 数据旁路：slope dumbbell heatmap（`W-RASTER chart:<kind>`，SVG 标记数与 spec 点数读回不一致 BLOCK）。原生图表字体族 = `deck-meta.typography`。
