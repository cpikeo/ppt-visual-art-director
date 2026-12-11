> 何时读：写 `deck.html`（创作面）时。运行时在 `web/`：`deck.js`（演示）· `chart.js`（图表）· `extract.js`（导出期 DOM 读取）· `scene.js`（`data-scene` → Three.js 场景）· `deck.css`。起点：`web/template.html`。

# HTML 创作面（唯一创作源）

**画幅契约（全项目唯一）：16:9 · 1280×720 px。** `.slide` 内元素用 `position:absolute` + px 坐标。`deck-meta.page` 可省略，写了必须恰好是 `{"width_px":1280,"height_px":720}`，否则运行时与导出器都**拒绝**（退出码 2），不拉伸、不裁切、不留白；窗口尺寸只改变舞台缩放。`.slide` 页面属性只接受枚举：`data-role` open｜build｜turn｜breathe｜hold｜close；`data-density` low｜medium｜high；`data-weight` light｜medium｜heavy；`data-motion` stillness｜hybrid｜motion。非法值在加载时即 `E-SCHEMA`（退出码 2；报页码、属性名、实际值与合法列表），先于截图、冻结与导出。

## 一、三种模式（同一份 HTML）
| 模式 | URL | 动态能力 |
| --- | --- | --- |
| Design | `?design` ；整稿纵向铺开，`G` 切换网格与 96 px 安全边距参考线；**不绑定**滚轮翻页（保持原生纵向滚动审稿）| 全部，随滚动进入视口触发 |
| Presentation | 默认 ；转场、build 步骤、演讲者面板（`P`）、总览（`O`）、全屏（`F`）| 全部，不受导出限制 |
| Export | `?export` ；确定性静态终态（仅导出器使用）| 动效被定格，见三 |

GSAP、Three.js/WebGL、Canvas、视频、动态图表都可自由使用；库与素材放在 deck 目录内（导出期不联网，外部请求被拦截并 BLOCK）；deck 旁没有 `web/` 副本时回落到 skill 自带的 `web/`。

## 二、演示运行时（`deck.js`）
键盘、按钮、滚轮、触屏、点击、页码输入、进度条、总览、`popstate` 都落到 `go()` / `nav()`；当前页只有一个状态源（`cur`/`step`），`Deck.index` 读取。
| 输入 | 行为（边界） |
| --- | --- |
| 滚轮 / 触控板 | 一手势一页，首尾不循环。鼠标滚轮（`deltaMode≠0`，或单个 \|Δ\|≥50 且距上一事件 >40 ms）一格一页、冷却 380 ms；触控板（高频小 Δ）累计阈值 80、方向锁、惯性静默 160 ms、冷却 520 ms。监听器只挂在 `.dk-viewport`，工具栏/面板/总览/帮助保持原生滚动；不拦截 Ctrl/⌘/Alt+滚轮、输入控件、`[data-wheel=native]`、内部可滚元素。嵌入 iframe 时指针进入画布即 `window.focus()`，到边界仍 `preventDefault` |
| 键盘 | `←→` 上/下一步，`Space`（`Shift+Space` 上一步），`Home/End`，数字 + `Enter` 跳页（`Esc`/`Backspace` 取消），`O` 总览，`P` 面板，`F` 全屏，`B` 黑屏，`T` 计时清零，`?` 帮助，`D` 下载面板，`Esc` 关闭最上层浮层；输入控件内、带 Ctrl/⌘/Alt、焦点在按钮/链接上的 `Space/Enter` 不触发，按住不放不连续翻页 |
| 点击 | 舞台左右各 10% 边带的**非文字、非控件**处 = 上/下一页；文字承载元素、链接、按钮、表单、视频、iframe、`[data-chart]`、可聚焦元素、`[data-interactive]`、`[data-click=off]` 或有选区时不翻页。可交互的 canvas/img 加 `data-interactive`。双击仅中间 80% 的非交互区域（不在图片/Canvas/SVG 上）→ 全屏 |

| 触屏 / 页码 | 单指、水平为主、< 900 ms 的滑动翻页；起点在控件上、多指、纵向滑动放弃。页码输入 `Enter` 跳转（越界提示并复位，`Esc` 放弃），进度条按段定位 |

