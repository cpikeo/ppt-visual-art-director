# PPT Visual Art Director · v33.0.0

以 `deck.html` 为唯一创作源，导出**可编辑 PPTX**、**图像型 PPTX** 与 **PDF**。全项目唯一画幅 **16:9 · 1280×720**。设计方法论见 [SKILL.md](SKILL.md)，深度知识见 `references/`。

```bash
pip install -e .
python -m playwright install chromium
python scripts/export.py --doctor
python scripts/export.py all deck.html --out dist [--screenshots]
```

```
SKILL.md     主入口        references/  按需阅读（8 个，数量不变）
schemas/     deck.schema.json · asset_types.json
web/         deck.js · deck.css · chart.js · extract.js · template.html
scripts/     export.py · browser.py · pptx_engine.py   （Python 源文件仅此 3 个）
cases/       三个真实案例：deck.html · 三种交付物 · 截图 · 报告 · 评审与修正记录
```

（`cases/` 不在正式 Skill 包内，仅在完整仓库包中；本节链接以完整仓库为准。）

状态口径：检查项 `PASS | BLOCK | UNVERIFIED`。未经真实 Microsoft PowerPoint 渲染证据的项一律 `UNVERIFIED`。

## v33 做了什么（只改被真实运行证明有问题的地方）

v33 的方法：先用三个真实案例把整条链路跑通，再只修复跑出来的缺陷。设计方法论（概念先行、反事实“换主题测试”、Background Space Fusion、PASS/BLOCK/UNVERIFIED）在 v32 的 `SKILL.md`、`design.md`、`space-fusion.md`、`review.md` 中已经具备，**没有新增或扩写 References**，只修正了 `ops.md`、`web.md`、`motion.md` 中与实际行为不符的句子。

| # | 位置 | 真实证据 | 修复 |
|---|---|---|---|
| 1 | `export.py` `resolve_inputs` | v32 拒绝 skill 目录树内任何 `--out`，导致文档规定的 `cases/<案例>/export` 无法由本工具产出（实测退出码 2） | 只保护 `scripts/ web/ references/ schemas/ .git/`、skill 目录自身及其上级 |
| 2 | `web/extract.js` `layer()` | v32 只有 `::before/::after` 与 box-shadow 写入披露；canvas、内联 SVG、`data-export=raster`、background-image 等局部图像在报告 `disclosures` 中为空，而报告却写“原因见 disclosures”（案例 3 实测空 `{}`） | 每个局部图像层都写入 `W-RASTER`（原因＋元素＋模式） |
| 3 | `browser.py` `stable_screenshot` | 只比较 2 张截图；案例 1 第 3 页图表区偶发单帧闪烁（连续截图 8 张出现 2 张差异，最大 70/255），首张截图还可能与后续差 ±1 级：既误报也会漏报 | 连续 3 张字节一致才算稳定（最多 8 次），次数写入报告 `stable_attempts` |
| 4 | `export.py` 发布 | ① BLOCK 时不发布但**上一次的旧产物仍留在目录**（实测）；② 单任务重导会把 `SHA256SUMS` 改成只含本次任务，与文档“覆盖全部产物”不符（实测） | ① 清除遗留同名产物，报告 `stale_removed`；② `SHA256SUMS` 按磁盘实况覆盖全部现存产物 |
| 5 | `export.py` / `pptx_engine.py` | PDF 每次都带当前时间，设置 `SOURCE_DATE_EPOCH` 后仍无法重复一致（实测） | `pin_pdf_dates`（等长替换，xref 不变）；PPTX+PDF 在固定时间戳下重复导出字节一致（实测 2 次） |
| 6 | `export.py` | 浏览器中途崩溃/关闭被归为 `E-INTERNAL`（退出码 1，像是作品缺陷） | 归为 `E-BROWSER-CRASH`，退出码 4（UNVERIFIED，可重试）。**此项仅按代码路径实现，未做崩溃注入测试** |
| 7 | `export.py` | 无法保存逐页截图，视觉评审与案例展示没有可复核的真实图像 | 新增 `--screenshots`（写 `<out>/screenshots/`，与图像型 PPTX 嵌入图字节一致） |
| 8 | `references/web.md` `motion.md` | 案例实测：chart.js 容器非 16:9 时只按 contain 渲染一小块；作者自写 GSAP 不受运行时 reduced-motion 管辖 | 各补一句硬约束 |

