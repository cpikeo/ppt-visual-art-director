> 何时读：导出、发行、字体落地、读报告、排查退出码时。

# 导出与验收（三个 Python 文件）

```bash
pip install -e .  &&  python -m playwright install chromium     # 依赖只在 pyproject.toml
python scripts/export.py --doctor                             # 环境诊断（浏览器起不来 = 退出码 4）
python scripts/export.py editable-pptx|image-pptx|pdf|all deck.html --out dist [--name N] [--root DIR] [--scale 2] [--ea-font "Microsoft YaHei"] [--screenshots]
```

## 一、文件职责
| 文件 | 职责 |
| --- | --- |
| `scripts/export.py` | 唯一 CLI；参数；任务编排；路径安全（输入必须是 .html、`--root` 内；`--out` 不得是根、deck 的上级、skill 目录自身及其上级、`scripts/ web/ references/ schemas/ .git/` 之内或符号链接，因此 deck 与输出目录可以放在 skill 目录内的其他位置；文件名白名单）；原子写入（同目录临时文件 → fsync → `os.replace`，异常清理）；报告；SHA-256 |
| `scripts/browser.py` | Chromium；资源锁；确定性定格；DOM 提取调用；截图；栅格层隔离截图；PDF 打印渲染；响应式 16:9 检查；`doctor` |
| `scripts/pptx_engine.py` | 画幅常量与数据模型（`Finding`）；Schema 校验；资产检查；字体映射；可编辑 / 图像型 PPTX；PPTX/PDF/PNG 完整性验证；PDF 渲染对照 |

依赖方向 export → browser → pptx_engine。pptx_engine 不碰浏览器与磁盘决策。**Python 源文件总数 ≤ 3**（含测试与 `__init__.py`）；QA 只用现有入口、Shell、Node 与浏览器自动化。

## 二、退出码
`0` 无 BLOCK（可含 UNVERIFIED，见报告）｜`1` 工程阻断（BLOCK；被阻断的产物**不发布**，且**清除上一次遗留的同名旧产物**，报告 `stale_removed` 列出；含未预期异常 `E-INTERNAL`）｜`2` 参数、配置或输入错误（含 deck-meta 或实测 `.slide` 不是 16:9 的旧稿）｜`4` 环境不可验证（Chromium 起不来，或导出中途崩溃/被关闭 `E-BROWSER-CRASH`；不发布任何产物，可重试）。
`.slide` 实测：不是 16:9 → 2；是 16:9 但不是 1280×720 → 1（`E-CANVAS`）。

## 三、状态口径
检查项 **PASS｜BLOCK｜UNVERIFIED**，另有 NOTE（只提示，不参与门禁）。UNVERIFIED 永远不是 PASS。**Microsoft PowerPoint 实机未验证 = UNVERIFIED**（LibreOffice、WPS、Keynote 的结果不能替代）。

## 四、报告与哈希
`<name>.export-report.json`：工具版本、画布契约、浏览器版本、视口与 device_scale_factor、参数、deck 的 SHA-256 与本地资源哈希、逐页状态（字体、钩子、GSAP、动画、视频、稳定性、截图 SHA-256、原生/栅格计数）、三个任务各自的 findings、disclosures、字体映射、产物清单。`SHA256SUMS` 以磁盘实况为准，覆盖该名称下**全部现存**交付物与报告（单任务重导不会丢掉其他产物的哈希）。`--screenshots` 把每页定格截图写到 `<out>/screenshots/`（与图像型 PPTX 嵌入图字节一致，供 [人] 视觉评审与案例展示）。逐页 `stable_attempts` = 取得连续 3 张字节一致截图所用次数（最多 8 次；仍不稳定 = `W-UNSTABLE` UNVERIFIED）。局部图像逐项写入 `disclosures.W-RASTER`（原因＋元素＋模式）。设置 `SOURCE_DATE_EPOCH` 后，PPTX 时间戳与 PDF 的 CreationDate/ModDate 被固定（v33 起 PDF 也适用），同一输入重复导出的可编辑 PPTX 与 PDF 字节一致。图像型 PPTX 依赖 Chromium 截图：实测两次运行偶发 ±1 灰阶、≤0.001% 像素的差异，因此**跨次运行的字节一致只是观察结果，不是保证**；同一次运行内的 PPTX 嵌入图与 HTML 截图 SHA-256 始终一致。

