> 何时读：导出、发行、字体落地、读取既有 PPTX、读报告、排查退出码时。

# 导出与验收（三个 Python 文件）

```bash
pip install -e .  &&  python -m playwright install chromium     # 依赖只在 pyproject.toml
python scripts/export.py --doctor                             # 发行包自检 + 环境诊断
python scripts/export.py editable-pptx|image-pptx|pdf|all deck.html --out dist [--name N] [--root DIR] [--scale 2] [--ea-font "Microsoft YaHei"] [--screenshots]
```

## 一、文件职责
| 文件 | 职责 |
| --- | --- |
| `scripts/export.py` | 唯一 CLI；参数；任务编排；路径安全（输入必须是 .html、`--root` 内；`--out` 不得是根、deck 的上级、skill 目录自身及其上级、`scripts/` `web/` `references/` `schemas/` `.git/` 之内或符号链接）；原子写入；报告；SHA-256；`--doctor` 退出码裁决 |
| `scripts/browser.py` | Chromium；资源锁；页面枚举前置校验；确定性定格；DOM 提取；截图；栅格层隔离截图；PDF 打印渲染；响应式 16:9 检查；`doctor` 与发行包自检 `package_status` |
| `scripts/pptx_engine.py` | 画幅常量与数据模型（`Finding`）；Schema 校验；资产与图表检查；字体映射；可编辑 / 图像型 PPTX；PPTX/PDF/PNG 完整性验证；PDF 渲染对照 |
| `web/deck.js` `web/deck.css` | 演示运行时（`CONTRACT` 与 Schema 相等）与引擎样式 |
| `web/chart.js` | `data-chart` → SVG；图表取色与轴范围的唯一实现 |
| `web/extract.js` | 导出期 DOM → 节点表（Chromium 内运行的测量脚本，不是第二套服务端运行时） |
| `web/scene.js` | `data-scene` → Three.js 场景；`export.py` 不读取它，由 deck 通过 `<script>` 加载 |
| `web/template.html` | 唯一冷启动模板：结构与占位，不是固定风格 |

依赖方向 export → browser → pptx_engine。**Python 源文件总数 = 3**（含测试与 __init__ 文件，由 `--doctor` 核对）。

## 二、退出码
`0` 无 BLOCK（可含 UNVERIFIED）｜`1` 工程阻断（BLOCK；被阻断的产物**不发布**，并清除上一次遗留的同名旧产物，报告 `stale_removed` 列出；含未预期异常 `E-INTERNAL`）｜`2` 参数、配置或输入错误（含 deck-meta 或实测 `.slide` 不是 16:9、页面枚举非法 `E-SCHEMA`）｜`4` 环境不可验证（Chromium 起不来，或导出中途崩溃 `E-BROWSER-CRASH`；不发布任何产物，可重试）。
`.slide` 实测：不是 16:9 → 2；是 16:9 但不是 1280×720 → 1（`E-CANVAS`）。

**页面枚举前置校验**：加载 deck 后、截图、冻结、节点提取与导出之前，逐页检查 `data-role` open｜build｜turn｜breathe｜hold｜close、`data-density` low｜medium｜high、`data-weight` light｜medium｜heavy、`data-motion` stillness｜hybrid｜motion（枚举读自 Schema `$defs.extract` 页面记录，Python 与 Schema 同源）。非法值立即 `E-SCHEMA`、退出码 2，报页码、属性名、实际值与合法值列表，不执行后续任何导出步骤。

## 三、`--doctor`
输出 JSON：环境（`chromium` `webgl` `cjk_fonts` `cjk_serif_fonts` 或 `error`）｜`lock`（本机依赖与 Chromium 对 `pyproject.toml` 的比对；SKILL / README / pyproject / `web/deck.js` 的版本与契约号对 Schema 的比对，漂移写入 `lock.drift`）｜`package`（发行包自检）。
`package` 逐项检查：①Schema 版本与契约号一致；②SKILL / README / pyproject / `web/` 文件头版本 = `x-skill-version`；③README「发行文件结构」逐文件登记与真实发行文件（含 Git 跟踪文件）一致，缺登记或多登记都报具体路径；④Python 源文件 = 3；⑤反引号相对路径：扫描 SKILL、README、`references/`、`web/template.html`、`schemas/` 中的反引号路径，文件与目录须真实存在，Schema fragment 先剥离，路径归一化，忽略 URL、CLI 参数、CSS 类名与 Schema 字段；白名单只允许标注「包外」的用户输入、输出与外部工作环境路径（常量在 `scripts/browser.py` 顶部，每项附原因）；⑥排印数值单一来源：除 `references/craft.md` 外，文件不得出现 pt 字号数值（仅限顶部常量白名单中带理由的片段）；⑦必要运行时文件完整。
退出码：发行物自身不一致（`lock.drift` 或 `package.mismatches` 非空）→ `1`，逐条列出（源文件、引用路径、原因）；否则浏览器起不来 → `4`；否则 `0`。本机依赖版本与锁定值不同只在 `lock.mismatches` 报告，不改变退出码。

