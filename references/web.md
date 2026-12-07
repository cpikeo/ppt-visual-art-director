> 何时读：写 `deck.html`（创作面）时。运行时在 `web/`：`deck.js`（演示）· `chart.js`（图表）· `extract.js`（导出期 DOM 读取）· `deck.css`。起点：`web/template.html`。

# HTML 创作面（唯一创作源）

**画幅契约（全项目唯一）：16:9 · 1280×720 px。** `.slide` 内元素用 `position:absolute` + px 坐标。`deck-meta.page` 可省略；写了就必须恰好是 `{"width_px":1280,"height_px":720}`，否则运行时与导出器都**拒绝**（导出退出码 2），不拉伸、不裁切、不留白。窗口尺寸只改变舞台缩放，不改变 `.slide` 内部画布。

## 一、三种模式（同一份 HTML）
| 模式 | URL | 用途 | 动态能力 |
| --- | --- | --- | --- |
| Design Mode | `?design` | 完整视觉创作：整稿纵向铺开，`G` 切换网格与 96 px 安全边距参考线 | 全部（GSAP、Three.js、Canvas、视频、CSS），随滚动进入视口触发 |
| Presentation Mode | 默认 | 完整动态演示：转场、build 步骤、演讲者面板（`P`）、总览（`O`）、全屏（`F`） | 全部，不受导出技术限制 |
| Export Mode | `?export` | 确定性静态终态（仅导出器使用） | 动效被定格，见下 |

高级 CSS、GSAP、Three.js/WebGL、Canvas、视频、摄影、动态图表都**可以自由使用**；导出能力不约束创作。库与素材必须放在 deck 目录内（导出期不联网，外部请求被拦截并 BLOCK）。例外（v36）：`web/*` 若 deck 旁没有副本，`export.py` 的所有任务与 `serve` 一致地回落到 skill 自带的 `web/`；单独双击打开 `deck.html` 仍需要把 `web/` 放在它旁边。