## 五、三条独立验证
- **可编辑 PPTX**：zip/XML/关系完整；`sldSz` = 12192000×6858000 且无 `type`；页数；原生对象计数；无整页单图；字体映射；PowerPoint = UNVERIFIED。
- **图像型 PPTX**：每页恰一张全幅 PNG、无文字对象、精确铺满无裁切；图像 ≥ 2560×1440 且精确 16:9；嵌入图 SHA-256 与 HTML 定格截图一致。
- **PDF**：页数 = 页数；`MediaBox` 960×540 pt；可提取文字且页标题可检索；无整页位图；PDFium 渲染与 HTML 截图平均差（经验阈值 12/255，超出 = UNVERIFIED）。
三者互不推断。

## 六、字体
**v37**：`deck-meta.typography`（`ea_serif` `ea_sans` `latin_serif` `latin_sans`）是作者对 PPTX 字体映射的声明，优先级 `--ea-font` ＞ typography ＞ 引擎默认；报告 `fonts[]` 增 `office_default`（是否为 Windows Office 随装字体）。`FONT-SUBSTITUTION` 会写明 CSS 首选字体与 PPTX 字体不同的数量——此时 PPTX 里的字形、宽度、字重与 HTML/PDF 必然不同，**这是有损映射，不是 bug**。`--doctor` 与导出前检查同时探测中文**衬线**字体（v36 只探测无衬线）：声明了衬线却没有安装 → `W-FONT-RENDER`（UNVERIFIED），因为截图、PDF、图像型 PPTX 里的衬线由回退字体绘制。
PPTX 每个槽位一个字体：中文取 CSS 栈里第一个 CJK 字体并映射——黑体系（Noto Sans CJK/SC、思源黑体、苹方、HarmonyOS）→ `Microsoft YaHei`，宋体系 → `SimSun`；`--ea-font` 可覆盖。拉丁字体取栈中第一个具名非通用字体，通用族 → Arial / Times New Roman / Consolas。未映射的具名字体原样写入，目标机器是否安装 = UNVERIFIED（报告 `FONT-SUBSTITUTION`）。PPTX 不嵌入字体。**使用开源可商用字体（思源黑体/宋体 SIL OFL），字体文件放进 deck 目录并用 `@font-face` 加载**；系统字体不得分发。
**PDF 文字**：Chromium 对部分 OTF/CFF 中文字体会把个别汉字写成康熙部首（如“角”“走”），视觉正确但字面检索失败；报告 `W-PDF-RADICALS`。标题检索检查已按此容错。

## 七、诊断码
`E-CANVAS` 画幅｜`E-SCHEMA` 契约｜`E-RUNTIME` 页面未就绪｜`E-RESOURCE` 外部/越界资源｜`E-IMAGE` 图片未加载｜`E-FONT` 字体超时｜`E-CHART` 图表解析/颜色｜`E-OVERFLOW` 文字越出画布｜`E-ASSET` 资产（生成图作证据、Schema）｜`E-MOTION-STATE` 终态动效未稳定｜`E-FREEZE-HOOK`｜`E-VIDEO`｜`E-OOXML`｜`E-PAGES`｜`E-IMAGE-PPTX`｜`E-FAKE-EDITABLE`｜`E-WRITE`｜`E-INTERNAL`。`E-BROWSER-CRASH`（退出码 4）。`W-DYNAMIC` / `W-LOOP-FROZEN` / `W-UNSTABLE` / `W-RIGHTS` / `FONT-SUBSTITUTION` / `POWERPOINT-RENDER` 为 UNVERIFIED；`W-FONT-RENDER`（v37：渲染机没有任何中文衬线字体）为 UNVERIFIED；`W-ASSET` `W-ASSET-LEGACY` `W-FX` `W-RASTER` 为 NOTE/披露；**v37 新增 NOTE**：`W-SEAM`（图像内部边缘两侧明度台阶 ΔL*>12）｜`W-BLEED`（大图距画布边 0<d<10 px）｜`W-FUSION`（data-fusion 非枚举值）｜`W-CONCEPT`（缺 visual_concept 或被淘汰方向<2）。这些只报告可测量事实，不判断美丑。

