> 何时读：查诊断码、退出码、能力边界；何时不读：任务与此无关时跳过。

# 命令、退出码、诊断码与能力边界

读诊断码、退出码、报告字段、能力边界、输入安全时读本文；plan 字段与元素语义见 `plan.schema.json` `elements.md`。

## 命令与退出码

- 输出只能是 `.pptx`（`E-FORMAT` 阻断）；成品包不合格（内容类型、宏）退出 3。
- `out`、`--report`、`--json` 已存在即阻断（`E-EXIST`），`--force` 才替换；先写临时件再原子替换。路径守卫只有一处（`model.guard_paths`）：输出/报告不得与任何输入同文件（符号链接与硬链接按真实文件比），不得经符号链接写出，报告只能是 `.json`，渲染目录不得是输入所在目录。
- `--assets` 缺省取 plan 同级 `assets/`，否则取 plan 所在目录。`verify.py` 的渲染目录缺省为 `render/<pptx 名>/`。
- 退出码（`compile.py` 是 PPTX 内部导出引擎，由 `web_export.mjs pptx` 调用，不是创作入口）：`compile.py` 0 成功、2 硬错误未写文件、3 运行期失败（`.error.pptx` 不是交付物；它与交付物、plan、报告走同一套 `guard_paths`：符号链接、目录、已存在且无 `--force` 一律不写，写入同样先临时文件再原子替换）；`verify.py` 与状态一一对应：`PASS` 0、`BLOCK` 1（含包格式不合格）、`UNVERIFIED` 4、输入或契约错误 2（映射只在 `verify.EXIT_BY_STATUS` 一处，报告里的 `exit_code` 同值）；`web_verify.py` PASS 0、BLOCK 1、输入/路径错误 2、UNVERIFIED 4（`web_verify.EXIT_BY_STATUS` 一处定义）；`web_export.mjs` 0 成功、1 转换/编译失败或存在 `E-*`、2 输入/路径守卫拒绝。

## 诊断码

行格式 `[HARD] E-CHART p2/bar: …`。HARD（`E-`）必须改；SOFT（`W-`）须逐条判断并写理由；INFO（`I-`）只提示看哪一页；`V-` 来自 verify.py。每条输出自带含义与处置，下表只补**易误判**的几组：

