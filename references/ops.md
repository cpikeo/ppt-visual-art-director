> 何时读：导出、发行、字体落地、读报告、排查退出码时。

# 导出与验收（三个 Python 文件）

```bash
pip install -e .  &&  python -m playwright install chromium     # 依赖只在 pyproject.toml
python scripts/export.py --doctor                             # 环境诊断（浏览器起不来 = 退出码 4）
python scripts/export.py editable-pptx|image-pptx|pdf|all deck.html --out dist [--name N] [--root DIR] [--scale 2] [--ea-font "Microsoft YaHei"] [--screenshots]
```

## 一、文件职责
| 文件 | 职责 |
| --- | --- |
| `scripts/export.py` | 唯一 CLI；参数；任务编排；路径安全（输入必须是 .html、`--root` 内；`--out` 不得是根、deck 的上级、skill 目录自身及其上级、`scripts/ web/ references/ schemas/ .git/` 之内或符号链接，因此 `cases/<案例>/export` 是合法输出位置；文件名白名单）；原子写入（同目录临时文件 → fsync → `os.replace`，异常清理）；报告；SHA-256 |
| `scripts/browser.py` | Chromium；资源锁；确定性定格；DOM 提取调用；截图；栅格层隔离截图；PDF 打印渲染；响应式 16:9 检查；`doctor` |
| `scripts/pptx_engine.py` | 画幅常量与数据模型（`Finding`）；Schema 校验；资产检查；字体映射；可编辑 / 图像型 PPTX；PPTX/PDF/PNG 完整性验证；PDF 渲染对照 |

依赖方向 export → browser → pptx_engine。pptx_engine 不碰浏览器与磁盘决策。**Python 源文件总数 ≤ 3**（含测试与 `__init__.py`）；QA 只用现有入口、Shell、Node 与浏览器自动化。

## 二、退出码
`0` 无 BLOCK（可含 UNVERIFIED，见报告）｜`1` 工程阻断（BLOCK；被阻断的产物**不发布**，且**清除上一次遗留的同名旧产物**，报告 `stale_removed` 列出；含未预期异常 `E-INTERNAL`）｜`2` 参数、配置或输入错误（含 deck-meta 或实测 `.slide` 不是 16:9 的旧稿）｜`4` 环境不可验证（Chromium 起不来，或导出中途崩溃/被关闭 `E-BROWSER-CRASH`；不发布任何产物，可重试）。
`.slide` 实测：不是 16:9 → 2；是 16:9 但不是 1280×720 → 1（`E-CANVAS`）。

## 三、状态口径
检查项 **PASS｜BLOCK｜UNVERIFIED**，另有 NOTE（只提示，不参与门禁）。UNVERIFIED 永远不是 PASS。**Microsoft PowerPoint 实机未验证 = UNVERIFIED**（LibreOffice、WPS、Keynote 的结果不能替代）。

## 四、报告与哈希
`<name>.export-report.json`：工具版本、画布契约、浏览器版本、视口与 device_scale_factor、参数、deck 的 SHA-256 与本地资源哈希、逐页状态（字体、钩子、GSAP、动画、视频、稳定性、截图 SHA-256、原生/栅格计数）、三个任务各自的 findings、disclosures、字体映射、产物清单。`SHA256SUMS` 以磁盘实况为准，覆盖该名称下**全部现存**交付物与报告（单任务重导不会丢掉其他产物的哈希）。`--screenshots` 把每页定格截图写到 `<out>/screenshots/`（与图像型 PPTX 嵌入图字节一致，供 [人] 视觉评审与案例展示）。逐页 `stable_attempts` = 取得连续 3 张字节一致截图所用次数（最多 8 次；仍不稳定 = `W-UNSTABLE` UNVERIFIED）。局部图像逐项写入 `disclosures.W-RASTER`（原因＋元素＋模式）。设置 `SOURCE_DATE_EPOCH` 后，PPTX 时间戳与 PDF 的 CreationDate/ModDate 被固定（v33 起 PDF 也适用），同一输入重复导出的可编辑 PPTX 与 PDF 字节一致。图像型 PPTX 依赖 Chromium 截图：实测两次运行偶发 ±1 灰阶、≤0.001% 像素的差异，因此**跨次运行的字节一致只是观察结果，不是保证**；同一次运行内的 PPTX 嵌入图与 HTML 截图 SHA-256 始终一致。

