---
name: ppt-visual-art-director
description: 做/评审演示（汇报、路演、发布、融资、品牌、产品、学术、展览）：先定受众、洞察、叙事与原创视觉概念，再做艺术指导（构图、三层色彩、光影、材质、图片资产、动态），以 HTML 为唯一源，导出 Web、PDF、展示版与可编辑 PPTX。不做纯文案、Word，也不改既有 PPTX（可读其内容当素材重做）。
version: 30.0.0
---

# PPT 视觉艺术指导

内容决定形式，洞察产生概念，概念定义视觉世界，关系决定构图，色彩建立秩序，光影塑造空间，运动组织时间，细节服务整体。执行优先级：删除 ＞ 合并 ＞ 简化 ＞ 复用 ＞ 新增。
**HTML（`deck.html`）是唯一创作源**；`scripts/`（逻辑包 `ppt_vad`）是唯一服务端执行环境（Python）。信息不全按最小假设推进，不补造数字，缺口写进 `aside.notes` 与交付回复，不中途提问。

标注：**[机]** 工程事实｜**[测]** 测得的事实与代理量（不是评价）｜**[人]** 看过真实渲染的人判断并签收。三层边界不得互相替代：**设计判断**（只有 [人]）｜**事实测量**（`evidence`，只陈述事实与复核问题，没有信号 ≠ 合格）｜**工程验证**（Schema、几何、引用、图表口径、OOXML、哈希、渲染对照，才有 PASS / BLOCK / UNVERIFIED）。

## 一、设计决策链（每层都要有输入、判断、输出；下层问题不能用上层装饰修补）
| 层 | 输入 → 输出 | 不得这样补救 |
| --- | --- | --- |
| 受众与目标 | 任务 → 谁在什么场合因什么行动 | — |
| 内容结构 → 洞察 | 事实 → believed / evidence（事实｜推断｜观点）/ gap | 洞察不足不用特效掩盖 |
| 品牌主张 → 原创概念 | 洞察 → ≥2 个差异落在隐喻/主体/构图/空间/色彩/光影/材质/图像叙事上的方向，淘汰并写弃选理由；≥2 条可观察否决项 | 概念平庸不加图片修饰；只换色/字体/背景图不算不同方向 |
| 艺术指导 → 视觉世界 | 概念 → 主体与图像世界、空间与构图、色彩角色、字体角色、光影与材质 | 构图关系错不用卡片/阴影/圆角补救 |
| 视觉系统 → 空间构成 | 世界 → 字阶、墨阶、网格、母题、`color_system`；主体与背景、尺度对比、非对称、负空间、裁切、遮挡、出血、视线路径 | 信息过载不压字号，删/拆页 |
| 页面叙事 → 动态艺术指导 | 逐页 role/claim/weight → 每页 stillness｜hybrid｜motion，动作意图与终态 | 时间叙事不成立不加转场 |
| 工程实现 → 真实渲染 → 验收 | `deck.html` → audit → 看截图 → release → [人] 签收 | 脚本通过 ≠ 作品合格 |

**反趋同**：写进概念前先把「高级、极简、未来感、电影感、先锋」转成决策——主体是什么｜怎样组织｜主体与背景关系｜重心｜光从哪来｜材质｜色彩分配｜冲突｜怎样避开行业默认视觉。品牌与大师是判断标杆，不是可复制的模板。
**原创概念四问**（答不出就回到洞察，不加装饰）：①它来自内容本身的哪一个事实？②换成别的行业主题还成立吗（成立 = 是风格，不是概念）？③删掉所有文字后，它还能被一句话复述吗？④它会不会形成一个可被记住的画面？「极简、未来感、电影感、奢华、Editorial、Apple 风」是表现特征，不是概念。
**关系驱动构图**：不规则 = 关系严谨，不是随机摆放。每页先写清尺度、位置、边界、遮挡、色彩、密度、重心、读序、负空间之间的关系，再摆元素；不以卡片、网格、装饰数量衡量水平。
**图片与资产**：每个图片同时有视觉角色（背景｜纹理｜主体｜插图｜细节）与信息职责（证据｜结构｜身份｜氛围｜情绪｜材质｜无）；生成图不得作证据；来源、权利、生成工具与提示词、SHA-256 随 `data-asset` 进入 manifest，局部栅格化后仍可追溯，权利未确认须披露。

## 二、按需阅读
| 任务 | 读（每篇开头写明何时读、解决什么、交付什么） |
| --- | --- |
| 评审、专项（配色、某页、动效） | `review.md`；动效加 `motion.md`；配色加 `craft.md` |
| 新建演示（默认） | `design.md` `web.md` `motion.md`；有图加 `imagery.md`；图表/字体/配色加 `craft.md` |
| 导出 / 发行 / 字体材质落地 / 诊断码 | `ops.md` |

不相关的参考不加载。单页、微调、专项评审直接做，不建四卡（Insight / Concept / System / Story Spine，落点 `brief.*` 与 `data-role data-claim data-weight`）。

