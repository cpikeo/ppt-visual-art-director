# PPT Visual Art Director · v2.0.4

以 `deck.html` 为唯一创作源：同一份 HTML 既是可独立演示的完整作品，也是**可编辑 PPTX**、**图像型 PPTX** 与 **PDF** 的唯一来源。全项目唯一画幅 **16:9 · 1280×720**。方法论见 `SKILL.md`，专项知识见 `references/`（8 份）。

## 定位与适用场景
适用：商业汇报、融资路演、品牌发布、产品展示、学术论证、展览讲述类演示的**从内容理解到视觉概念、HTML 动态演示、三种交付物**的完整创作；也可评审既有演示，或读取既有 PPTX 的内容当素材重做。不做：纯文案、Word、直接修改既有 PPTX、非 16:9 画幅（被明确拒绝，退出码 2）。

## 能力边界（先读这里）
- **机器只报告可测量的事实**：结构、哈希、字号、采样对比度、孤字、明度台阶、文件是否存在。审美、原创性、品牌准确性、投影效果由人判断；脚本通过 ≠ 作品合格。
- **PPTX / PDF 是 HTML 的静态终态**。HTML 动画**没有**导出为 PowerPoint 原生动画，该能力不支持。
- **Microsoft PowerPoint 实机兼容 = UNVERIFIED**，字体在目标机器上的可用性也是 UNVERIFIED，直到人在目标环境打开确认。
- Schema 声明的字段只表示数据形状；字段是否被实现以代码为准，是否可用以真实运行为准。

## 安装
```bash
pip install -e .                              # 依赖精确锁定，只在 pyproject.toml（含 Playwright ↔ Chromium 对应关系与升级流程）
python -m playwright install chromium         # Linux 需要系统库时：--with-deps
python scripts/export.py --doctor             # 发行包自检 + 浏览器与中文字体探测
```

## 命令（唯一入口 `scripts/export.py`）
```bash
python scripts/export.py editable-pptx|image-pptx|pdf|all deck.html --out dist [--screenshots]
python scripts/export.py serve deck.html --out dist --port 8765   # 本地预览；页面工具栏 ⇩ / 键 D 打开下载面板，调用同一个 run()
```
退出码：0 无 BLOCK｜1 工程阻断｜2 参数/配置/输入错误（含非 16:9、非法页面枚举 `E-SCHEMA`）｜4 环境不可验证。被 BLOCK 的产物不发布，并清除上次遗留的同名旧产物。

## 三种交付格式（各自独立验证，互不推断）
| 格式 | 内容 | 注意 |
| --- | --- | --- |
| 可编辑 PPTX | 原生文本、形状、图片、表格、图表；无法原生表达的以**披露的局部图像**进入，不整页栅格化 | 原生图表文字下限见 `references/craft.md` 总表；字体映射有损，见报告 FONT-SUBSTITUTION |
| 图像型 PPTX | 每页一张 ≥ 2560×1440 的全幅图，无可编辑对象 | 嵌入图 SHA-256 与 HTML 定格截图一致 |
| PDF | Chromium 打印渲染，960×540 pt，文字可搜索 | 个别 CFF 汉字可能以康熙部首写入（W-PDF-RADICALS） |

## 状态口径
`PASS` 完成检查且证据成立｜`BLOCK` 明确的工程错误，产物不发布｜`UNVERIFIED` 证据不足，**永远不是 PASS**｜`NOTE` 只提示，不参与门禁。