## 四、状态口径
**PASS｜BLOCK｜UNVERIFIED**，另有 NOTE（只提示，不参与门禁）。UNVERIFIED 永远不是 PASS。**Microsoft PowerPoint 实机未验证 = UNVERIFIED**（LibreOffice、WPS、Keynote 的结果不能替代）。`NOT_APPLICABLE` = 检查对该对象没有意义（不是 PASS，也不是 UNVERIFIED）；聚合与降级规则见 Schema `x-status-semantics`。

## 五、报告与哈希
`<name>.export-report.json`：工具版本、画布契约、浏览器版本、视口与 device_scale_factor、参数、deck 的 SHA-256 与本地资源哈希、逐页状态、三个任务各自的 findings、disclosures、字体映射、产物清单；受 Schema `$defs.report` 约束，不合规 = `E-REPORT`。`SHA256SUMS` 以磁盘实况为准，覆盖该名称下全部现存交付物与报告。`--screenshots` 把每页定格截图写到 `<out>/screenshots/`（与图像型 PPTX 嵌入图字节一致，供 [人] 视觉评审）。逐页 `stable_attempts` = 取得连续 3 张字节一致截图所用次数（最多 8 次；仍不稳定 = `W-UNSTABLE`）。局部图像逐项写入 `disclosures.W-RASTER`。设置 `SOURCE_DATE_EPOCH` 后，PPTX 时间戳与 PDF 的 CreationDate/ModDate 被固定，同一输入重复导出的可编辑 PPTX 与 PDF 字节一致；图像型 PPTX 依赖 Chromium 截图，跨次运行的字节一致只是观察结果，不是保证。
**发布协议**：构建 → 验证 → 暂存（`.stage-<pid>/`）→ 统一提交；任何 BLOCK 或必要写入失败：不发布正式产物，清除上次遗留的同名旧产物；提交顺序：产物 → 报告 → 截图 → `SHA256SUMS`（最后；它存在 = 提交完成）。

**发布是事务（v44）**：产物先在 `<out>/.stage-<pid>/` 暂存并验证，全部通过才提交；被替换或被清除的旧文件先移入暂存区备份，提交中途失败则撤销本次落盘文件并**还原旧文件**（`SHA256SUMS` 始终与磁盘一致），还原失败会逐项报告；`SHA256SUMS` 最后提交。`serve` 的下载接口对**即将发送的那份字节**计算 SHA-256 并与报告比对，校验与交付之间不再读第二次磁盘。

## 六、三条独立验证
- **可编辑 PPTX**：zip/XML/关系完整；`sldSz` = 12192000×6858000 且无 `type`；页数；原生对象计数；无整页单图；字体映射；PowerPoint = UNVERIFIED。
- **图像型 PPTX**：每页恰一张全幅 PNG、无文字对象、精确铺满无裁切；图像 ≥ 2560×1440 且精确 16:9；嵌入图 SHA-256 与 HTML 定格截图一致。
- **PDF**：页数 = 页数；`MediaBox` 960×540 pt；可提取文字且页标题可检索；无整页位图；PDFium 渲染与 HTML 截图平均差（经验阈值 12/255，超出 = UNVERIFIED）。
三者互不推断。

