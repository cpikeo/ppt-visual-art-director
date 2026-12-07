> 何时读：判断一页要不要动、写动效/转场/构建步、审动效时；与此无关时跳过。解决：运动是否有叙事理由、怎样写成可执行契约、怎样验收。交付：每页的 mode，每个动作的主导意图与终态保证。与主 Skill 的关系：`SKILL.md` 只给判断顺序，规格与边界在这里。

# 动态艺术指导（HTML 动态展示；PPTX 不含动画）

**默认是静止。** 先判断，再动：
| 页面 mode（`.slide[data-motion]`） | 适用 | 规则 |
| --- | --- | --- |
| `stillness` | 需要阅读、理解、停顿（数据读数页、结论页、`hold`） | 运行时不创建任何动画；页上写 `data-m` 即矛盾，须修正 |
| `hybrid`（缺省） | 静态构图为主，运动只用于必要的揭示与关系解释 | 运动元素 ≤ 主角与其直接证据 |
| `motion` | 运动本身表达数量、因果、空间或叙事（转折、高潮） | 每个动作都要答出“为什么运动” |

## 一、意图（一个动作一个主导意图）
目的类型：Functional（状态）｜Explanatory（结构因果）｜Expressive（情绪重量）｜Narrative（时间叙事）。
动作意图 `data-mi`：`focus` 建立焦点｜`reveal` 揭示｜`compare` 对照｜`quantify` 数量｜`connect` 关系｜`transform` 结构变化｜`orient` 方位｜`atmosphere` 环境。`data-mi` 是作者标注，运行时不校验；没写 = 没想清楚，由评审者追问。

## 二、Motion Grammar（缺项即未设计）[人]
Purpose 为什么｜Target 谁｜From/To 起止（To = 完整可读终态）｜Trigger（进入页 `data-m`｜点击 `data-step`）｜Timing（`data-at` `data-dur` `data-stagger`，单位秒）｜Easing（进入 ease-out，转场 in-out，匀速只给 drift）｜Path｜Continuity（跨页同对象同动）｜Interruption｜Reverse｜Reduced Motion｜Fallback。

## 三、预设 `data-m`（每个预设有意图与边界，不再新增方向/时长变体）
| 预设 | 意图 | 起 → 止 | 边界 / 降级 |
| --- | --- | --- | --- |
| `fade` | reveal | opacity 0→1 | 次要信息 |
| `rise` `sink` | focus / reveal | 位移 + opacity | 同页聚焦 ≤ 2 个；位移 ≤ 24px |
| `slide`（`data-dir`） | orient | 方向进入 | 方向 = 阅读或因果方向 |
| `scale` | focus | 缩放 + opacity | 只给主论断 |
| `wipe` `mask` | compare / reveal | clip-path | 终态无遮挡 |
| `draw` | connect | stroke-dashoffset | 仅 SVG 路径 |
| `grow` `growx` | quantify | 沿基线生长 | 终值 = 图表终值 |
| `count` | quantify | 数字滚动 | 终值 = 文本终值 |
| `drift` | atmosphere | 慢位移 | 背景层 ≤ 5%，不计入入场 |

## 四、时间叙事
Narrative Arc → Scene → Sequence → Beat → Action → Hold → Transition：开场建立（静）→ 信息积累 → 证据揭示（动）→ 视角转折 → 高潮释放 → 停顿消化（hold，静）→ 结尾回扣。进入动画、点击揭示、页面转场是三个时间层，各有节拍：整稿一个主节拍（时长/缓动/方向固定），最重页允许一次例外。时间要看信息量、读完所需时间、动作重量、页面职责、前后页节奏与演讲者的真实操作，不由程序平均分配。默认转场 `push`；例外在页内注释写理由。

## 五、状态与单一写入者（`deck.js` 已实现）
`data-mstate`：pending → revealing → settled（无动画对象 = visible）。一个对象的一个动态通道只由运行时的 WAAPI 写入；作者 CSS 不得再写同一通道（`@keyframes` / `transition` 属性必须在白名单内：`transform opacity clip-path stroke-dashoffset`）。每个新动画给元素换令牌，旧动画的完成回调不得覆盖新状态；`settle()`（快速翻页、返回、`Deck.show`、减少动态）一律取消动画并落到 settled 终态。内容默认可见，不用 CSS 预先隐藏内容；JS 失败回落终态。

