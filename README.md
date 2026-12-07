# PPT Visual Art Director · v42.0.0

以 `deck.html` 为唯一创作源：同一份 HTML 既是可独立演示的完整作品，也是**可编辑 PPTX**、**图像型 PPTX** 与 **PDF** 的唯一来源。全项目唯一画幅 **16:9 · 1280×720**。方法论见 [SKILL.md](SKILL.md)，专项知识见 `references/`（8 份）。

## 定位与适用场景
适用：商业汇报、融资路演、品牌发布、产品展示、学术论证、展览讲述类演示的**从内容理解到视觉概念、HTML 动态演示、三种交付物**的完整创作；也可评审既有演示（读取其内容当素材重做）。
不做：纯文案、Word、直接修改既有 PPTX、非 16:9 画幅（会被明确拒绝，退出码 2）。

## 能力边界（先读这里）
- **机器只报告可测量的事实**：结构、哈希、字号、采样对比度、孤字、明度台阶、文件是否存在。审美、原创性、品牌准确性、投影效果由人判断；脚本通过 ≠ 作品合格。
- **PPTX / PDF 是 HTML 的静态终态**。HTML 动画**没有**导出为 PowerPoint 原生动画，该能力不支持。
- **Microsoft PowerPoint 实机兼容 = UNVERIFIED**，字体在目标机器上的可用性也是 UNVERIFIED，直到人在目标环境打开确认。
- Schema 声明的字段只表示数据形状；字段是否被实现，以代码为准，是否可用，以真实运行为准。

## 安装
```bash
pip install -e .                              # 依赖精确锁定，只在 pyproject.toml（含 Playwright ↔ Chromium 对应关系）
python -m playwright install chromium         # Linux 需要系统库时：--with-deps
python scripts/export.py --doctor             # 探测浏览器与中文无衬线/衬线字体
```

## 命令（唯一入口 `scripts/export.py`）
```bash
python scripts/export.py editable-pptx|image-pptx|pdf|all deck.html --out dist [--screenshots]
python scripts/export.py serve deck.html --out dist --port 8765   # 本地预览；页面工具栏 ⇩ / 键 D 打开下载面板，真实调用同一个 run()
```
退出码：0 无 BLOCK｜1 工程阻断｜2 参数/配置/输入错误（含非 16:9）｜4 环境不可验证。被 BLOCK 的产物不发布，并清除上次遗留的同名旧产物。

## 三种交付格式（各自独立验证，互不推断）
| 格式 | 内容 | 注意 |
| --- | --- | --- |
| 可编辑 PPTX | 原生文本、形状、图片、表格、图表；无法原生表达的以**披露的局部图像**进入，不整页栅格化 | 原生图表文字 ≥ 14 pt；字体映射有损，见报告 `FONT-SUBSTITUTION` |
| 图像型 PPTX | 每页一张 ≥ 2560×1440 的全幅图，无可编辑对象 | 嵌入图 SHA-256 与 HTML 定格截图一致 |
| PDF | Chromium 打印渲染，960×540 pt，文字可搜索 | 个别 CFF 汉字可能以康熙部首写入（`W-PDF-RADICALS`） |

## 状态口径
`PASS` 完成检查且证据成立｜`BLOCK` 明确的工程错误，产物不发布｜`UNVERIFIED` 证据不足，**永远不是 PASS**｜`NOTE` 只提示，不参与门禁。

## HTML 创作规范（摘要，详见 `references/web.md`）
- 三种模式同一份 HTML：Design（`?design`，纵向审稿、网格与安全边距参考线）｜Presentation（默认，完整动态演示）｜Export（`?export`，确定性静态终态）。
- 每页：`data-role`（open｜build｜turn｜breathe｜hold｜close）、`data-claim`（唯一核心信息）、`data-density`（low｜medium｜high）、`data-weight`（**light｜medium｜heavy**）、`data-motion`（stillness｜hybrid｜motion）。
- `deck-meta`：`audience` `goal` `core_claim`、`narrative`（`problem` `insight` `refutable_by` `evidence[]` `gaps[]` `decision`）、`visual_concept`、`space_fusion`、`typography`。
- 图片 `data-asset` 登记来源、权利与生成简报；生成图不得作为证据。三维场景用 `data-scene`，必须有 `freeze` 与 `poster`。
- 图表 `data-chart`；取色只在 `web/chart.js` 解析，Python 消费解析结果。
- 库、字体与素材放进 deck 目录，导出期不联网；中文字体随稿 `@font-face` 提供。

## 动态演示机制
Presentation Mode 的滚轮、触控板、键盘、触屏、总览、演讲者面板、全屏、URL 历史、动效控制共用一个导航入口（`web/deck.js`）。场景用 `Deck.registerMotion` 注册后由运行时接管：离页即停、标签页隐藏即停、Reduced Motion 与 Export 进入 `freeze` 终态。动作的设计记录见 `references/motion.md`。