## HTML 创作规范（摘要，详见 `references/web.md`）
- 三种模式同一份 HTML：Design（`?design`）｜Presentation（默认）｜Export（`?export`，确定性静态终态）。
- 每页：`data-role`（open｜build｜turn｜breathe｜hold｜close）、`data-claim`（唯一核心信息）、`data-density`（low｜medium｜high）、`data-weight`（light｜medium｜heavy）、`data-motion`（stillness｜hybrid｜motion）；枚举在加载时前置校验，非法值 `E-SCHEMA`、退出码 2。
- 页面可选：`data-rhythm`（order｜tension｜immersion｜detail｜transition）、`data-relations`（scale｜position｜boundary｜occlusion｜color｜space）；见 `references/design.md` 与 `references/space-fusion.md`。
- `deck-meta`：`audience` `goal` `core_claim`、`narrative`（`problem` `insight` `refutable_by` `evidence[]` `gaps[]` `decision`）、`visual_concept`、`space_fusion`、`typography`。冷启动模板：`web/template.html`。
- 图片 `data-asset` 登记来源、权利与生成简报；生成图不得作为证据。三维场景用 `data-scene`，必须有 `freeze` 与 `poster`。图表 `data-chart`，取色只在 `web/chart.js` 解析。
- 库、字体与素材放进 deck 目录，导出期不联网；字体获取与子集化见 `references/ops.md`。

## 动态演示机制
Presentation Mode 的滚轮、触控板、键盘、触屏、总览、演讲者面板、全屏、URL 历史、动效控制共用一个导航入口（`web/deck.js`）。场景用 `Deck.registerMotion` 注册后由运行时接管：离页即停、标签页隐藏即停、Reduced Motion 与 Export 进入 `freeze` 终态。设计记录见 `references/motion.md`。

## 发行文件结构
```
ppt-visual-art-director/
├── LICENSE
├── README.md
├── SKILL.md
├── pyproject.toml
├── references/
│   ├── craft.md
│   ├── design.md
│   ├── imagery.md
│   ├── motion.md
│   ├── ops.md
│   ├── review.md
│   ├── space-fusion.md
│   └── web.md
├── schemas/
│   ├── asset_types.json
│   └── deck.schema.json
├── scripts/
│   ├── browser.py
│   ├── export.py
│   └── pptx_engine.py
└── web/
    ├── chart.js
    ├── deck.css
    ├── deck.js
    ├── extract.js
    ├── scene.js
    └── template.html
```
正式包不含 tests、qa、案例、示例、fixtures、eval、benchmark、截图、报告、开发日志、字体、图片、视频、3D 模型或导出产物。`--doctor` 核对本文件树与真实发行结构逐文件一致。

## 发行记录
历史发行记录见 GitHub Releases。
**v44.0.0（契约 44）**：
① **设计智能**——新增「不规则构成 × 图像融合 × 空间艺术指导」体系（`space-fusion.md` 五）：尺度｜位置｜边界｜遮挡｜色彩｜空间六种关系、三项依据（视觉重量｜阅读顺序｜空间依据）与七步判断流程；`design.md` 增加五种页面视觉节奏（秩序｜张力｜沉浸｜细节｜转场）；`imagery.md` 建立图像职责体系（背景视觉场｜主视觉｜辅助图像｜细节特写）、裁切与主体保护、遮挡与色彩呼应；`craft.md` 补充中英混排字体角色、段落节奏、文本框比例与跨图像色彩呼应；`review.md` 增加缩略图｜正常尺寸｜投影阅读｜局部细节四层审视与六问、删除测试。
② **数据契约（Schema → JS → Python 同链实现）**——新增页面字段 `data-rhythm`、`data-relations`：Schema（`composition_relation`、`extract`、`page_record`、`report.story`）→ `web/extract.js` 读取 → `browser.py` 加载期枚举校验（非法值 `E-SCHEMA`）→ `export.py` 写入报告 → `W-RHYTHM` 扩展（连续 4 页声明相同节奏）；`--doctor` 新增「Schema 页面字段必须被 `extract.js` 读取」核对，字段不得只声明不实现。
③ **修复 `--port 0` 矛盾**——帮助文字声明「0 = 系统分配」，`ExportService` 却以 1–65535 拒绝；现 0–65535 合法，绑定后回填真实端口、重建 Host 白名单，启动提示打印真实地址（IPv6 回环加方括号）。
④ **交付完整性**——下载接口对「将要发送的那份字节」计算 SHA-256（消除校验与读盘之间的竞态）；发布事务化：被替换或清除的旧文件先备份，提交失败即撤销新文件并还原旧文件，`SHA256SUMS` 与磁盘保持一致。
⑤ **版本**——发行版本 44.0.0 / 契约 44；`schema_version` pattern 与描述区间 33–44，`x-history` 记录 v43 的已知缺陷。
v43 及更早（3D 资源预算四层降级、`schema_version` 区间核对、排印一致性、`data-scene` Schema 封闭化、poster 取证、三态冻结等）：详见 GitHub Releases 与 `schemas/deck.schema.json` 的 `x-history`。