## 六、无障碍与降级 [机]
`prefers-reduced-motion`：运行时不创建任何 `data-m` 动画（**作者自写的 GSAP / Canvas / Three.js 不受运行时管辖，须自己判断 `matchMedia('(prefers-reduced-motion: reduce)')` 并直接落到终态**——这是最常被漏掉的一条），且逐步揭示由演讲者控制、静态终态含全部信息（不是只关 transition）。`?still` 与 `?export`：全部终态 + 即时切换；`?design`：Design Mode，整稿纵向铺开并随滚动触发动效。无 JavaScript：每页标题与内容可读。动画不承载唯一信息；不自动循环、不闪烁（drift 为单向慢位移）。导出器实测：终态无 revealing/pending、无运行时错误、4 个窗口尺寸下画布恒为 1280×720（`export.py` 的 RESPONSIVE-16x9）。

## 六′、控制接口（v34，`deck.js` 唯一入口）
工具栏的 ⏸/▶ 与 ↻ **只在“真实可控”时出现**，由 `Deck.motion` 与 `Deck.registerMotion` 统一管辖：
- **运行时动效**（本页有 `data-m`，且非 stillness、非 reduced-motion）：WAAPI 动画可暂停/恢复；`count` 由其载体动画的 `currentTime` 驱动，所以同样受控；重播 = `settle` 后重新 `enterMotion`，已揭示的构建步保持。
- **作者自写的 GSAP / Canvas / Three.js**：必须调用 `Deck.registerMotion(slide|index, { pause, play, replay })`（三个函数缺一不可，否则抛错、不出现按钮）。作者脚本通常早于运行时执行，**在 `deck:ready` 事件里注册**；GSAP 对应 `tl.pause() / tl.play() / tl.restart()`，Canvas 对应自己的 rAF 开关。页面离开时由作者自己停止循环（监听 `deck:slide`）。
- 无法可靠控制的动画**不得**显示控制按钮；reduced-motion 与 stillness 页不显示。翻页时暂停状态复位。
- 快速翻页：转场被**取消**（不是 `finish`——`fill:both` 的终态会永久残留，v33 实测有 `is-leaving` 与动画残留），旧页落到 settled。

## 七、阈值治理
并发 ≤ 8、构建步 ≤ 5、入场 ≤ 3.2 s、帧间隔 p95 < 50 ms 是**未校准的经验值**，仅供作者参考，运行时与导出器不校验。机器只在终态未稳定时 BLOCK（`E-MOTION-STATE`）；属性白名单与预设枚举是 `deck.js` 的写入约定。

## 八、静态与动态共享同一概念；HTML 与 PPTX 的边界
动态不是另一套设计：同一个母题、光向、主导对比在静态终态与动态过程里必须一致（例如静态里是“从暗到亮的一条线”，动态就是这条线被点亮）。每页要对照检查**动态终态 = 静态导出图**：揭示结束后画面完整、无遗留遮挡；PPTX/PDF 是这个终态，**不等于 HTML 原生动画**，不得暗示已导出动画。
动画与转场只存在于 HTML 运行时；PDF / PPTX 导出的是终态。**未实现 PowerPoint 原生动画导出，状态为 UNVERIFIED**：将来要做，须先有动效中间表示、OOXML 时间线映射、对象绑定、播放顺序、触发与重复，并经 PowerPoint 实机验证；在此之前不得在交付说明里暗示“已导出动画”。

## 九、三维与六种运动（v35）
一页里的运动分六类，**统一编排而不是各演各的**：对象运动（主体自身）｜结构运动（层与层的关系）｜镜头运动｜光线运动｜信息运动（文字、数字、图表的揭示）｜空间运动（场景转换）。每个动作必须能答出：动因、目标、起止状态、路径、节奏、最终状态（写进 `data-scene.motion` 或 `data-mi`）。避免：所有元素同时出现、同步运动、机械转场、无意义的镜头旋转——镜头幅度 `range_deg` 上限 45°（Schema 约束），常规推近/环绕在 15° 内；不做高频闪烁。
**三维负责空间、主体与环境；二维负责文字、图表与精准数据**；文字进入三维场景必须保证观看角度、阅读稳定性与对比度，中文不为立体字牺牲可读性。三维不要求每页都有：由页面角色决定 stillness｜hybrid｜motion。
**性能与降级**：模型/纹理按需加载；渲染分辨率 ≤ 2× DPR；页面离开即停止循环；canvas 写 `data-poster`（总览缩略图与 WebGL 缓冲不可读时使用）；`prefers-reduced-motion` 与导出只渲染 `freeze.t` 的一帧；暂停/继续/重播必须通过 `Deck.registerMotion` 对应真实可控的循环。