## 一′、演示运行时契约（`deck.js`，v35）
**统一入口**：键盘、按钮、滚轮、触屏、点击、页码输入、进度条、总览、`popstate` 都落到 `go()` / `nav()`；当前页只有一个状态源（`cur`/`step`），`Deck.index` 读取。
| 输入 | 行为（边界） |
| --- | --- |
| 滚轮 / 触控板 | 一次手势只翻一页；方向锁定 + 阈值 80 + 冷却 520 ms + 静默间隙 160 ms，惯性不重复触发；首页向上、末页向下停止，不循环。**所有权**：监听器只挂在 `.dk-viewport`（画布区）上，指针进入=获得、离开=释放；工具栏/面板/总览/帮助在画布区外保持原生滚动。画布区内仍不拦截：Ctrl/⌘/Alt+滚轮（缩放）、输入控件及其焦点、`[data-wheel=native]`、内部可滚元素、总览/黑屏期间 |
| 键盘 | `←→` 上/下一步，`Space`（`Shift+Space` 上一步），`Home/End`，数字 + `Enter` 跳页（`Esc`/`Backspace` 取消/修改缓冲，不超时自动跳），`O` 总览，`P` 面板，`F` 全屏，`B` 黑屏，`T` 计时清零，`?` 帮助，`Esc` 关闭最上层浮层（全屏的 Esc 归浏览器，不绕过）。输入控件内、带 Ctrl/⌘/Alt 时、焦点在按钮/链接上的 `Space/Enter` 不触发；按住不放不连续翻页 |
| 点击 | 舞台左右各 10% 边带的**非文字、非控件**处 = 上/下一页；目标是文字承载元素、链接、按钮、表单、视频、iframe、`[data-chart]`、可聚焦元素、`[data-interactive]`、`[data-click=off]`（页或元素级）或画布内有选区时不翻页。**满版图/Canvas 背景不挡边带翻页；可交互的 canvas/img 请加 `data-interactive`** |
| 双击 | 仅中间 80% 的非交互区域，且不在图片/Canvas/SVG 上 → 全屏（边带不参与，避免翻两页） |
| 触屏 | 单指、水平为主、< 900 ms 的滑动翻页；起点在控件上、多指、纵向滑动放弃 |
| 页码 / 进度条 / 页点 | 工具栏中的页码输入（`Enter` 跳转，越界提示并复位，`Esc` 放弃）；点击进度条按段定位；页点 |
| URL 与历史 | `#n`：用户翻页 `pushState`，首次与 `Deck.show` 为 `replaceState`；`popstate`/`hashchange` 只恢复位置、不写历史（无循环）；刷新恢复 |
| 总览 `O` | 缩略图是**原 DOM 克隆**（去 id、去脚本、不重放动画）；`canvas` 用冻结帧（`toDataURL`；WebGL 若无绘图缓冲，在 canvas 上写 `data-poster` 指向静态图）；`video` 不自动播放；进入视口才克隆；方向键移动、`Enter` 选中、`Tab` 循环、关闭回到画布焦点；总览期间画布与工具栏 `inert` |
| 下载面板（v35） | 工具栏 ⇩ / 键 `D` 打开，`Esc` 关闭；**三个入口**：可编辑 PPTX｜不可编辑 PPTX｜PDF，各自独立显示 未导出｜导出中｜PASS｜UNVERIFIED（列出风险）｜BLOCK（列出原因，**没有下载入口**）。真实来源只有 `python scripts/export.py serve`：页面启动时 `GET /api/session`，点击 → `POST /api/export/<格式>`（头 `X-DK-Token`）→ 成功后才出现 `/download/<格式>?t=令牌` 链接并自动触发标准下载。`file://` 或普通静态服务器打开时**只显示启动命令**，不显示导出按钮；服务停止后下一次操作显示“已停止或不可达”。面板是 body 子节点、在画布之外：点击、双击、滚轮、触摸都不翻页、不全屏。导出期间所有导出按钮禁用 |
| 滚轮设备策略（v35） | 鼠标滚轮 = 孤立整格事件（`deltaMode≠0`，或单个 \|Δ\|≥50 且距上一事件 >40 ms）→ 一格一页、冷却 380 ms；触控板 = 高频小 Δ 连续流 → 累计阈值 80、方向锁、惯性静默 160 ms、冷却 520 ms。Design Mode（`?design`）**不绑定**滚轮翻页，保持原生纵向滚动审稿，这是刻意的模式边界；嵌入 iframe 时指针进入画布即 `window.focus()`，键盘与滚轮由 iframe 内文档处理，到边界仍 `preventDefault`（不把滚动传给父页） |
| 工具栏 | 覆盖浮层，**从不占用画布空间**；所有模式下空闲约 2 s 淡出，移动/触摸/键盘唤出；全屏按钮 `aria-pressed` 与 `fullscreenchange` 同步 |
| 动效控制 | 见 `motion.md` 六′；`Deck.motion`、`Deck.registerMotion`；事件 `deck:ready`、`deck:slide`、`deck:fullscreen` |
| 场景生命周期（v36） | `Deck.registerMotion(slide, {pause, play, replay[, freeze]})` 后：离开该页 → `pause`；进入 → `replay`；reduced-motion、回翻、`Deck.show` → `freeze`（缺省退回 `pause`，应同步渲染 `freeze.t` 帧）；标签页隐藏 → `pause`，恢复 → `play`（用户手动暂停与 reduced-motion 除外）；reduced-motion 在运行中切换也会被重新驱动，并派发 `deck:motion`。作者**不要**再自行监听 `deck:slide` 启停同一场景。`Deck.reducedMotion`、`Deck.mode` 可读 |
| Design Mode 的 `Deck`（v36） | 只有最小公共面：`mode`、`count`、`index`（视口内当前页）、`errors`、`reducedMotion`、`registerMotion`、`show`，并派发 `deck:ready`；进入视口 → `replay`，离开 → `pause`。v35 的 Design Mode 没有 `window.Deck`，作者脚本在 `?design` 下失败（v36 实测发现并修复） |

`Deck.show(i)` 给出第 i 页的最终静态状态（所有构建步可见、无动画、数字终值）。`Deck.errors`、`Deck.motionStates` 供审计读取。