## 八、发行
**字体随稿**（v34）：中文字体必须随 deck 目录提供并用 `@font-face` 加载（可变字体子集按 `unicode-range` 分片，只带用到的分片），否则无字体的环境渲染为方框，截图与导出都不可信；字体许可（如 OFL）随附。PPTX 里写入的仍是字体栈名，目标机缺字体时的替换 = `UNVERIFIED`。

正式包只含（v38 目标结构，**不含任何测试、案例、QA、基准或开发报告**）：`SKILL.md`、`references/`、`schemas/`、`web/`、`scripts/`（3 个 .py）、`pyproject.toml`、`LICENSE`、`README.md`。QA 样稿、测试脚本、开发报告、案例与截图不入包。版本号：`pptx_engine.__version__` = `SKILL.md` = `README.md` = `pyproject.toml` = `web/*` 头注释（发行前 `grep` 核对）。发行前重新统计 `*.py` 数量。

## 本地预览与导出服务（`serve`，v35）
`python scripts/export.py serve deck.html --out dist [--host 127.0.0.1 --port 8765 --name NAME --root DIR --scale 2]`：浏览器里的静态 HTML 不能调用本机 Python，所以由 `export.py` 内置一个只绑回环地址的 HTTP 服务（标准库，**不新增 Python 文件，不引入服务框架**），页面下载面板（`web/deck.js`）通过它调用**同一个 `run()`**。
| 接口 | 作用与约束 |
| --- | --- |
| `GET /`、`/<deck>.html`、`/web/*`、deck 目录内白名单扩展名资源 | 只服务启动时固定的 deck 与根目录；不列目录、不碰点文件/`.py`、不碰输出目录；路径穿越一律 4xx |
| `GET /api/session` | 令牌 + 三种格式的当前状态（仅同源；伪造 Host/跨站 → 403） |
| `POST /api/export/<editable-pptx｜image-pptx｜pdf>` | 格式只取自路径白名单，请求体被忽略（不接受任何路径/文件参数）；需 `Origin` = 本服务、`X-DK-Token`；同时只跑一个导出，另一个得 409 |
| `GET /download/<格式>?t=令牌` | 仅当本会话该格式 `done` 且非 BLOCK，且磁盘文件 SHA-256 与报告一致；`Content-Disposition: attachment`，正确 MIME，`X-DK-Verdict`、`X-DK-SHA256` |
安全：只允许 `127.0.0.1/localhost/::1`（其他地址拒绝启动）；Host 白名单防 DNS rebinding；Origin + 令牌防跨站；响应 `no-store`、`nosniff`、`same-origin`。**输出布局**：每种格式一个子目录 `dist/<格式>/`（各自独立的 `*.export-report.json` 与 `SHA256SUMS`，互不覆盖）。**失败语义**：开始导出前先删除该格式的旧文件；BLOCK/InputError/浏览器不可用 → 422/422/503，无文件可下载；状态只在内存里，服务停止即失效（磁盘产物与报告保留，不再可下载）。UNVERIFIED 照常下载但页面显示风险。PPTX 永远带 `POWERPOINT-RENDER` UNVERIFIED。