## 七、字体
**映射**：`deck-meta.typography`（`ea_serif` `ea_sans` `latin_serif` `latin_sans`）是作者对 PPTX 字体映射的声明，优先级 `--ea-font` ＞ typography ＞ 引擎默认；报告 `fonts[]` 含 `office_default`。PPTX 每个槽位一个字体：中文取 CSS 栈里第一个 CJK 字体并映射——黑体系（Noto Sans CJK/SC、思源黑体、苹方、HarmonyOS）→ `Microsoft YaHei`，宋体系 → `SimSun`；拉丁字体取栈中第一个具名非通用字体，通用族 → Arial / Times New Roman / Consolas。未映射的具名字体原样写入，目标机是否安装 = UNVERIFIED（`FONT-SUBSTITUTION`）。PPTX 不嵌入字体。`FONT-SUBSTITUTION` 写明 CSS 首选字体与 PPTX 字体不同的数量：字形、宽度、字重必然不同，这是有损映射，不是 bug。`--doctor` 与导出前同时探测中文无衬线与**衬线**字体；声明了衬线却没有安装 → `W-FONT-RENDER`（UNVERIFIED），因为截图、PDF、图像型 PPTX 里的衬线由回退字体绘制。
**PDF 文字**：Chromium 对部分 OTF/CFF 中文字体会把个别汉字写成康熙部首（如“角”“走”），视觉正确但字面检索失败；报告 `W-PDF-RADICALS`，标题检索检查已容错。

**字体获取与子集化（字体属于用户稿件资源，不是 Skill 包依赖，包内不含任何字体文件）**
1. **官方来源**：Noto Sans SC / Noto Serif SC 取自 Google Fonts（https://fonts.google.com/noto）或官方仓库 https://github.com/notofonts/noto-cjk 的发布包；思源黑体 / 思源宋体（Source Han Sans / Serif）同源，见 https://github.com/adobe-fonts 。以下载包附带的许可文本为准。
2. **OFL 许可**：SIL Open Font License 1.1 允许免费使用、嵌入、再分发与子集化，字体本身不得单独出售；子集或实例化产物可能构成 OFL 意义上的修改版，须随附许可文本并遵守保留字体名称条款。系统字体（微软雅黑、苹方、宋体等）不得随稿分发。以上不是法律意见。
3. **按实际用字生成 WOFF2 子集**（`fonttools` 与 `brotli` 仅在作者本机使用，不属于本包依赖）：
```bash
pip install fonttools brotli
# ① 从 deck.html 抽取实际用字
python - <<'PY'
import re, html
t = open("deck.html", encoding="utf-8").read()
t = re.sub(r"<(script|style)\b.*?</\1>", "", t, flags=re.S)
chars = sorted(set(html.unescape(re.sub(r"<[^>]+>", "", t))) | set("0123456789%.,:;()-+/×¥$ ") - set("\n\r\t"))
open("chars.txt", "w", encoding="utf-8").write("".join(chars))
PY
# ② 可变字体先固定字重（静态字体跳过）
fonttools varLib.instancer NotoSansSC-VF.ttf wght=400 -o NotoSansSC-400.ttf
fonttools varLib.instancer NotoSansSC-VF.ttf wght=600 -o NotoSansSC-600.ttf
# ③ 子集化为 WOFF2
pyftsubset NotoSansSC-400.ttf --text-file=chars.txt --flavor=woff2 --layout-features='*' --no-hinting --output-file=fonts/NotoSansSC-400.subset.woff2
pyftsubset NotoSansSC-600.ttf --text-file=chars.txt --flavor=woff2 --layout-features='*' --no-hinting --output-file=fonts/NotoSansSC-600.subset.woff2
```
衬线字体同法处理（Noto Serif SC）。产物放在用户稿件目录的 `fonts/` 下，字重只用 400 / 600。
4. **CSS 使用**（写在 `deck.html` 的 `<style>` 内，路径相对 deck 目录）：
```css
@font-face{font-family:"Noto Sans SC";font-weight:400;font-display:block;src:url("fonts/NotoSansSC-400.subset.woff2") format("woff2")}
@font-face{font-family:"Noto Sans SC";font-weight:600;font-display:block;src:url("fonts/NotoSansSC-600.subset.woff2") format("woff2")}
```
子集只含当前用字：改稿增字后必须重新生成，否则新字渲染为回退字体。
5. **缺失与替代的披露**：没有随稿字体或渲染机缺字体时，交付回复与 `aside.notes` 必须写明——使用了哪些字体、是否随稿、许可、PPTX 映射到的字体、替代链，以及“目标机字体与 PowerPoint 渲染 = UNVERIFIED”；截图含回退字体时不得宣称与目标机一致。

