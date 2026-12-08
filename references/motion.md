> 何时读：判断一页要不要动、写动效/转场/构建步、审动效时；与此无关时跳过。`SKILL.md` 只给判断顺序，规格与边界在这里；运行时与证明协议只在 `web.md`「当前契约」。

# 动态艺术指导（HTML 动态展示；PPTX 不含动画）

**默认是静止。**
| 页面 mode（`.slide[data-motion]`） | 适用 | 规则 |
| --- | --- | --- |
| `stillness` | 需要阅读、理解、停顿（数据读数页、结论页、`hold`） | 运行时不创建任何动画；页上写 `data-m` 即矛盾，须修正 |
| `hybrid`（缺省） | 静态构图为主，运动只用于必要的揭示与关系解释 | 运动元素 ≤ 主角与其直接证据 |
| `motion` | 运动本身表达数量、因果、空间或叙事（转折、高潮） | 每个动作都要答出“为什么运动” |

## 一、意图与 Motion Grammar
一个动作一个主导意图 `data-mi`：`focus`｜`reveal`｜`compare`｜`quantify`｜`connect`｜`transform`｜`orient`｜`atmosphere`（作者标注，运行时不校验；没写 = 没想清楚）；目的类型 Functional｜Explanatory｜Expressive｜Narrative。
**Motion Grammar（缺项即未设计）[人]**：Purpose 为什么｜Target 谁｜From/To（To = 完整可读终态）｜Trigger｜Timing（`data-at` `data-dur` `data-stagger`，秒）｜Easing（进入 ease-out，转场 in-out，匀速只给 drift）｜Path｜Continuity（跨页同对象同动，写在页内注释「与前后页的关系」）｜Interruption｜Reverse｜Reduced Motion｜Fallback。
`data-scene` 的 `motion` 对象承载需跨模块核对的部分（字段全部可选，缺省不阻断）：
| 问 | 字段 | 默认 |
| --- | --- | --- |
| Purpose / From→To | `motion.intent`（上列八值）；`motion.from` `motion.to` | 说不出 = 不动 |

| Trigger / Timing | `motion.trigger`（enter｜step｜click｜scroll｜auto；页面元素用 `data-m` / `data-step`）；`motion.duration_s` `motion.easing` `motion.path`；停顿时间 ≥ 本页信息的理解时间 | enter |

| Interruption / Reverse | `motion.interrupt`（jump-to-end｜cancel｜ignore）`motion.reverse`（replay｜rewind｜none） | 中断 = 直接进入终态，不留残留 |
| Reduced / Fallback | `motion.reduced`（freeze）`motion.fallback`（通常 = `poster`） | freeze 终态；WebGL 不可用 → poster |

字段被声明 ≠ 运行时已实现：`trigger/easing/path/interrupt/reverse` 是作者的设计记录，由场景脚本实现。机器只核对：`freeze.t` 是否声明（`W-SCENE-FREEZE`，UNVERIFIED）、`loop=true`（`W-SCENE-LOOP`）、镜头运动无 `range_deg`（`W-SCENE-CAMERA`）、3D 场景无主光（`W-SCENE-LIGHT`）、`poster` 是否存在（`W-SCENE-POSTER`）；运动是否有叙事价值是 [人] 判断。

## 二、预设 `data-m`（每个预设有意图与边界，不再新增变体）
| 预设 | 意图 | 边界 / 降级 |
| --- | --- | --- |
| `fade` | reveal | 次要信息 |
| `rise` `sink` | focus / reveal | 同页聚焦 ≤ 2 个；位移 ≤ 24px |
| `slide`（`data-dir`） | orient | 方向 = 阅读或因果方向 |
| `scale` | focus | 只给主论断 |
| `wipe` `mask` | compare / reveal | 终态无遮挡 |
| `draw` | connect | 仅 SVG 路径 |
| `grow` `growx` | quantify | 终值 = 图表终值 |
| `count` | quantify | 终值 = 文本终值 |
| `drift` | atmosphere | 背景层 ≤ 5%，不计入入场 |

## 三、时间叙事
整稿一个主节拍（时长/缓动/方向固定），最重页允许一次例外；进入动画、点击揭示、页面转场是三个时间层，各有节拍；时间由信息量、读完所需时间、动作重量与演讲者的真实操作决定，不平均分配。默认转场 `push`，例外在页内注释写理由，整稿不统一套用同一转场。逐层揭示、视线转移、空间变换、尺度变化、镜头运动、数据演化、跨页转场都必须改变信息理解；弧线（开场静 → 积累 → 证据揭示动 → 转折 → 高潮 → 停顿静 → 回扣）见 `design.md`。

## 四、状态与单一写入者（`deck.js` 已实现）
`data-mstate`：pending → revealing → settled（无动画对象 = visible）。一个对象的一个动态通道只由运行时的 WAAPI 写入，作者 CSS 不得再写（`@keyframes` / `transition` 属性限白名单：`transform opacity clip-path stroke-dashoffset`）。每个新动画换令牌，旧动画的完成回调不得覆盖新状态；`settle()`（快速翻页、返回、`Deck.show`、减少动态）一律取消动画并落到 settled 终态。内容默认可见，不用 CSS 预先隐藏；JS 失败回落终态。

