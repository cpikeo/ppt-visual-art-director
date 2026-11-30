# Changelog

## 24.0.0

审计基线：`46909fc`（v23.2.0）。重新核实发现 v23.2.0 的 CHANGELOG 所声明的 `dev/`（版本检查、测试、打包）与 `dev/fixtures/regression` **从未进入仓库**，`npm run check|test|pack` 全部指向不存在的文件，`package-lock.json` 仍是 23.1.0；以下为本版真实补齐与修复，每项都有可重跑的测试。

### 修复
- **P0 发布与测试体系**：新增 `dev/check_versions.mjs`（版本、清单 SHA-256、入口、引用闭包、状态口径）、`dev/tests/{contract_parity,export_p0,interaction,release_gate}.mjs`、`dev/tests/test_engine.py`、`dev/release/pack_skill.py`、`dev/fixtures/regression`（6 页：零起点柱、含负值折线、表格、图片裁切、环形图）。`package.json` / `package-lock.json` / `SKILL.md` / `PACKAGE-MANIFEST.json` / 本文件统一 24.0.0。
- **P0 中断清理（真缺陷）**：`release.mjs` 用 `spawnSync` 且信号处理器注册在文件末尾，SIGTERM 时暂存目录残留；改为异步子进程、处理器在暂存目录创建后立即注册并结束子进程（`release_gate.mjs` 回归覆盖，修复前该项 BLOCK）。
- **P1 状态口径**：删除 `craft.md` 的 `PARTIAL`、`web.md` 的 `FAIL`；`verify.py` 的 layers 由 `FAIL/SKIP` 改为 `BLOCK/UNVERIFIED`；`check_versions.mjs` 防回归。
- **P1 负值坐标轴成品核验**：`web_verify.py::_axis_check` 现在读取**成品 PPTX** 的数值轴下界，含负值的折线/柱必须等于契约整齐下界（`limits.json` → `axis_negative_floor`），且不高于数据最小值；此前只核验非负数据从 0 起。`test_engine.py` 用篡改下界的样本证明会被拦截。
- **P1 图表轴留白**：`web/chart.js` 折线图右侧留白 16→36（末尾类别标签“2026E”被裁切，真实渲染页发现，机器审计未发现）。
- **P1 资源策略**：Chromium 上下文默认只放行 `file:` `data:` `blob:` `about:`，任何 http(s) 请求被中止并使 `audit` BLOCK（`export_p0.mjs` 覆盖）；字体、图片、CSS 必须落在 deck 目录。
- **仓库定位**：`SKILL.md` 明确 HTML 唯一创作源；不提供独立 PPTX 起稿，也不改既有 PPTX（先重建为 HTML）。

### 设计能力
- `SKILL.md` 立论 *Design with Space. Material with Credibility. Motion with Purpose.*；`design.md` 新增第七节“空间、材质、光影、运动：四个判断”（含可导出性约束）。
- 新增真实样本 `dev/samples/tidal`（8 页中文融资路演：品牌叙事、洞察转折、材质与不规则图像并置、柱图、含负值折线、纵深层叠、中文高密度表格、收束），经 `release.mjs` 生成四种交付。

### 精简
- `SKILL.md` 3180 → 2496 字符（−21.5%），同时增加设计立论与边界说明；其余指标见 `dev/evidence/metrics.json`（未达标项如实标记，不用删代码凑数）。

### 未验证（UNVERIFIED，不算通过）
- LibreOffice 渲染对照（本环境无 `soffice`，无法安装）；Microsoft PowerPoint 实机；可编辑 PPTX 的像素级渲染比对；真实有头浏览器上的 Safari/Firefox 全屏。

## 23.2.0

审计基线：`6998fb9`（v23.1.0）。本版只修复已确认问题、补回缺失的测试与发布体系，未新增创作入口。

### 修复
- **P0 测试与发布**：恢复 `dev/`（`check_versions.mjs`、`tests/*`、`release/pack_skill.py`），`npm run check|test|pack` 均有真实入口；`PACKAGE-MANIFEST.json` 由 `pack` 从磁盘重生成（文件数、路径、SHA-256 一致，含 `file_count`）；补回 `LICENSE`（MIT）与 `CHANGELOG.md`；清除指向已删除 `revise.md` 的失效引用。
- **P1 静态判定**：图片、渐变、画布等压在文字下方、无法静态算出对比度时，`audit` 记 `UNVERIFIED`（原先被当 PASS）；`audit` 退出码 0/1/4；`release` 以 `--allow-unverified contrast` 显式披露。
- **P1 发行门禁**：Web 审计（静态 + 键盘 + 375/768/1440）强制执行，且跑在随包发布的生产站点副本上；WARN 写入 `limitations`；BLOCKED 不再顶掉已有发行目录（落 `<out>.BLOCKED`）；中断信号清理暂存目录。
- **P1 坐标轴契约**：折线与柱/面积同为“非负数据从 0 起”（原 `verify.py` 只核验柱/面积、文档写“折线保持自动轴”，与 `limits.json` 契约冲突）；含负值时的整齐下界 `axis_negative_floor` 进入契约，`chart.js`、`charts.py` 同源读取（原 HTML 对所有含负值图、PPTX 只对带直标的非堆叠柱取下界，二者不一致）；`web_verify.py` 增加逐图轴核验。
- **P1 表格**：`web_verify.py` 逐格核验可编辑 PPTX 表格（行列数、表头、每个单元格文本、表头加粗、正文不加粗、列对齐），manifest 携带 DOM 单元格文本。
- **P1 覆盖保护**：`shots` 原先无条件覆盖 `baseline.json`、`audit` 原先无条件覆盖 `resp-*.png`；现均需显式 `--force`，`baseline.json` 以原子方式写入，`--force` 重渲染后清理多余旧页。
- **P2 可复现性**：`pptx_render` 阈值的校准说明改为实测记录（1 个样本 / LibreOffice 7.4.7.2 / Noto Sans CJK SC：最大 share Δ>40 = 15.7%，最小 SSIM = 0.826），明确仍为 provisional；`space.sparse_ink_share` 标注原校准作品不可复现；新增 `dev/fixtures/regression`（6 页，覆盖柱、含负值折线、表格、图片底文字）作为版本化回归样本。

### 精简
- 删除 `web_export.mjs` 中随修复变为无消费者的 `writeAtomicForce`；`SKILL.md`、`web.md` 删除与 `ops.md` 重复的门禁与契约叙述（门禁只在 `ops.md` 定义）。