## 二、结构
```html
<script type="application/json" id="deck-meta">{"title","audience","goal","core_claim","palette":[],"brief":{"system":{"color_system":{"data":{"series_map":{},"category_map":{}}}}},"space_fusion":{…}}</script>
<main class="deck"><section class="slide" data-role data-transition data-motion>…<aside class="notes">备注</aside></section></main>
```
`chart.js` 须加载（图表）。`data-step="n"` 构建步；`data-m` 入场动效（`motion.md`）。

**v37**：`data-fusion` 与 `deck-meta.visual_concept` / `typography` 见 `space-fusion.md`、`craft.md`；`extract.js` 的画幅读自 `Deck.page`（deck.js 是 JS 侧唯一定义）。

## 三、导出确定性协议（Export Mode）
每页：`Deck.show(i)`（终态）→ 等字体与图片解码 → `window.DKExport.settle(i, slideEl)`（作者钩子，可返回 Promise）→ GSAP 有限时间轴 `progress(1)` → CSS/WAAPI 有限动画 `finish()` → 视频 seek 到 `data-export-t`（缺省 0）→ 两帧 rAF → 连续两次截图哈希比较。
- `Math.random` 在 Export Mode 固定种子；`window.__DK_EXPORT === true` 可让生成式画面走确定分支。
- **canvas / video / iframe** 必须声明 `data-freeze="策略名"`（如 `canvas:seeded-static`、`webgl:settle-hook`）。未声明 → 报告 UNVERIFIED（终态无法证明与指定状态一致）。
- 无限循环动画定格在 t=0 → UNVERIFIED（报告写明代表 t=0）。
- 两次截图哈希不同 → UNVERIFIED。
- 作者声明 `data-export="skip"` 的元素不导出；`data-export="raster"` 强制该元素以局部图像进入可编辑 PPTX。

## 四、可编辑 PPTX 的映射（`extract.js`）
| HTML | PPTX |
| --- | --- |
| 文本（含行内样式、`<br>`、列表项、旋转叶子元素） | 原生文本框；字号 px×0.75 = pt；精确行距；中文字体按栈映射（见 `ops.md`） |
| 纯色背景 / 边框 / 圆角 / 圆形 | 原生形状（`rect` `roundRect` `ellipse`），透明度写入 alpha |
| 单个 `linear-gradient` | 原生渐变填充 |
| `<img>`（`object-fit` / `object-position` / 圆角 / 祖先裁剪） | 原生图片 + `srcRect` + 圆角几何 |
| `<table>` | 原生表格（含合并单元格、单元格填充与边框） |
| `[data-chart]`（bar line area pie donut；table 走 `<table>`） | 原生图表；颜色/图例/标签/轴范围取自 `chart.js` 的解析结果 |
| **局部图像（披露）**：`canvas` `video` `iframe` 内联 `svg`、SVG 图片、`background-image`、径向/多层渐变、`::before/::after`、`box-shadow`（仅阴影环）、`filter` / `mix-blend-mode` / `clip-path` / `mask`、复杂 `transform`、渐变文字 | 隔离截图的透明 PNG（own / deep / shadow），名称 `dk-raster:<原因>`，写入报告 `disclosures` |
| **不导出（披露）**：`text-shadow`、`backdrop-filter`、inset 阴影、动画与转场 | 保留可见部分，报告 `W-FX` |

整页单图冒充可编辑页 = `E-FAKE-EDITABLE`（BLOCK）。栈序按 z-index/定位近似，复杂叠放请用截图复看。

## 五、图表（`chart.js`，唯一颜色实现）
`data-chart='{"kind":"bar|line|area|pie|donut|table","unit","legend","data_labels","value_axis":{"min","max"},"palette","color_map","data":{"categories","category_ids","series":[{"id","name","values","unit"}]}}'`。取色优先级：`color_map` ＞ `color_system.data`（按 id，缺 id = `E-CHART`）＞ palette 位置色。系列色与底面对比 < 1.5:1 → `E-CHART`。scatter 等不支持的图表请作者绘制为 SVG（导出为披露的局部图像）。内部画布 640×360（16:9）；标签字号 20（按容器宽/640 缩放；容器 640 px 宽 = 15 pt，≥ 560 px 才不低于 14 pt）。**v38：PPTX 原生图表文字 = max(14 pt, 20 × 容器宽/640 × 0.75)**（`pptx_engine.chart_pt`，v37 为 10.5 pt，低于 `craft.md` 自身标准）；缩放后 HTML 标签 < 14 pt 报 `W-TYPE-SIZE`；**容器不是 16:9 时图表按 contain 等比缩小居中**（例：700×150 的容器只得到约 270×150 的图），请直接把容器设为 16:9。

