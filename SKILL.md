---
name: ppt-visual-art-director
description: 做/评审演示（汇报、路演、发布、融资、品牌、产品、学术、展览）：先定受众、洞察、叙事与原创视觉概念，再做艺术指导（空间关系、构图、色彩推导、光影、材质、图片叙事、数据图表、动态），以 HTML 为唯一创作源，导出可编辑 PPTX、图像型 PPTX 与 PDF。唯一画幅 16:9（1280×720）。不做纯文案、Word，也不改既有 PPTX（可读其内容当素材重做）。
version: 42.0.0
---

# PPT 视觉艺术指导

内容决定形式，洞察产生概念，概念定义**连续的视觉空间**，关系决定构图，系统决定一致性，细节服务整体。执行优先级：删除 ＞ 合并 ＞ 简化 ＞ 复用 ＞ 新增。
**HTML（`deck.html`）是唯一创作源**；`scripts/`（三个 Python 文件）是唯一服务端执行环境。信息不全按最小假设推进，不补造数字，缺口写进 `aside.notes` 与交付回复，不中途提问。

**画幅铁律：全项目只有 16:9，画布 1280×720。** 设计、HTML、PPTX、PDF 同一契约；没有 4:3、1:1、21:9 或自定义比例；非 16:9 的旧稿被明确拒绝（退出码 2），要求重新设计，不拉伸、不裁切、不留白。窗口尺寸只缩放舞台，不改画布。

**谁负责什么**（四类职责不互相替代）：**AI**——内容理解、概念、艺术指导、空间与色彩与排版判断、修正与停止｜**HTML/JS**——创作源、视觉实现、动态、DOM 提取｜**Python**——浏览器编排、转换与生成、结构检查、哈希、报告｜**人**——审美、品牌准确性、真实投影效果、PowerPoint 实机兼容。
标注：**[机]** 工程事实｜**[测]** 测得的事实（不是评价）｜**[人]** 看过真实渲染的人的判断。**设计判断**只有 [人]；**工程验证**才有 PASS / BLOCK / UNVERIFIED。技术检查只报告可测量的事实，不宣称原创、高级或“国际水准”。脚本通过 ≠ 作品合格。

## 一、设计决策链（上层不成立，不得用下层装饰修补）
**整稿**：受众与目标 → 内容与洞察 → 品牌主张 → **原创概念** → 视觉世界（空间概念＋色彩世界＋图像语言）→ 视觉系统（字阶、网格、母题）→ 页面。
**每页**：内容量 → 页面职责 → 信息秩序 → 空间关系 → 视觉形式。装不下先编辑内容，不压字号、不加容器。每页动笔前在页内用一行 HTML 注释写清七件事（不进任何机器流程，只为让判断可见）：**视觉主体｜信息重心｜读路｜主导对比｜空间职责（留白与重量）｜与前后页的关系｜动静**。写不出的页，是还没想清楚的页。

| 整稿层 | 输入 → 输出 | 不得这样补救 |
| --- | --- | --- |
| 内容 → 洞察 | 事实 → believed / evidence（事实｜推断｜观点）/ gap | 洞察不足不用特效掩盖 |
| 洞察 → 原创概念 | ≥2 个差异落在隐喻/主体/构图/空间/色彩/光影/材质上的方向，淘汰并写弃选理由 | 只换色/字体/背景图不算不同方向；风格词（奢华、编辑、瑞士、博物馆）不是概念 |
| 概念 → 视觉世界 | 一个连续空间：主体与背景关系、光、材质、色彩世界、字体角色 | 关系错不用卡片/阴影/圆角补救 |
| 世界 → 系统与构成 | 字阶、网格、母题、色彩预算；尺度对比、非对称、负空间、裁切、遮挡、出血 | 信息过载不压字号，删/拆页 |
| 叙事 → 动态 | 逐页 role/weight → stillness｜hybrid｜motion；静态与动态共享同一概念 | 时间叙事不成立不加转场 |
| 工程 → 真实渲染 → 验收 | `deck.html` → 导出 → 看真实渲染 → [人] 签收 | 脚本通过 ≠ 作品合格 |

