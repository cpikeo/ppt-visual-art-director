# PPT Visual Art Director · v44.2.0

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
更早版本见 GitHub Releases。
**v44.2.0（契约 44）**：向后兼容。
① **图表缺失值**——`series.values` 允许 `null`（≠ 0）：折线 / 面积断开、柱不画、不出标签、直标与参考线跳过缺失点；饼 / 环 / 堆叠柱仍拒绝 null（`E-CHART`）。面积图在原生 PPTX 中按 0 绘制，记为 `native_diff: missing-as-zero`；报告 `W-CHART-MISSING`。
② **图表缺陷修复**——负值标签不再压到类别标签；类别过密时按步幅宽折行（不再出现 “1/月/…”）。
③ **跨格式回读**——新增 `CHART-READBACK`：从成品 PPTX 读回类别、系列名与每个数据点，和 `chart_spec` 逐项比较（与 `TABLE-READBACK` 同构）；回读自身失败标 UNVERIFIED。
④ **精简**——发行记录压缩；`x-history` 只保留契约相关结论。