## 三′、三维场景契约（`data-scene`，v35；Schema：`deck.schema.json#/$defs/scene`）
`canvas`（或其容器）上写 `data-scene='{json}'`，**脚本从同一份 JSON 读取光向、颜色、镜头、时长、定格时刻**，Python 用同一份 Schema 校验——同一字段只有一个解释。必填 `id`、`freeze`、`poster`；其余按需：`role`（叙事职责）｜`concept`（剖面/纪念碑/环形/分层/纵深）｜`renderer`｜`layers`（foreground/subject/midground/background/light）｜`camera`（`position` `target` `fov` `motion` `range_deg`≤45）｜`lighting`（`key` `fill` `rim` `ambient` `contact_shadow`）｜`material[]`（`target` `surface` `roughness`）｜`motion`（`intent` `from` `to` `duration_s` `loop`）｜`freeze`（`strategy` `t`）｜`poster`（相对 deck 的静态后备图）。
规则：`freeze.strategy` 必须等于元素的 `data-freeze`（否则 `E-SCENE` BLOCK）；`poster` 必须是真实存在的文件（否则 `W-SCENE-POSTER` UNVERIFIED）；`motion.to` 是完整可读终态；离开页面必须停止 rAF；导出与 reduced-motion 只渲染 `freeze.t` 那一帧，并实现 `DKExport.settle`。参考做法：原生 WebGL 无外部库；`registerMotion` 接管生命周期；静态 poster 取自 `export.py --screenshots` 保存的真实终态帧（裁切/缩放后放进 deck 目录）；WebGL 不可用时 canvas 被真实 poster 图替换）。光向写 `lighting.key.dir`（与 `$defs/light` 同名，不用 `position`）。
**v38 场景一致性（机器核对 vs 作者负责）**：机器核对——`freeze.strategy` = 元素 `data-freeze`（否则 `E-SCENE` BLOCK）、`freeze.t` 已声明（`W-SCENE-FREEZE`）、`poster` 文件存在（`W-SCENE-POSTER`）、主光/镜头幅度/循环（`W-SCENE-LIGHT/CAMERA/LOOP`）。作者负责——WebGL 不可用时切换 poster、离页停止渲染循环（`Deck.registerMotion` 的 `pause`）、避免重复加载模型与纹理、DPR 上限（建议 `min(devicePixelRatio, 2)`）、中文文字留在 2D 层。Schema 里有这些字段 ≠ 3D 系统已替你实现；字段声明、代码实现、真实运行验证是三件事。

## v40 逐场景冻结（取代 v39 的“一页一个终态”）
- **场景身份**：`id` 取 `data-scene.id` ＞ `data-scene-id` ＞ 元素 `id` ＞ 自动 `scene-{页}-{序}`；同页重复 = `duplicate-scene-id` BLOCK。
- **控制器绑定**：`Deck.registerMotion(sceneElement | slide | index, ctl[, {scene:id}])`。多场景页必须逐场景注册；页级注册只参与生命周期（离页 pause、进入 replay），**不能证明任何场景**（`ambiguous-controller`）。
- **freeze.t**：`data-scene.freeze.t` ＞ 场景元素 `data-freeze-t`；矛盾 = BLOCK；页级 `data-freeze-t`（不在场景元素上）只对本页 ≤1 个场景生效。
- **每个场景的证据**：`Deck.freezeState(i).scenes[] = {id, want, source, t, promise, stable, via, controller, code, verified}`；整页 `verified` = 所有场景 verified。
- **`DKExport.settle(i, slide, ctx)`**：对每个场景各调用一次（`ctx.sceneId` / `ctx.scene`）；回报只记在该场景名下。
- **稳定性探针（已被 v41 取代，历史说明）**：v40 对 canvas 两次采样（间隔 ≥140 ms），不可读时 `stable:null` 仍可能 PASS——这是缺陷，v41 改为 `settled` / `render` 两个独立状态，见下方「v41」。
- **object-position**：支持关键字（1–4 值）、`%`、`px`、`calc()`；无法解析 = `W-OBJPOS-UNPARSED`（披露）。不支持的 CSS（`filter`、`mix-blend-mode`、`clip-path`、`mask`、`backdrop-filter`、`text-shadow`）按既有规则局部栅格化或 `W-FX` 披露，不静默丢失。
- **表格**：单元格字号 HTML = PPTX；信息性文字 ≥ 14 pt，低于时 `W-TYPE-SIZE` 带“表格：”前缀披露；对比度取单元格填充叠加真实像素。