**发现问题，回到对应层级解决**（六层顺序）：①内容与信息架构 → ②结构与主导关系 → ③空间与节奏 → ④排印与层级 → ⑤图像与色彩 → ⑥工艺与细节。局部阴影、渐变、装饰、换色不得掩盖上层结构问题；排版故障先诊断文案长度 → 容器尺寸 → 信息层级 → 排版关系 → 字体。

**Background Space Fusion（核心判断，见 `space-fusion.md`）**：背景、主体、材质、光线、文字、图表是同一个连续空间；处置顺序 **更换素材 → 调整素材 → 重构空间 → 局部融合 → 删除素材**；禁止用渐变、蒙版、模糊、透明度掩盖结构性割裂。
**空间优先（见 `space-fusion.md` 三″）**：内容意义 → 摄影情绪 → 场景环境 → 主光方向 → 整体色彩 → 明度层级 → 空间构图 → 信息融合；先建空间，再决定背景板、摄影、图表的形式。文字落在照片自带的安静区；页面底色取自照片边缘采样；图表放进照片的暗部而不是卡片。页面用 `data-fusion` 声明图像组合；`W-SEAM` / `W-BLEED` 只报告可测量的明度台阶与近出血，不评判美丑。
**原创概念与排印**：概念写入 `deck-meta.visual_concept`（`idea` `metaphor` `default_avoided` ≥2 条 `rejected` `rationale`）；标题写观点、摄影给情绪、正文给证据；中文衬线标题 40–56 px，层级靠角色反差；PPTX 字体映射写入 `deck-meta.typography` 并披露为有损映射。
**构图是判断，不是版式**（见 `design.md` 四）：内容量 → 页面职责 → 信息秩序 → 主导关系 → 空间构成 → 视觉形式；**Field ＞ Line ＞ Type ＞ Box**，不用卡片墙与均匀网格组织全部页面。
**排版是整体关系**（见 `craft.md` 二）：六种字体角色；字族、字重、字距、行距、行长、断行一起设计；中文标题主动断行，数字与单位不拆；不靠放大制造冲击、不靠缩字解决过载。**字号以导出实况为准**：PPTX 原生图表文字 ≥ 14 pt，信息性文字实测 < 14 pt 报 `W-TYPE-SIZE`，对比度取真实截图像素（`W-CONTRAST`），孤字报 `W-ORPHAN`（见 `craft.md` 二′）。
**色彩是推导，不是选板**（见 `craft.md` 三）：事实基础 → 使用环境 → 原创概念 → 色彩世界 → 颜色职责 → 色彩预算 → 页面应用 → 媒介校准。世界／结构／事件三层是判断工具；巧克力、科技融资、自然保护区不得共用一套颜色。
**图片是叙事，不是配图**（见 `imagery.md`）：先定整组图片的叙事关系，再选单张；每张承担 解释｜证明｜展示｜营造｜叙事 之一，承担不了就删。
**图表是信息设计**（见 `craft.md`）：标题说发现，图呈现证据，图注说口径，正文说意义；数据色身份全稿一致。
**反趋同**：把「高级、极简、未来感、电影感」转成决策——主体是什么｜怎样组织｜主体与背景关系｜重心｜光从哪来｜材质｜色彩分配｜怎样避开行业默认视觉。动笔前的**七问**与两个候选方向见 `design.md`二（Originality Intelligence）。