| URL 与历史 | `#n`：用户翻页 `pushState`，首次与 `Deck.show` 为 `replaceState`；`popstate`/`hashchange` 只恢复位置、不写历史；刷新恢复 |
| 总览 `O` | 缩略图是**原 DOM 克隆**（去 id、去脚本、不重放动画）；`canvas` 用冻结帧（WebGL 无绘图缓冲时写 `data-poster`）；`video` 不自动播放；期间画布与工具栏 `inert` |
| 下载面板 | 工具栏 ⇩ / 键 `D`：三个入口各自显示 未导出｜导出中｜PASS｜UNVERIFIED（列风险）｜BLOCK（列原因，**无下载入口**）；真实来源只有 `python scripts/export.py serve`（接口见 `ops.md`），`file://` 只显示启动命令；面板在画布之外，点击、双击、滚轮、触摸都不翻页、不全屏 |

`deck-meta`（`title` `audience` `goal` `core_claim` `narrative` `visual_concept` `space_fusion` `typography` `brief.system.color_system.data.{series_map,category_map}`）与 `.slide[data-role data-transition data-motion]` 的结构见 `web/template.html`；`chart.js` 须加载（图表）；`data-step="n"` 构建步；`data-m` 入场动效（`motion.md`）；`aside.notes` 为备注。`Deck.errors`、`Deck.motionStates` 供审计读取。

## 三、导出确定性（Export Mode）
每页走 `Deck.settle` 单入口（当前契约 3），再做 GSAP 有限时间轴 `progress(1)`、CSS/WAAPI 有限动画 `finish()`、视频 seek 到 `data-export-t`（缺省 0）、`DKExport.settle(i, slideEl)`（作者钩子，可返回 Promise），最后连续截图哈希比较。`Math.random` 固定种子；`window.__DK_EXPORT === true` 可让生成式画面走确定分支。
- **canvas / video / iframe** 必须声明 `data-freeze="策略名"`（如 `canvas:seeded-static`、`webgl:settle-hook`），否则 UNVERIFIED。`data-export="skip"` 的元素不导出；`data-export="raster"` 强制该元素以局部图像进入可编辑 PPTX。

## 四、可编辑 PPTX 的映射（`extract.js`）
| HTML | PPTX |
| --- | --- |
| 文本（含行内样式、`<br>`、列表项、旋转叶子元素） | 原生文本框；字号 px×0.75 = pt；精确行距；中文字体按栈映射（见 `ops.md`） |
| 纯色背景 / 边框 / 圆角 / 圆形 | 原生形状（`rect` `roundRect` `ellipse`），透明度写入 alpha |
| 单个 `linear-gradient` | 原生渐变填充 |
| `<img>`（`object-fit` / `object-position` / 圆角 / 祖先裁剪） | 原生图片 + `srcRect` + 圆角几何 |
| `<table>` | 原生表格（合并单元格、填充与边框）；单元格字号 HTML = PPTX，低于信息性文字下限（`craft.md` 总表）时 `W-TYPE-SIZE` 带“表格：”前缀；对比度取单元格填充叠加真实像素 |
| `[data-chart]`（bar line area pie donut；table 走 `<table>`） | 原生图表；颜色/图例/标签/轴范围取自 `chart.js` 的解析结果 |
| **局部图像（披露）**：`canvas` `video` `iframe` 内联 `svg`、SVG 图片、`background-image`、径向/多层渐变、`::before/::after`、`box-shadow`（仅阴影环）、`filter` / `mix-blend-mode` / `clip-path` / `mask`、复杂 `transform`、渐变文字 | 隔离截图的透明 PNG，名称 `dk-raster:<原因>`，写入报告 `disclosures` |
| **不导出（披露）**：`text-shadow`、`backdrop-filter`、inset 阴影、动画与转场 | 保留可见部分，报告 `W-FX` |

