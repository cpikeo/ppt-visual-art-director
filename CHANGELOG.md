# Changelog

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