**v44.1.0（契约 44）**：无 Schema 变更。由 40 个不同题材的实际项目回归得出，只做删改与合并，不新增脚本或字段。① `design.md` 构图：特殊构图的触发条件由内容决定，装饰层不压文字；② `craft.md` 总表：新增“断行实现”（按框宽估算行数选字号、`text-wrap` 与 PPTX 限制）；③ `review.md`：多稿并行先看封面总览；不得把虚构示例数据呈现为真实统计。未改动 `scripts/`、`web/`、`schemas/` 的任何行为，仅同步版本号。

**v44.2.0（契约 44）**：无 Schema 变更；只改文档，不新增脚本、字段或文件。由 40 个差异化项目的起草—诊断—修复—回归，以及 4 个迁移项目得出：① `review.md` 十：把“事后统计”前移为 7 项“起草后自检”，并合并重复的备注条目；记录批量起草的后半程衰减（占位备注 4% → 82%）、已有规则未被执行（等距轴、3D 四问）、语法趋同的可测代理、修复再次制造同质化、规则调整披露示例，以及迁移批结论的边界；② `design.md` 八：补全七种叙事结构的页序骨架（此前仅示例两种）；③ `SKILL.md` 一：BUILD 阶段加入自检门；④ 版本号同步 44.2.0（`--doctor` 比对）。**未改动 `scripts/`、`web/`、`schemas/` 的任何行为。** 回滚：v44.1.0 即上一发行版。

**v45.0.0（契约 44）**：无 Schema 变更；只改文档，不新增脚本、字段或文件，`scripts/`、`web/`、`schemas/` 行为未动（仅版本字面量同步）。由 40 稿主批的“起草阶段先自检、再统计”回归（首稿 19 条缺陷 / 320 页，修复后 0），以及规则冻结后起草的 4 稿迁移批（首稿 2 条，修复后 0）得出：① `review.md` 十：自检增加 ⑧“与已完成稿比对页序与备注”；把 v44.2.0 的“前移自检”由 UNVERIFIED 升级为“方向成立、因果未证”，并写明结论边界；合并重复条目；补“渲染器能力缺口”的三次复现与“机器漏报、人工发现同样记录”。② `design.md`：趋势类页面的失败信号增加“横轴等距伪装比例”；配额先分配的证据。③ `SKILL.md` 二：十一步读法与跨媒介单链（Design Intelligence → Art Direction → Information Architecture → Visual Composition → Motion & Spatial Design → Runtime）映射到现有文档，不新增步骤。④ `motion.md`：与通用口径 Trigger → State → Update → Transition → Completion 的对照；“不必都用 WebGL”的取舍。⑤ `web.md`：契约覆盖对照表，明确“交互行为”不进 Schema。⑥ 版本号同步 45.0.0（`--doctor` 比对）。回滚：v44.2.0 即上一发行版。

**v2.0.4（契约 44）**：无 Schema 变更；不新增脚本、字段或文件。一处引擎缺陷修复，由发行外真实导出（3 稿 13 页，Chromium 159 / Debian 12）暴露：Chromium 对 OTF/CFF 中文字体把“示、生、行、面、青”等常用字写成康熙部首码位，PDF 文字层按字面检索失败（实测 p01 有 17 种、41 个部首字符，“示意”“孪生”“运行”检索不到），而 v2.0.3 只报 `W-PDF-RADICALS`（NOTE）且只对页标题容错。修复：`pptx_engine.normalize_pdf_text_layer` 把字体 ToUnicode 中的部首码位改写为常规汉字（NFKC＋简体覆盖表，键已对照 `unicodedata.name`），`export.py` 在日期固定与 `verify_pdf` 之前调用，写入 `PDF-TEXT-NORM`（NOTE）；`PDF-MATCHES-HTML`（PDFium 渲染对照）随后复核视觉未变。回归：3 稿部首残留 41 / 24 / 2 → 0。边界：只覆盖简体常见字；繁体稿与未列入覆盖表的部首仍由 `W-PDF-RADICALS` 报告；未在 Acrobat / 其他阅读器的检索中验证（UNVERIFIED）。