## 九′、Reduced Motion 与生命周期（v36）
Reduced Motion 不是关掉 CSS transition：**整个动态系统进入静态终态**——已注册的场景调用 `freeze`（同步绘制 `freeze.t` 帧），之后不再有渲染循环。三个终态必须是同一帧：动态播完 = Reduced Motion = Export Mode（开发期可用 `--screenshots` 的逐页定格图与 Reduced Motion 下的 HTML 截图逐像素比较，容忍 ±2 的 GPU 舍入；该比较不属于正式包，也不在导出报告中）。一次性的 reveal 在终态停止 `requestAnimationFrame`；需要持续的环境运动（`loop:true`）必须有叙事理由，并提供暂停。离页、标签页隐藏、回翻都由 `Deck` 的生命周期调用，作者只实现 `pause / play / replay / freeze` 四个函数。

## 十、Motion Art Direction 契约（v38：把「为什么动」写成可检查的记录）
链条 **Narrative Arc → Scene → Sequence → Beat → Action → Hold → Transition**。一个 Action 必须能回答下表；`data-scene` 的 `motion` 对象承载其中需要跨模块核对的部分（字段全部可选，缺省不阻断）：
| 问 | 字段 / 位置 | 默认 |
| --- | --- | --- |
| Purpose 为什么动 | `motion.intent`（focus｜reveal｜compare｜quantify｜connect｜transform｜orient｜atmosphere） | 说不出 = 不动（stillness） |
| Target / From→To | `motion.from` `motion.to`（`to` = 完整可读终态） | — |
| Trigger | `motion.trigger`（enter｜step｜click｜scroll｜auto），HTML 页面元素用 `data-m` / `data-step` | enter |
| Timing / Easing / Path | `motion.duration_s` `motion.easing` `motion.path`；停顿时间 ≥ 本页信息的理解时间 | — |
| Continuity | 同一对象/线条/镜头跨页延续：写在页内注释「与前后页的关系」，不另立字段 | — |
| Interruption / Reverse | `motion.interrupt`（jump-to-end｜cancel｜ignore）`motion.reverse`（replay｜rewind｜none） | 中断 = 直接进入终态，不留残留 |
| Reduced Motion / Fallback | `motion.reduced`（freeze）`motion.fallback`（通常 = `poster`） | freeze 终态；WebGL 不可用 → poster |
**机器能核对的只有**：`freeze.t` 是否声明（`W-SCENE-FREEZE`，UNVERIFIED）、`loop=true`（`W-SCENE-LOOP`）、镜头运动无 `range_deg`（`W-SCENE-CAMERA`）、3D 场景无主光（`W-SCENE-LIGHT`）、`poster` 是否真实存在（`W-SCENE-POSTER`）。运动是否有叙事价值、节奏是否合适是 [人] 判断。字段被声明 ≠ 运行时已实现：`trigger/easing/path/interrupt/reverse` 是**作者的设计记录**，由作者的场景脚本实现；运行时唯一接管的是 `Deck.registerMotion` 的 pause/play/replay/freeze 生命周期。
**PPTX/PDF 不含原生动画**：导出的是静态终态；报告不声明、也没有实现 HTML 动画到 PowerPoint 动画的转换，该能力 = 不支持。

## v40 补充：多场景终态
一页多个场景时，每个场景有自己的 `freeze.t`、自己的控制器与自己的证据；同一页的“自然播放终态 ≡ Reduced Motion ≡ Export”按整页截图比较，但冻结证明按场景。动画必须改变信息理解或增强叙事；无意义循环默认不允许，整稿不统一套用同一转场。

## v39 动态终态（补充十一）
同一视觉母题在三个时刻必须是同一帧：**自然播放结束**、**Reduced Motion**、**Export Mode 截图**。写法：场景声明 `freeze.t = motion.duration_s`（`W-SCENE-TERMINAL`：freeze.t 早于动画终点 = 定格在中间状态）、`motion.reduced = "freeze"`（`none` 触发 `W-SCENE-REDUCED`）；用纯函数 `draw(t)` 绘制，`freeze(slide, {t})` 调用 `draw(t)` 后停止循环并 **return {t}**。暂停不等于终态。证据与判定见 `web.md`「v39 统一冻结契约」。