| 码 | 含义与处置 |
| --- | --- |
| `E-ASSET` `W-ASSET` `E-IMG` | 来源、权利、生成记录、简报不一致，或生成图作证据；补记录或改真实素材 |
| `E-LAYER` `E-REF` | `depth` 与叠放顺序矛盾，或引用不存在的元素；背景元素写在前景之前 |
| `E-OVERLAP` | 实质重叠且下层未声明承载；多半忘了 `overlap_allowed` |
| `W-DOMINANT` | `focus_element` 的粗估视觉重量（文字＝字号²×字数，图/图表/色块＝面积）没有明显超过配角；只比尺度，不判断好看 |
| `E-CHART` `W-CHART` `W-NOTE` `W-SUM` | 口径、单位、截轴说明、颜色映射、系列色沉进承载面、饼/环合计非 100（为 0 即阻断）、饼/环无类别来源；改措辞、拆图、补映射，错色没有放行开关 |
| `W-GRAY` `V-GRAY` | 任意两系列灰度 ΔL* 低于 `chart.min_series_delta_lstar`（limits.json，现为 9.5）；拉开明度，或直标、换线型与标记 |
| `V-LABEL-INK` `V-LABEL-POS` `V-MARKER` `V-READOUT` | 成品图表被改过或编译链有误（墨色对比 < 4.5、`dLblPos` 非法、散点 marker 不可见、饼/环读不到类别）；重新编译，不手改成品 |
| `E-FORMAT` | 不是合格的无宏 `.pptx`（含 DTD/实体、越界部件名、解压体积或单部件压缩比异常）；输出改 `.pptx`，宏稿人工另存 |
| `E-SCHEMA` | schema 不符，或 JSON 本身无效：`NaN`/`Infinity`、对象内重复键（标准解析器会静默取最后一个）、嵌套过深；plan 同一规则（`model.strict_json_loads`） |
| `E-RUNTIME` | 校验或编译期未预料的异常；`compile.py` 退出 3，不写交付件、不抛 Traceback |
| `W-FIT` | 装载估算溢出；先改文案，再加框，不压字号 |
| `W-PUNCT` `W-SPACE` `I-SPACE` | 汉字旁半角标点；中西文间多于一个空格（错）；仅一个空格（通行排法，I 级，全稿统一并写进交付说明，LibreOffice 会显松） |
| `V-BLEED` `V-CLIP` | 文字落在出血元素里被裁（确认不含信息）；没声明出血的文字出页即阻断 |
| `W-FUSION` `I-FUSION` | 同页多图明度/冷暖/色度差超限（只量可计算部分，不评美）；换图或改裁切，有意并置则写 `composition.exception` |
| `W-CONTRAST` `V-CONTRAST` `W-BUSY` `W-PPI` | 对比不足（文字压图为真实像素量测）、纹理过强、分辨率低；换墨色或落点、改 `crop_focus`、重做简报，不靠浓遮罩 |
| `V-TEXT-RENDER` `V-FONT` | 元素的字未落在自己框内渲染；声明字体未参与渲染（降为 UNVERIFIED） |
| `W-FONT-FACE` `I-FONT-FACE` | 家族匹配、地区字面没匹配（如简体取到日文字面）或无法判定；降为 UNVERIFIED，直/骨/门/者等共码位字形须人在 PowerPoint 复核 |
| `V-ORPHAN` | 文本元素折行后末行只剩一个字（`limits.json` → `render_check.orphan_min_chars`，现为 4：短说明里的孤字最显眼）；图表轴与表格单元格不判。改文案或框宽；配方内的步骤、对照、大数字正文已在编译期做估算防护（`Ctx.widow_w`），渲染兜底仍是这条 |
| `V-SPACE` `V-RHYTHM` | 渲染量测（`scripts/spatial.py`，阈值 `limits.json` → `space`）：声明的 `temperament` 与实际占用/空白不符、未声明功能的整页过疏或大块空白、`negative_space.role=focus` 的空白离主角过远、连续 3 页版面分区几乎相同。SOFT，只指出位置；接受就写理由，不靠调阈值 |
| `V-NOTES` `V-ALT` | 成品备注/替代文字与 plan 不一致；重新编译 |
| `E-GEOM` `E-ID` `E-PAGE` `E-SHAPE` `E-TEXT` | 结构类硬错误：元素缺坐标或 group 无子元素；页 id 重复；文字/图表压到页码保留框；shape 无填充无描边；文本为空；。按提示改 plan 或路径 |
| `W-PT` `W-PAGE` `W-RHYTHM` `W-ANCHOR` `W-REF` `W-SHAPE` | 字号低于 `type.min_pt`；`page_numbers.hide` 里不是页 id；`rhythm` 条数≠页数；锚点相关；锚点目标宽或高为 0；闭合路径写了箭头（忽略） |
| `I-ART` `I-GRID` `I-GROUP` `I-PAGE` `I-LABEL` `I-AXIS` | 提示级：有图却没写 `brief.art`；`grid=none` 没写破格理由；group 几何由子元素推出；图片压到页码角区；直标色非显式 RGB 未核对对比；读不到数值轴显示状态 |
| `V-OBJ` `V-ORDER` `V-PAGES` `V-PAGENO` `V-ASSET` `V-ROT` `V-RENDER` | verify 的对象层与环境：成品缺对象；叠放顺序≠声明；页数≠plan；声明隐藏的页码仍在；找不到素材原件无法比对内嵌字节；旋转未生效；**`V-RENDER`＝没有 LibreOffice，渲染核对未做（状态 UNVERIFIED，不是通过）** |

## 报告字段