**对照细则（HTML → 可编辑 PPTX；[机] 为导出报告可核对，其余为已知边界）**
| 项 | 对应关系 | 边界 / 披露 |
| --- | --- | --- |
| 图片裁切 | `object-fit` / `object-position` / 祖先 `overflow` 裁剪 → `srcRect`（5 位小数，`vis` 相对完整绘制盒的 l/t/r/b） | [机] 可回读；无法解析的 `object-position` 回退 50% 50% 并报 `W-OBJPOS-UNPARSED` |
| 透明度 | 元素与祖先 `opacity` 连乘 → 文字 / 填充 / 边框 alpha；图片 → `a:alphaModFix` | 渐变各色标 alpha 逐个相乘；`mix-blend-mode` 不可原生，走局部图像 |
| 渐变 | 单个 `linear-gradient`（角度、色标位置 %/px）→ `a:gradFill` | 径向 / 多层 / 渐变文字 / `background-image` = 局部图像（报告 `W-RASTER`） |
| 表格 | 单元格字号 = 单元格内真实 run 字号（px×0.75）；合并、填充、边框逐格写入并 OOXML 回读 | 低于信息性文字下限 → `W-TYPE-SIZE`（“表格：”前缀）；`chart.js` 的 table 型图表为 19 px，不低于下限 |
| 字体 | 字体栈按 `ops.md` 映射到 `latin` / `ea` 字体名 | 映射有损，目标机字体未实测 = UNVERIFIED（`FONT-SUBSTITUTION`）；PowerPoint 重新断行 |
整页单图冒充可编辑页 = `E-FAKE-EDITABLE`（BLOCK）。栈序按 z-index/定位近似，复杂叠放请用截图复看。`object-position` 支持关键字（1–4 值）、`%`、`px`、`calc()`，无法解析 = `W-OBJPOS-UNPARSED`（披露）。

## 五、图表（`chart.js`，颜色 / 轴 / 精度 / 强调的唯一实现）
**契约**：输入 `deck.schema.json#/$defs/chart_spec`（封闭），解析结果 `#/$defs/chart_resolved`（写入 `data-dk-resolved`，`extract.js` 原样带入页面记录，`pptx_engine` 只读不算）。
`data-chart='{"kind":"bar|line|area|pie|donut|table","title","unit","decimals","legend":true|false|"direct","data_labels":true|false|"highlight","horizontal","stacked","label_mode":"value|percent","highlight":[...],"value_axis":{"min","max","step","truncated"},"reference":[{"value","label"}],"band":[{"from","to","label"}],"palette","color_map","data":{"categories","category_ids","series":[{"id","name","values","unit"}]}}'`（table：`data:{headers,rows}`）。
**取色**：`color_map` ＞ `color_system.data`（按 id，缺 id = `E-CHART`）＞ palette 位置色；系列色与底面对比低于总表·系列色对比下限 → `E-CHART`。实际使用内置默认色板 → `default_palette_used:true` → `W-CHART-DEFAULT-PALETTE`（NOTE）。`highlight` 之外的数据向底面混合（`fills` 为最终显示色，`color_map` 保持身份色）。
**轴与数字**：nice 刻度（`axis_step`），自动范围向外取整；作者固定的 `min / max` 不动；数据或参考线超出轴、bar / area 不从 0 起而未写 `truncated:true`、重名、`stacked` 含负值、非法组合 → `E-CHART`。`decimals` 缺省取数据最大小数位（≤ 2），全图统一。
**画布**：内部宽 640、高 = 640 × 容器高 / 容器宽（160–640），因此容器可以是任意比例而不留黑边；标签字号 20（按容器宽 / 640 缩放；PPTX 原生图表文字换算见 `craft.md` 总表·图表文字）。容器过小无法容纳 = `E-CHART`。
**HTML / PDF 与原生 PPTX 的差异（`resolved.native_diff` → `W-CHART-NATIVE-DIFF`，NOTE）**：

| native_diff | HTML / PDF | 可编辑 PPTX 原生图表 |
| --- | --- | --- |
| `direct-labels` | 名称直标在数据旁 | 回退为右侧图例 |
| `reference-lines` / `bands` | 参考线、参考区间 | 不含，需在 PowerPoint 手动补 |
| `label-subset` / `label-thinning` | 只标强调项 / 放不下时抽稀 | 显示全部标签，可能重叠 |
| `truncation-mark` | 轴上「截轴」标记与说明 | 仅轴起点相同，无标记 |
| `stack-total` | 堆叠柱顶部合计 | 不含 |
| `missing-as-zero` | 面积图缺失值（`null`）处断开 | Office 面积图把空单元格按 0 绘制；折线与柱的缺失值（`null`）两侧一致（折线断开、柱不画） |

标签描边（底面色）仅 HTML / PDF。其余（颜色、强调退让色、轴范围与刻度间隔、小数位、千分位、负号、堆叠、占比标签）两侧一致。PowerPoint 实机渲染差异仍是 `UNVERIFIED`。scatter、双轴、组合图请作者绘制为 SVG（披露的局部图像）。

