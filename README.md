# PPT Visual Art Director · v43.0.0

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
**v43.0.0（契约 43）**：
① **版本与契约**——修复 `schema_version` 的 pattern 只写到 41、v42 稿件自身不合法；pattern 现为 33–43，`--doctor` 逐值核对 `x-contract-min…x-contract-version` 内全部接受、区间外全部拒绝，并核对 asset_types 契约号、`web/*.js` 的 version 字面量、README 当前发行记录、Schema `budget` 字段 = `scene.js` 实际读取字段、冻结诊断码枚举 = `DeckPage.DIAG`；清理 Schema 标题、`$comment`、asset_types 备注中的过时契约号（历史只放 `x-history`）。
② **3D 资源预算（`web/scene.js`）**——几何 / 纹理 / Draw Calls / GPU 渲染质量四层各自实测、各自降级、互不冒充：三角面按可见 Mesh（含 Instanced、drawRange）实测；超大纹理由运行时真实缩小；几何、纹理张数、Draw Calls 通过作者降级接口 `degrade({level, tiers, over, usage, budget}, ctx)` 逐级降低；DPR / 阴影 / 景深只属于 GPU 渲染质量层（新增 `budget.max_render_px`、`budget.lod_max`）；每一步重新实测并写入 `budget_log`（无效步骤标 `effective:false`）；仍超限且有 poster → 真实 poster，否则保留 `over_budget`；重建不继承上次降级结果；构建中途被 dispose / 降级、迟到的异步纹理、失败路径上的渲染器与上下文都会释放；冻结 ACK 携带预算回报，进入导出报告（`W-SCENE-BUDGET-DEGRADED` / `W-SCENE-OVERBUDGET`，NOTE）。
③ **排印一致性**——`chart.js` 的 table 图表字号由 14 px 改为 19 px，不低于信息性文字下限（数值见 craft.md 总表）；`craft.md` 行距数值收敛到总表（正文 / 标题 / 大字展示各一行），正文其余位置只引用参数名；`--doctor` 核对表格字号与行距唯一出处。
④ **文档**——`web.md` 增加 HTML → 可编辑 PPTX 对照细则（裁切 `srcRect`、透明度、渐变、表格、字体及各自边界）；`motion.md` 增加空间艺术指导清单与四层预算协议。
v42 及更早：`data-scene` Schema 封闭化、poster 取证、三态冻结等，详见 GitHub Releases 与 `schemas/deck.schema.json` 的 `x-history`。

## 尚未验证（UNVERIFIED）
Microsoft PowerPoint 实机（Windows / macOS）、目标机字体替换、人工视觉签收与真实投影、真实触屏与触控板、Safari / Firefox / Edge、WebGL 缓冲在 `preserveDrawingBuffer=false` 下的稳定性探针、真实 GPU 上景深与 MSAA 的画质与性能、预算降级在真实 GPU 上的实测数值（v43 的预算回归仅在 SwiftShader 软件渲染的 Chromium 下实测）、`author.degrade` 在复杂真实场景中的效果（取决于作者实现）、Editable PPTX 对象级回读对 v42 未新增覆盖、`W-ORPHAN` 与 `W-CONTRAST` 在更多真实渲染下的阈值校准、含中文衬线字体的 CJK 完整渲染对照。