## 契约版本与迁移（v38）
版本只有一个来源：`pptx_engine.__version__`（= SKILL.md = README = pyproject = `web/*` 头注释）；契约号 `CONTRACT_VERSION = "38"` = `deck.schema.json` 的 `x-contract-version`；兼容下限 `CONTRACT_MIN = 33`。`deck-meta.schema_version` 可省略，写了必须在 `CONTRACT_MIN…CONTRACT_VERSION` 内（Python 判定；Schema 的 pattern 上限与 `x-contract-version` 必须与 `CONTRACT_VERSION` 同步修改，发行前人工核对一次）。
| 从 | 到 v36 需要做什么 |
| --- | --- |
| v33 / v34 的 deck | **无需修改**：新增字段（`narrative`、`data-claim/density/weight`、`data-scene`）全部可选，`meta` 与页面节点保持开放；未写 `data-claim` 只产生 `W-STORY` NOTE。建议补 `narrative` 与每页 `data-claim`，三维页补 `data-scene` |
| 导出产物 | 报告新增 `contract`、`story`；报告本身受 `#/$defs/report` 约束，不合规 = 退出码 1（`E-REPORT`） |
| v35 的 deck | **无需修改**：`narrative.gaps[]` 的字符串写法依旧合法；v36 新增结构化缺口 `{topic, assumption, impact, evidence_id}`（缺 assumption/impact 只产生 `W-STORY` NOTE）。已用 `registerMotion` 且自行监听 `deck:slide` 启停场景的 deck：删掉自己的启停，改为实现 `freeze` |
| v36 的 deck | **无需修改**（已用 v36 对照稿实测通过）。v37 新增全部可选：`meta.visual_concept`、`meta.typography`、`space_fusion.color_relation`、页面 `data-fusion`；缺省行为 = 不报错，只在缺 `visual_concept` 时给 `W-CONCEPT` NOTE；字体缺省 = 引擎默认映射并在报告 `fonts[].office_default` 披露 |
| v37 的 deck | **无需修改**。v38 新增全部可选：`narrative.problem` / `narrative.refutable_by` / `evidence[].tier`、`scene.motion.{trigger,easing,path,interrupt,reverse,reduced,fallback}`；新增 NOTE/UNVERIFIED 诊断码见下。**唯一的收紧**：`data-weight` 只接受 `light｜medium｜heavy`（Schema 早已如此，旧文档曾写 1–5；写数字的 deck 会 `E-SCHEMA`，请改为 light/medium/heavy）。报告新增 `pages[].legibility`；`$defs.report` 改为 `additionalProperties:false`，代码输出与 Schema 不一致会 `E-REPORT` |
| 不兼容改动 | 只能提升主契约号，并在此表登记迁移步骤；v38 没有新增不兼容的 deck 字段 |
v38 新增诊断码：`W-TYPE-SIZE`（文字实测 < 14 pt NOTE；< 12 pt UNVERIFIED）｜`W-CONTRAST`（文字/图表墨色与**真实截图像素**中位数的对比度低于 4.5:1，大字 3:1；NOTE）｜`W-ORPHAN`（末行只剩一个字；NOTE）｜`W-SCENE-FREEZE`（UNVERIFIED）｜`W-SCENE-LOOP` `W-SCENE-CAMERA` `W-SCENE-LIGHT`（NOTE）；`W-STORY` 增：缺 `narrative.problem`、缺 `refutable_by`、两页 `data-claim` 相同。
既有：`W-STORY`/`W-RHYTHM`（NOTE）、`E-STORY-REF`（BLOCK）、`E-SCENE`（BLOCK）、`W-SCENE-POSTER`（UNVERIFIED）、`E-REPORT`（BLOCK）。

## 发行前核对清单（人工，不属于正式包）
正式包不含任何验证脚本。发行前对真实文件树核对：Python 源文件 = 3 个｜`references/` = 8 份｜版本号一致（`pptx_engine.__version__` = SKILL.md = README.md = pyproject.toml = `web/*` 头注释 = Schema `$comment`）｜契约号一致（`CONTRACT_VERSION` = `x-contract-version` = `asset_types.json.contract_version`）｜文档里引用的每个路径都真实存在｜没有 tests/qa/cases/fixtures/eval/benchmark 目录与截图、报告、导出产物。核对的是文件事实；PowerPoint 实机、目标机字体、投影效果仍是 [人] 与 UNVERIFIED。