## 六、三维场景契约（`data-scene`；Schema：`deck.schema.json#/$defs/scene`）
`canvas`（或其容器）上写 `data-scene='{json}'`，**脚本与 Python 读同一份 JSON / Schema**（`deck.schema.json#/$defs/scene`）。必填 `id`、`freeze`（`strategy` `t`）、`poster`（相对 deck 的静态后备图）；其余按需（`camera.range_deg` ≤ 45｜`lighting.key.dir` 写光向｜`layers`｜`material[]`｜`motion` 及 `motion.md` 契约字段）。
规则：`freeze.strategy` 必须等于元素 `data-freeze`（否则 `E-SCENE` BLOCK）；`poster` 必须真实存在且 ≥ 640×360、比例接近 16:9（否则 `W-SCENE-POSTER` UNVERIFIED）；`camera.focal_mm` 与 `fov` 必须一致、`camera.path.t` 严格递增、正交不得配 `dof`（`E-SCENE` BLOCK）；`motion.to` 是完整可读终态；离页必须停 rAF；导出与 reduced-motion 只渲染 `freeze.t` 那一帧并实现 `DKExport.settle`。机器另核对 `W-SCENE-FREEZE`、`W-SCENE-LIGHT/CAMERA/LOOP/BUDGET/TERMINAL`。Schema 对 `scene` 及其 `camera / lighting / material / budget / assets / fog / background` 是**封闭**的（`additionalProperties:false`）：运行时读取的每个字段都有定义，不再允许用未知字段承载契约。
**运行时 `web/scene.js`（`window.Scene3D`）**：`Scene3D.mount(el, THREE, {build(ctx), update(t, state, ctx)})` 读取同一份 `data-scene` JSON（透视 / 正交镜头、焦距、关键帧、景深、光源、PBR 材质、环境光、雾、DPR 与资源预算）；作者只写几何体（`build`）与 `t` 的纯函数 `update`。预算（几何 / 纹理 / Draw Calls / GPU 渲染质量四层）见 `motion.md` 七·附，作者降级接口为 `mount(el, THREE, {build, update, degrade})`；WebGL 不可用、上下文丢失、构建失败或预算仍超限回退 `poster`（真实 `<img data-scene-for>`，取证协议见 `motion.md` 八），逐场景调用 `Deck.registerMotion(el, ctl, {scene:id})`；`THREE` 由 deck 目录内的库传入，`scene.js` 不联网。**作者负责**：离页停渲染循环、不重复加载模型与纹理、DPR 上限（建议 `min(devicePixelRatio, 2)`）、中文文字留在 2D 层、poster 取自 `--screenshots` 的真实终态帧。字段声明、代码实现、真实运行验证是三件事。

## 当前契约（工程协议只写在这一节，与其他文件冲突时以本节与 `schemas/deck.schema.json` 为准）
诊断码清单见 `ops.md`；数据形状见 `schemas/deck.schema.json#/$defs/freeze_record`。

**1. 场景注册与生命周期**
- `Deck.registerMotion(sceneElement | slide | index, {pause, play, replay[, freeze]}[, {scene:id}])`，在 `deck:ready` 里调用。**多场景页必须逐场景注册**；页级注册只参与生命周期，**不能证明任何场景**（`ambiguous-controller`）。
- 运行时接管：离页 → `pause`；进入 → `replay`（可返回 Promise = 自然播放完成）；Reduced Motion、回翻、`Deck.show` → `freeze`（缺省退回 `pause`）；标签页隐藏 → `pause`，恢复 → `play`（用户手动暂停与 Reduced Motion 除外）；Reduced Motion 运行中切换会重新驱动并派发 `deck:motion`。`Deck.reducedMotion`、`Deck.mode` 可读；`deck:slide` 监听规则见 `craft.md` 总表。
- Design Mode 的 `Deck` 只有最小公共面：`mode` `count` `index` `errors` `reducedMotion` `registerMotion` `show`，派发 `deck:ready`；进入视口 → `replay`，离开 → `pause`。
- `Deck.show(i)` 给出第 i 页最终静态状态（构建步全可见、无动画、数字终值）。