## 五、三条独立验证
- **可编辑 PPTX**：zip/XML/关系完整；`sldSz` = 12192000×6858000 且无 `type`；页数；原生对象计数；无整页单图；字体映射；PowerPoint = UNVERIFIED。
- **图像型 PPTX**：每页恰一张全幅 PNG、无文字对象、精确铺满无裁切；图像 ≥ 2560×1440 且精确 16:9；嵌入图 SHA-256 与 HTML 定格截图一致。
- **PDF**：页数 = 页数；`MediaBox` 960×540 pt；可提取文字且页标题可检索；无整页位图；PDFium 渲染与 HTML 截图平均差（经验阈值 12/255，超出 = UNVERIFIED）。
三者互不推断。

## 六、字体
PPTX 每个槽位一个字体：中文取 CSS 栈里第一个 CJK 字体并映射——黑体系（Noto Sans CJK/SC、思源黑体、苹方、HarmonyOS）→ `Microsoft YaHei`，宋体系 → `SimSun`；`--ea-font` 可覆盖。拉丁字体取栈中第一个具名非通用字体，通用族 → Arial / Times New Roman / Consolas。未映射的具名字体原样写入，目标机器是否安装 = UNVERIFIED（报告 `FONT-SUBSTITUTION`）。PPTX 不嵌入字体。**使用开源可商用字体（思源黑体/宋体 SIL OFL），字体文件放进 deck 目录并用 `@font-face` 加载**；系统字体不得分发。
**PDF 文字**：Chromium 对部分 OTF/CFF 中文字体会把个别汉字写成康熙部首（如“角”“走”），视觉正确但字面检索失败；报告 `W-PDF-RADICALS`。标题检索检查已按此容错。

## 七、诊断码
`E-CANVAS` 画幅｜`E-SCHEMA` 契约｜`E-RUNTIME` 页面未就绪｜`E-RESOURCE` 外部/越界资源｜`E-IMAGE` 图片未加载｜`E-FONT` 字体超时｜`E-CHART` 图表解析/颜色｜`E-OVERFLOW` 文字越出画布｜`E-ASSET` 资产（生成图作证据、Schema）｜`E-MOTION-STATE` 终态动效未稳定｜`E-FREEZE-HOOK`｜`E-VIDEO`｜`E-OOXML`｜`E-PAGES`｜`E-IMAGE-PPTX`｜`E-FAKE-EDITABLE`｜`E-WRITE`｜`E-INTERNAL`。`E-BROWSER-CRASH`（退出码 4）。`W-DYNAMIC` / `W-LOOP-FROZEN` / `W-UNSTABLE` / `W-RIGHTS` / `FONT-SUBSTITUTION` / `POWERPOINT-RENDER` 为 UNVERIFIED；`W-ASSET` `W-ASSET-LEGACY` `W-FX` `W-RASTER` 为 NOTE/披露。

## 八、发行
**字体随稿**（v34）：中文字体必须随 deck 目录提供并用 `@font-face` 加载（可变字体子集按 `unicode-range` 分片，只带用到的分片），否则无字体的环境渲染为方框，截图与导出都不可信；字体许可（如 OFL）随附。PPTX 里写入的仍是字体栈名，目标机缺字体时的替换 = `UNVERIFIED`。

正式包只含：`SKILL.md`、`references/`、`schemas/`、`web/`、`scripts/`（3 个 .py）、`pyproject.toml`、`LICENSE`、`README.md`。QA 样稿、测试脚本、开发报告不入包；真实案例放仓库 `cases/<案例名>/`（`deck.html`、`assets/`、`export/` 三种交付物与报告、`screenshots/`、README），不入正式包。案例的 `export/` 由 `python scripts/export.py all cases/<案例>/deck.html --root . --out cases/<案例>/export --screenshots` 复现。版本号：`pptx_engine.__version__` = `SKILL.md` = `README.md` = `pyproject.toml` = `web/*` 头注释（发行前 `grep` 核对）。发行前重新统计 `*.py` 数量。