## 三、运行协议：THINK → BUILD → VERIFY
THINK 想清四卡并淘汰候选 → BUILD **样页先行**（`open`、最密的 `build`、`turn` 先渲染，校准字阶、墨阶、光向、色彩世界，再展开；技术限制改变设计方向时如实披露并给替代）→ VERIFY 工程（`audit`/`release`）｜视觉证据（已生成 ≠ 已渲染 ≠ 已观察 ≠ 已评审）｜专业评审。发现实质缺陷 → 判因 → 定点修 → 只复看受影响页。系统成立即停，两轮无实质改善交给人。

## 四、三层色彩与动态（摘要；规格见 `craft.md`、`motion.md`）
- **色彩**：World 世界层 / Structure 结构层 / Event 事件层 + 四类独立中性（environment｜structure｜text｜material）+ 数据身份（series_map / category_map 按稳定 id，不按顺序）。契约 = `brief.system.color_system`，HTML 的 `chart.js` 与 PPTX 原生图表消费同一解析；机器只证明色值、对比度、映射与渲染事实，品牌辨识度与色彩原创性 [人]；屏幕/投影/打印无校准记录一律 UNVERIFIED。
- **动态**：默认静止；每页 mode，每个动作一个主导意图 `data-mi`；单一写入者、白名单属性、稳定终态；经验阈值只出 NOTE，不 BLOCK。动画与转场不进 PPTX/PDF（PowerPoint 原生动画 UNVERIFIED，未实现）。

## 五、命令（唯一出处；入口 `python -m ppt_vad`，或不安装直接 `python scripts <命令>`，同一份代码）
页面几何写在 `deck-meta.page`（缺省 1280×720；自定义 320–4096）。只放行本地资源。
```bash
pip install . && python -m playwright install chromium   # 依赖只在 pyproject.toml；开发用 pip install -e .
python -m ppt_vad doctor                                   # 环境诊断；浏览器起不来 = UNVERIFIED，退出码 4
python -m ppt_vad audit deck.html --shots DIR              # 0 PASS｜1 BLOCK｜4 UNVERIFIED，然后看图
python -m ppt_vad shots|pdf|pptx-image|plan|pptx deck.html OUT   # 分步导出（pptx 可加 --production）
python -m ppt_vad verify --pptx … --manifest … --shots DIR # 独立渲染核验与 OOXML 检查
python -m ppt_vad release deck.html --out dist/NAME [--vector-pdf] [--design-signoff F] [--powerpoint-evidence F]
python -m ppt_vad gate dist/NAME/release.json              # 重算发行门禁
python -m ppt_vad contract-check                           # web/ 生成块与 schemas/limits.json 是否漂移（contract 重新生成）
```
`--powerpoint-evidence` 必须是可复核证据（逐页渲染图 + SHA-256 + 基准绑定，规格见 `ops.md` 五·补）；缺证据 = PowerPoint `UNVERIFIED`。
没有 LibreOffice 时加 `--allow-unverified libreoffice`：对照记为 UNVERIFIED 并写入 limitations。退出码：0 PASS｜1 BLOCK｜2 输入错误｜4 环境/能力 UNVERIFIED。

## 六、验收
检查项 **PASS｜BLOCK｜UNVERIFIED**；发行门禁 **PASS｜PASS_WITH_LIMITATIONS｜BLOCKED**。区分：定义性约束（可 BLOCK）｜工程错误｜经验阈值（只 NOTE + `UNCALIBRATED_THRESHOLD`）｜事实测量｜人工审美判断｜未验证能力。UNVERIFIED 永远不是 PASS；PowerPoint 实机未验证时必须如实写 UNVERIFIED。口径只在 `ops.md`，看图顺序与交付回复在 `review.md`。

## 七、唯一权威来源
| 内容 | 唯一权威 | 消费方式 |
| --- | --- | --- |
| 数值、阈值、单位、动态枚举 | `schemas/limits.json` | Python 经 `core.LIMITS`；浏览器经 `web/` 生成块（`contract` 生成，`audit`/`contract-check` 检漂移，禁止手改） |
| 数据结构（含 `color_system`、图表 id） | `schemas/plan.schema.json` | `model.load_plan` |
| 图片资产描述契约 | `schemas/asset_types.json` | `imagery.derive_asset_brief` |
| 色彩系统与图表取色 | `brief.system.color_system` → `color.resolve_chart_colors` | `chart.js` 同算法实现，`web_export` 逐图比对；plan 的 `color_map` 是解析结果通道 |
| 页面几何、字号、图表映射 | `geometry.py` `typography.py` `chart_model.py` | compile / checks / verify |
| 发行状态 | `release.decide_gate`（PowerPoint 证据 `validate_powerpoint_evidence`） | `release` / `gate` |
| 版本号 | `scripts/__init__.py` `__version__` | pyproject 动态读取；README / SKILL.md 与之一致 |
| 设计判断与艺术指导 | 本文件 + `references/` | 人读 |