- `compile.py`：`blocked`、`output`、`pages`、`sha256`、`issues`。
- `verify.py`：`status`、`exit_code`、`sha256`、`render`（PDF、PNG、`font_substituted`、`text_checks`）、`structure`、`layers`（`objects`／`render`／`fonts`／`human`）、`findings`。`render` 非 `PASS` 时 `status` 只能是 `UNVERIFIED`；`fonts` 为 `SUBSTITUTED`、`FACE MISMATCH`、`FACE UNVERIFIED` 时不能是 `PASS`（`render.font_face`：`VERIFIED` `MISMATCH` `UNVERIFIED` `NOT_APPLICABLE`）；`layers.powerpoint` 恒为 `NOT VERIFIED`。判定只在 `verify.decide_status` 一处。

`sha256` 用于确认“这份文件是不是我验的那一份”，不是复现凭据。

## 能力边界

- 判断记录字段（`brief.*`、`audience` `goal` `core_claim`、页 `focus` `composition_rationale` `open_questions`）只校验必填与形状，脚本不做语义判断：它们是写给人与下一轮 AI 的决策记录。

| 能力 | 级别 | 说明 |
| --- | --- | --- |
| 画布 16:9（1280×720 px） | 完整 | 唯一画布。其他比例（含 4:3）不支持：`verify.py` 页面尺寸不等于 12192000×6858000 EMU 报 `V-CANVAS` |
| 文本、形状、折线路径、组、图片裁切 | 完整 | 对象核对覆盖几何、旋转、逐 run 样式、字节 |
| 原生图表：柱、条、堆叠、百分比堆叠、组合、线、面积、饼、环、散点；原生表格 | 完整 | 无双数值轴、瀑布、桑基、甘特、气泡、雷达、趋势线 |
| 按数据点着色 | 部分 | 仅 `highlight_category`（单系列柱/条，其余退隐灰，不能开原生图例）与饼/环按类别取色；折线、面积、散点不支持，强调单条靠直标或旁注 |
| 颜色映射与图例一致性 | 完整 | 类别/系列→颜色唯一映射（`color_map`＞图级 `palette`＞整稿 `palette`）；`legend` 元素按同一映射生成并逐块核验 |
| 演讲者备注、替代文字、页码、页标题 | 完整 | 页标题是原生标题占位符；阅读顺序仍按声明顺序，未做逐页阅读顺序审查 |
| 渐变、`duotone` | 有限 | PowerPoint 生效；LibreOffice 只做去饱和或近似 |
| 路径连线 | 有限 | 直线与折线，锚点是编译期坐标，不是连接符绑定 |
| 图片裁切 | 有限 | 按 `cover`，不保证主体不被裁到 |
| 图片生成 | 外部依赖 | 工具无关：只登记工具、完整提示词、文件、SHA-256、权利状态；本包不调用任何模型，生成图不作证据 |
| 渲染核验 | 外部依赖 | LibreOffice + PyMuPDF（`requirements-render.txt`，可选）；缺失给 `UNVERIFIED`。Noto CJK 的 `.ttc` 在 PDF 里只能按家族匹配，分不出 SC 与 JP 字面 |
| PowerPoint 实机验证 | 外部依赖 | 本包从未做过；结论由人在真实 PowerPoint 中签收，未做即 `NOT VERIFIED` |
| 字体 | 外部依赖 | 只写字体名，不嵌入；目标机缺失会被静默替换。主题字体（拉丁与东亚）取 `fonts`，新建 run 带 `lang`（含中文为 zh-CN） |
| 母版与版式 | 有限 | python-pptx 模板遗留的 10 in 母版占位符几何按 16:9 画布宽度横向缩放；**主题色（dk2/lt2/accent1–6、超链接色）取 plan 的数据色与墨色，母版底色取多数页底色，母版标题左对齐、与默认标题同字号**，新增页与图形不会回到 Office 默认外观；`docProps/app.xml` 按成品重写（页数、画布、不声称由 Office 生成）。仍只有一套母版，不做自定义版式库；未使用的 11 个默认版式保留 |
| 动画、切换、嵌入字体、新建 SmartArt、宏 | 不支持 | `.pptm` 一律拒绝 |

## 输入安全

