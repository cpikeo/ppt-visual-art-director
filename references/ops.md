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
| `web/deck.js` | 演示运行时：导航、动效控制、`Deck.settle` 冻结、下载面板（浏览器内；`CONTRACT` 与 Schema 相等） |
| `web/deck.css` | 运行时样式（引擎；deck 外观写在 deck 自己的 `<style>`） |
| `web/chart.js` | `data-chart` → SVG；图表取色与轴范围的唯一实现 |
| `web/extract.js` | 导出期 DOM → 节点表（Chromium 内运行的测量脚本，不是第二套服务端运行时） |
| `web/scene.js` | `data-scene` → Three.js 场景：镜头 / 光 / 材质 / 预算，逐场景注册 `registerMotion`；`export.py` 不读取它，由 deck 通过 `<script>` 加载 |
| `web/template.html` | 新 deck 的起点 |

依赖方向 export → browser → pptx_engine。pptx_engine 不碰浏览器与磁盘决策。**Python 源文件总数 ≤ 3**（含测试与 `__init__.py`）；QA 只用现有入口、Shell、Node 与浏览器自动化。

## 二、退出码
`0` 无 BLOCK（可含 UNVERIFIED，见报告）｜`1` 工程阻断（BLOCK；被阻断的产物**不发布**，且**清除上一次遗留的同名旧产物**，报告 `stale_removed` 列出；含未预期异常 `E-INTERNAL`）｜`2` 参数、配置或输入错误（含 deck-meta 或实测 `.slide` 不是 16:9 的旧稿）｜`4` 环境不可验证（Chromium 起不来，或导出中途崩溃/被关闭 `E-BROWSER-CRASH`；不发布任何产物，可重试）。
`.slide` 实测：不是 16:9 → 2；是 16:9 但不是 1280×720 → 1（`E-CANVAS`）。

## 二′、`--doctor`
输出 JSON，三段：环境（`chromium` `webgl` `cjk_fonts` `cjk_serif_fonts` 或 `error`）｜`lock`（本机依赖与 Chromium 对 `pyproject.toml` 的锁定比对；`SKILL.md` / README / pyproject / `web/deck.js` 的版本与契约号对 Schema 的比对，漂移写入 `lock.drift`）｜`package`（发行包自检：`web/*.js` 与 `web/deck.css` 头注释第一行的版本号 = `x-skill-version`；README「发行文件结构」文件树与磁盘一致——所列文件必须存在、所列目录下的文件与子目录必须全部登记；Python 源文件总数 = 3）。
退出码：发行物自身不一致（`lock.drift` 或 `package.mismatches` 非空）→ `1`，列出每一条；否则浏览器起不来 → `4`；否则 `0`。本机依赖版本与锁定值不同只在 `lock.mismatches` 报告，不改变退出码。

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

正式包只含（v38 目标结构，**不含任何测试、案例、QA、基准或开发报告**）：`SKILL.md`、`references/`、`schemas/`、`web/`、`scripts/`（3 个 .py）、`pyproject.toml`、`LICENSE`、`README.md`。QA 样稿、测试脚本、开发报告、案例与截图不入包。版本号一致性由 `export.py --doctor` 核对（见下「--doctor」）。

## 本地预览与导出服务（`serve`，v35）
`python scripts/export.py serve deck.html --out dist [--host 127.0.0.1 --port 8765 --name NAME --root DIR --scale 2]`：浏览器里的静态 HTML 不能调用本机 Python，所以由 `export.py` 内置一个只绑回环地址的 HTTP 服务（标准库，**不新增 Python 文件，不引入服务框架**），页面下载面板（`web/deck.js`）通过它调用**同一个 `run()`**。
| 接口 | 作用与约束 |
| --- | --- |
| `GET /`、`/<deck>.html`、`/web/*`、deck 目录内白名单扩展名资源 | 只服务启动时固定的 deck 与根目录；不列目录、不碰点文件/`.py`、不碰输出目录；路径穿越一律 4xx |
| `GET /api/session` | 令牌 + 三种格式的当前状态（仅同源；伪造 Host/跨站 → 403） |
| `POST /api/export/<editable-pptx｜image-pptx｜pdf>` | 格式只取自路径白名单，请求体被忽略（不接受任何路径/文件参数）；需 `Origin` = 本服务、`X-DK-Token`；同时只跑一个导出，另一个得 409 |
| `GET /download/<格式>?t=令牌` | 仅当本会话该格式 `done` 且非 BLOCK，且磁盘文件 SHA-256 与报告一致；`Content-Disposition: attachment`，正确 MIME，`X-DK-Verdict`、`X-DK-SHA256` |
安全：只允许 `127.0.0.1/localhost/::1`（其他地址拒绝启动）；Host 白名单防 DNS rebinding；Origin + 令牌防跨站；响应 `no-store`、`nosniff`、`same-origin`。**输出布局**：每种格式一个子目录 `dist/<格式>/`（各自独立的 `*.export-report.json` 与 `SHA256SUMS`，互不覆盖）。**失败语义**：开始导出前先删除该格式的旧文件；BLOCK/InputError/浏览器不可用 → 422/422/503，无文件可下载；状态只在内存里，服务停止即失效（磁盘产物与报告保留，不再可下载）。UNVERIFIED 照常下载但页面显示风险。PPTX 永远带 `POWERPOINT-RENDER` UNVERIFIED。