## 一′、内容理解与 Story Spine（先于一切视觉；数据落点 `deck-meta.narrative`；方法细则见 `design.md`「内容理解链」）
**内容理解链（v38，顺序不可跳）**：**Audience → Goal → Problem → Facts → Insight → Core Claim → Evidence → Gap → Decision → Story Spine**，之后才是页面职责与视觉表达。先把资料分成 事实｜推断｜观点｜未知，再分 重要｜支持｜背景｜无效（无效的不进 deck）；洞察 = 原有认知与证据之间的差距；**核心主张必须能被反驳**（`narrative.refutable_by` 写出什么证据会推翻它）；核心问题写进 `narrative.problem`。每份演示动笔前必须写清七项并落进 `deck-meta`：**Audience**（`audience`）｜**Goal**（`goal`）｜**Core Claim**（`core_claim`）｜**Insight**（`narrative.insight`）｜**Evidence**（`narrative.evidence[]`，每条标 `tier`：`key｜support｜background`，并标 `kind`：`fact` 事实｜`inference` 推断｜`opinion` 观点｜`unknown` 未知，事实必须有 `source`，并指向 `slide`）｜**Gap**（`narrative.gaps[]`，所有 `unknown` 必须在此登记；可写一句话，或 v36 结构化 `{topic, assumption, impact}`——采用了什么最小假设、影响哪些结论必须披露）｜**Decision**（`narrative.decision`）。**不得编造数字、案例、来源与结论**；推断不能写成事实，未知不能用修辞填平。
**Story Spine（页面角色 `data-role`）**：`open` 建立视觉世界、问题与核心悬念｜`build` 逐步积累事实、证据与逻辑｜`turn` 改变认知、视角或结论｜`breathe` 给观众消化信息的空间｜`hold` 保留关键结论、给予理解时间｜`close` 回扣核心主张并形成行动落点。**不强制顺序**：由目标决定结构（问题→方案、论证、时序、决策、案例…），禁止把全稿变成内容罗列。
**页面级信息组织（每页 `data-claim` = 本页唯一核心信息；另写 `data-density` low|medium|high、`data-weight` **light|medium|heavy（唯一枚举，不再有 1–5）**、`data-motion` stillness|hybrid|motion）**：先答六问——本页唯一核心信息｜对整份叙事的贡献｜需要证明或解释什么｜观众先看到什么、再理解什么｜与前后页的关系｜静态还是动态揭示。**标题表达结论，主体呈现证据，注释解释口径，正文传递意义。** 复杂内容先编辑、合并、拆分，不靠压字号或加卡片。
**整稿节奏**：把信息密度、视觉重量、空间尺度、静动、章节过渡、高潮与停顿、首尾回扣当作六条曲线来排，而不是逐页各自好看。连续 4 页角色/密度/重量都相同 = `W-RHYTHM`；全稿没有 turn/hold/breathe、首页不是 open、末页不是 close、页面缺 `data-claim` = `W-STORY`；两页 `data-claim` 相同 = 信息重复，缺 `narrative.problem` / `refutable_by` 同为 `W-STORY`（均为 NOTE：只报告可测量事实，叙事好坏仍是 [人] 判断；证据 `slide` 超出页数 = `E-STORY-REF` BLOCK）。

## 二、整体性检查与停止
五种检查用于**发现问题，不打分**：①去文字（纯视觉构成仍成立？）②缩略图（全稿身份与节奏连续？）③灰度（明度、焦点、层级清楚？）④观看距离（按投影尺寸读中文）⑤内容依据（章节、颜色、强调都有事实依据？）。
**停止**：主要表达已实现、关键故障已解决、整体成立即停；后续调整只改颜色、阴影、字体或装饰而没改善信息关系与空间秩序，不再迭代；两轮无实质改善交给人。

## 三、按需阅读（`references/`）
| 任务 | 读 |
| --- | --- |
| 新建演示（默认） | `design.md` `space-fusion.md` `web.md` `motion.md`；有图加 `imagery.md`；图表/字体/配色加 `craft.md` |
| 评审、专项 | `review.md`；背景割裂加 `space-fusion.md`；动效加 `motion.md`；配色/图表加 `craft.md` |
| 导出 / 发行 / 字体 / 诊断码 | `ops.md` |

单页、微调、专项评审直接做，不建四卡（Insight / Concept / System / Story Spine）。