## v39 统一冻结契约（取代 v38 的分散写法）
- **一条路径（v41 修订）**：`freezeScene(slide)` 是唯一实现；唯一的导出入口是 `Deck.settle(i)`（`Deck.settleSlide` 为别名）。Reduced Motion、回翻调用同一实现；Export Mode 的 `go()` 以 `defer` 导航，由 `Deck.settle` 在字体/图片就绪之后**恰好冻结一次**（v40 的 `show()` + `settleSlide()` 会让 `registerMotion.freeze` 被调用 2–3 次，且第一次早于字体/图片就绪）。
- **回报才算证明**：freeze / settle 必须返回所绘的 `t`（number 或 `{t}`，可为 Promise）。`|回报 − freeze.t| ≤ 1e-6` → `verified:true`（`FREEZE-PROVEN` PASS）；不一致 → `E-FREEZE-CONFLICT` BLOCK；无回报 / 只有 `pause` / 没有 `registerMotion` / freeze.t 未声明 → `W-FREEZE-UNPROVEN` UNVERIFIED。`data-freeze` 只是策略名，不是证明（`W-DYNAMIC` 只有在已证明时才是 NOTE，否则 UNVERIFIED）。
- **被作者接管的页**不再被导出器的全局 GSAP 扫描改写；未接管的页：有限时间轴 `progress(1)`，无限循环停在 t=0 并报 `W-LOOP-FROZEN`。
- **冻结后必须真的停止（v41 修订）**：不再固定等待 450 ms。页内用帧级采样窗口（3 个采样、间隔 2 帧）判定 `settled`，`Deck.whenIdle(i)` 判定页面静止，export.py 再要求连续 3 张逐字节一致的截图（`W-UNSTABLE` 否则）。
- **终态一致性**（`check_terminal_consistency`）：对有动态内容的页，真实浏览器分别取 Reduced Motion 终态、自然播放终态（含逐步 `data-step`、等待 `data-m` 与 `motion.duration_s` 结束），与 Export 截图比较（平均差 ≤ 2.0，差异 > 24 级像素 ≤ 0.2%）。无限循环 / 无时长的场景 → `W-TERMINAL-PLAYBACK` UNVERIFIED。
- 兼容：v38 的 `registerMotion` 三函数写法仍可运行，但会被如实标为 UNVERIFIED；`freeze(slide)` 的第一个参数仍是 slide，新增第二个参数 ctx。


