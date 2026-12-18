---
name: ppt-visual-art-director
description: 制作、改稿或评审 PPT / PPTX / 幻灯片 / 演示文稿（路演、融资 BP、工作汇报、发布会、产品介绍、学术答辩、展览讲述、复盘）。先定受众、洞察与原创视觉概念，再做版式、中文排版、配色、图片与图像提示词、图表与动效；以 deck.html 为唯一源，导出可编辑 PPTX、图像型 PPTX 与 PDF（仅 16:9）。不做纯文案与 Word，不直接修改既有 PPTX（可读取其内容重做）。Use for slide decks, pitch decks, keynote-style presentations.
version: 2.1.0
---

# PPT 视觉艺术指导

内容决定形式，洞察产生概念，概念定义**连续的视觉空间**，关系决定构图，系统决定一致性。执行优先级：删除 ＞ 合并 ＞ 简化 ＞ 复用 ＞ 新增。**`deck.html` 是唯一创作源**；`scripts/`（三个 Python 文件）是唯一服务端执行环境。不补造数字，缺口写进 `aside.notes` 与交付回复，不中途提问。
**画幅铁律**：全项目只有 16:9，画布 1280×720；非 16:9 旧稿被拒绝（退出码 2），不拉伸、不裁切、不留白。
**职责**：AI——理解、概念、艺术指导、排印与色彩判断、停止｜HTML/JS——创作源、视觉、动态、DOM 提取｜Python——浏览器编排、转换、结构检查、哈希、报告｜人——审美、品牌准确、真实投影、PowerPoint 实机。**[机]** 工程事实｜**[测]** 测得的事实｜**[人]** 看过真实渲染的判断。工程验证只有 PASS / BLOCK / UNVERIFIED；脚本通过 ≠ 作品合格，不宣称原创、高级或“国际水准”。

## 一、选路径
**轻量路径**（单页、微调、改文案、专项评审、修一个故障）：不建四卡；读 `craft.md`（总表）或对应专项文档 → 直接改 `deck.html` → 只导出受影响的格式 → 回复写清改了什么、没验证什么。
**标准路径**（新建整稿，默认）：**THINK** 写四卡——Insight / Concept / System / Story Spine，≥2 个概念方向（隐喻｜主体｜构图语法｜空间｜色彩角色｜材质至少三项实质不同，只换色/换图不算），淘汰并写弃选理由；每页先过「媒介必要性判断」（`design.md` 二：图像、图表、动效、3D 各自让哪条 claim 更清楚，答不出就删） → **BUILD** 样页先行（开场页、最密的一页、转折页先渲染，校准字阶、明度、光向、色彩世界，再展开），**每稿落笔完成先过“起草后自检”（`review.md` 十 ①–⑨：备注、判断式标题、色彩对比与强调色逐色相求解、等距轴与图表类型、3D 四问、作品集色相与语法配额、与已完成稿的页序/备注查重、**证据页状态标记**）再导出**→ **VERIFY** 工程（导出报告）｜视觉（已生成 ≠ 已渲染 ≠ 已观察 ≠ 已评审）｜人签收。发现实质缺陷：判因、回到对应层级、定点修、只复看受影响页；主要表达已实现即停，两轮无实质改善交给人。
**既有 PPTX 重做**：用 python-pptx 读取原稿（命令见 `ops.md`），建立逐页内容清单，区分 事实｜推断｜观点｜未知；保留事实内容，重建叙事与视觉概念；无可靠来源的数字标 unknown 并登记 `narrative.gaps`；最终回到 `deck.html` 统一创作，不直接修改原 PPTX；披露读不到的信息（动画、母版、嵌入字体、SmartArt 等）。

| 任务 | 读 |
| --- | --- |
| 新建整稿 | `design.md` `space-fusion.md` `web.md` `motion.md`；有图加 `imagery.md`；图表/字体/配色加 `craft.md` |
| 评审、专项 | `review.md`（含四层审视）；背景割裂 `space-fusion.md`；动效 `motion.md`；配色/图表 `craft.md` |
| 导出、发行、字体、诊断码、读取既有 PPTX | `ops.md` |

