# Changelog

## [25.1.0] — 2026-01 · 闭合升级（真实交付的部分；其余诚实列出）

**迁移说明（破坏性，见各条）**
1. `E-PENDING`（production，release 默认）新增“形”检查：占位词、字段互抄、过短、`brief.insight` 须为 `{believed, evidence, gap}` 对象（旧的字符串写法在 production 下被阻断；草稿 `--draft` 只告警）、概念须引用洞察、`veto` ≥ 2 且含否定、`core_claim` / `data-claim` 须含谓语、逐页 rationale 不得复制粘贴。迁移：把 `insight` 改成三段对象；`plan.schema.json` 同时接受字符串与对象。
2. `audit` 新增动态审计（WAAPI 实测）：同屏并发 > 8、一页 > 5 个构建步、非白名单动画属性 → **BLOCK**（此前无检查）；入场终点改用实测 endTime（此前用 data-at 缺省 0.6 s，系统性低估）。
3. 图片/渐变底上的文字对比度：由“静态不可判定 → UNVERIFIED → release BLOCKED”改为“隐藏文字后实测像素（最不利 5%）→ PASS / WARN / BLOCK”；只有透明/裁切/舞台外的文字才仍是 UNVERIFIED。release 不再需要 `--allow-unverified contrast`。
4. `web_verify` 的 PPTX 渲染对照阈值为 provisional：未过由 BLOCK 降为 WARN（治理规则：provisional 不得进入 BLOCK 路径）。
CLI 参数与退出码不变；`npm run init` 已移除（`scripts/init.mjs` 从未存在）。

### 已完成
- **WP0**：补齐 `dev/`（check_versions、contract_parity、doc_lint、test_judgment/test_governance、export_p0、release_gate、mutation、确定性夹具 make.mjs、pack_skill.py）、`.gitignore`、CI（Node 20 × Python 3.10/3.12）；最低 Python 统一 3.10；`plan.schema.json` 改为多行。`npm run check` 在 limits.json 与 contract.js 不同步时退出 1。
- **WP1（部分）**：`scripts/judgment.py`；`design_report` 增原创性（版面签名聚类、近重复页、跨页重复元素位置一致性）；盲评协议 `evidence/blind-review.md`。
- **WP4（部分）**：`motion-report.json`；并发/步数/属性白名单/同对象同动/转场对应 role。
- **WP5（部分）**：像素实测对比度（B3）；`pack`：确定性 zip + SHA256SUMS + LICENSES.json + 解压核验。
- **WP6（部分）**：19 个变异体（`evidence/mutation-report.json`）；两次独立渲染逐页 PNG SHA 一致；`limits.json` 增 `_governance`（calibrated / provisional / definitional）。
- **WP3（极小部分）**：`starter/tokens.css`。
- **WP7（部分）**：description 压到 ≤ 150 字；每篇 references 首行“何时读”；W-FUSION 重复解释合并；ops 的 V-HERO/V-GRAY 行合并；删除 v20.6 残留；deck.css / chart.js 头注、deck.js 重复 `togglePanel`、README 重复段与悬空引用清除。

### 未完成（未做、未验证，不得当作已交付）
- **WP2**：role/rhythm 节奏曲线（weight/density）、brief.art 整稿一致性、母题登记表（仅有位置一致性的粗检）。
- **WP3**：两套“世界”范例、deck 样式 lint、OKLCH/CVD、字体子集化脚本与许可清单、outerShdw/多色渐变/圆角图原生化。
- **WP4**：zoom 返回反向、drift 回访不重启、interaction 测试、`data-flip`、`?still` 逐像素等价。
- **WP5**：PDF 文字层/书签/字体嵌入（PDF 仍是位图）、OOXML XSD 校验、PowerPoint 实机证据模板。
- **WP6**：截轴/饼图合计/图表色沉底/字体缺失/重叠的注入式变异、SSIM 视觉回归。
- **WP7**：[机]/[人]/[注] 全量标注（仅 SKILL.md 图例与新增规则）。**WP1**：10 条 brief 的稿件、6 组前后案例、盲评记录。
- 规则量：SKILL.md + references 为 50,050 字符（基线 50,050）→ 见 evidence/after.md；任务书的“9.8 万字符”实为字节数。

## [25.0.0] — 2026-01 · 闭合升级（部分工作包；其中 WP0 的 dev/ 目录实际并未入库，本版补齐）
见 git 历史。

## [24.2.0]
升级前版本（见 evidence/baseline.md 的基线记录）。