## v40 变更与诊断码
| 码 | 状态 | 含义 |
| --- | --- | --- |
| `FREEZE-PROVEN` | PASS | 某一个场景（scope 含 `scene {id}`）回报的 t = freeze.t，promise 已完成，画面稳定或不可测 |
| `FREEZE-PAGE` | PASS / NOTE | 整页所有场景都证明 = PASS；否则 NOTE“整页不宣称通过”（真正的失败由逐场景 Finding 承担） |
| `E-FREEZE-CONFLICT` | BLOCK | 场景回报的 t 与 freeze.t 矛盾（含 DKExport.settle 回报） |
| `E-FREEZE-FAILED` | BLOCK | 控制器 freeze 抛出异常或 Promise 被拒绝 |
| `E-FREEZE-TIMEOUT` | BLOCK | freeze 的 Promise 在限定时间内未完成 |
| `E-FREEZE-DECL` | BLOCK | `freeze.t` 与场景元素 `data-freeze-t` 同时声明且不一致 |
| `E-SCENE-ID` | BLOCK | 场景 id 重复，或 `data-scene` 不是合法 JSON |
| `W-FREEZE-UNPROVEN` | UNVERIFIED | 无控制器｜多场景页只有页级控制器｜只有 pause｜无回报｜freeze.t 未声明 |
| `W-UNSTABLE-SCENE` | UNVERIFIED | 冻结后 canvas 画面仍在变化 |
| `W-OBJPOS-UNPARSED` | UNVERIFIED | `object-position` 无法解析，已按 50% 50% 回退（披露，不静默） |
| `E-TABLE-FONT` | BLOCK | 表格字号 HTML ≠ PPTX（OOXML 回读） |
| `E-PUBLISH` / `E-WRITE` | BLOCK | 暂存或提交失败：不发布任何正式产物，已落盘文件被撤销 |

**发布协议**：构建 → 验证 → 暂存（`.stage-<pid>/`：产物、截图、报告、SHA256SUMS）→ 统一提交。任何 BLOCK 或必要写入失败：不发布正式产物，清除上次遗留的同名旧产物。提交顺序：产物 → 报告 → 截图 → `SHA256SUMS`（最后；它存在 = 提交完成）。
**权威来源**：版本 / 契约号 / 兼容下限 = `schemas/deck.schema.json`；依赖与 Chromium 基准 = `pyproject.toml`；诊断码枚举 = Schema `$defs.freeze_diagnosis`。独立 QA 位于包外，比对三者与代码是否漂移。
迁移（v39 → v40）：多场景页对每个 `data-scene` 元素各自 `registerMotion`；`schema_version` 范围 33–40。

## v39 变更与诊断码
| 码 | 状态 | 含义 |
| --- | --- | --- |
| `FREEZE-PROVEN` | PASS | 冻结回报的 t = freeze.t，且渲染循环已停止（截图逐字节稳定） |
| `W-FREEZE-UNPROVEN` | UNVERIFIED | 动态内容终态无法证明：只有 pause｜无 registerMotion｜无回报｜freeze.t 未声明 |
| `E-FREEZE-CONFLICT` | BLOCK | 回报的 t 与 freeze.t 矛盾（画面不是指定终态） |
| `TERMINAL-CONSISTENT` | PASS | 自然播放终态 = Reduced Motion 终态 = Export 截图 |
| `W-TERMINAL-DIFF` / `W-TERMINAL-PLAYBACK` | UNVERIFIED | 三个终态有差异 / 播放终点不确定或检查未完成 |
| `W-SCENE-TERMINAL` | UNVERIFIED | freeze.t 早于 motion.duration_s |
| `W-SCENE-REDUCED` | NOTE | motion.reduced = none |
迁移：v38 deck 无需改动即可导出（契约兼容下限不变，`schema_version` 范围 33–39）；使用 `registerMotion` 的场景请补 `freeze` 并 `return {t}`，否则报告会由 PASS 变为 UNVERIFIED——这是对 v38 “声明 data-freeze 即 NOTE” 误判的更正。独立 QA（案例、对照、证据）放在 Skill 包之外，不属于正式包。