## 八、读取既有 PPTX（重做路径）
原稿只读不改，内容当素材，最终回到 `deck.html`。以下命令用 python-pptx（已是本包依赖）提取，输出结构化清单到 `inventory.json`；提取逻辑只在这里，不另建文件：
```bash
python - original.pptx > inventory.json <<'PY'
import json, re, sys
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE as T
prs = Presentation(sys.argv[1])
def walk(shapes):
    for sh in shapes:
        if sh.shape_type == T.GROUP:
            yield from walk(sh.shapes)
        else:
            yield sh
inv = {"slide_size_emu": [prs.slide_width, prs.slide_height], "slides": [],
       "classification": {"fact": [], "inference": [], "opinion": [], "unknown": []}}
for i, s in enumerate(prs.slides, 1):
    title = s.shapes.title
    rec = {"slide": i, "title": title.text_frame.text.strip() if title is not None and title.has_text_frame else None,
           "texts": [], "tables": [], "charts": [], "images": [], "notes": "", "other": []}
    for sh in walk(s.shapes):
        pos = [sh.left, sh.top, sh.width, sh.height]
        if getattr(sh, "has_table", False) and sh.has_table:
            rec["tables"].append([[c.text for c in r.cells] for r in sh.table.rows])
        elif getattr(sh, "has_chart", False) and sh.has_chart:
            ch = sh.chart
            try:
                cats = [str(c) for c in ch.plots[0].categories]
            except Exception:
                cats = []
            rec["charts"].append({"type": str(ch.chart_type), "categories": cats,
                                  "series": [{"name": se.name, "values": list(se.values)} for p in ch.plots for se in p.series]})
        elif sh.shape_type == T.PICTURE:
            rec["images"].append({"name": sh.name, "pos_emu": pos, "content_type": sh.image.content_type})
        elif sh.has_text_frame and sh.text_frame.text.strip():
            if title is None or sh.shape_id != title.shape_id:
                rec["texts"].append(sh.text_frame.text.strip())
        else:
            rec["other"].append({"name": sh.name, "type": str(sh.shape_type)})
    if s.has_notes_slide:
        rec["notes"] = s.notes_slide.notes_text_frame.text
    inv["slides"].append(rec)
    # 分类脚手架（机械初筛，须由人或 AI 复核）：含数字且本页没有来源标记 → unknown 候选；其余待分类
    blob = [t for t in rec["texts"] + [rec["title"] or ""] if t]
    has_src = any(re.search(r"来源|出处|资料|Source|数据截至", t) for t in blob) or bool(rec["notes"] and re.search(r"来源|出处|Source", rec["notes"]))
    for t in blob:
        bucket = "unknown" if (re.search(r"\d", t) and not has_src) else "inference"
        inv["classification"][bucket].append({"slide": i, "text": t[:120], "needs_review": True})
json.dump(inv, sys.stdout, ensure_ascii=False, indent=1)
PY
```
**分类规则**（人或 AI 逐条复核后写入 `deck-meta.narrative.evidence[].kind`）：事实 = 可核对且有来源（来源写进 `source` 并指向 `slide`）｜推断 = 写明依据｜观点 = 不借数字撑场｜未知 = 来源缺失。**原稿数字缺少可靠来源一律标 unknown 并登记到 `narrative.gaps`，不得补造来源和结论。**
**可能丢失或读不到的信息（须在交付回复披露）**：动画与切换效果｜母版与版式（只读到形状，读不到继承的样式）｜嵌入字体｜SmartArt｜部分特殊对象（OLE、3D 模型、墨迹）｜外部链接与链接对象｜隐藏页与批注（需另行检查）｜图表的自定义格式。图片只记录位置与类型，使用前须核实权利。