## 四、运行协议：THINK → BUILD → VERIFY
THINK 想清四卡与空间概念并淘汰候选 → BUILD **样页先行**（开场页、最密的一页、转折页先渲染，校准字阶、明度、光向、色彩世界，再展开）→ VERIFY 工程（导出报告）｜视觉（已生成 ≠ 已渲染 ≠ 已观察 ≠ 已评审）｜人。发现实质缺陷 → 判因（回到六层之一）→ 定点修 → 只复看受影响页。

## 五、HTML 与三种模式（详见 `web.md`；演示运行时契约见 `web.md` 一′）
Design Mode `?design`｜Presentation Mode（完整动态演示）｜Export Mode `?export`（确定性静态终态）。GSAP、Three.js/WebGL、Canvas、视频、高级 CSS 都可用，导出不约束创作；**PPTX/PDF 导出的是静态终态，不等于 HTML 原生动画；原生 PowerPoint 动画导出 = 不支持（没有实现，也没有声明）**。每个动作的 Purpose / Trigger / Timing / Interruption / Reduced Motion / Fallback 见 `motion.md` 十。库、**字体**与素材放 deck 目录内，导出期不联网。Presentation Mode 是完整演示：滚轮/触控板/键盘/触屏/总览/演讲者/全屏/URL 历史/动效控制共用一个导航入口。canvas/video/iframe 声明 `data-freeze`，否则导出报告 UNVERIFIED。三维场景把空间、材质、光线、镜头、运动与冻结写成 `data-scene`（契约见 `web.md` 三′、`motion.md` 九），工具栏 ⇩ / 键 `D` 打开下载面板（需 `serve`）。**场景生命周期（v36）**：Canvas/WebGL/GSAP 场景用 `Deck.registerMotion(slide,{pause,play,replay[,freeze]})` 注册后，由运行时统一接管——离页即停、标签页隐藏即停、回翻与 reduced-motion 进入 `freeze` 终态；Design Mode 同样提供 `Deck` 并派发 `deck:ready`。无限循环动画默认不允许：场景应在终态停止渲染。

**v40 逐场景冻结契约（动态终态的唯一路径；v41 在其上增加三态与 `Deck.settle` 单入口，冲突处以 `references/web.md` 的「v41」小节为准）**：每个 `data-scene` 有唯一 `id`，冻结状态**按 id 独立记录**，一个场景的回报不证明另一个场景。`freeze.t` 优先级：`data-scene.freeze.t` ＞ 场景元素 `data-freeze-t`；两者同时声明且不一致 = `E-FREEZE-DECL` BLOCK；页级 `data-freeze-t` 只对本页 ≤1 个场景回退。`Deck.registerMotion(sceneElement,{pause,play,replay,freeze})`（多场景页必须逐个场景注册；页级注册在多场景页只得 `ambiguous-controller`）；`freeze(slide,{t,sceneId})` 必须**绘制 freeze.t 帧并回报所绘的 t**（number 或 `{t}`，可为 Promise）。每个场景分别核验：目标 t、回报 t、Promise 状态（resolved｜rejected｜timeout）、渲染稳定性；诊断分开：回报不一致 `E-FREEZE-CONFLICT`、冻结失败 `E-FREEZE-FAILED`、超时 `E-FREEZE-TIMEOUT`（均 BLOCK）；无控制器/只有 pause/无回报/freeze.t 未声明/冻结后仍在变化 → UNVERIFIED。**任一场景无法证明终态，整页不得宣称冻结验证通过**（`FREEZE-PAGE`）。自然播放、Reduced Motion、回翻、Design、Export 都走同一个 `freezeScene`。导出前仍用真实浏览器核对“自然播放终态 ≡ Reduced Motion 终态 ≡ Export 截图”。运行入口 `Deck.settleSlide(i)` 返回 `scenes[]` 逐场景证据。

