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
npm ci && pip install -r requirements.txt -r requirements-render.txt && npx playwright install chromium
npm run check          # 版本 / 清单 SHA-256 / 引用闭包 / 契约同步 / 契约一致性
npm test               # check + export + interaction + engine + release gate（真实 Chromium，约 2 分钟）
npm run pack           # 白名单打包 → dist/*.zip → 独立解压核验 → 干净目录 npm ci + audit + 导出
python3 dev/fixtures/make_assets.py     # 重新生成样本素材（确定性）
python3 dev/evidence/measure.py > dev/evidence/metrics.json   # 与基线提交对比的实测
```
目录：`dev/tests`（回归测试）、`dev/samples/tidal`（8 页中文样本，**全部数字为虚构**）、`dev/fixtures`、`dev/release`（打包）、`dev/evidence`（实测）。`limits.json` 是阈值唯一事实来源，`web/contract.js` 由 `npm run sync:contract` 生成，`npm run check` 检测漂移。

## 验证边界

像素一致只对应同一渲染环境（Chromium、视口、DPR、字体、图片、动画终态）。可编辑 PPTX 与 HTML 的换行、字重、行高可能有差异，不承诺跨渲染器一致。Microsoft PowerPoint 实机、Safari、Firefox 未验证（UNVERIFIED）。机器只验证可计算的规则；原创性、叙事、审美需要人看图签收。


## v25 速览

```bash
npm ci && pip install -r requirements.txt && npx playwright install chromium
npm run doctor     # 环境自检（浏览器起不来 = 环境 UNVERIFIED，退出码 4）
npm test           # check（版本/契约一致）+ 文档 lint + 引擎单测 + 导出与发行门禁测试
node scripts/release.mjs deck.html --out dist/NAME [--design-signoff FILE] [--draft]
npm run pack       # 确定性 zip + SHA-256 + 干净室核验
```
默认 production：设计意图未声明 → `BLOCKED (E-PENDING)`。design 步骤产出 `reports/design-report.json`、`contact-sheet.png`、`grayscale-sheet.png`。PyMuPDF（AGPL）可选。迁移与未完成项见 `CHANGELOG.md`。
