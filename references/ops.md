> 何时读：导出、发行、字体与材质落地、查诊断码；与此无关时跳过。

# 命令口径、门禁、诊断码与落地配方

## 一、状态与退出码（唯一口径）
- **检查项**：`PASS｜BLOCK｜UNVERIFIED`。提示（原 WARN/INFO）是 PASS 上的 `note:true`，不是第四个状态，不进 BLOCK。UNVERIFIED 永远不是 PASS。
- **发行门禁**：`BLOCKED`（任一 BLOCK、步骤失败、渲染不确定、未获允许的 UNVERIFIED，不生成可下载清单，旧产物不被替换）｜`PASS_WITH_LIMITATIONS`（无 BLOCK，UNVERIFIED 只剩允许的例外并逐条写入 `release.json` 的 limitations）｜`PASS`（无任何 UNVERIFIED、无 WARN、无未校准阈值依赖、无待签收页；须有与本次可编辑 PPTX SHA-256 相符的 `--powerpoint-evidence` 与 LibreOffice 对照）。**判定只在 `scripts/release.py` 一处**，`limitations` 与 Gate 由同一份结果生成：`HUMAN_REVIEW_PENDING` 在没有覆盖全部页面与整稿序列的有效签收时出现（有无 observation 都一样）；WARN（暂定阈值未过）与 `UNCALIBRATED_THRESHOLD`（暂定阈值通过但未校准）都使门禁降为 `PASS_WITH_LIMITATIONS`。允许的例外：`powerpoint`（永久）、`libreoffice` / `contrast`（显式 `--allow-unverified`）。
- **退出码**：0 PASS｜1 BLOCK｜2 输入/路径错误｜3 成品包不合格（`compiler.py`）｜**4 环境 UNVERIFIED（Chromium 起不来等，不是稿件问题）**。
- **写出规则**：已存在默认不覆盖（`--force` 才替换，脚本从不替用户追加）；先写暂存再原子放入；输出不得是符号链接/目录/输入文件。规范实现是 `scripts/core.py` 的 `guard_paths` / `write_atomic` / `place_atomic`；`web_export.py` 的 `Deck.guard_out` 复用同一实现。
- **E 类阻断先于落盘**：`plan` / `pptx` 命令在存在任何 `E-*` 阻断时不写出 PPTX、plan、manifest、assets（暂存清理），退出码 1。
- **阈值**：`limits.json`。`definitional`（标准或定义给定：画布、对比度、图表契约）可进 BLOCK；其余全是经验值（provisional）：默认只进 note / limitations，不进 BLOCK。**唯一例外**：LibreOffice 对照设有「明显还原失败」硬线（`pptx_render.share_gt40_block` / `ssim_block`，同样 provisional），越线 BLOCK，介于暂定线与硬线之间 WARN（门禁降级）。校准状态见 `_governance.calibration`，未校准前不得宣称“稳定生产质量”。

**测量状态**（`design-report.json`）：`MEASURED｜UNAVAILABLE｜NOT_APPLICABLE｜ERROR`。占用类量测以“页底色 = 众数色”为参照，底色覆盖不足 50% 像素（满版图、渐变、多色分区）时标 `UNAVAILABLE` 并给原因，不输出数字；未声明 `focus_element` 的尺寸/灰度代理为 `NOT_APPLICABLE`；单页 PNG 读不出为 `ERROR` + 该页 `RENDER_FAILED`，其余页照常。`release.json` 的 `design.visual_evidence` 记录 生成｜渲染｜评审 三维度。本机无 LibreOffice 时 `release` 默认 BLOCKED（渲染对照缺失不是 PASS），显式 `--allow-unverified libreoffice` 才降为 `PASS_WITH_LIMITATIONS`。

## 二、诊断码（只列主链路会输出的码）
前缀：`E-` 必须改（compile 硬错）｜`W-` 记录缺口或导出降级，须判断并写理由｜`I-` 提示看哪一页｜`S-` `L-` 复核信号（`evidence.py` / `design.py`，事实 + 复核问题，不是警告，不计入 warn）｜`V-` 视觉证据报告（`evidence.py`，只量事实、不评美）。