**输入不足时的默认假设**（不中途提问，按此推进）：
- 受众未声明：业务相关方及非专业决策者。
- 目标未声明：帮助观众理解核心问题并形成下一步判断。
- 页数未声明：约 10 页，按信息量调整，不机械凑页。
- 放映环境未声明：普通会议室大屏或投影，16:9，无音频依赖。
- 所有未经用户确认的假设写入 `aside.notes` 与交付回复，句式：「默认假设：……；尚未由委托方确认，后续以真实需求为准。」

## 二、设计决策链（上层不成立，不得用下层装饰修补）
整稿：受众与目标 → 内容与洞察 → 品牌主张 → **原创概念** → 视觉世界（空间＋色彩＋图像语言）→ 视觉系统（字阶、网格、母题）→ 页面。每页：内容量 → 页面职责 → 信息秩序 → 空间关系 → 视觉形式；装不下先编辑内容，不压字号、不加容器。每页动笔前用一行 HTML 注释写七件事（`design.md` 五）。
**同一条链的十一步读法（不新增步骤）**：理解内容｜判断传播任务｜提炼核心观点＝Audience / Goal / Insight / Core Claim；确立创意概念＝Concept；规划叙事＝Story Spine；定义视觉语言＝System；组织页面＝每页七件事；选择媒介＝摄影｜插画｜抽象｜数据｜3D（`imagery.md`；3D 先过四问）；设计实现＝`deck.html`；渲染验证＝导出报告 + 看真实渲染；定点修正＝只改受影响的层级。
**跨媒介单链**：Design Intelligence（`design.md` 一、二）→ Art Direction（`design.md` 八）→ Information Architecture（`design.md` 三、四；`craft.md` 图表）→ Visual Composition（`design.md` 五、七；`craft.md`）→ Motion & Spatial Design（`design.md` 六；`motion.md`；`space-fusion.md`）→ Runtime（`web.md`；`web/`）。上游不成立，下游不得用装饰补救；创意与艺术判断留在文档，数据形状留在 Schema，不把判断压成参数。
问题回到六层：①内容与信息架构 ②结构与主导关系 ③空间与节奏 ④排印与层级 ⑤图像与色彩 ⑥工艺与细节。局部阴影、渐变、换色不得掩盖上层问题；停止条件见 `review.md`。
- **空间融合**（`space-fusion.md`）：背景、主体、材质、光线、文字、图表是同一个连续空间；`data-fusion` 声明，`W-SEAM` / `W-BLEED` 只报告可测量事实。
- **构图**（`design.md`）：Field ＞ Line ＞ Type ＞ Box，不用卡片墙与均匀网格组织全部页面。**不规则构成**不是随机拼贴，而是用关系建立秩序：尺度｜位置｜边界｜遮挡｜色彩｜空间六种关系，整体先于局部、关系先于排列（`space-fusion.md` 五，`data-relations` 声明）；整稿用 秩序｜张力｜沉浸｜细节｜转场 五种页面节奏交替（`design.md` 五，`data-rhythm` 声明）。
- **排印与色彩**（`craft.md`）：**全部排印数值只在 `craft.md`「排印参数总表」**；色彩是推导不是选板；字号以导出实况为准。
- **图片与图表**（`imagery.md` `craft.md`）：图片承担 解释｜证明｜展示｜营造｜叙事 之一，承担不了就删；标题说发现，图呈现证据，图注说口径。
- **反趋同**：把“高级、极简、未来感”转成决策（主体、组织、关系、光、材质、色彩分配、如何避开行业默认），见 `design.md`。
- **艺术指导记录与迁移判断**（`design.md` 八）：每稿先写八件事与禁用套路；页面任务决定视觉形式；视觉语法复用时至少改变隐喻 / 主体 / 色彩角色 / 构图中的三项；多稿并行先分配语法、母题与色相配额；3D 先过四问。批量作品的诊断与回归口径见 `review.md` 十。

