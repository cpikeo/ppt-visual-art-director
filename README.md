# PPT Visual Art Director · v36.0.0

以 `deck.html` 为唯一创作源：同一份 HTML 是可独立演示的完整作品，也是**可编辑 PPTX**、**不可编辑 PPTX（图像型）**与 **PDF** 的唯一来源。全项目唯一画幅 **16:9 · 1280×720**。设计方法论见 [SKILL.md](SKILL.md)，专项知识见 `references/`（8 份，未新增）。

```bash
pip install -e .
python -m playwright install chromium
python scripts/export.py --doctor
python scripts/export.py all deck.html --out dist [--screenshots]          # 命令行导出三种交付
python scripts/export.py serve deck.html --out dist --port 8765            # 本地预览 + 页面内三种真实下载（工具栏 ⇩ 或键 D）
```

```
SKILL.md     主入口        references/  按需阅读（8 个）
schemas/     deck.schema.json · asset_types.json          （契约号 36，兼容下限 33）
web/         deck.js · deck.css · chart.js · extract.js · template.html   （运行时唯一来源）
scripts/     export.py · browser.py · pptx_engine.py       （Python 源文件仅此 3 个）
cases/       V36_01_STRATA：deck.html · 素材 · 三种交付物 · 报告 · SHA256SUMS · 逐页截图 · 回归证据   （开发材料，不在正式 Skill 包内）
qa/          check-contract.mjs · poster.mjs · verify.mjs · package.sh                                  （开发材料，不在正式 Skill 包内）
```
状态口径：`PASS | BLOCK | UNVERIFIED | NOTE`。PASS=完成检查且证据成立；BLOCK=明确工程错误；UNVERIFIED=证据不足，不得宣称通过；NOTE=只提示，不参与门禁。

## v35 的案例是否存在？
**不存在。** v35 的 README 声称 `cases/V35_01_STRATA`（HTML 源、三种交付物、报告、哈希、逐页截图、浏览器验证记录），但提交 `fa0cc60` 的 `git ls-tree -r` 中没有 `cases/` 路径。v36 没有沿用旧结论：重新建了案例 `V36_01_STRATA`，并真实运行了全部验证。v33 的旧案例同样没有源码，不恢复。

## v36 相对 v35 的改动（均在既有文件内；没有新增 Python 文件或 references）
| 领域 | 文件 | 改动 | 动因（实测发现） |
|---|---|---|---|
| 内容与叙事 | `deck.schema.json` `pptx_engine.py` `SKILL.md` | `narrative.gaps[]` 既可写字符串（v35 写法仍合法），也可写 `{topic, assumption, impact, evidence_id}`；结构化缺口缺最小假设/影响 → `W-STORY` NOTE | “资料不足时必须披露最小假设”此前只能写成一句话，无法核对 |
| HTML 动态 | `web/deck.js` | **场景生命周期**：`registerMotion` 增可选 `freeze`；离页 `pause`、进入 `replay`、回翻/`Deck.show`/reduced-motion `freeze`、标签页隐藏 `pause`、恢复 `play`；reduced-motion 运行中切换会重新驱动；`deck:motion` 事件、`Deck.reducedMotion`、`Deck.mode` | v35 注册的 Canvas/WebGL 场景无人替它们停止渲染循环；reduced-motion 只改了页面转场 |
| HTML 动态 | `web/deck.js` | **Design Mode 现在也有 `window.Deck` 并派发 `deck:ready`** | 实测：v35 的 `?design` 下 `Deck` 未定义，作者的 `registerMotion` 脚本整体失效 |
| Schema | `deck.schema.json` `pptx_engine.py` | 契约 36；新增 `gap`、`finding_status`（统一四态）；`schema_version` 兼容范围只由 `CONTRACT_MIN…CONTRACT_VERSION` 判定，Schema pattern 由 `qa/check-contract.mjs` 核对 | v35 的 33–35 范围在 Schema、Python、文档三处各写一遍 |
| 导出工程 | `scripts/browser.py` | deck 旁没有 `web/` 副本时，所有导出任务回落到 skill 自带 `web/`（与 `serve` 一致） | 实测：`export.py all` 对没有 `web/` 副本的 deck 报 E-RUNTIME，而 `serve` 可用 |
| 验证 | `qa/*` `cases/V36_01_STRATA` | 真实案例、回归脚本、证据 | 文档描述的能力与仓库证据必须一致 |

## 真实案例与验证（`cases/V36_01_STRATA`）
7 页、论证式叙事（岩芯“地层”母题：事实/推断/观点/未知）、真实 WebGL 场景 ×2（原生，无外部库；一次性 3.2 s reveal 后停止渲染；静态 poster 由真实终态帧生成）、原生图表 ×1、原生表格 ×1。内容全部是可复核事实（来源写在 `deck-meta.narrative.evidence`）：审计的是本仓库自身。
```
export/cli/    all --screenshots：deck.editable.pptx · deck.image.pptx · deck.pdf · deck.export-report.json · SHA256SUMS · screenshots/（2560×1440）
export/serve/  由页面按钮真实点击生成并下载的三种产物，每格式独立子目录与独立报告
evidence/      verify-results.json（29 项）· downloads/
```
复现：
```bash
python scripts/export.py all cases/V36_01_STRATA/deck.html --out cases/V36_01_STRATA/export/cli --screenshots
(cd qa && npm i playwright-core)                       # 开发材料依赖，不在 Skill 包内
node qa/verify.mjs cases/V36_01_STRATA/evidence cases/V36_01_STRATA/deck.html
node qa/check-contract.mjs && qa/package.sh dist
```
最近一次运行（Chromium 159，软件 WebGL）：`verify.mjs` 29 项 **BLOCK 0 / UNVERIFIED 7**；导出：PDF = PASS，可编辑 PPTX 与图像型 PPTX = UNVERIFIED（原因永远包含 `POWERPOINT-RENDER`，可编辑 PPTX 另含字体替换）。详见 `evidence/verify-results.json` 与各 `*.export-report.json`。验证中先后发现并修复了 4 个真实问题（Design Mode 无 `Deck`、`web/` 回落、`export` 与 `serve` 解析不一致、验证脚本自身对工具栏浮层的误判）。

## 未解决 / UNVERIFIED
- **Microsoft PowerPoint 实机、Windows/Edge、Safari、Firefox：未验证。** 字体名在目标机的替换未验证；案例使用沙箱里的 WenQuanYi Micro Hei 渲染（非 Noto/微软雅黑）。
- **真实触控板硬件惯性、真实投影、真实多显示器全屏：未验证。** 触控板用 CDP 合成滚轮序列；沙箱软件渲染下主线程停顿 >160 ms 时，残余惯性尾巴可能被识别为新手势——测试因此取较快衰减的序列，**这不是对真实硬件的证明**。
- **人工视觉签收：未完成。** 本案例的视觉复看是 AI 复看：全稿缩略图身份清晰、第 1/7 页以镜像体块首尾回扣；第 3 页图表类别名较短（已改短，口径在页脚注明）；第 4、5 页较平，是有意的信息页。是否“高级”由人判断。
- 不支持 PowerPoint 原生动画导出（按约定，HTML 是动态演示，三种文件是静态终态）。
- 可编辑 PPTX 中的两个 WebGL 画布以披露的局部图像进入（`W-RASTER`）；其余为原生文本、形状、表格、图表。