| 码 | 含义与处置 |
| --- | --- |
| `E-PENDING` `W-PENDING` | 设计判断字段仍是占位 / 空值 / 缺项（`design.py` 只查这个，不查长度、不查关键词重合）；补 deck-meta 与 `data-focus` `data-rationale` |
| `E-ASSET` `W-ASSET` `E-IMG` | 来源、权利、生成记录不一致，或生成图作证据；补记录或换真实素材 |
| `E-CHART` `W-CHART` `W-NOTE` `W-SUM` `W-CHART-CONTRACT` | 口径、截轴说明、颜色映射、合计≠100、`chart.js` 报错；改措辞、拆图、补映射 |
| `E-OVERLAP` `E-PAGE` `E-GEOM` `E-ID` `E-LAYER` `E-REF` `E-SHAPE` `E-TEXT` | 结构错误：实质重叠、压页码保留框、缺坐标、id 重复、叠放矛盾、引用不存在、空形状/空文本 |
| `E-STRETCH` `E-FIT` `W-STRETCH` | 图片 Fit/Fill/Stretch（`web.md` 字段表）：未声明的非等比拉伸；`fit/stretch` 与 `crop_zoom` 并用；已声明的拉伸提示 |
| `E-SCHEMA` `E-EXIST` `E-FORMAT` `E-RUNTIME` | plan 不符 schema；输出已存在；非合格 `.pptx`；未预料异常（退出 3） |
| `W-PT` `W-FIT` `W-PUNCT` `W-SPACE` `I-SPACE` | 字号低于 `limits.json` `type.min_pt`（语义角色见 `craft.md` 二）；装载估算溢出；标点与中西文空格 |
| `W-GRAY` `W-CONTRAST` `I-CONTRAST` `W-BUSY` `W-PPI` `W-CROP` | 系列灰度差、文字压图对比度、纹理过强、分辨率、裁切 |
| `I-ART` | 有图未写 `brief.system.image_world` |
| `W-FOCUS` `W-CLAIM` `W-EMPTY` `W-RHYTHM` `W-GEOM` `W-REF` `W-SHAPE` `W-PAGE` `I-PAGE` `I-GRID` `I-GROUP` | 设计记录的缺口或自相矛盾（focus 缺失、没写论断、页数与 `rhythm` 不符等）；这是记录一致性，不评价构图 |
| `S-SIZE-PROXY` `S-LAYOUT-REPEAT` `S-RULE-UNDER-TITLE` `S-CAPS-LABEL` `S-IMAGE-REUSE` `S-IMAGE-TONE` `S-OPENING` `S-FOCUS-KIND` `L-COPY` `L-CARD` | **复核信号** `[NOTE]`：plan 几何与字段层面的可核对现象 + 复核问题（主角尺寸代理 ≠ 视觉重量；骨架重复 ≠ 缺陷；字段相似 ≠ 重复思考）。写进 `compile` 报告的 `review_signals`，不进 `issues` |
| `V-EMPTY-RECT` `V-DECLARED-SPACE` `V-LAYOUT-REPEAT` `V-GRAY-PROXY` `V-VISUAL-SIM` `V-POSITION-OFFSET` `V-SPINE-FIELDS` `V-SPINE-SHAPE` | `evidence.py`（**视觉证据报告**）的 observation：最大空白矩形、声明与测量并列、像素分区签名连续相近、灰度偏离代理、像素分布相似、重复元素位置差、Story Spine 记录。每条含 事实 / 证据 / 位置 / 复核问题；须 [人] 看图回答 |
| `W-DESIGN` `W-RASTER` `W-SHADOW` `W-DECOR` `W-FONT-VARIANT` `W-FONT-GENERIC` `W-WEIGHT` `W-RTL` `W-TEXT-CLAMP` `W-TEXT-INDENT` `W-TEXT-STROKE` `W-TEXT-TRANSFORM` `I-SKIP` | 导出降级与披露（`web.md` 四）：逐项列在 manifest 与 `release.json` |

## 三、可导出材质配方（光影不再静默丢失）
| 想要 | 原生可达 | 须预渲染并披露 |
| --- | --- | --- |
| 柔和接触阴影 / 投影 | `box-shadow` 单层外阴影 → `outerShdw` | 多层、内阴影、发光 → 预渲染 PNG（`data-x="raster"`） |
| 明暗场、色带 | 2 色线性渐变 → `gradFill`；≥3 色 → `gsLst` | 径向、锥形、噪点颗粒 → 预渲染 |
| 玻璃、金属、纸纹、胶片颗粒 | — | 图像（`data-asset` 登记来源，视为 `material` 职责） |
| 文字阴影 / 描边 | — | 把该文字块预渲染，或放弃效果 |

预渲染图是整稿“同一个光向”的一部分：在 `brief.system.image_world` 写明光向，所有预渲染图共用。