**v2.0.3（契约 44）**：无 Schema 变更；不新增脚本、字段或文件。两处引擎缺陷修复，均由发行外 40 稿回归的真实导出报告暴露：① `pptx_engine.check_legibility.backdrop` 用平滑缩略图的逐通道中位数估计背景，抗锯齿字形像素混入样本，声明 6.3:1 的文字被报 4.2:1（`W-CONTRAST` 误报）；改为最近邻采样 + 量化直方图众数。**撤回** 2.0.2 在 `craft.md` 中新增的“次要文字 ≥ 5.5:1”规则——它是在掩盖工具偏差，不是设计规律。② `PDF-TEXT` 标题检索：Chromium 把「户」写成康熙部首 ⼾，NFKC 把它映射到繁体「戶」，含「户」的标题（客户、用户、户型）被误判缺失，PDF 被误 BLOCK 且不发布（40 稿中 5 稿）；改为部首先换占位符再匹配。

**v2.0.2（契约 44）**：无 Schema 变更；不新增脚本、字段或文件。改动：`web/extract.js` 的 `E-OVERFLOW` 现在报告越界的边与像素数、字号、行高及 CJK 内容盒原因（此前只报前 24 个字，无法定位）；`craft.md` 总表新增三条规则（巨型数字顶边余量、次要文字 ≥ 5.5:1、轴最大值取整齐刻度）；`design.md` 新增“同型页构图变体与装饰边界”。依据：发行外 40 稿回归中 7 稿 `E-OVERFLOW` BLOCK、70 条 `W-CONTRAST` NOTE、图表刻度 2.25 / 6.75、母题与读法文字相交（机器未检测）。

**v2.0.1（契约 44）**：无 Schema 变更；不新增脚本、字段或文件。唯一实质改动在 `web/chart.js`：`data-chart.color_map` 的键此前只认系列名 / 类别名，写成稳定 id（如 `s1`）会被**静默忽略**并回退默认色板（仅 NOTE `W-CHART-DEFAULT-PALETTE`），使图表脱离整稿色彩世界而不被察觉。现在 `color_map` 键可为系列名 / 类别名**或**稳定 id，匹配不到任何项的键 = `E-CHART` BLOCK 并列出可用键。该问题由发行外的机场数字孪生样稿（P01）真实渲染暴露。

**v2.0.0（契约 44）**：无 Schema 变更；不新增脚本、字段或文件。版本号重置为 2.0.0（沿用此前 v46 的契约线，契约号仍为 44，`--doctor` 比对三处一致）。本版的唯一实质改动来自**第一次真实运行导出链**（此前 v44.2–v46 的回归均未经过 `scripts/export.py`）：在无中文字体的渲染机上，`PDF-TEXT` 报 BLOCK 却不给原因（实测：4 页模板，缺失页 [1, 2, 4]，可提取 90 字符），`--doctor` 也返回 0。根因是只探测了“声明了衬线却未安装”，没有“一个中文字体都没有”这一状态。修复：① `export.py` 新增 `W-FONT-NONE`（UNVERIFIED），并在此环境下给 `PDF-TEXT` 追加根因提示——BLOCK 状态与不发布保持不变，不放宽门禁；② `browser.doctor()` 在无任何中文字体时给出 `warnings[ENV_NO_CJK_FONT]`，`--doctor` 退出 4（UNVERIFIED）；③ `ops.md` / `SKILL.md` 同步说明。④ **第二个由真实渲染发现的系统性缺陷**：`web/deck.css` 的运行时 UI 变量 `--dk-accent`（#e0592a）与作者在 `template.html` 中按约定定义的 `--dk-accent` 同名，而 `deck.css` 后加载，作者的强调色被静默覆盖为引擎橙（实测：规定 #A8321F，v46 渲染 (224,89,42)）。根因是变量命名空间冲突，修复是把运行时变量改名为 `--dk-ui-accent`（仅 `deck.css` 内部 11 处），作者变量不变，无新规则。修复后同一稿渲染为 (168,50,31)。修复前后对照（同一模板、同一 Chromium 159.0.8154.6）：装中文字体前 PDF=BLOCK、doctor=0；装后 PDF=PASS；修复后无字体环境 doctor=4、BLOCK 带根因。**边界**：设计智能相关的文档（`design.md` 等）本版**未修改**——没有新的、经真实渲染证实的设计缺陷证据，不靠加规则制造进步。**回滚**：v46.0.0 即上一发行版。