## 九、诊断码
`E-CANVAS` 画幅｜`E-SCHEMA` 契约与页面枚举｜`E-RUNTIME` 页面未就绪｜`E-RESOURCE` 外部/越界资源｜`E-IMAGE` 图片未加载｜`E-FONT` 字体超时｜`E-CHART` 图表解析/颜色｜`E-OVERFLOW` 文字越出画布｜`E-ASSET` 资产（生成图作证据、Schema）｜`E-MOTION-STATE` 终态动效未稳定｜`E-FREEZE-HOOK`｜`E-VIDEO`｜`E-OOXML`｜`E-PAGES`｜`E-IMAGE-PPTX`｜`E-FAKE-EDITABLE`｜`E-REPORT`｜`E-WRITE`｜`E-INTERNAL`；`E-BROWSER-CRASH`（退出码 4）；`E-STORY-REF`、`E-SCENE`（BLOCK）。
UNVERIFIED：`W-DYNAMIC` `W-LOOP-FROZEN` `W-UNSTABLE` `W-RIGHTS` `FONT-SUBSTITUTION` `POWERPOINT-RENDER` `W-FONT-RENDER` `W-SCENE-FREEZE` `W-SCENE-POSTER`；`W-TYPE-SIZE`（低于总表·非信息 chrome 下限 UNVERIFIED，低于总表·信息性文字下限 NOTE）。
NOTE / 披露：`W-ASSET` `W-ASSET-LEGACY` `W-FX` `W-RASTER` `W-SEAM` `W-BLEED` `W-FUSION` `W-CONCEPT` `W-STORY` `W-RHYTHM` `W-CONTRAST`（阈值见总表·对比度）`W-ORPHAN` `W-SCENE-LOOP` `W-SCENE-CAMERA` `W-SCENE-LIGHT` `W-CHART-DEFAULT-PALETTE`（使用了默认色板，craft.md 禁止直接套用；不阻断导出）。这些只报告可测量事实，不判断美丑。**诊断码以代码为准**：文档里出现、代码里不存在的码必须删除。。v44.1 图表与排印新增：`W-CHART-NATIVE-DIFF`（原生图表与 HTML 表达不等价，列出差异项）`W-CHART-PIE-CATEGORIES` `W-CHART-MISSING`（饼 / 环 > 5 类）`W-CHART-TRUNCATED-AXIS`（已声明的截轴）`W-PUNCT`（避头尾）；`E-CHART` 另含：数据被轴裁切、截轴未声明、重名、非法组合（stacked / horizontal / direct / reference 与图类型不符）、`highlight` 无匹配、容器过小

**冻结、终态与表格诊断码**（协议见 `web.md`「当前契约」；枚举 = Schema `$defs.freeze_diagnosis`）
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
| `E-POSTER` | BLOCK | 场景已降级为 poster，但 `<img data-scene-for>` 缺失或未加载（降级后区域为空） |
| `W-POSTER-UNVERIFIED` | UNVERIFIED | poster 证据不全：不可见 / 尺寸不足 / 分辨率过低 / 不稳定 / 纯色 / 整页截图区域缺失、空白或与原图不符 |
| `W-SCENE-DEGRADED` | NOTE | 场景以 poster 呈现：画面是静态图，3D 渲染未被验证（与 `FREEZE-PROVEN` 并存，不矛盾） |
| `W-SCENE-BUDGET-DEGRADED` | NOTE | 场景预算降级：有实测下降的步骤数 / 无效步骤数 / 实测 usage（`freeze.scenes[].budget`） |
| `W-SCENE-OVERBUDGET` | NOTE | 场景仍超预算（`over`）、因超限降级为 poster、或 `on_exceed=warn`：超预算记录保留，不被降级掩盖 |
| `W-SCENE-BUDGET` | NOTE | 3D 场景未声明 `budget.max_triangles`（几何层无预算；其余层各自声明） |
| `W-FREEZE-CANCELLED` | UNVERIFIED | 冻结任务被取消或超时，迟到回报已丢弃 |
| `TERMINAL-CONSISTENT` | PASS | 自然播放终态 = Reduced Motion 终态 = Export 截图 |
| `W-TERMINAL-DIFF` / `W-TERMINAL-PLAYBACK` | UNVERIFIED | 三个终态有差异 / 播放终点不确定或检查未完成 |
| `W-SCENE-TERMINAL` | UNVERIFIED | freeze.t 早于 motion.duration_s |
| `W-SCENE-REDUCED` | NOTE | motion.reduced = none |
| `W-OBJPOS-UNPARSED` | UNVERIFIED | `object-position` 无法解析，已按 50% 50% 回退（披露） |
| `E-TABLE-CELL` / `TABLE-READBACK` | BLOCK / PASS | OOXML 逐表/逐格/逐 run 回读，错误定位到 页·表·格·run·字段 / 回读汇总 |
| `CHART-READBACK` | BLOCK / PASS / UNVERIFIED | 原生图表读回类别、系列名、每个数据点（`null` 必须读回为空）与 `chart_spec` 比较；只比数据不比外观（外观差异见 `native_diff`）；读回自身失败 = UNVERIFIED |
| `E-PUBLISH` / `E-WRITE` | BLOCK | 暂存或提交失败：不发布任何正式产物，已落盘文件被撤销 |