## 六、命令（唯一入口）
```bash
pip install -e . && python -m playwright install chromium     # 依赖只在 pyproject.toml
python scripts/export.py --doctor
python scripts/export.py editable-pptx|image-pptx|pdf|all deck.html --out dist [--screenshots]   # --screenshots：保存逐页定格截图供人工评审
python scripts/export.py serve deck.html --out dist [--host 127.0.0.1 --port 8765]            # 本地预览 + 页面内三种真实下载（复用 run()，只绑回环地址）
```
三个任务各自独立验证，互不推断：**可编辑 PPTX**（原生文字/形状/图片/表格/图表；无法原生的以披露的局部图像进入，不整页栅格化；不为提高原生数量破坏视觉）｜**图像型 PPTX**（逐页 ≥2560×1440 全幅图）｜**PDF**（Chromium 打印渲染，文字可搜索，960×540 pt）。退出码：0 无 BLOCK｜1 工程阻断｜2 参数/配置/输入错误（含非 16:9）｜4 环境不可验证。被 BLOCK 的产物不发布，并清除上次遗留的同名旧产物。

## 七、验收
检查项 **PASS｜BLOCK｜UNVERIFIED**（另有只提示的 NOTE）。UNVERIFIED 永远不是 PASS；**Microsoft PowerPoint 实机未验证 = UNVERIFIED**；无法静态化的动态内容、字体在目标机器上的可用性、真实投影效果均如实标 UNVERIFIED。交付回复五段：做了什么（概念一句话 + 页数）｜导出报告结论｜局部图像与降级清单（`disclosures`）｜UNVERIFIED 与风险｜须人看的页与签收状态。

## 八、唯一权威来源
| 内容 | 唯一权威 |
| --- | --- |
| 画幅与数据结构（deck-meta、narrative、提取表、scene、资产、导出报告） | `schemas/deck.schema.json`；常量 `pptx_engine.CANVAS_W/H` |
| 图片简报字段 | `schemas/asset_types.json` |
| 图表取色与轴范围 | `web/chart.js`（解析结果写入 DOM，PPTX 消费，不复算） |
| 页面元素 → 节点表 | `web/extract.js` |
| 版本号 | 唯一权威 `schemas/deck.schema.json` 的 `x-skill-version`；SKILL.md / README / pyproject 必须相等（`export.py --doctor` 比对）；契约号还要与 `web/deck.js` 的 `CONTRACT` 相等 |
| 运行时行为（滚轮所有权、键盘、点击、历史、总览、动效控制、场景生命周期、下载面板） | `web/deck.js`；说明在 `web.md` 一′ |
| 3D 场景实现（镜头轨迹、PBR 材质、光、环境、DPR、预算、poster 降级、释放） | `web/scene.js`（消费 `data-scene`，不另建参数契约） |
| 契约号与兼容下限 | `pptx_engine.CONTRACT_VERSION`（= Schema `x-contract-version` = `asset_types.json.contract_version`）/ `CONTRACT_MIN`；发行前按 `ops.md`「发行前核对清单」人工核对 |
| 设计判断 | 本文件 + `references/`。**只有代码里存在的检查才有诊断码**；文档里未标码的要求都是 [人] 判断 |

## v41 要点（以代码与 Schema 为准）
- **冻结只有一个入口**：`Deck.settle(i)`；每页恰好冻结 1 次，PDF 与其他格式共享同一份终态快照。完成语义用事实（freeze Promise、帧级探测、`Deck.whenIdle`），不用固定延迟。
- **状态三态**：ack（已收到完成确认）≠ settled（终态稳定）≠ render（结果可被验证）。WebGL 缓冲不可读、Canvas 空白、PowerPoint 实机未验证一律 UNVERIFIED；无意义的检查才是 NOT_APPLICABLE。机器负责事实，构图、节奏、色彩关系与图像质量由 AI 判断、人签收。
- **表格与可编辑 PPTX**：逐单元格取样背景、逐表/逐格/逐 run 回读 OOXML；错误定位到 页·表·格·run·字段。
- **设计补强**：字体角色与中英文混排见 `craft.md`；图像职责与 HTML↔PPTX 差异见 `imagery.md`；色彩职责与图表见 `design.md`；动画/3D 生命周期见 `motion.md`。