## 五、无障碍、降级与控制接口 [机]
- `prefers-reduced-motion`：运行时不创建任何 `data-m` 动画（**作者自写的 GSAP / Canvas / Three.js 不受运行时管辖，须自己判断 `matchMedia('(prefers-reduced-motion: reduce)')` 并直接落到终态**——最常被漏掉的一条），静态终态含全部信息。`?still` 与 `?export`：全部终态 + 即时切换；无 JavaScript：每页标题与内容可读。动画不承载唯一信息；不自动循环、不闪烁（drift 为单向慢位移）。导出器实测：终态无 revealing/pending、无运行时错误、4 个窗口尺寸下画布恒为 1280×720（`RESPONSIVE-16x9`）。
- 工具栏 ⏸/▶ 与 ↻ **只在“真实可控”时出现**：运行时动效（本页有 `data-m`，非 stillness、非 reduced-motion）的 WAAPI 可暂停/恢复，`count` 由载体动画的 `currentTime` 驱动，重播 = `settle` 后重新进入。作者自写的 GSAP / Canvas / Three.js 必须在 `deck:ready` 里调用 `Deck.registerMotion(slide|index, { pause, play, replay })`（三个函数缺一不可，否则抛错、不出现按钮；GSAP 对应 `tl.pause() / tl.play() / tl.restart()`）。离页由运行时统一 pause，作者不监听 `deck:slide` 启停（`craft.md` 总表）。无法可靠控制的动画不得显示按钮；翻页时暂停状态复位；快速翻页取消转场（不是 `finish`，`fill:both` 的终态会永久残留）。
- 阈值：并发 ≤ 8、构建步 ≤ 5、入场 ≤ 3.2 s、帧间隔 p95 < 50 ms 是未校准的经验值，不校验；机器只在终态未稳定时 BLOCK（`E-MOTION-STATE`）。

## 六、静态与动态共享同一概念；HTML 与 PPTX 的边界
同一个母题、光向、主导对比在静态与动态里必须一致。**动态终态 = 静态导出图**：揭示结束后画面完整、无遗留遮挡。动画与转场只存在于 HTML 运行时，PDF / PPTX 导出终态；**PowerPoint 原生动画导出不支持**（UNVERIFIED，报告不声明也未实现），不得暗示“已导出动画”；将来要做须先有动效中间表示、OOXML 时间线映射与 PowerPoint 实机验证。

## 七、三维与六种运动
一页里的运动分六类，**统一编排而不是各演各的**：对象｜结构（层与层的关系）｜镜头｜光线｜信息（文字、数字、图表的揭示）｜空间（场景转换）。每个动作能答出动因、目标、起止状态、路径、节奏、最终状态（写进 `data-scene.motion` 或 `data-mi`）。避免所有元素同时出现、机械转场、无意义的镜头旋转与循环；`range_deg` 上限 45°（Schema 约束），常规推近/环绕在 15° 内；不做高频闪烁。**三维负责空间、主体与环境；二维负责文字、图表与精准数据**，中文不为立体字牺牲可读性。三维不要求每页都有；回答不了“它让哪条信息更清楚”就改成静态。

## 八、终态与场景生命周期
- **三个时刻同一帧**：自然播放结束 = Reduced Motion = Export Mode 截图。Reduced Motion 不是关掉 CSS transition，而是**整个动态系统进入静态终态**：已注册场景调用 `freeze`（同步绘制 `freeze.t` 帧），之后无渲染循环；信息动画（数字、图表揭示）的最终数值与文字必须在终态里完整存在，只停动画而丢信息 = 不合格。开发期可用 `--screenshots` 的定格图与 Reduced Motion 下的 HTML 截图逐像素比较（容忍 ±2 的 GPU 舍入）。
- 场景声明 `freeze.t = motion.duration_s`（`W-SCENE-TERMINAL`：早于动画终点 = 定格在中间状态）、`motion.reduced = "freeze"`（`none` 触发 `W-SCENE-REDUCED`）；用纯函数 `draw(t)` 绘制，`freeze(slide, ctx)` 画出 `ctx.t` 帧后停止循环并 **return {t}**；暂停不等于终态。持续环境运动（`loop:true`）必须有叙事理由并提供暂停。
- **逐场景**：一页多个场景时，每个场景有自己的 `id`、`freeze.t`、控制器与证据，在 `deck:ready` 里逐个 `registerMotion`。离页必须停 rAF（一次性 reveal 在终态也停）；`ctx.signal` 被 abort 后放弃绘制；`motion.fallback` 写明降级，`poster` 必须真实存在。
- **WebGL**：要让导出证明渲染结果，创建上下文时设 `preserveDrawingBuffer:true`（或在 `freeze` 内同步绘制并由 `DKExport.settle` 回报）；否则报告 `W-RENDER-UNVERIFIED`，这是如实披露，不是错误。