## v41 动画与 3D 场景生命周期（统一接口）
| 阶段 | 运行时行为 | 作者义务 |
| --- | --- | --- |
| 进入 | 非 RM：`replay()`（可返回 Promise = 自然播放完成）；RM / 终态：走 `freeze` | 在 `deck:ready` 里 `registerMotion(sceneEl, ctl, {scene:id})`，逐场景注册 |
| 运行 / 暂停 / 恢复 | 离页、标签页隐藏 → `pause()`；回到前台 → `play()`（用户手动暂停与 RM 除外） | 离页必须停 rAF；WebGL/Canvas/SVG/DOM/GSAP 都只暴露 `pause/play/replay/freeze` 四个函数 |
| 重播 | `replay()`；上一代冻结任务被 abort | 重新从 t=0 开始，不能依赖旧状态 |
| 冻结 | `freeze(slide, ctx)`：同步或 async，**绘制 `ctx.t` 帧并返回所绘的 t**；`ctx.signal` 被 abort 后必须放弃绘制 | 终态 = `motion.to` 描述的完整可读状态；`freeze.t` ≥ `duration_s` |
| 销毁 / 失败回退 | 注册函数返回注销句柄；`freeze` 抛错 → BLOCK；WebGL 不可用 → 回退 `poster` | `motion.fallback` 写明降级；poster 必须真实存在 |
- **三个状态不得混用**：ack（已收到完成确认）≠ settled（终态已稳定）≠ render（结果可被验证）。固定延迟不是完成证据。
- **WebGL**：要让导出证明渲染结果，创建上下文时设 `preserveDrawingBuffer:true`（或在 `freeze` 内同步绘制并由 `DKExport.settle` 回报）；否则报告 `W-RENDER-UNVERIFIED`，这是如实披露，不是错误。
- **Reduced Motion**：语义等价的静态终态——`freeze` 画出 `motion.to`，信息动画（数字、图表揭示）的最终数值与文字必须在终态里完整存在；只停止动画而丢失信息 = 不合格。机器核对：RM 终态与 Export 截图逐像素比较（`TERMINAL-CONSISTENT`）。
- **叙事服从**：3D 的相机/视点（`camera`）、光（`lighting`）、材质（`material`）、深度层（`layers`）、运动路径（`motion.path`）与触发（`motion.trigger`）要能回答“它让哪条信息更清楚”；回答不了就改成静态。

## v42 摄影级镜头 · PBR 光影 · 3D 动态叙事（字段 = `data-scene`，实现 = `web/scene.js`）
**镜头（Camera Art Direction）**：先定景别再定运动。`shot`：wide 建立空间与尺度｜medium 交代关系｜close 看材质与工艺｜detail 证据细节。焦距感用 `focal_mm`（等效全画幅，35 mm ≈ 人眼叙事，85 mm 压缩透视、适合产品，≤24 mm 夸张纵深、慎用）；`fov` 与其必须一致。运动：`dolly` 推进/拉远（揭示主体或尺度）｜`pan` 平移（让次要信息进入）｜`orbit` 沿 target 方位角走弧（展示体量与遮挡关系，常规 ≤15°）｜`rack` 切换焦点。每个关键帧回答“它让哪条信息更清楚”；答不出 = 静态。跨页镜头语言：景别应有变化（全稿同一景别 `W-DECK-CAMERA`），推进/拉远方向在相邻页保持连续。
**空间**：前景（遮挡与尺度参照）→ 主体层 → 中景 → 背景/环境层；主体偏离画面中心，留 ≥35% 负空间给 2D 文字区；消失点与视觉重心写进 `composition`。避免机械对称、随机漂浮物、通用科技网格。
**材质（PBR）**：金属度接近 0 或 1（中间值只用于过渡，`W-SCENE-MATERIAL`）；金属必须有可反射的环境（`lighting.env`），否则发黑；`roughness<0.05` 且非玻璃 = 塑料感；`transmission` 只在确有玻璃的主题里用，一个场景至多一个；`emissive` 必须有物理依据并写 `reason`。材质语言整稿统一（同一类对象同一材质）。
**光**：一个主光（`key`，方向 `dir` = 光线行进方向、`color_temp_k`），补光 ≤ 主光 40%，轮廓光只用于分离主体与背景；环境光用 `env: gradient` 给反射对象；接触阴影（`contact_shadow`）让物体落地。整稿主光方位角相差 > 75° 或色温相差 > 2500 K 需有叙事理由（`W-DECK-LIGHT`）。禁止无依据发光、阴影堆叠、玻璃拟态滥用。
**动态叙事**：Transform｜Morph｜Reveal｜Assembly｜Disassembly｜Rotation｜Camera Path。装配/拆解表达“组成与因果”，揭示表达“层级”，旋转只在必须看到背面时。节拍 `beats`：enter → develop → climax → terminal；`terminal.t = freeze.t`。作者的 `update(t, state)` 必须是 t 的纯函数（无随机、无累积），这样自然终点 = Reduced Motion = Export 由构造成立。打断 = `jump-to-end`；Reduced Motion = 渲染 `freeze.t` 帧，信息（数字、标注）在终态完整存在。
**不做**：无意义环绕｜持续漂浮｜为了“有 3D”而 3D｜在 3D 里排中文正文｜用粒子/辉光掩盖空间结构缺失。