## v42 要点：3D 是空间叙事（以代码与 Schema 为准）
**设计优先级**：内容意义 → 空间概念 → 几何结构 → 构图与透视 → 材质 → 光影 → 镜头 → 运动 → 信息融合。上层答不出，不得用下层补救（不加粒子、不加旋转、不加发光）。3D 不是装饰：它必须改变信息理解，否则改静态。
- **空间构成**写进 `data-scene.composition`（`archetype`：monument｜architectural｜section｜ring｜suspended｜layered｜depth-perspective；`vanishing_point`、`focal_point`、`text_zone`、`subject_height_ratio`、`negative_space`）与 `layers`。文字、数据、图表留在 2D 层，3D 主体与 `text_zone` 不抢同一块空间（`W-SCENE-TEXT`）。
- **镜头**：`camera.shot`（wide｜medium｜close｜detail）、`focal_mm` ↔ `fov`（同一镜头只有一个解释，矛盾 `E-SCENE-CAMERA` BLOCK）、`path` 关键帧（t 递增、不超 `duration_s`、绕 target 累计方位角 ≤ `range_deg`，否则 BLOCK）。镜头运动只服务信息揭示；常规 ≤15°，硬上限 45°。
- **材质 / 光**：`material[]` 用 PBR（`base_color` `metallic` `roughness` `opacity` `transmission` `clearcoat` `env_reflection`）；`emissive` 必须写 `reason`（无依据不发光）；`lighting` 有 `key/fill/rim/ambient/env/contact_shadow/exposure` 与 `color_temp_k`；整稿主光方向与色温跨场景核对（`W-DECK-LIGHT`），玻璃拟态整稿内是例外（`W-SCENE-GLASS`）。
- **叙事**：`motion.beats`（enter｜develop｜climax｜terminal），`terminal.t = freeze.t`（否则 `E-SCENE-BEATS` BLOCK）。静态终态与动态终态共享同一帧。
- **工程**：`web/scene.js` 是 `data-scene` → Three.js 的唯一运行时：镜头 / 光 / 材质 / 环境 / DPR / 预算都读自同一份 JSON，`draw(t)` 是 t 的纯函数；懒创建、`release`（最多 6 个活动上下文）、`dispose`、WebGL 不可用 / 上下文丢失 → 真实 poster（冻结状态 `poster-fallback`，UNVERIFIED，不冒充实时渲染）。`budget`（`max_triangles` 运行时实测；`max_asset_mb` `max_texture_px` Python 按真实文件实测；`dpr_max` ≤ 2）与 `assets[]`（缺文件 `E-SCENE-ASSET` BLOCK）。
- **运行时修复（v41 审查所得，均有回归用例）**：①冻结超时 / 取消后仍调用后续 `DKExport.settle` → 现在停止；②`rAF` 不触发（后台页 / 双页）时 `settle`/`whenIdle` 永久挂起 → 帧等待有兜底，且后台页画布探测返回 `tab-hidden` UNVERIFIED；③标签页隐藏再恢复会把已冻结终态的场景重新 `play()` → 现在保持终态，被打断的冻结重发一次；④`registerMotion` 的注销句柄按 key 删除，会误删之后替换进来的新控制器 → 按控制器身份注销，并调用可选 `dispose`；重复注册先释放旧控制器；⑤新增 `Deck.disposeScenes(i)` 与 `pagehide` 释放；⑥导出终态一致性检查同时开两页时后台页不产生帧 → `bring_to_front`。
- **验收**：机器给 PASS / BLOCK / UNVERIFIED（工程事实）；空间是否有主体与纵深、构图秩序、材质可信度、光影统一、镜头叙事意义、运动必要性、3D 是否改善信息表达、静态终态是否仍成立——**只有 [人] 签收**（评审清单见 `review.md`「三维空间评审」）。PPTX/PDF 不含原生 3D 与动画；3D 区域是披露的局部栅格。