## 发行文件结构
```
ppt-visual-art-director/
├── SKILL.md  README.md  LICENSE  pyproject.toml
├── references/   craft · design · imagery · motion · ops · review · space-fusion · web（.md，共 8 份）
├── schemas/      deck.schema.json（契约 42，兼容下限 33；版本与契约号的唯一权威）· asset_types.json
├── scripts/      export.py · browser.py · pptx_engine.py（Python 源文件仅此 3 个）
└── web/          deck.js · scene.js · deck.css · chart.js · extract.js · template.html
```
正式包不含 tests、qa、cases、fixtures、eval、benchmark、测试截图、报告、开发日志或导出产物。

## v40 → v41 变更摘要
| 领域 | v40 | v41 |
| --- | --- | --- |
| 冻结 | 每页 2–3 次，早于字体/图片就绪；PDF 再冻结 | `Deck.settle` 单入口，每页 1 次；PDF 复用快照 |
| 完成语义 | 固定 140/450/700 ms；Canvas 稳定性 null 仍 PASS | 帧级探测 + `Deck.whenIdle`；ack / settled / render 三态；WebGL 不可读 = UNVERIFIED |
| 异步任务 | 无 ID、无取消 | `gen` + `AbortSignal` + 超时/取消记录，迟到回报丢弃 |
| 表格 | 整表中位色；回读只比最小字号 | 逐单元格取样；逐表/逐格/逐 run OOXML 回读 |
| 版本权威 | schema ↔ pyproject | schema ↔ pyproject ↔ SKILL ↔ README ↔ deck.js，运行时握手 |

独立 QA 不在正式包内；见 `references/ops.md` 的「v41 变更」。

## （历史）v39 → v40 变更摘要

| 领域 | v39 | v40 |
| --- | --- | --- |
| 多场景冻结 | `sceneInfo()` 只读第一个 `data-scene`，`registerMotion` 一页一个控制器：第二个场景从不被冻结，却可被他人的回报“证明”（实测：B 未注册，整页 `verified:true`） | 每个场景按唯一 id 独立冻结与核验（目标 t / 回报 t / Promise 状态 / 稳定性）；失败、超时、回报不一致分别诊断；任一场景未证明 → 整页不宣称通过 |
| `freeze.t` 优先级 | 只读 JSON，`data-freeze-t` 回退不明 | `freeze.t` ＞ 场景元素 `data-freeze-t`；矛盾 = BLOCK；页级回退只对单场景页生效 |
| `object-position` | 只处理两个 `px/%` 记号；`right 10px bottom 20px` 等写法使导出崩溃（NaN）；裁切 2 位小数 | 完整解析关键字（1–4 值）、`%`、`px`、`calc()`；不可解析 = `W-OBJPOS-UNPARSED` 披露；裁切 5 位小数；QA 与真实 PPTX 逐值比对 |
| 表格字号 | PPTX 单元格默认一律 14 pt；`table` 节点不参与字号/对比度测量 | 默认字号 = 该格真实字号（HTML = PPTX）；逐格实测字号与对比度（`legibility.table_*`）；OOXML 回读 `E-TABLE-FONT` |
| 发布顺序 | 先发布产物，再写截图与报告：后者失败时正式产物已落盘 | 构建 → 验证 → 暂存 → 统一提交；任何 BLOCK/必要写入失败 = 不发布任何正式产物并清除旧产物；提交中途失败撤销已落盘文件；`SHA256SUMS` 最后落盘 |
| OOXML 页序 | `sorted()` 字典序（`slide10` 排在 `slide2` 前） | 按 `sldIdLst` 的真实页序，回退自然数值排序 |
| 版本与契约 | 版本散落在 5 处常量 | 唯一权威 `schemas/deck.schema.json`（`x-skill-version`/`x-contract-version`/`x-contract-min`），Python 导入时读取；QA lint 比对 |
| 依赖基准 | `>=` 范围 | `pyproject.toml` 精确锁定（含 Playwright ↔ Chromium 对应）；`--doctor` 输出 `lock` 比对 |

迁移：v39 deck 无需修改即可导出，`schema_version` 范围 33–40。**多场景页**需对每个 `data-scene` 元素分别 `Deck.registerMotion(el, {…freeze})`；v39 的页级注册在多场景页会得到 `ambiguous-controller`（UNVERIFIED），这是对 v39 误判的更正。

## v38 → v39 变更摘要
| 项 | v38 | v39 |
| --- | --- | --- |
| 动态冻结 | `Deck.show` 对只有 pause 的控制器直接暂停当前帧；声明 `data-freeze` 即 NOTE；PDF 可在 t=0 的错误帧上 PASS | 统一 `freezeScene`：freeze.t 帧 + 回报 t 才算证明；否则 UNVERIFIED，矛盾 BLOCK |
| DKExport.settle | 仅导出时调用，与 RM 路径分离 | 与 `registerMotion.freeze` 同一路径（RM / 回翻 / 导出都调用） |
| GSAP 全局扫描 | 在作者冻结之后 `progress(1)` 覆盖 freeze.t 帧 | 被作者接管的页不再扫描 |
| 终态一致性 | 无 | 自然播放 ≡ Reduced Motion ≡ Export 截图（真实浏览器像素比较） |
| 场景检查 | 仅 freeze.t 是否存在 | 增加 freeze.t 与 motion.duration_s、reduced 的一致性 |

