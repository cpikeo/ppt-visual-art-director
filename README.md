# PPT Visual Art Director · v37.0.0

以 `deck.html` 为唯一创作源：同一份 HTML 是可独立演示的完整作品，也是**可编辑 PPTX**、**图像型 PPTX** 与 **PDF** 的唯一来源。全项目唯一画幅 **16:9 · 1280×720**。方法论见 [SKILL.md](SKILL.md)，专项知识见 `references/`（8 份，未新增）。

```bash
pip install -e .
python -m playwright install chromium
python scripts/export.py --doctor          # v37：同时探测中文无衬线与衬线字体
python scripts/export.py all deck.html --out dist [--screenshots]
python scripts/export.py serve deck.html --out dist --port 8765
```

```
SKILL.md   references/（8）   schemas/（deck.schema.json · asset_types.json，契约 37，兼容下限 33）
web/       deck.js · deck.css · chart.js · extract.js · template.html
scripts/   export.py · browser.py · pptx_engine.py        （Python 源文件仅此 3 个）
cases/     V37_01_WULING：deck.html · assets · 三种交付物 · 报告 · 逐页截图 · v36 风格对照稿   （开发材料，不在正式 Skill 包内）
qa/        check-contract.mjs · verify.mjs                                                  （开发材料，不在正式 Skill 包内）
```
状态口径：`PASS | BLOCK | UNVERIFIED | NOTE`。

## 案例入口
**[cases/V37_01_WULING](cases/V37_01_WULING/REPORT.md)**：「雾岭」7 页品牌战略汇报（品牌与数字为虚构演示，照片为 AI 生成）。`deck.html` 可直接打开演示；交付物在 `export/cli/`；对照稿 `baseline-v36style.html`（同内容的默认做法）在 `export/baseline/`；动态帧与运行验证在 `evidence/`。

| 页 | 截图 |
|---|---|
| 1 开场 | `export/cli/screenshots/deck-p01.png` |
| 2 图表融入照片暗部 | `…/deck-p02.png` |
| 3 转折：两个大数字落在照片天空里 | `…/deck-p03.png` |
| 4 证据（无照片，底色延续第 3 页暗部） | `…/deck-p04.png` |
| 5 做法 | `…/deck-p05.png` |
| 6 停顿（局部放大） | `…/deck-p06.png` |
| 7 回扣 | `…/deck-p07.png` |

## v36 → v37：先审计，再改（只改被源码与运行证明的问题）
审计发现（读源码并实跑）：
1. **README 声称的 `cases/V36_01_STRATA` 与 `qa/*` 在 v36 提交里并不存在**——v35 的同类问题在 v36 重复。v37 把案例、对照稿、验证脚本与真实运行结果放进仓库，报告里标明每项 PASS/UNVERIFIED。
2. `--doctor` 只探测无衬线中文字体：保留中文衬线的作品在没有衬线字体的机器上会静默回退，没有任何告警。
3. 画幅 1280×720 在 `deck.js`、`extract.js`、Python 三处硬编码。
4. PPTX 字体映射不可由作者声明，且“CSS 首选字体 ≠ PPTX 字体”的有损映射没有披露。
5. 没有任何东西检查“摄影与背景是否割裂”——`space-fusion.md` 只有 [人] 清单；也没有 `visual_concept` 的数据契约，概念只能写成备注。
6. 报告没有逐页披露栅格化区域。

| 领域 | 文件 | v37 改动 | 依据 |
|---|---|---|---|
| 空间与摄影 | `pptx_engine.py` `export.py` `extract.js` `deck.schema.json` `space-fusion.md` | 页面 `data-fusion`；可测量的 `W-SEAM`（图像内部边缘明度台阶 ΔL*）与 `W-BLEED`（近出血）；报告 `pages[].fusion` | 对照稿实测 ΔL* 36–92；主稿 0 个内部边缘 |
| 概念与叙事 | `deck.schema.json` `pptx_engine.py` | `meta.visual_concept`（idea / metaphor / default_avoided / ≥2 条 rejected / rationale）；缺失只给 `W-CONCEPT` NOTE | 概念必须可复核；旧稿不受影响 |
| 中文排印 | `pptx_engine.py` `browser.py` `export.py` `craft.md` `ops.md` | `meta.typography`（作者声明 PPTX 字体映射）；`fonts[].office_default`；衬线探测与 `W-FONT-RENDER`；`FONT-SUBSTITUTION` 写明有损映射数量 | 问题 2、4 |
| 契约一致性 | `extract.js` `deck.js` `qa/check-contract.mjs` | 画幅 JS 侧只在 `deck.js` 定义，`extract.js` 读 `Deck.page`；契约检查覆盖版本、范围、枚举、画幅、文件数 | 问题 3 |
| 导出披露 | `export.py` | `pages[].raster_regions`（每页栅格区域与原因） | 问题 6 |
| 兼容 | — | v36 对照稿（`schema_version: "36"`）实测通过；`CONTRACT_MIN` 仍为 33 | 不破坏旧稿 |

未做（且原因）：没有新增 Python 文件、references、画幅或第二套导出；没有新增 Canvas/WebGL 场景（v36 的场景生命周期没有被改动，也因此没有在 v37 案例中重新验证）；没有为每条设计原则加 Schema 字段。

## 验证摘要（详见各 `REPORT.md`）
导出：PDF **PASS**；可编辑 PPTX **UNVERIFIED**；图像型 PPTX **UNVERIFIED**（原因永远含 `POWERPOINT-RENDER`）。HTML 运行 / 动态 / Reduced Motion：Chromium 159 下 PASS。契约检查：PASS。
**UNVERIFIED / 未完成**：Microsoft PowerPoint 实机（Windows）、目标机字体替换、人工视觉签收、真实触屏与触控板、Safari / Firefox / Edge、`serve` 下载面板在 v37 的重新验证。