## 契约版本与迁移
版本与契约号都不在本文件手写：发行版本 = `deck.schema.json` 的 `x-skill-version`（`pptx_engine.__version__`、SKILL.md、README、pyproject、`web/*` 头注释必须相等）；契约号 = `x-contract-version` = `pptx_engine.CONTRACT_VERSION` = `web/deck.js` 的 `CONTRACT`；兼容下限 = `x-contract-min` = `CONTRACT_MIN`。`deck-meta.schema_version` 可省略，写了必须落在兼容下限与当前契约号之间（Python 判定；Schema 的 pattern 上限随 `x-contract-version` 同步）。这些由 `python scripts/export.py --doctor` 比对（见下「--doctor」），不靠人工记数字。
| 从 | 到 v36 需要做什么 |
| --- | --- |
| v33 / v34 的 deck | **无需修改**：新增字段（`narrative`、`data-claim/density/weight`、`data-scene`）全部可选，`meta` 与页面节点保持开放；未写 `data-claim` 只产生 `W-STORY` NOTE。建议补 `narrative` 与每页 `data-claim`，三维页补 `data-scene` |
| 导出产物 | 报告新增 `contract`、`story`；报告本身受 `#/$defs/report` 约束，不合规 = 退出码 1（`E-REPORT`） |
| v35 的 deck | **无需修改**：`narrative.gaps[]` 的字符串写法依旧合法；v36 新增结构化缺口 `{topic, assumption, impact, evidence_id}`（缺 assumption/impact 只产生 `W-STORY` NOTE）。已用 `registerMotion` 的 deck：不再自行监听 `deck:slide` 启停场景（规则见 `craft.md` 总表），改为实现 `freeze` |
| v36 的 deck | **无需修改**（已用 v36 对照稿实测通过）。v37 新增全部可选：`meta.visual_concept`、`meta.typography`、`space_fusion.color_relation`、页面 `data-fusion`；缺省行为 = 不报错，只在缺 `visual_concept` 时给 `W-CONCEPT` NOTE；字体缺省 = 引擎默认映射并在报告 `fonts[].office_default` 披露 |
| v37 的 deck | **无需修改**。v38 新增全部可选：`narrative.problem` / `narrative.refutable_by` / `evidence[].tier`、`scene.motion.{trigger,easing,path,interrupt,reverse,reduced,fallback}`；新增 NOTE/UNVERIFIED 诊断码见下。**唯一的收紧**：`data-weight` 只接受 `light｜medium｜heavy`（Schema 早已如此，旧文档曾写 1–5；写数字的 deck 会 `E-SCHEMA`，请改为 light/medium/heavy）。报告新增 `pages[].legibility`；`$defs.report` 改为 `additionalProperties:false`，代码输出与 Schema 不一致会 `E-REPORT` |
| 不兼容改动 | 只能提升主契约号，并在此表登记迁移步骤；v38 没有新增不兼容的 deck 字段 |
v38 新增诊断码：`W-TYPE-SIZE`（文字实测 < 14 pt NOTE；< 12 pt UNVERIFIED）｜`W-CONTRAST`（文字/图表墨色与**真实截图像素**中位数的对比度低于 4.5:1，大字 3:1；NOTE）｜`W-ORPHAN`（末行只剩一个字；NOTE）｜`W-SCENE-FREEZE`（UNVERIFIED）｜`W-SCENE-LOOP` `W-SCENE-CAMERA` `W-SCENE-LIGHT`（NOTE）；`W-STORY` 增：缺 `narrative.problem`、缺 `refutable_by`、两页 `data-claim` 相同。
既有：`W-STORY`/`W-RHYTHM`（NOTE）、`E-STORY-REF`（BLOCK）、`E-SCENE`（BLOCK）、`W-SCENE-POSTER`（UNVERIFIED）、`E-REPORT`（BLOCK）。