## 四、字体落地（本地 assets + 子集化 + 许可）
1. 选字体并确认许可（开源免费商用：思源黑体/宋体 SIL OFL；系统字体不得分发）。2. 把字体文件放进 `assets/fonts/`，用 `@font-face` 的本地 `url()` 引用（远程字体被阻断）。3. 子集化（`pip install fonttools brotli`）：`pyftsubset X.otf --text-file=deck.txt --flavor=woff2 --output-file=assets/fonts/X.subset.woff2`，`deck.txt` 为 deck 全部文字去重——**含属性里的字**（`data-chart` 的类别名、`data-alt`），否则这些字落在子集外：无 CJK 回落字体的机器上图表标签会整段消失，且 audit 不会报（字形覆盖校验尚未实现）。4. 在 `assets/fonts/LICENSES.md` 逐个登记：字体名、版本、许可证、来源 URL、是否子集化。5. **PPTX 不嵌入字体**：可编辑 PPTX 取决于目标机是否安装同名字体，缺失即 `UNVERIFIED`；需要稳定外观时交付 PDF。

## 五、脚本职责图（v30，Python 全部在 `scripts/` 根目录，逻辑包名 `ppt_vad`）
**契约与共享计算**（每个公开名只有一个定义处，没有转发枢纽）：`core.py`（`limits.json` 唯一读取点、资源根 `RESOURCES`、单位、退出码、哈希、路径守卫 `guard_paths`、原子写入 `write_atomic`）｜`color.py`（相对亮度、对比度、CIELAB、三层色彩系统、`resolve_chart_colors`）｜`geometry.py`（页面解析、px/in/EMU、盒子、`crop_geometry` / `media_box`、背景解析）｜`typography.py`（字宽、折行、装载估高，仅供预检）｜`imagery.py`（图片尺寸与像素、落字区量测、资产描述契约推导）｜`chart_model.py`（图表口径、色彩映射、轴刻度、标签方案）｜`opc.py`（XML 安全解析、PPTX 包完整性）｜`model.py`（诊断 `Report`、plan 载入与 Schema 校验、plan 取值）。
**执行**：`design.py` 字段 Lint｜`checks.py` 工程校验（可 BLOCK）｜`evidence.py` 复核信号与视觉证据报告｜`charts.py` + `ooxml.py` 原生图表 / OOXML 写入｜`compiler.py` 编译（展示版 PPTX 亦在此）｜`verify.py` 成品独立核验。
**Web 与发行**：`browser.py`（Playwright 唯一驱动、`doctor`）｜`web_export.py`（HTML → plan / PDF / 展示版）｜`web_audit.py`（浏览器审计、`contract_sync` 生成 / 检查 `web/` 契约块）｜`release.py`（发行门禁 `decide_gate` 唯一决策点、PowerPoint 证据与人工签收校验）｜`cli.py` 入口。
**版本**：只在 `scripts/__init__.py` 的 `__version__`；`pyproject.toml` 动态读取，SKILL.md / README 与之一致（验证套件检查）。

## 五·补、PowerPoint 实机证据（`--powerpoint-evidence F.json`）
没有证据 = `UNVERIFIED`（LibreOffice 是另一套排版引擎，不能替代）。证据必须可复核：`application`（Microsoft PowerPoint）、`app_version`、`platform`、`reviewer`、`date`、`editable_pptx_sha256`（绑定本次成品）、`renders[]`（覆盖全部页面：`page`、`file`（与证据文件同目录的 PNG/JPG）、`sha256`、`baseline_sha256`（绑定本次 HTML 基准图）、`comparison` = `match｜acceptable_difference + note｜mismatch`）。渲染图不得与基准图同文件、彼此不同、长宽比与页面一致；任一不符仍为 UNVERIFIED，自述 `mismatch` 则 BLOCK。证据文件自身的 SHA-256 写入 `release.json`。局限：只能核对材料自洽与绑定，不能密码学证明截图来自 PowerPoint。

## 六、能力边界
见 `web.md` 五（唯一出处）。

`design-report.json` 是**视觉证据报告**（`status` 恒为 `UNVERIFIED`）：`observations` 是事实 + 复核问题，`attention_list` 是机器额外点名的页（不是复核范围），`review_scope.pages` 是必须全部审查的页集合。`--design-signoff` 须覆盖全部页与整稿序列，并绑定报告（含逐页渲染 SHA-256）与可编辑 PPTX 的 SHA-256，换稿、换渲染、换导出即失效。