版本号统一为 33.0.0（`pptx_engine.__version__` = SKILL.md = README = pyproject = web 头注释）。Python 源文件仍是 3 个，无新增文件。

## 真实案例

每个案例包含 `deck.html`（创作源）、`export/`（可编辑 PPTX、图像型 PPTX、PDF、导出报告、SHA256SUMS）、`screenshots/`（逐页完整截图 + 关键局部）和 README（概念、导出报告、视觉评审记录、问题修正记录）。所有品牌与数据均为**虚构示例**；摄影为 **AI 生成图像**，只用于验证流程。截图来自本仓库工具的真实运行结果（Chromium 159，`--scale 2`）。

### 1. 高端巧克力 · 暗处的光 — [详细记录](cases/V33_01_CHOCOLATE/README.md)
![chocolate](cases/V33_01_CHOCOLATE/screenshots/overview.jpg)

### 2. 高端葡萄酒 · 薄雾之年 — [详细记录](cases/V33_02_WINE/README.md)
![wine](cases/V33_02_WINE/screenshots/overview.jpg)

### 3. 复杂视觉系统 · 潮线以内 — [详细记录](cases/V33_03_VISUAL_SYSTEM/README.md)
![system](cases/V33_03_VISUAL_SYSTEM/screenshots/overview.jpg)

## 验证结果（环境：Debian 12、Chromium 159、python-pptx 1.0.2、pypdf、pypdfium2）

| 项 | 结果 | 证据 |
|---|---|---|
| 三案例 × 三种导出 | 无 BLOCK。PDF = PASS；两种 PPTX = UNVERIFIED（未在真实 PowerPoint 打开 + 字体替换） | 各案例 `export/*.export-report.json` |
| 可编辑 PPTX | 4 页、12192000×6858000 EMU；原生文本框/形状/图片/表格/图表；案例 3 的等高线、点阵 canvas、剖面 SVG 是披露的局部图像 | python-pptx 重新打开逐页计数（案例 3 第 2 页：表格 1、图表 1、文本框 15、形状 7、图片 1） |
| 图像型 PPTX | 每页一张 2560×1440 全幅图，嵌入图 SHA-256 = HTML 定格截图 | 报告 `IMAGE-PPTX-MATCHES-HTML` |
| PDF | 4 页，960×540 pt，文字可提取，PDFium 对照在阈值内 | 报告 `PDF-MATCHES-HTML`；letter-spacing 文字提取会带空格、部分汉字为康熙部首（`W-PDF-RADICALS`），视觉正确 |
| HTML 动态 | 案例 3：方向键翻页、返回、GSAP 剖面线 0.16→1 播完、`Deck.errors=0`；reduced-motion 下直接终态（修复后复测）；390×844 窗口舞台等比 16:9（390×219） | Playwright 实测（一次性脚本，未入库，按“Python 最多 3 个”约束） |
| 重复导出 | 固定 `SOURCE_DATE_EPOCH` 后可编辑 PPTX 与 PDF 字节一致；图像型 PPTX 两次中出现一次 ±1 灰阶差异（≤0.001% 像素） | 见 `references/ops.md` 四 |

## 未解决 / UNVERIFIED（如实披露）

- **Microsoft PowerPoint 实机：UNVERIFIED。** 本环境没有 PowerPoint，也没有 LibreOffice/WPS/Keynote；python-pptx 重新打开只证明 OOXML 结构可被解析。
- **人工视觉签收：未完成。** 案例 README 的评审记录由 AI 在看过真实截图后写成，标注为 [AI 评审]，不是人的判断。
- 摄影为 AI 生成，不能当作真实产地/产品摄影；真实项目须换授权素材并登记 `data-asset`（导出报告对三案例的图片给了 `W-ASSET` 提示）。
- **WebGL / Three.js 静态化未用真实案例验证**（`doctor` 报告 `webgl:true`，但三个案例未使用）。
- 浏览器崩溃分支（`E-BROWSER-CRASH`）未做故障注入。
- 中文字体：本环境只有 Noto CJK；PPTX 写入的是 `Microsoft YaHei` / `SimSun`，目标机器上的显示未验证。
- 图像型 PPTX 体积大（案例 1 约 12 MB）；未做压缩，保证“逐页 ≥2560×1440 全幅图”。