## 发行前核对清单（人工，不属于正式包）
正式包不含任何验证脚本。发行前对真实文件树核对：Python 源文件 = 3 个｜`references/` = 8 份｜版本号与契约号一致（`export.py --doctor` 的 `lock` 与 `package` 两段；`asset_types.json.contract_version` 与 Schema 相等仍需人工核对）｜README 文件树与磁盘一致（`package.tree`）｜文档里引用的每个路径都真实存在｜没有 tests/qa/cases/fixtures/eval/benchmark 目录与截图、报告、导出产物。核对的是文件事实；PowerPoint 实机、目标机字体、投影效果仍是 [人] 与 UNVERIFIED。

## 冻结、终态与表格诊断码（现行；协议见 `web.md`「当前契约」）
| 码 | 状态 | 含义 |
| --- | --- | --- |
| `FREEZE-PROVEN` | PASS | 某一场景回报的 t = freeze.t，Promise 已完成，ack / settled / render 满足 PASS 条件 |
| `FREEZE-PAGE` | PASS / NOTE | 整页所有场景都证明 = PASS；否则 NOTE“整页不宣称通过” |
| `FREEZE-ONCE` / `E-FREEZE-DUP` | PASS / BLOCK | 每页冻结恰好 1 次 / 重复冻结 |
| `PDF-FREEZE-REUSE` | NOTE | PDF 复用既有终态快照 |
| `E-FREEZE-CONFLICT` | BLOCK | 回报的 t 与 freeze.t 矛盾 |
| `E-FREEZE-FAILED` / `E-FREEZE-TIMEOUT` | BLOCK | freeze 抛错或 Promise 被拒绝 / 限定时间内未完成 |
| `E-FREEZE-DECL` | BLOCK | `freeze.t` 与场景元素 `data-freeze-t` 同时声明且不一致 |
| `E-SCENE-ID` | BLOCK | 场景 id 重复，或 `data-scene` 不是合法 JSON |
| `E-IDLE-TIMEOUT` | BLOCK | `Deck.whenIdle` 超时 |
| `W-FREEZE-UNPROVEN` | UNVERIFIED | 无控制器｜多场景页只有页级控制器｜只有 pause｜无回报｜freeze.t 未声明 |
| `W-RENDER-UNVERIFIED` / `W-UNSTABLE-SCENE` | UNVERIFIED | 渲染结果不可验证（WebGL 缓冲不可读、Canvas 空白）/ 冻结后 canvas 仍在变化 |
| `W-FREEZE-CANCELLED` | UNVERIFIED | 冻结任务被取消或超时，迟到回报已丢弃 |
| `TERMINAL-CONSISTENT` | PASS | 自然播放终态 = Reduced Motion 终态 = Export 截图 |
| `W-TERMINAL-DIFF` / `W-TERMINAL-PLAYBACK` | UNVERIFIED | 三个终态有差异 / 播放终点不确定或检查未完成 |
| `W-SCENE-TERMINAL` | UNVERIFIED | freeze.t 早于 motion.duration_s |
| `W-SCENE-REDUCED` | NOTE | motion.reduced = none |
| `W-OBJPOS-UNPARSED` | UNVERIFIED | `object-position` 无法解析，已按 50% 50% 回退（披露） |
| `E-TABLE-CELL` / `TABLE-READBACK` | BLOCK / PASS | OOXML 逐表/逐格/逐 run 回读，错误定位到 页·表·格·run·字段 / 回读汇总 |
| `E-PUBLISH` / `E-WRITE` | BLOCK | 暂存或提交失败：不发布任何正式产物，已落盘文件被撤销 |

**状态补充**：`NOT_APPLICABLE` = 检查对该对象没有意义（不是 PASS，也不是 UNVERIFIED）；聚合与降级规则见 Schema `x-status-semantics`。
**发布协议**：构建 → 验证 → 暂存（`.stage-<pid>/`：产物、截图、报告、SHA256SUMS）→ 统一提交。任何 BLOCK 或必要写入失败：不发布正式产物，清除上次遗留的同名旧产物。提交顺序：产物 → 报告 → 截图 → `SHA256SUMS`（最后；它存在 = 提交完成）。
**权威来源**：版本 / 契约号 / 兼容下限 = `schemas/deck.schema.json`；依赖与 Chromium 基准 = `pyproject.toml`；冻结诊断码枚举 = Schema `$defs.freeze_diagnosis`。**诊断码以代码为准**：文档里出现、代码里不存在的码必须删除（旧码 E-TABLE-FONT 已于 v41 由 `E-TABLE-CELL` 取代）。独立 QA 位于包外：只报告真实运行结果（PASS｜FAIL｜UNVERIFIED｜NOT_TESTED），PowerPoint 实机、真机触控、目标机字体不能由 Chromium 截图代替。