**2. 场景身份与 freeze.t**
- 场景 id：`data-scene.id` ＞ `data-scene-id` ＞ 元素 `id` ＞ 自动 `scene-{页}-{序}`；同页重复 = `E-SCENE-ID`（BLOCK）。冻结状态按 id 独立记录，一个场景的回报不证明另一个场景。
- `freeze.t`：`data-scene.freeze.t` ＞ 场景元素 `data-freeze-t`；两者不一致 = `E-FREEZE-DECL`（BLOCK）；页级 `data-freeze-t` 只对本页 ≤1 个场景生效。
- 回报才算证明：`freeze(slide, ctx)` / `DKExport.settle(i, slide, ctx)`（每个场景各调一次，`ctx.sceneId` / `ctx.scene`）必须**绘制 freeze.t 帧并回报所绘的 t**（number 或 `{t}`，可为 Promise）；`|回报 − freeze.t| ≤ 1e-6` 才是 `FREEZE-PROVEN`。矛盾、抛错、超时、无控制器、只有 pause、无回报、freeze.t 未声明的状态与诊断码见 `ops.md` 冻结诊断码表。`data-freeze` 只是策略名，不是证明。**任一场景无法证明终态，整页不得宣称冻结验证通过**（`FREEZE-PAGE`）；逐场景证据 `Deck.freezeState(i).scenes[]`。
- 被作者接管的页不再被全局 GSAP 扫描改写；未接管的页：有限时间轴 `progress(1)`，无限循环停在 t=0 并报 `W-LOOP-FROZEN`。

**3. `Deck.settle` 单入口（每页恰好冻结一次）**
- `Deck.settle(i, {timeout, force})`（`settleSlide` 为别名）→ 导航（defer）→ `document.fonts.ready` + `img.decode()` → 恰好一次 `freezeScene` → 等待终态 → 帧级探测 → 返回 `freeze_record`；Reduced Motion、回翻与导出共用 `freezeScene`。同一页未离开时再次调用复用记录，`force:true` 才重新冻结。`Deck.freezeStats(i)` 返回 `{freezes, reused, cancelled, settles, settle_reused}`，导出时 `freezes` 必须为 1（否则 `E-FREEZE-DUP`）；PDF 复用快照（`PDF-FREEZE-REUSE`）。
- **三个独立状态**（逐场景）：`ack`（回报 t = freeze.t → CONFIRMED）≠ `settled`（STABLE｜UNSTABLE｜UNVERIFIED｜NOT_APPLICABLE）≠ `render`（VERIFIABLE｜UNVERIFIED｜NOT_APPLICABLE）；`PASS` 需要 CONFIRMED 且 STABLE|NOT_APPLICABLE 且 VERIFIABLE|NOT_APPLICABLE。WebGL 缓冲不可读（未设 `preserveDrawingBuffer:true`）、Canvas 空白、跨域污染 → UNVERIFIED（`W-RENDER-UNVERIFIED`），**绝不是 PASS**；DOM/SVG 场景无 canvas → NOT_APPLICABLE（由整页截图稳定性取证）。
- **任务身份与取消**：每次冻结领取单调的 `gen` 与 `AbortController`（`ctx.signal` / `ctx.gen` / `ctx.taskId`）；离页、被取代、超时都会 abort，迟到回报被丢弃（`ack=CANCELLED|TIMEOUT` 不翻案，`W-FREEZE-CANCELLED`）；控制器应在耗时步骤后检查 `ctx.signal.aborted`。
- **页面静止**：`Deck.whenIdle(i, {timeout})` → `{state: IDLE｜INDETERMINATE｜TIMEOUT｜NOT_APPLICABLE, remaining[], evidence[]}`，等待转场、有限 WAAPI、`replay()` 的 Promise、`motion.duration_s`、字体、图片与未决冻结；无限循环 = INDETERMINATE；超时 `E-IDLE-TIMEOUT`。帧级采样窗口（3 个采样、间隔 2 帧）判定 `settled`，export.py 再要求连续 3 张逐字节一致的截图（否则 `W-UNSTABLE`）。

创作能力不因导出而受限；无法原生映射的元素按四局部栅格化或 `W-FX` 披露，不静默丢失。

**3. 页面声明字段（v44 · Schema `$defs.extract` / `composition_relation`）**
- 每页可选：`data-rhythm`（`order｜tension｜immersion｜detail｜transition`，枚举，非法值加载期 `E-SCHEMA`、退出码 2）、`data-relations`（空白分隔，词取自 `scale｜position｜boundary｜occlusion｜color｜space`，不重复；非法词同样 `E-SCHEMA`）。
- 实现链路：`web/extract.js` 读取（`doc.rhythm` / `doc.relations`）→ `browser.py` 加载期前置校验（枚举读自 Schema）→ `export.py` 写入 `pages[].rhythm` / `pages[].relations` 与 `story.rhythm` / `story.relations` → `pptx_engine.check_story` 的 `W-RHYTHM`。`--doctor` 核对 Schema 页面字段都被 `extract.js` 读取（字段不得只声明不实现）。这两个字段不改变任何渲染与导出结果。
