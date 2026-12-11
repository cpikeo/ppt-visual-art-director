# PPT Visual Art Director · v44.1.0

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
历史发行记录见 GitHub Releases。
**v44.1.0（契约 44）**：向后兼容，只增可选字段。
① **图表引擎重写（`web/chart.js`）**——nice 刻度与统一数字精度（千分位、`−`、固定小数位）｜`highlight` 强调色（其余数据向底面退让，仍 ≥ 系列色对比下限）｜`reference` 参考线、`band` 参考区间｜`stacked` 堆叠柱（含合计）｜`legend:"direct"` 直标｜`label_mode:"percent"`｜标签避让（同类别纵向避让、横向抽稀、柱内 / 柱外自适应、描边保证可读）｜画布高随容器宽高比，不再留黑边｜校验：重名、数据被轴裁切、截轴未声明、非法组合全部 `E-CHART`。
② **Schema 补齐（唯一契约）**——新增 `$defs.chart_spec`（输入，封闭）与 `$defs.chart_resolved`（解析结果）；`node.chart / resolved` 引用二者；`meta.brief.system.color_system.data` 由「代码读取、Schema 未声明」改为显式声明。`pptx_engine.number_format` 取代会把整数显示成 `40.` 的 `#,##0.##`。
③ **原生图表与 HTML 一致**——PPTX 读取 `fills`（含强调退让色）、`axis_step`、`decimals`、`stacked`、`label_mode`；无法等价的表达写入 `native_diff` 并披露为 `W-CHART-NATIVE-DIFF`（NOTE），不虚报。
④ **排印检测**——`extract.js` 新增 `W-PUNCT`（避头尾：行首闭合标点 / 行末开启标点），与 `W-ORPHAN` 同为只报告事实的 NOTE。
⑤ **设计规范深化**——`craft.md` 一·图表设计体系（认知任务 → 图形、编码、强调、注解、轴与数字、标签、直标、SVG 几何）；`imagery.md` 八·证据分层、授权边界、文字安全区与统一视觉语言；`space-fusion.md` 六·图表与空间融合（图表属于场，不是卡片）。
**v44.0.0（契约 44）**：
① **设计智能**——新增「不规则构成 × 图像融合 × 空间艺术指导」体系（`space-fusion.md` 五）：尺度｜位置｜边界｜遮挡｜色彩｜空间六种关系、三项依据（视觉重量｜阅读顺序｜空间依据）与七步判断流程；`design.md` 增加五种页面视觉节奏（秩序｜张力｜沉浸｜细节｜转场）；`imagery.md` 建立图像职责体系（背景视觉场｜主视觉｜辅助图像｜细节特写）、裁切与主体保护、遮挡与色彩呼应；`craft.md` 补充中英混排字体角色、段落节奏、文本框比例与跨图像色彩呼应；`review.md` 增加缩略图｜正常尺寸｜投影阅读｜局部细节四层审视与六问、删除测试。
② **数据契约（Schema → JS → Python 同链实现）**——新增页面字段 `data-rhythm`、`data-relations`：Schema（`composition_relation`、`extract`、`page_record`、`report.story`）→ `web/extract.js` 读取 → `browser.py` 加载期枚举校验（非法值 `E-SCHEMA`）→ `export.py` 写入报告 → `W-RHYTHM` 扩展（连续 4 页声明相同节奏）；`--doctor` 新增「Schema 页面字段必须被 `extract.js` 读取」核对，字段不得只声明不实现。
③ **修复 `--port 0` 矛盾**——帮助文字声明「0 = 系统分配」，`ExportService` 却以 1–65535 拒绝；现 0–65535 合法，绑定后回填真实端口、重建 Host 白名单，启动提示打印真实地址（IPv6 回环加方括号）。
④ **交付完整性**——下载接口对「将要发送的那份字节」计算 SHA-256（消除校验与读盘之间的竞态）；发布事务化：被替换或清除的旧文件先备份，提交失败即撤销新文件并还原旧文件，`SHA256SUMS` 与磁盘保持一致。
⑤ **版本**——发行版本 44.0.0 / 契约 44；`schema_version` pattern 与描述区间 33–44，`x-history` 记录 v43 的已知缺陷。
v43 及更早（3D 资源预算四层降级、`schema_version` 区间核对、排印一致性、`data-scene` Schema 封闭化、poster 取证、三态冻结等）：详见 GitHub Releases 与 `schemas/deck.schema.json` 的 `x-history`。

## 尚未验证（UNVERIFIED）
Microsoft PowerPoint 实机（Windows / macOS）、目标机字体替换、人工视觉签收与真实投影、真实触屏与触控板、Safari / Firefox / Edge、WebGL 缓冲在 `preserveDrawingBuffer=false` 下的稳定性探针、真实 GPU 上景深与 MSAA 的画质与性能、不规则构成与页面节奏是否「好看」（只能由人看真实渲染判断）、预算降级在真实 GPU 上的实测数值（v43 的预算回归仅在 SwiftShader 软件渲染的 Chromium 下实测）、`author.degrade` 在复杂真实场景中的效果（取决于作者实现）、Editable PPTX 对象级回读对 v42 未新增覆盖、`W-ORPHAN` 与 `W-CONTRAST` 在更多真实渲染下的阈值校准、含中文衬线字体的 CJK 完整渲染对照。
