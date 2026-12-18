# PPT Visual Art Director · v2.1.0

以 `deck.html` 为唯一创作源：同一份 HTML 既是可独立演示的完整作品，也是**可编辑 PPTX**、**图像型 PPTX** 与 **PDF** 的唯一来源。全项目唯一画幅 **16:9 · 1280×720**。方法论见 `SKILL.md`，专项知识见 `references/`（8 份）。

## 定位与适用场景
适用：商业汇报、融资路演、品牌发布、产品展示、学术论证、展览讲述类演示的**从内容理解到视觉概念、HTML 动态演示、三种交付物**的完整创作；也可评审既有演示，或读取既有 PPTX 的内容当素材重做。不做：纯文案、Word、直接修改既有 PPTX、非 16:9 画幅（被明确拒绝，退出码 2）。

## 能力边界（先读这里）
- **机器只报告可测量的事实**：结构、哈希、字号、采样对比度、孤字、明度台阶、文件是否存在。审美、原创性、品牌准确性、投影效果由人判断；脚本通过 ≠ 作品合格。
- **PPTX / PDF 是 HTML 的静态终态**。HTML 动画**没有**导出为 PowerPoint 原生动画，该能力不支持。
- **Microsoft PowerPoint 实机兼容 = UNVERIFIED**，字体在目标机器上的可用性也是 UNVERIFIED，直到人在目标环境打开确认。
- Schema 声明的字段只表示数据形状；字段是否被实现以代码为准，是否可用以真实运行为准。

## 安装
```bash
pip install -e .                              # 依赖精确锁定，只在 pyproject.toml（含 Playwright ↔ Chromium 对应关系与升级流程）
python -m playwright install chromium         # Linux 需要系统库时：--with-deps
python scripts/export.py --doctor             # 发行包自检 + 浏览器与中文字体探测
```

## 命令（唯一入口 `scripts/export.py`）
```bash
python scripts/export.py editable-pptx|image-pptx|pdf|all deck.html --out dist [--screenshots]
python scripts/export.py compare a.export-report.json b.export-report.json   # 跨项目趋同代理（只读）
python scripts/export.py serve deck.html --out dist --port 8765   # 本地预览；页面工具栏 ⇩ / 键 D 打开下载面板，调用同一个 run()
```
退出码：0 无 BLOCK｜1 工程阻断｜2 参数/配置/输入错误（含非 16:9、非法页面枚举 `E-SCHEMA`）｜4 环境不可验证。被 BLOCK 的产物不发布，并清除上次遗留的同名旧产物。

## 三种交付格式（各自独立验证，互不推断）
| 格式 | 内容 | 注意 |
| --- | --- | --- |
| 可编辑 PPTX | 原生文本、形状、图片、表格、图表；无法原生表达的以**披露的局部图像**进入，不整页栅格化 | 原生图表文字下限见 `references/craft.md` 总表；字体映射有损，见报告 FONT-SUBSTITUTION |
| 图像型 PPTX | 每页一张 ≥ 2560×1440 的全幅图，无可编辑对象 | 嵌入图 SHA-256 与 HTML 定格截图一致 |
| PDF | Chromium 打印渲染，960×540 pt，文字可搜索 | 个别 CFF 汉字可能以康熙部首写入（W-PDF-RADICALS） |

## 状态口径
`PASS` 完成检查且证据成立｜`BLOCK` 明确的工程错误，产物不发布｜`UNVERIFIED` 证据不足，**永远不是 PASS**｜`NOTE` 只提示，不参与门禁。

## HTML 创作规范（摘要，详见 `references/web.md`）
- 三种模式同一份 HTML：Design（`?design`）｜Presentation（默认）｜Export（`?export`，确定性静态终态）。
- 每页：`data-role`（open｜build｜turn｜breathe｜hold｜close）、`data-claim`（唯一核心信息）、`data-density`（low｜medium｜high）、`data-weight`（light｜medium｜heavy）、`data-motion`（stillness｜hybrid｜motion）；枚举在加载时前置校验，非法值 `E-SCHEMA`、退出码 2。
- 页面可选：`data-rhythm`（order｜tension｜immersion｜detail｜transition）、`data-relations`（scale｜position｜boundary｜occlusion｜color｜space）；见 `references/design.md` 与 `references/space-fusion.md`。
- `deck-meta`：`audience` `goal` `core_claim`、`narrative`（`problem` `insight` `refutable_by` `evidence[]` `gaps[]` `decision`）、`visual_concept`、`space_fusion`、`typography`。冷启动模板：`web/template.html`。
- 图片 `data-asset` 登记来源、权利与生成简报；生成图不得作为证据。三维场景用 `data-scene`，必须有 `freeze` 与 `poster`。图表 `data-chart`，取色只在 `web/chart.js` 解析。
- 库、字体与素材放进 deck 目录，导出期不联网；字体获取与子集化见 `references/ops.md`。

