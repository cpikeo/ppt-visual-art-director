# Changelog

## [25.0.0] — 2026-01 · 闭合升级（部分工作包）

**迁移说明（破坏性）**：`release.mjs` 默认 **production**。缺 `data-focus` / `data-rationale`，或 deck-meta 的受众/目标/主张/brief 仍是「未声明」的稿件，之前能发行为 PASS_WITH_LIMITATIONS，现在 `BLOCKED`（E-PENDING，退出码 1）。迁移：补齐字段；或临时加 `--draft`（会在 limitations 写 DRAFT_MODE，不得当作正式发行）。其余 CLI 参数、退出码、`release.json` 既有字段不变，仅新增字段（`mode`、`design`、limitations 新 kind：`DESIGN` `HUMAN_REVIEW` `HUMAN_REVIEW_PENDING` `DESIGN_SIGNOFF` `DRAFT_MODE`）。

### 已完成
- **WP0** `dev/`（check_versions、contract_parity、doc_lint、单元/导出/发行门禁测试、夹具生成器）、`.gitignore`、CI 矩阵、`scripts/doctor.mjs`、`scripts/launch.mjs`（浏览器起不来 = 环境 UNVERIFIED、退出码 4、无堆栈）、`dev/release/pack_skill.py`（确定性 zip + 清单 + 干净室核验）。版本号单一来源 = package.json。
- **WP1** HTML 侧 `data-claim / focus-el / temperament / negative / hero-ratio / reading-path / exception / motif` → `plan.composition`；`scripts/design_report.py`（复用 spatial.py、checks.hero_measure、checks.design_signals）→ `design-report.json`、`contact-sheet.png`、`grayscale-sheet.png`；release 的 design 步骤、`--design-signoff`（sha 绑定）、`--draft`；整稿级 E-PENDING。
- **D（部分）** PyMuPDF 降为可选：pypdf 做封装无损核验，pypdfium2 做 PPTX 渲染对照栅格器，阈值不变；ImportError 不再吞掉后续核验；audit 在导出前拦截不可见的图表系列色（`chart.contract.invisible_ratio` 入 limits.json，checks.py 与 chart.js 同源）。
- **C（部分）** ops.md 补录 27 个诊断码、删除 3 个不存在的码（doc lint 保证一致）；deck.js/deck.css 头注改为 v25；grow 预设空 map 清除；web.md 页码说明与 PyMuPDF 说明对齐。

### 未完成（诚实记录，未做、未验证）
- **WP2** starter/（tokens.css、init、两套范例、HTML 契约 JSON Schema）；**WP3** 阴影/下划线/多色渐变/圆角图/clip-path/SVG 的原生导出与光向检查；**WP4** data-flip、data-why、motion-report、?still 像素等价、独立演讲者窗口；**WP5** PDF 文字层与书签、XSD 校验、字体清单/体积预算、PowerPoint 证据模板；**WP6** 变异/模糊/视觉回归测试、rules.json、provisional 阈值治理；**WP7** SKILL.md/references 瘦身与 [机]/[人]/[注] 全量标注、6 组前后案例、10 条 brief 评测集。
- `deck.js` 内仍有两处 `togglePanel`（不同作用域，非语法错误），因无 interaction 测试未改动。
- `package.json` 的 `test:interaction` 被移除（对应 dev/tests/interaction.mjs 从未在仓库中存在）。

## [24.2.0]
升级前版本（见 evidence/baseline.md 的基线记录）。