**v46.0.0（契约 44）**：“V2.0 进化”，无 Schema 变更；只改文档，不新增脚本、字段或文件，`scripts/`、`web/`、`schemas/` 行为未动（仅版本字面量同步）。由一轮新的 40 稿起草—审计—修复—回归，以及规则冻结后起草的 4 稿迁移批得出（审计脚本与逐条记录放在发行包之外）：① `review.md` 十：自检由 ⑧ 项扩为 ⑨ 项——新增 ⑨ **证据页状态标记**（【已核】｜【示意】｜【待:责任方】｜【素材待定】｜【待授权/出处】｜【真实比例】｜【概念顺序】，写在备注开头，并登记 `narrative.gaps[]`）；⑦ 增加“封面语法每种 ≤ 总稿数 10%”；⑧ 增加语法趋同的五项差异判据；① 增加备注模板化判据；③ 强调色明度逐色相求解；并把 v44.2/v45 的批次叙述合并为“实测证据”（删除重复）。② `craft.md` 总表“对比度”行：强调色明度按色相求解。③ `design.md` 八：同一叙事结构的两稿至少两个位置版式不同；配额并入语法与五项差异。④ `SKILL.md`：自检门引用 ①–⑨。⑤ 版本号同步 46.0.0（`--doctor` 比对）。**回滚**：v45.0.0 即上一发行版。

## 尚未验证（UNVERIFIED）
Microsoft PowerPoint 实机（Windows / macOS）、目标机字体替换、人工视觉签收与真实投影、真实触屏与触控板、Safari / Firefox / Edge、WebGL 缓冲在 `preserveDrawingBuffer=false` 下的稳定性探针、真实 GPU 上景深与 MSAA 的画质与性能、不规则构成与页面节奏是否「好看」（只能由人看真实渲染判断）、预算降级在真实 GPU 上的实测数值（v43 的预算回归仅在 SwiftShader 软件渲染的 Chromium 下实测）、`author.degrade` 在复杂真实场景中的效果（取决于作者实现）、Editable PPTX 对象级回读对 v42 未新增覆盖、`W-ORPHAN` 与 `W-CONTRAST` 在更多真实渲染下的阈值校准、含中文衬线字体的 CJK 完整渲染对照。

**v45.0.0 回归自身的边界**：44 稿由独立的站点运行时渲染，**未经过 `scripts/export.py` 导出链**（回归环境缺 Python 依赖与 Playwright 浏览器）；因此这 44 稿的可编辑 PPTX / 图像型 PPTX / PDF 导出、PowerPoint 实机、目标机字体、摄影素材质量、人工视觉签收均 UNVERIFIED。

**v46.0.0 回归自身的边界**：44 稿产物是页面级规格（叙事、页序、证据形式、备注、色彩推导）与网站内的矢量预览；**未经过 `scripts/export.py` 导出链**，未生成 PPTX / PDF，**未做摄影、PowerPoint 实机、目标机字体、真实投影与人工视觉签收**；HTML 运行时、动效与 3D 本轮**未改动、未重新评测**。机器零缺陷只说明可复算指标通过。