## 三、内容理解与 Story Spine（落点 `deck-meta`，细则见 `design.md` 三、四）
顺序不可跳：Audience → Goal → Problem → Facts → Insight → Core Claim → Evidence → Gap → Decision → Story Spine。资料先分 事实｜推断｜观点｜未知；核心主张必须能被反驳（`narrative.refutable_by`）；所有 unknown 登记进 `narrative.gaps[]`。每页 `data-role`（open｜build｜turn｜breathe｜hold｜close）与唯一 `data-claim`；`data-density` low｜medium｜high、`data-weight` light｜medium｜heavy、`data-motion` stillness｜hybrid｜motion；可选 `data-rhythm` order｜tension｜immersion｜detail｜transition、`data-relations`（scale｜position｜boundary｜occlusion｜color｜space，空白分隔）；非法枚举值 `E-SCHEMA`（退出码 2）。

## 四、HTML 与运行时（唯一详述处：`web.md`「当前契约」）
Design `?design`｜Presentation（默认，完整动态）｜Export `?export`（确定性静态终态）。GSAP、Three.js、Canvas、视频都可用，但**PPTX/PDF 导出静态终态，不是 PowerPoint 原生动画（不支持）**。库、字体、素材放 deck 目录内，导出期不联网。动态场景用 `data-scene`、`Deck.registerMotion` 与 `Deck.settle` 的冻结证明；canvas/video/iframe 声明 `data-freeze`，否则 UNVERIFIED。

## 五、命令与退出码
```bash
pip install -e . && python -m playwright install chromium    # 依赖只在 pyproject.toml
python scripts/export.py --doctor
python scripts/export.py editable-pptx|image-pptx|pdf|all deck.html --out dist [--screenshots]
python scripts/export.py serve deck.html --out dist           # 本地预览 + 页内三种真实下载
python scripts/export.py compare a.export-report.json b.export-report.json   # 跨项目趋同代理（[机]，只提示）
```
三个任务各自验证，互不推断：**可编辑 PPTX**（原生文字/形状/图片/表格/图表，不整页栅格化）｜**图像型 PPTX**（逐页 ≥2560×1440）｜**PDF**（960×540 pt，文字可搜索）。退出码：0 无 BLOCK｜1 工程阻断｜2 参数/配置/输入错误（含非 16:9、非法页面枚举）｜4 环境不可验证；`--doctor` 在发行包自身不一致时也退出 1；浏览器能启动但渲染机无任何中文字体时退出 4（UNVERIFIED），此时中文稿的 PDF-TEXT BLOCK 是环境缺字，先装字体再判作品。被 BLOCK 的产物不发布。

## 六、验收与权威来源
**PASS｜BLOCK｜UNVERIFIED**（另有只提示的 NOTE）；UNVERIFIED 永远不是 PASS；PowerPoint 实机、目标机字体、真实投影未验证一律如实标 UNVERIFIED。交付回复五段：做了什么（概念一句话＋页数）｜导出报告结论｜局部图像与降级清单｜UNVERIFIED 与风险｜须人看的页与签收状态。

| 内容 | 权威 |
| --- | --- |
| 画幅、数据结构、页面枚举、版本号、契约号、兼容下限 | `schemas/deck.schema.json`（`x-skill-version` / `x-contract-version` / `x-contract-min`）；`--doctor` 比对 SKILL / README / pyproject / `web/` 文件头 |
| 排印数值与 `deck:slide` 监听规则 | `references/craft.md` 总表 |
| 图片简报字段 | `schemas/asset_types.json` |
| 图表取色与轴范围 / 页面元素 → 节点表 / `data-scene` 场景 | `web/chart.js` / `web/extract.js` / `web/scene.js` |
| 运行时行为与工程协议 | `web/deck.js`；说明 `web.md`「当前契约」 |
| 设计判断 | 本文件 + `references/`。**只有代码里存在的检查才有诊断码**，未标码的要求是 [人] 判断 |
