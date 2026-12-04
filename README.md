# PPT Visual Art Director · v34.0.0

以 `deck.html` 为唯一创作源，导出**可编辑 PPTX**、**图像型 PPTX** 与 **PDF**；同一份 HTML 也是可独立演示的完整作品。全项目唯一画幅 **16:9 · 1280×720**。设计方法论见 [SKILL.md](SKILL.md)，深度知识见 `references/`。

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
cases/       V34_01_TIDELINE：deck.html · fonts · 三种交付物 · 报告 · 截图 · 评审记录（不在正式 Skill 包内）
```
状态口径：`PASS | BLOCK | UNVERIFIED`；未经真实 Microsoft PowerPoint 渲染证据的项一律 `UNVERIFIED`。

## 版本与 Schema
版本号 **34.0.0**：`pptx_engine.__version__` = SKILL.md = pyproject = README = `web/*` 头注释。`deck.schema.json` 本身没有版本字段（`$id` 无版本），v34 在文件顶部加了 `$comment`；**数据结构自 v33 起没有变化**。

## 审计结论（main 分支 v33，逐文件读过）
- 实际文件树 22 个文件；README 与代码版本一致（33.0.0）。
- **README 宣称的 `cases/` 目录不存在**：当前树里没有，`git log --all -- cases` 在全部 98 个提交中为空——它从未入库，案例截图、导出报告、测试记录无证据。v34 **没有伪造恢复**，改为用真实可运行的 deck 重新做了一个案例（`cases/V34_01_TIDELINE`），v33 的三个案例视为**证据缺口**。
- 导航已统一在 `nav()`，滚轮有锁定算法——但：滚轮监听挂在 `window`、对一切非交互目标 `preventDefault`（没有画布所有权）；`#页码` 只 `replaceState`，没有前进/后退恢复；工具栏在非全屏占用画布空间且不淡出；没有页码输入、进度条定位、动效控制；双击全屏与安全点击区不存在；总览里 Enter 会误翻下一页；数字跳页靠 900 ms 超时、慢速输入会误跳；总览克隆的 canvas 是空白；快速翻页后有 `is-leaving` 与动画残留（实测，见下）；`count` 动画靠 `performance.now` 无法暂停。

## v34 做了什么（修改前后）
| 位置 | v33 | v34 |
|---|---|---|
| `deck.js` 滚轮 | `window` 级监听，无条件拦截 | 监听只在 `.dk-viewport`；指针所有权 + 焦点/缩放/可滚元素/浮层让位；仍是同一套手势锁定 |
| `deck.js` 键盘 | Enter/Backspace 也翻页；数字超时自动跳；焦点在按钮上 Space 被抢；按住连翻（仅转场内限制） | 契约精确化；数字 + Enter；按钮上 Space/Enter 归按钮；按住不连翻；Esc 关最上层浮层 |
| `deck.js` 历史 | `replaceState` | 用户翻页 `pushState`；`popstate`/`hashchange` 恢复且不写历史 |
| `deck.js` 点击 | 无 | 边带安全翻页（10%）；中部 80% 非交互区双击全屏；`data-click=off` / `data-interactive` |
| `deck.js` 工具栏 | 非全屏占位且不淡出 | 覆盖浮层、所有模式空闲淡出；页码输入；进度条点击；全屏 `aria-pressed` 同步 |
| `deck.js` 总览 | 克隆 DOM，canvas 空白，Enter 误翻页，无焦点管理 | canvas 冻结帧（`data-poster` 兜底）、懒克隆、方向键/Tab 循环、`inert`、焦点恢复、关闭按钮 |
| `deck.js` 动效 | 无控制 | `Deck.motion` + `Deck.registerMotion`（三函数缺一拒绝）；`count` 受控；仅真实可控才显示按钮 |
| `deck.js` 转场 | 打断时 `finish()` 留下 fill 终态与 `is-leaving` | 打断时 `cancel()` 并清理所有非 `from` 页的状态 |
| `chart.js` | 标签 14（缩放后约 13 px） | 20（约 19 px，达到 `craft.md` 注释下限） |
| `references/` | 规则式 | `design.md`：Originality 七问 + Composition Intelligence；`craft.md`：Typography Intelligence（六种角色、中文细则）+ Color Art Direction（预算、冷暖、深浅场）；`space-fusion.md`：光向/边界/跨页延续；`motion.md`：控制接口；`review.md`：排印色彩实看与交互证据；`web.md`：运行时契约；`ops.md`：字体随稿 |

没有新增 Python 文件、没有新增 References（仍 8 份）、没有新增画幅、没有第二套渲染引擎；`export.py` / `browser.py` / `pptx_engine.py` 只改版本号。

## 真实测试（无头 Chromium 159，Playwright，见验证证据包）
测试窗口 375 / 768 / 1440（舞台恒 16:9，内部 1280×720；375px 工具栏不溢出）。**75 项 PASS，0 BLOCK，0 UNVERIFIED**，覆盖：滚轮单格与触控板合成手势（含 ~1 s 惯性尾）只翻一页、反向识别、边界不循环、Ctrl/⌘ 不拦截、可滚元素/面板/输入框/工具栏让位；键盘全部快捷键、输入框与按钮焦点不冲突、按住不连翻；触屏滑动（CDP 触摸事件）；按钮、页码、进度条、页点；安全点击与双击；总览（16:9、缩略图文本与原 DOM 逐页一致、无重复 id、canvas 冻结、方向键/Enter、焦点恢复）；演讲者面板与备注；`#n` 刷新/后退/前进/手改；`Deck.show(i)` 每页终态；快速翻页无残留；动效暂停/继续/重播（Canvas 与数字）；reduced-motion；无 JS；`?export` 每页连续两次截图字节一致。
**测试过程中发现并修复的真实缺陷**：快速翻页后 `is-leaving`/动画残留（`finish()` 的 fill 残留）；输入框选区导致边带点击失效；双击被浏览器选词的选区拦住。测试脚本自身也有 3 处错误（数字缓冲、`nth-of-type`、边带坐标），已改正并在证据中保留最终版。

## 导出回归（`cases/V34_01_TIDELINE/export`，`SOURCE_DATE_EPOCH` 固定）
PDF = PASS；可编辑 PPTX、图像型 PPTX = UNVERIFIED（OOXML 结构 PASS，PowerPoint 未验证）。首次导出被 `E-OVERFLOW` **BLOCK**（真实缺陷，已修）。局部栅格降级披露：canvas、SVG 各 1。源素材哈希与 `SHA256SUMS` 照常生成。

## 未解决 / UNVERIFIED（如实披露）
- **Microsoft PowerPoint 实机：UNVERIFIED**；PPTX 里的字体名在目标机的替换未验证。
- **两种 PPTX 两次导出字节不一致**（PDF 一致）：v33 README 称一致，本次未复现，原因未查。
- **人工视觉签收：未完成**；案例评审是 [AI 评审]。案例第 2 页下半部偏空，已知未改。
- **真实触控板硬件惯性、真实投影、浏览器真实全屏手感未验证**：无头环境用合成事件；全屏用 `requestFullscreen` 实测进入/退出与工具栏状态同步，但不等于多显示器/Safari/Firefox。
- WebGL 缩略图：未保留绘图缓冲的 WebGL 会得到空缩略图，需 `data-poster`；**未用真实 Three.js 案例验证**。`E-BROWSER-CRASH` 仍未做故障注入。
- v33 的三个案例（巧克力、葡萄酒、复杂视觉系统）无源码可复现，**未恢复**。案例没有摄影素材，摄影融合（`space-fusion.md`）只有规则更新，没有本轮真实照片验证。
- 不支持 PowerPoint 原生动画导出（UNVERIFIED，与以往一致）。