## v37 → v38 变更摘要
| 领域 | 改动 | 位置 |
| --- | --- | --- |
| 契约一致 | 版本与契约统一为 38；`data-weight` 只保留 light/medium/heavy；`schema_version` 范围 33–39；`asset_types.json` 契约号同步 | Schema · design.md · SKILL.md · pptx_engine.py |
| 导出报告 | `$defs.report` 覆盖实际输出的全部顶层字段与逐页记录，`additionalProperties:false`，代码与 Schema 漂移会 `E-REPORT` | deck.schema.json |
| 排印一致 | PPTX 原生图表文字由 10.5 pt 改为 ≥ 14 pt（随图表容器宽度换算，与 HTML 标签一致）；表格段落默认 14 pt | pptx_engine.py |
| 可读性实测 | `W-TYPE-SIZE`、`W-CONTRAST`（取真实截图像素，不读祖先背景色）、`W-ORPHAN`（孤字）；报告 `pages[].legibility` | pptx_engine.py · export.py · extract.js |
| 分辨率 | 图像型 PPTX 最小像素 1920×1080 → 2560×1440，与文档和 `--scale ≥ 2` 一致 | pptx_engine.py |
| 内容理解 | 内容理解链加入 Problem / Facts；`narrative.problem`、`refutable_by`、`evidence[].tier`；两页 `data-claim` 重复提示 | SKILL.md · design.md · Schema · pptx_engine.py |
| 摄影 | 整组摄影语言先于单张；景别序列、光向、材质连续、证明类必须真实 | imagery.md |
| 动态 | Motion Art Direction 表（Purpose→Fallback）；`scene.motion` 增 `trigger/easing/path/interrupt/reverse/reduced/fallback`；明确 PPTX 原生动画不支持 | motion.md · Schema |
| 三维 | `W-SCENE-FREEZE`（UNVERIFIED）、`W-SCENE-LOOP/CAMERA/LIGHT`；字段声明与实现分开表述 | pptx_engine.py · web.md |
| 运行时 | Design Mode 的 `G` 参考线开关不再抢占输入控件与浏览器快捷键 | web/deck.js |
| 发行 | 删除对不存在的 `cases/`、`qa/` 的全部引用；发行前核对清单替代回归脚本说明 | README · ops.md · SKILL.md |
| 模板 | `template.html` 带叙事字段、页面属性与数字单位 `.nb` / `.num` 工具类 | web/template.html |

## 尚未验证（UNVERIFIED）

Microsoft PowerPoint 实机（Windows / macOS）、目标机字体替换、人工视觉签收与真实投影、真实触屏与触控板、Safari / Firefox / Edge、WebGL 缓冲在 `preserveDrawingBuffer=false` 下的稳定性探针（探针对不可读缓冲返回 null，不冒充 true）、`W-ORPHAN` 与 `W-CONTRAST` 在更多真实 Chromium 渲染下的阈值校准、含中文字体的 CJK 完整渲染对照（v40 的独立 QA 渲染机没有中文字体，QA 夹具使用拉丁字体）。v40 的独立 QA 已在真实 Chromium + 真实 PPTX/PDF 文件上运行（见包外 QA 报告）；QA 通过 ≠ 设计合格。

## v42：3D 空间艺术指导（要点）
- **3D 是空间叙事，不是装饰**：内容意义 → 空间概念 → 几何 → 构图透视 → 材质 → 光影 → 镜头 → 运动 → 信息融合。`data-scene` 增加 `composition`（空间母题、消失点、重心、文字区）、`camera.shot|focal_mm|path`、PBR `material`、`lighting.env|exposure|color_temp_k`、`budget`、`assets[]`、`motion.beats`；详见 `references/motion.md`、`space-fusion.md`、`web.md`。
- **`web/scene.js`**：`data-scene` → Three.js 的唯一运行时（镜头轨迹 / 光 / PBR / 环境 / DPR / 预算 / 懒创建 / release / dispose / poster 降级），`draw(t)` 是 t 的纯函数。
- **运行时修复**：冻结超时与取消后不再调用后续 `DKExport.settle`；rAF 不触发时 `settle` 不再挂起；标签页隐藏再恢复不再把已冻结终态重新播放；`registerMotion` 注销句柄不再误删新控制器，新增 `dispose` 与 `Deck.disposeScenes`；导出终态一致性检查同开两页时不再因后台页无帧而超时。
- **机器 vs 人**：新增诊断码见 `references/ops.md`（`E-SCENE-CAMERA/BEATS/ASSET/BUDGET`、`W-SCENE-*`、`W-DECK-*`）；构图、材质可信度、光影统一、镜头与运动的叙事价值只由 [人] 签收（`review.md`）。PPTX / PDF 不含原生 3D 与动画；3D 区域为披露的局部栅格。
