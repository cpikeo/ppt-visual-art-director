> 触发：导出、字体落地、诊断码、既有 PPTX、serve、发行。
# 导出与运维
## §files 文件职责
`scripts/export.py` 唯一 CLI（参数、编排 capture→build→publish、路径安全、原子写入、SHA-256、serve）｜`browser.py` 一次 Chromium 会话（资源锁、枚举前置校验、确定性定格、DOM 提取、截图、PDF、doctor）｜`pptx_engine.py`（Schema 校验、资产 / 图表 / 字阶 / 对比度检查、两种 PPTX、验证、contact sheet、提示词编译）。`web/`：`deck.js deck.css chart.js chart-ext.js color.js extract.js archetypes.css template.html gold.html`。发行自检与度量在 `dev/`（不进运行时）。
## §exit 退出码与稳定性
0 无 BLOCK｜1 阻断（不发布，清除旧同名产物）｜2 输入 / 配置错误（非 16:9、页面枚举非法）｜4 环境不可验证。`--doctor` 只做环境探测与版本一致性（漂移 → 1，环境 → 4）。稳定性截图默认 2 帧字节一致，仅在不一致时升到 3 帧，仍不稳定 = `W-UNSTABLE`。输出：三格式 + `*.export-report.json`（受 Schema `report` 约束）+ `SHA256SUMS`（最后写，= 提交完成）+ `screenshots/*-contact.png` 与 `*-contact-gray.png`（默认），`--screenshots` 另出逐页图。发布是事务：暂存 → 验证 → 提交，失败还原旧文件。
## §verify 三条独立验证
可编辑 PPTX：OOXML 完整、`sldSz` 12192000×6858000、无整页单图（`E-FAKE-EDITABLE`）、表格 / 图表读回、PowerPoint = UNVERIFIED｜图像型 PPTX：每页一张 ≥ 2560×1440、哈希与截图一致｜PDF：960×540 pt、文字可检索、与截图平均差 ≤ 12/255。互不推断。
## §fonts 字体
字体属用户稿件资源，包内不含。映射优先级 `--ea-font` ＞ `deck-meta.typography` ＞ 默认（黑体系→Microsoft YaHei，宋体系→SimSun，西文→Arial / Times New Roman / Consolas）。OFL 允许嵌入与子集化但须随附许可文本；系统字体不得随稿分发。子集：`pip install fonttools brotli`，从 `deck.html` 抽取用字，`fonttools varLib.instancer` 固定字重，`pyftsubset --flavor=woff2 --layout-features='*'`，放 `fonts/` 并用 `@font-face` 引用；改稿增字须重做。缺字体或未随稿须在回复与 `aside.notes` 披露，目标机字体 = UNVERIFIED。
## §pptx 读取既有 PPTX（重做路径）
用 python-pptx 遍历幻灯片，输出每页 标题 / 文本 / 表格 / 图表数据 / 图片 / 备注 的 inventory.json；含数字且无来源的文本标 unknown 并登记 `narrative.gaps`；披露读不到的信息（动画、母版继承、嵌入字体、SmartArt、OLE）。原稿只读不改，最终回到 `deck.html`。
## §codes 诊断码
**唯一来源是代码**；列表由 `python dev/gen_tables.py` 生成到 `references/tables.generated.md`，本卡不手写。E-* = BLOCK，W-* = NOTE 或 UNVERIFIED，以报告 findings 的 status 为准。
## §serve 本地预览
`python scripts/export.py serve deck.html --out dist`：仅回环地址；页内三种格式各自导出与下载（令牌 + Origin 校验，下载前对将发送的字节再算 SHA-256），BLOCK 无入口，`file://` 只显示启动命令。
