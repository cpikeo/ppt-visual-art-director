> 何时读：导出、发行、字体与材质落地、查诊断码；与此无关时跳过。

# 命令口径、门禁、诊断码与落地配方

## 一、状态与退出码（唯一口径）
- **检查项**：`PASS｜BLOCK｜UNVERIFIED`。提示（原 WARN/INFO）是 PASS 上的 `note:true`，不是第四个状态，不进 BLOCK。UNVERIFIED 永远不是 PASS。
- **发行门禁**：`BLOCKED`（任一 BLOCK、步骤失败、渲染不确定、未获允许的 UNVERIFIED，不生成可下载清单，旧产物不被替换）｜`PASS_WITH_LIMITATIONS`（无 BLOCK，UNVERIFIED 只剩允许的例外并逐条写入 `release.json` 的 limitations）｜`PASS`（无任何 UNVERIFIED、无 WARN、无未校准阈值依赖、无待签收页；须有与本次可编辑 PPTX SHA-256 相符的 `--powerpoint-evidence` 与 LibreOffice 对照）。**判定只在 `scripts/gate.mjs` 一处**，`limitations` 与 Gate 由同一份结果生成：`HUMAN_REVIEW_PENDING` 仅在 review_list 非空且未签收时出现；WARN（暂定阈值未过）与 `UNCALIBRATED_THRESHOLD`（暂定阈值通过但未校准）都使门禁降为 `PASS_WITH_LIMITATIONS`。允许的例外：`powerpoint`（永久）、`libreoffice` / `contrast`（显式 `--allow-unverified`）。
- **退出码**：0 PASS｜1 BLOCK｜2 输入/路径错误｜3 成品包不合格（`compile.py`）｜**4 环境 UNVERIFIED（Chromium 起不来等，不是稿件问题）**。
- **写出规则**：已存在默认不覆盖（`--force` 才替换，脚本从不替用户追加）；先写暂存再原子放入；输出不得是符号链接/目录/输入文件。规范实现是 `scripts/model.py` 的 `guard_paths` / `write_atomic`；`web_export.mjs` 的 `guardOut` / `placeAtomic` 与之同口径。
- **阈值**：`limits.json`。`definitional`（标准或定义给定：画布、对比度、图表契约）可进 BLOCK；其余全是经验值（provisional）：默认只进 note / limitations，不进 BLOCK。**唯一例外**：LibreOffice 对照设有「明显还原失败」硬线（`pptx_render.share_gt40_block` / `ssim_block`，同样 provisional），越线 BLOCK，介于暂定线与硬线之间 WARN（门禁降级）。校准状态见 `_governance.calibration`，未校准前不得宣称“稳定生产质量”。

## 二、诊断码（只列主链路会输出的码）
前缀：`E-` 必须改（compile 硬错）｜`W-` 须判断并写理由｜`I-` 提示看哪一页｜`V-` 来自 `design_report.py`（只量事实，不评美）。

| 码 | 含义与处置 |
| --- | --- |
| `E-PENDING` `W-PENDING` | 设计判断仍是占位或“形”不足；补 deck-meta 与 `data-focus` `data-rationale` |
| `E-ASSET` `W-ASSET` `E-IMG` | 来源、权利、生成记录不一致，或生成图作证据；补记录或换真实素材 |
| `E-CHART` `W-CHART` `W-NOTE` `W-SUM` `W-CHART-CONTRACT` | 口径、截轴说明、颜色映射、合计≠100、`chart.js` 报错；改措辞、拆图、补映射 |
| `E-OVERLAP` `E-PAGE` `E-GEOM` `E-ID` `E-LAYER` `E-REF` `E-SHAPE` `E-TEXT` | 结构错误：实质重叠、压页码保留框、缺坐标、id 重复、叠放矛盾、引用不存在、空形状/空文本 |
| `E-STRETCH` `E-FIT` `W-STRETCH` | 图片 Fit/Fill/Stretch（`web.md` 字段表）：未声明的非等比拉伸；`fit/stretch` 与 `crop_zoom` 并用；已声明的拉伸提示 |
| `E-SCHEMA` `E-EXIST` `E-FORMAT` `E-RUNTIME` | plan 不符 schema；输出已存在；非合格 `.pptx`；未预料异常（退出 3） |
| `W-PT` `W-FIT` `W-PUNCT` `W-SPACE` `I-SPACE` | 字号低于 `limits.json` `type.min_pt`（语义角色见 `craft.md` 二）；装载估算溢出；标点与中西文空格 |
| `W-GRAY` `W-CONTRAST` `I-CONTRAST` `W-BUSY` `W-PPI` `W-CROP` | 系列灰度差、文字压图对比度、纹理过强、分辨率、裁切 |
| `W-FUSION` `I-FUSION` `W-IMG-REUSE` `I-ART` | 同页图明度/冷暖/色度差；同图复用；有图未写 `brief.system.image_world` |
| `W-FOCUS` `W-DOMINANT` `W-CLAIM` `W-EMPTY` `W-RHYTHM` `W-MONOTONY` `W-ANCHOR` `W-RULE` `W-LABEL` `W-GEOM` `W-REF` `W-SHAPE` `W-PAGE` `I-PAGE` `I-OPEN` `I-GRID` `I-GROUP` | 设计意图记录：主角不明、没写论断、页数与 `rhythm` 不符等；说不清就是未决 |
| `V-SPACE` `V-RHYTHM` `V-SPINE` `V-HERO` `V-MOTIF` `V-ORIG` `V-GRAY` | `design_report.py`：声明与量测不符、连续页版面相同、Story Spine 缺失/扁平/无顶点/首尾职能、主角重量比、母题位置、近重复页；输出在 `design-report.json`，须 [人] 看图 |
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

## 五、开发与发行边界
正式包 = `SKILL.md` + `references/` + `scripts/` + `web/` + `requirements.txt` + `package.json`（+ lock）。`dev/`（Tests、Evals 记录）只用于研发，**不进入正式包、不进入常规上下文**；发行门禁只由 `release.mjs` 与 `web_verify.py` 判定，Tests 通过不能替代看图签收，设计签收也不能替代程序核验。

## 六、能力边界
见 `web.md` 五（唯一出处）。

`design-report.json` 的 `review_list` 是“须人看的页”；`--design-signoff` 绑定该报告的 SHA-256，换稿即失效。