plan、素材与 PPTX 都视为不可信输入：素材路径限制在素材根内；外部 PPTX 的 XML 不展开实体、不联网，含 DTD/实体声明（含 UTF-16 编码）一律 `E-FORMAT`；包内越界部件名（含反斜杠写法）、解压后超过 `package.max_unpacked_mb` 的包、单个大部件压缩比超过 `package.max_part_ratio` 的包。已知限制：ZIP 头里的声明体积可被伪造，守卫以头部为准，不是流式计量。脚本不联网、不执行包内内容。


## 状态口径与发行门禁（唯一）

检查项与核验报告只有 **PASS｜BLOCK｜UNVERIFIED**（`verify.py` 与 `web_verify.py` 同口径；旧的 READY / PARTIAL / FAIL / BLOCKED 已移除）。汇总：BLOCK > UNVERIFIED > PASS；没执行或环境缺失一律 UNVERIFIED，不写通过。

`release.mjs` 在此之上给出**发行门禁**：`BLOCKED`（任一 BLOCK、步骤失败、渲染不确定、或未获允许的 UNVERIFIED；不留可下载文件）｜`PASS_WITH_LIMITATIONS`（UNVERIFIED 只剩允许的例外：PowerPoint 实机恒为例外；LibreOffice / 图片或渐变底文字对比度仅在显式 `--allow-unverified libreoffice,contrast` 时）｜`PASS`（无 UNVERIFIED：需要与本次可编辑 PPTX SHA-256 相符的 `--powerpoint-evidence`，并有 LibreOffice 渲染对照）。**Web 审计（`audit`）在生产站点副本上强制执行**，其 BLOCK/UNVERIFIED 并入门禁。BLOCKED 不覆盖已有同名发行目录（结果落 `<out>.BLOCKED`）。`audit`/`shots` 不带 `--force` 绝不覆盖已有 `slide-*.png`、`baseline.json`、`resp-*.png`。退出码：`audit` 0 PASS / 1 BLOCK / 4 UNVERIFIED。例外、WARN 与降级清单写进 `release.json` 的 `limitations`。

## 本版新增诊断码（Web 导出，`W-` 为警告、记入 manifest 的 downgraded）

| 码 | 含义与处置 |
| --- | --- |
| `W-RASTER` | 该元素被局部栅格（SVG/canvas/filter/mask/clip-path/缩放/错切/镜像/组合或 3D 变换/旋转的容器或图片/多列/竖排…），原因与范围写入 manifest；不可编辑 |
| `W-WEIGHT` | 字重不是 400/700：≥600 取粗体，否则常规，无原生中间字重 |
| `W-FONT-GENERIC` | 首选字体是通用族（sans-serif、system-ui…），PowerPoint 按本机替换；写明具体字体名 |
| `W-TEXT-TRANSFORM` `W-TEXT-INDENT` `W-FONT-VARIANT` `W-TEXT-STROKE` `W-TEXT-CLAMP` `W-RTL` | 对应 CSS 文字特性没有原生等价或未转换；PPTX 里保留完整文字 |
| `W-SHADOW` `W-DECOR` `W-GRADIENT` | 阴影、文字装饰线、多色渐变简化；HTML/PDF 保留 |
| `W-ASSET`（rights） | 栅格化与转换都不推断授权：版权只继承 `data-rights`（元素、祖先或子图），未声明一律 `pending` |

## 诊断码补录（v25.0；由 `dev/tests/doc_lint.mjs` 保证「代码里的码 = 本文档里的码」）