## v41 变更与诊断码（当前）
| 领域 | v40 | v41 |
| --- | --- | --- |
| 冻结次数 | `go()`、`show()`、`settleSlide()` 各冻结一次，每页 2–3 次；PDF 再冻结一遍 | `Deck.settle` 唯一入口，每页恰好 1 次；PDF 复用快照（`PDF-FREEZE-REUSE`） |
| 完成语义 | 固定 140 / 450 / 700 ms；`stable:null` 仍可 PASS | 帧级探测 + `Deck.whenIdle`；`ack / settled / render` 三态；不可测 = UNVERIFIED / NOT_APPLICABLE |
| 异步任务 | 无任务 ID，迟到回报可能翻案 | `gen` + `AbortSignal` + 超时/取消记录，迟到回报丢弃 |
| 表格验证 | 整表中位色背景；回读只比整页最小字号 | 逐单元格取样（`fill-opaque` / `pixel-cell-padding` / `pixel-cell`）；逐表/逐格/逐 run 回读（`E-TABLE-CELL`、`TABLE-READBACK`） |
| 版本权威 | schema ↔ pyproject | schema ↔ pyproject ↔ SKILL.md ↔ README ↔ deck.js `CONTRACT`（`--doctor` 与运行时握手） |
- **状态口径补充**：`NOT_APPLICABLE` = 检查对该对象没有意义（不是 PASS，也不是 UNVERIFIED）；聚合与降级规则见 schema `x-status-semantics`。
- **新增诊断码**：`FREEZE-ONCE`｜`E-FREEZE-DUP`(BLOCK)｜`W-RENDER-UNVERIFIED`｜`W-FREEZE-CANCELLED`｜`E-IDLE-TIMEOUT`(BLOCK)｜`PDF-FREEZE-REUSE`｜`TABLE-READBACK`｜`E-TABLE-CELL`(BLOCK，定位到 slide · table id · cell rXcY · run · 字段)。
- **迁移（v40 → v41）**：`freeze_record.scenes[].stable` 仅为兼容别名；作者脚本无需改动即可运行，但 WebGL 场景会从“误 PASS”变为 UNVERIFIED，除非设 `preserveDrawingBuffer:true`；deck 旁的 `web/` 副本必须随 skill 更新。`schema_version` 范围 33–41。
- **旧契约标记**：本文件中标题含 v39 / v40 的小节是历史记录；与 v41 冲突时以 v41 与 `schemas/deck.schema.json` 为准。
- **独立 QA**（不在正式包内）：`python qa/run_qa.py --skill <skill 目录> --out <结果目录> [--baseline <旧版目录>]`。QA 只报告真实运行结果：PASS｜FAIL｜UNVERIFIED｜NOT_TESTED。PowerPoint 实机、真机触控、目标机字体永远不能由 Chromium 截图代替。

## v42 新增诊断码
BLOCK：`E-SCENE-CAMERA`（`focal_mm` 与 `fov` 矛盾｜`position`=`target`｜`path` t 不递增｜末帧超 `duration_s`｜声明 `path` 但 `motion` 为 static｜绕 target 累计方位角超 `range_deg`）｜`E-SCENE-BEATS`｜`E-SCENE-ASSET`（assets[] 文件不存在 / 越界）｜`E-SCENE-BUDGET`（资源 MB / 纹理边长超预算）。
UNVERIFIED：`W-SCENE-FALLBACK`（冻结诊断 `poster-fallback`）｜`W-RENDER-UNVERIFIED`（新增诊断 `tab-hidden`）｜`W-SCENE-TERMINAL`（freeze.t 早于 camera.path 末帧）。
NOTE：`W-SCENE-SPACE` `W-SCENE-DEPTH` `W-SCENE-TEXT` `W-SCENE-MATERIAL` `W-SCENE-GLASS` `W-SCENE-BUDGET` `W-SCENE-CAMERA`（无 path 的 camera.motion）`W-SCENE-BEATS`｜整稿：`W-DECK-LIGHT` `W-DECK-CAMERA`。
契约 42 与 41 的差异只增不减（`CONTRACT_MIN` 仍为 33）：新增的 `data-scene` 字段全部可选，旧稿照常导出。