## v41 冻结 / 收敛协议（当前契约；数据形状以 `schemas/deck.schema.json#/$defs/freeze_record` 为准）
- **入口**：`Deck.settle(i, {timeout, force})` → 导航（defer）→ `document.fonts.ready` + `img.decode()` → 恰好一次 `freezeScene` → 等待终态 → 帧级探测 → 返回 `freeze_record`。同一页未离开时再次调用复用既有记录（`stats.reused++`）；`force:true` 才会取消旧任务并重新冻结。`Deck.freezeStats(i)` 返回 `{freezes, reused, cancelled, settles, settle_reused}`，导出时 `freezes` 必须为 1（否则 `E-FREEZE-DUP` BLOCK）。
- **三个独立状态**（逐场景）：`ack`（动画/冻结已收到完成确认：回报 t = freeze.t → CONFIRMED）≠ `settled`（终态已稳定：STABLE｜UNSTABLE｜UNVERIFIED｜NOT_APPLICABLE）≠ `render`（渲染结果可被验证：VERIFIABLE｜UNVERIFIED｜NOT_APPLICABLE）。`status = PASS` 需要 CONFIRMED 且 STABLE|NOT_APPLICABLE 且 VERIFIABLE|NOT_APPLICABLE。WebGL drawing buffer 不可读（未设 `preserveDrawingBuffer:true`）、Canvas 空白、跨域污染 → UNVERIFIED（`webgl-buffer-unreadable` / `canvas-blank` / `canvas-unreadable`），**绝不是 PASS**。DOM/SVG 场景没有 canvas → `NOT_APPLICABLE`（由整页截图稳定性取证）。
- **任务身份与取消**：每次冻结领取全局单调的 `gen` 和 `AbortController`；`freeze(slide, ctx)` 的 `ctx.signal` / `ctx.gen` / `ctx.taskId` 可用。离页、被取代、超时都会 abort；迟到回报被丢弃（`ack=CANCELLED|TIMEOUT` 不会被翻案）。控制器应在耗时步骤之后检查 `ctx.signal.aborted` 并放弃绘制。每个场景记录 `task{id,gen,started_at,ended_at,duration_ms,timeout_ms,cancelled,timed_out}` 与 `evidence[]`。
- **页面静止**：`Deck.whenIdle(i, {timeout})` → `{state: IDLE｜INDETERMINATE｜TIMEOUT｜NOT_APPLICABLE, remaining[], evidence[]}`。等待的是转场、有限 WAAPI、`replay()` 返回的 Promise、`motion.duration_s` 声明时长、字体、图片与未决冻结；无限循环场景 = INDETERMINATE（不是 IDLE）。`registerMotion.replay()` 可返回 Promise 表示自然播放完成。
- **版本握手**：`Deck.contract` = deck.js 的 `CONTRACT`，必须等于 schema `x-contract-version`；deck 旁边的旧 `web/` 副本会在打开时以 `E-RUNTIME` 拒绝。
- **报告**：`FREEZE-PROVEN`（PASS 仅当 status=PASS）｜`W-RENDER-UNVERIFIED`｜`W-FREEZE-CANCELLED`｜`FREEZE-ONCE` / `E-FREEZE-DUP`｜`E-IDLE-TIMEOUT`｜`PDF-FREEZE-REUSE`。HTML 中的 CSS/Canvas/SVG 创作能力不因导出而受限：无法原生映射的元素按 `RASTER-DISCLOSURE` 局部栅格化。

## v42 `data-scene` 增补字段与运行时（Schema：`$defs/scene`；实现：`web/scene.js`）
新增（均可选）：`composition` `camera.shot|focal_mm|near|far|path[]` `lighting.exposure|env|shadow_softness|contact_shadow_opacity|ground_y` `light.color_temp_k` `material[].base_color|metallic|opacity|transmission|thickness|ior|clearcoat|clearcoat_roughness|env_reflection|emissive{reason}` `background.color` `budget` `assets[]` `motion.beats[]`；`deck-meta.visual_concept.rationale` 增加 `camera|light|material`。**只声明有实现的字段**：Normal / HDRI 文件未实现，不在契约内（需要时由作者在 `build(ctx)` 里经 `ctx.texture(id)` 自行赋值，机器无法核对 = [人]）。
接入：`<script src="web/deck.js">` 之后加载 Three.js（放 deck 目录，建议 UMD 单文件，`file://` 可用）与 `web/scene.js`；在 `deck:ready` 里对每个 `canvas[data-scene]` 调用 `Scene3D.mount(canvas, THREE, { build(ctx), update(t, state, ctx) })`。`ctx` = `{THREE, scene, camera, renderer, sc, mat(name), texture(id), budget}`。`mat(target)` 按 `material[].target` 建 PBR 材质（缓存、释放时 dispose）。控制器自动注册（`pause/play/replay/freeze/dispose`），`freeze` 绘制 `freeze.t` 并回报 `{t}`；`ctx.signal` abort 后放弃；WebGL 不可用 → 回报 `{t, fallback:'poster'}`。Canvas 上写 `data-freeze` = `freeze.strategy`、`data-freeze-t` = `freeze.t`。`Scene3D.stats(el)` 给出 triangles / draw_calls / dpr / over_budget / state。
`Deck.disposeScenes(i)`、`pagehide` 与控制器注销句柄都会调用控制器的可选 `dispose(slide,{sceneId,reason})`；重复注册同一场景会先释放旧控制器；注销句柄只注销它自己的控制器。