| 码 | 级别 | 含义 | 出处 |
| --- | --- | --- | --- |
| E-PENDING | HARD | production 下设计判断只有“形”不成立：页缺 `data-focus` / `data-rationale`；整稿占位词（x、TBD、同上、略…）、字段互相复制、过短、`brief.insight` 不是 `{believed, evidence, gap}`、概念引用不到洞察、`veto` < 2 条或不可观察、`core_claim` / `data-claim` 无谓语、逐页 rationale 复制粘贴（`scripts/judgment.py`，阈值 `limits.json` → `design_gate`）。只查形不评质；语义空话由人签收。`release` 默认 production | checks.py、judgment.py |
| W-PENDING | SOFT | 同上，草稿口径（`--draft` 或不带 `--production` 的 compile）只提示 | checks.py |
| W-FOCUS | SOFT | `focus_mode=single` 缺 `focus_element`；主角指向装饰元素；声明了 `negative_space.role=focus` / `hero_ratio` 却无主角 | checks.py |
| W-CLAIM | SOFT | 非开场/呼吸页没写 `data-claim`：页题是话题还是论断 | checks.py |
| W-EMPTY | SOFT | 文本框几乎空 | checks.py |
| W-GEOM | SOFT | 几何不寻常（贴边、近重叠等），需看一眼 | checks.py |
| W-CROP | SOFT | 图片裁切后主体可能被切 | checks.py |
| W-MONOTONY | SOFT | 整稿连续同构的模式信号 | checks.py |
| W-RULE | SOFT | 标题下装饰线等无功能线条 | checks.py |
| W-LABEL | SOFT | 无功能的英文小标签 | checks.py |
| W-IMG-REUSE | SOFT | 同一素材多页复用 | checks.py |
| I-CONTRAST | INFO | 对比度无法静态计算（图/渐变底），须人工看图 | checks.py |
| I-OPEN | INFO | 开场页的构图提示 | checks.py |
| V-HERO、V-GRAY | SOFT | 声明了 `hero_ratio` 而渲染后量得的主角:最重配角重量比更低；灰度总览里主角不是最抢眼元素（只报排名与数字，不判好看） | design_report.py |
| V-ORIG、V-MOTIF | SOFT | 近重复页 / 版面签名聚类过大；跨页重复元素位置差在“同位”与“明显不同”之间（漂移）。阈值 `limits.json` → `originality`，provisional，只出 SOFT；原创性由人盲评（`evidence/blind-review.md`） | design_report.py |
| V-GEOM | HARD/SOFT | 成品 PPTX 与 plan 的几何不符 | verify.py |
| V-STYLE | SOFT | 成品文字样式与 plan 不符 | verify.py |
| V-TEXT | HARD | 成品文字内容与 plan 不符 | verify.py |
| V-RUNS | SOFT | 逐 run 格式丢失 | verify.py |
| V-CHART | HARD | 成品图表数据与 plan 不符 | verify.py |
| V-PARTS | HARD | PPTX 包结构缺件 | verify.py |
| V-PUNCT | SOFT | 标点禁则（行首/行尾）问题 | verify.py |
| V-BLANK | SOFT | 渲染页近乎空白 | verify.py |
| V-OVERFLOW | HARD | 渲染后文字溢出框 | verify.py |
| V-FORMAT | HARD | 文件格式层面的问题 | verify.py |
| I-SKIP | INFO | `data-x=skip` 元素只在 HTML/PDF 保留 | web_export.mjs |
| W-CHART-CONTRACT | SOFT | 图表契约字段与 limits.json 默认不一致 | web_export.mjs |
| W-DESIGN | SOFT | `data-focus-el` / `data-temperament` / `data-negative` / `data-hero-ratio` / `data-reading-path` 写错（值不在枚举、元素 id 不存在）：该字段被丢弃，不静默生效 | web_export.mjs |

### 退出码补录（v25.0）

- `web_export.mjs` / `doctor.mjs`：浏览器无法启动 = 环境 **UNVERIFIED，退出码 4**，stderr 输出一行 JSON（`reason`：`ENV_BROWSER_LIBS | ENV_BROWSER_MISSING | ENV_BROWSER_SANDBOX | ENV_BROWSER_LAUNCH`），**不抛堆栈**。退出码 1 只表示稿件 BLOCK。
- `release.mjs`：默认 production（`--draft` 退回草稿口径）；E-PENDING → `BLOCKED`、退出 1、结果落在 `<out>.BLOCKED/release.json`。`--design-signoff FILE` 为人工签收契约，sha 绑定本次 `design-report.json`；签收不会把 UNVERIFIED 变成 PASS。
- PyMuPDF（AGPL）为可选：缺失时封装无损核验改用 pypdf，PPTX 渲染对照改用 pypdfium2，PDF「第二渲染器」交叉验证记 UNVERIFIED（允许例外 `pymupdf`，写入 limitations）。两者都没有 → 仍是不允许的 UNVERIFIED → BLOCKED。