## 动态演示机制
Presentation Mode 的滚轮、触控板、键盘、触屏、总览、演讲者面板、全屏、URL 历史、动效控制共用一个导航入口（`web/deck.js`）。场景用 `Deck.registerMotion` 注册后由运行时接管：离页即停、标签页隐藏即停、Reduced Motion 与 Export 进入 `freeze` 终态。设计记录见 `references/motion.md`。

## 发行文件结构
```
ppt-visual-art-director/
├── LICENSE
├── README.md
├── SKILL.md
├── pyproject.toml
├── references/
│   ├── craft.md
│   ├── design.md
│   ├── imagery.md
│   ├── motion.md
│   ├── ops.md
│   ├── review.md
│   ├── space-fusion.md
│   └── web.md
├── schemas/
│   ├── asset_types.json
│   └── deck.schema.json
├── scripts/
│   ├── browser.py
│   ├── export.py
│   └── pptx_engine.py
└── web/
    ├── chart.js
    ├── deck.css
    ├── deck.js
    ├── extract.js
    ├── scene.js
    └── template.html
```
正式包不含 tests、qa、案例、示例、fixtures、eval、benchmark、截图、报告、开发日志、字体、图片、视频、3D 模型或导出产物。`--doctor` 核对本文件树与真实发行结构逐文件一致。

## 发行记录
v2.0.4 及更早的逐版记录以 GitHub Releases 与 `schemas/deck.schema.json` 的 `x-history` 为准，本文件不再重复（单一事实来源）。
**v2.1.0（契约 44）**：输入契约无变化；不新增脚本、依赖或文件。本版在 5 个题材、真实 Chromium 导出链上审计后只做三件事：
① **修复行数测量缺陷**（`web/extract.js`）：同一行内混排不同字号（如 240px 数字 + 80px 单位）被按 `round(top/3)` 数成两行，导致 `W-ORPHAN` 误报，且 PPTX 文本框被误标为换行；改为行框纵向区间聚类（重叠 > 50% 视为同一行）。
② **导出报告闭环**：新增 `summary`（verdict＝各任务最差状态；issues 计数；原生对象与栅格对象计数）与 `fingerprint`（页序语法｜色相分布（24 档）｜字体｜逐页 8×4 明度版面（比较时去均值、取相关系数））。Schema `$defs.report` → `pptx_engine.report_summary / deck_fingerprint` → `export.py` 写入，字段均为可选，旧报告读取方不受影响。
③ **跨项目趋同代理**：`python scripts/export.py compare a.export-report.json b.export-report.json …` 两两输出四项相似度（0–1）；四项中 ≥3 项 ≥0.75 即 `flag`，只提示、须 [人] 复核，**不能证明原创或抄袭**。
文档：`SKILL.md` 与 `references/design.md` / `review.md` 合并加入「媒介必要性判断」「概念分歧度」「证据可信度」「趋同比较」；删除 README 中重复的 v44–v46 逐版叙述。
**回滚**：v2.0.4 即上一发行版；报告新增字段可选，回滚后旧工具忽略即可（`report` 在 v2.0.4 的 Schema 为 `additionalProperties:false`，**回滚须同时回滚 Schema**）。

## 尚未验证（UNVERIFIED）
Microsoft PowerPoint 实机（Windows / macOS）、目标机字体替换、人工视觉签收与真实投影、真实触屏与触控板、Safari / Firefox / Edge、真实 GPU 上 WebGL 的稳定性与画质、不规则构成与页面节奏是否「好看」（只能由人看真实渲染判断）、PDF 在 Acrobat 等阅读器中的中文检索、`W-ORPHAN` / `W-CONTRAST` 阈值在更多真实渲染下的校准、含中文衬线字体的 CJK 完整渲染对照、`fingerprint` 趋同阈值（0.75）的校准（当前仅 5 个样本）。回归资产与执行记录放在发行包之外。