## 十、发行与版本
**正式包只含**：`SKILL.md`、`README.md`、`LICENSE`、`pyproject.toml`、`references/`（8 份）、`schemas/`（2 份）、`scripts/`（3 个 .py）、`web/`（5 个运行时文件 + 唯一模板）。不含 tests、qa、案例、示例、fixtures、eval、benchmark、截图、报告、字体、图片、视频、3D 模型。新增任何文件须证明：运行必需、现有文件无法承载、不产生重复职责、不增加依赖、不违背轻量化。
**版本与契约号不在其他文件手写**：发行版本 = `deck.schema.json` 的 `x-skill-version`（`pptx_engine.__version__`、SKILL.md、README、pyproject、`web/` 文件头必须相等）；契约号 = `x-contract-version` = `pptx_engine.CONTRACT_VERSION` = `web/deck.js` 的 `CONTRACT`；兼容下限 = `x-contract-min`。`deck-meta.schema_version` 可省略，写了必须落在兼容下限与当前契约号之间；Schema 的 `pattern` 与该区间由 `--doctor` 逐值核对（v42 曾漏写 42）。`--doctor` 另核对：asset_types 契约号、web/ 的 version 字面量、README 当前发行记录、Schema budget 字段 = scene.js 实际读取字段、诊断码枚举 = `DeckPage.DIAG`、chart 表格字号 ≥ 信息性文字下限、行距数值只在 craft.md 总表出现。`schemas/asset_types.json` 的契约号与 Schema 相等，发行前人工核对。依赖与 Chromium 基准只在 `pyproject.toml`；升级流程见该文件注释。
**发行前核对（人工）**：`--doctor` 退出 0｜Python 源文件 = 3｜`references/` = 8 份｜README 文件树 = Git 跟踪文件｜无上述禁入文件。核对的是文件事实；PowerPoint 实机、目标机字体、投影效果仍是 [人] 与 UNVERIFIED。

## 十一、本地预览与导出服务（`serve`）
`python scripts/export.py serve deck.html --out dist [--host 127.0.0.1 --port 8765 --name NAME --root DIR --scale 2]`：由 `export.py` 内置只绑回环地址的 HTTP 服务（标准库，不新增 Python 文件、不引入服务框架），页面下载面板通过它调用**同一个 `run()`**。
| 接口 | 作用与约束 |
| --- | --- |
| `GET /`、`/<deck>.html`、`/web/*`、deck 目录内白名单扩展名资源 | 只服务启动时固定的 deck 与根目录；不列目录、不碰点文件/`.py`、不碰输出目录；路径穿越一律 4xx |
| `GET /api/session` | 令牌 + 三种格式的当前状态（仅同源；伪造 Host/跨站 → 403） |
| `POST /api/export/<editable-pptx｜image-pptx｜pdf>` | 格式只取自路径白名单，请求体被忽略；需 `Origin` = 本服务、`X-DK-Token`；同时只跑一个导出，另一个得 409 |
| `GET /download/<格式>?t=令牌` | 仅当本会话该格式 `done` 且非 BLOCK，且磁盘文件 SHA-256 与报告一致；`Content-Disposition: attachment`，正确 MIME，`X-DK-Verdict`、`X-DK-SHA256` |
安全：只允许 `127.0.0.1/localhost/::1`；Host 白名单防 DNS rebinding；Origin + 令牌防跨站；响应 `no-store`、`nosniff`、`same-origin`。输出布局：每种格式一个子目录 `dist/<格式>/`（各自独立的报告与 `SHA256SUMS`）。失败语义：开始导出前先删除该格式的旧文件；BLOCK/InputError/浏览器不可用 → 422/422/503，无文件可下载；状态只在内存里，服务停止即失效。UNVERIFIED 照常下载但页面显示风险；PPTX 永远带 `POWERPOINT-RENDER` UNVERIFIED。
**端口**：`--port 0` = 由系统分配（合法）；`1–65535` 为固定端口；其他值 = 输入错误（退出码 2）。服务绑定后回填真实端口并据此重建 Host 白名单，启动提示打印真实地址（IPv6 回环自动加方括号）。
