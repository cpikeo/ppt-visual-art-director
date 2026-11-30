# PPT Visual Art Director

一份 HTML（唯一创作源）→ 四种交付：**Web 动态演示｜PDF（像素一致）｜展示版 PPTX（整页图像）｜可编辑 PPTX（原生对象 + 披露的局部栅格）**。
这是一个 AI Skill：入口 `SKILL.md`，按需读取 `references/`；导出引擎在 `scripts/`，Web 运行时在 `web/`。

## 安装与依赖

| 组件 | 要求 | 安装 |
| --- | --- | --- |
| Node | ≥ 20 | — |
| Playwright | 精确锁 1.65.1 | `npm ci && npx playwright install chromium`（无头 Linux 加 `--with-deps`） |
| Python | ≥ 3.10 | `pip install -r requirements.txt`（python-pptx、jsonschema、Pillow、lxml，宽松许可） |
| 渲染核对（可选） | PyMuPDF（**AGPL-3.0**）、numpy | `pip install -r requirements-render.txt`；**PDF 逐像素核验需要它**，不装则该项为 UNVERIFIED；合规不接受 AGPL 请勿安装 |
| LibreOffice（可选） | `soffice` 在 PATH | 不装则“可编辑 PPTX 真实渲染对照”为 UNVERIFIED |
| CJK 字体 | 渲染机与目标机都需有 | 缺失时 `audit` 报 WARN |

PEP 668 环境（Debian/Ubuntu 系统 Python）请用 venv 或 `--break-system-packages`。

## 使用

```bash
node scripts/web_export.mjs audit deck.html --shots DIR          # 0 PASS｜1 BLOCK｜4 UNVERIFIED
node scripts/release.mjs deck.html --out dist/NAME               # 四种交付 + 核验 + 门禁 + SHA-256
```
发行门禁 `PASS｜PASS_WITH_LIMITATIONS｜BLOCKED`，检查项 `PASS｜BLOCK｜UNVERIFIED`；没有 PowerPoint 实机证据时门禁最高为 `PASS_WITH_LIMITATIONS`。

## 开发（仅仓库，不进入正式包）

```bash
npm ci && pip install -r requirements.txt && npx playwright install chromium
npm run doctor         # 环境自检（浏览器起不来 = 环境 UNVERIFIED，退出码 4）
npm run check          # 版本口径 / 契约同步（limits.json ↔ contract.js ↔ model.LIMITS）
npm test               # check + 文档 lint + 引擎单测 + 导出确定性 + 发行门禁 + 变异测试（真实 Chromium）
npm run pack           # 确定性 zip + SHA256SUMS + 许可清单 + 干净室核验 → dist/
```
目录：`dev/tests`（回归与变异测试）、`dev/fixtures`（确定性夹具生成器）、`dev/release`（打包）、`evidence`（基线/升级后对照、变异报告、盲评协议）、`starter`（字阶与排版 tokens）。

## 验证边界

像素一致只对应同一渲染环境（Chromium、视口、DPR、字体、图片、动画终态）。可编辑 PPTX 与 HTML 的换行、字重、行高可能有差异，不承诺跨渲染器一致。Microsoft PowerPoint 实机、Safari、Firefox 未验证（UNVERIFIED）。机器只验证可计算的规则；原创性、叙事、审美需要人看图签收。

production 默认：设计判断“形”不成立 → `BLOCKED (E-PENDING)`；design 步骤产出 `reports/design-report.json`（含原创性：版面聚类、近重复页、母题位置）、`contact-sheet.png`、`grayscale-sheet.png`。PyMuPDF（AGPL）可选。迁移说明见 CHANGELOG。
