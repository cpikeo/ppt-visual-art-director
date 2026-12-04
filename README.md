# PPT Visual Art Director · v35.0.0

以 `deck.html` 为唯一创作源：同一份 HTML 是可独立演示的完整作品，也是**可编辑 PPTX**、**不可编辑 PPTX（图像型）**与 **PDF** 的唯一来源。全项目唯一画幅 **16:9 · 1280×720**。设计方法论见 [SKILL.md](SKILL.md)，深度知识见 `references/`。

```bash
pip install -e .
python -m playwright install chromium
python scripts/export.py --doctor
python scripts/export.py all deck.html --out dist [--screenshots]          # 命令行导出三种交付
python scripts/export.py serve deck.html --out dist --port 8765            # 本地预览 + 页面内三种真实下载
# 浏览器打开 http://127.0.0.1:8765/ → 工具栏 ⇩（或键 D）→ 下载可编辑 PPTX / 不可编辑 PPTX / PDF
```

```
SKILL.md     主入口        references/  按需阅读（8 个）
schemas/     deck.schema.json · asset_types.json          （契约号 35）
web/         deck.js · deck.css · chart.js · extract.js · template.html   （运行时唯一来源）
scripts/     export.py · browser.py · pptx_engine.py       （Python 源文件仅此 3 个）
cases/       V35_01_STRATA：deck.html · 三种交付物 · 报告 · 哈希 · 逐页截图 · 浏览器验证脚本与证据（不在正式 Skill 包内）
```
状态口径：`PASS | BLOCK | UNVERIFIED`；未经真实 Microsoft PowerPoint 渲染证据的项一律 `UNVERIFIED`。

## v35 相对 v34 的改动（均在既有文件内，没有新增 Python 文件或 references）
| 位置 | v34 | v35 |
|---|---|---|
| `export.py` | 仅命令行任务 | 新增 `serve`：标准库 HTTP 服务，复用同一个 `run()`；只绑回环地址；Host/Origin/令牌校验；格式与静态资源白名单；每格式独立子目录与报告；BLOCK 不可下载；响应后关闭连接（停止即停止） |
| `deck.js` / `deck.css` | `data-a="dl"` 按钮 hidden 且无处理；`.dk-dl` 只有样式 | 下载面板（⇩ / `D`）：三交付各自状态、导出中禁用、成功后才出现下载链接、UNVERIFIED 显示风险、BLOCK 无入口、`file://` 只显示启动命令、服务停止后明确提示；鼠标滚轮与触控板分策略；iframe 内指针进入即获得焦点 |
| `extract.js` | 页面角色 | 另提取 `data-claim/density/weight/motion` 与 `data-scene` |
| `pptx_engine.py` | — | `check_story`（叙事契约可测量部分）、`check_scenes`（freeze 一致性与 poster 存在）、`story_summary`、`CONTRACT_VERSION`、`schema_version` 校验 |
| `deck.schema.json` | 标题 v31；无叙事/三维/报告定义 | 契约 35：`narrative`、`evidence`、`scene`、`scene_record`、`report`；`extract` 增字段；v33/v34 deck 无需修改 |
| `asset_types.json` | v31 说明 | 契约 35；新增 `scene_poster` |
| `SKILL.md` / `references/*` | — | 内容理解模型、Story Spine、页面信息组织、整稿节奏；三维场景契约、六种运动、`serve` 与迁移表、叙事与下载验收 |

## 真实案例与验证（`cases/V35_01_STRATA`）
8 页、真实 WebGL 三维场景 ×2（`data-scene` 驱动）、图表、表格、SVG。`export/cli/`：`all --screenshots` 的三种交付物、报告、`SHA256SUMS`、逐页截图（2560×1440）；`export/<格式>/`：由页面按钮真实点击生成并下载的产物与各自报告；`evidence/`：浏览器验证结果 `verify-results.json`、下载文件、截图。复现：

```bash
python scripts/export.py serve cases/V35_01_STRATA/deck.html --out cases/V35_01_STRATA/export --port 8765
node cases/V35_01_STRATA/verify/verify.mjs http://127.0.0.1:8765 cases/V35_01_STRATA/evidence all cases/V35_01_STRATA/deck.html   # 需要 playwright-core 与 Chromium
```
测试覆盖与结果以 `evidence/verify-results.json` 为准（触控板为 CDP 合成滚轮序列，**不是**真实触控板硬件）。

## 未解决 / UNVERIFIED
- **Microsoft PowerPoint 实机：UNVERIFIED**；两种 PPTX 因此永远带 `POWERPOINT-RENDER`；字体名在目标机的替换未验证。
- **真实触控板硬件惯性、真实投影、Safari/Firefox、真实多显示器全屏：未验证**（Windows/Edge 实机未测，仅 Chromium 159 无头）。
- **人工视觉签收：未完成**；本案例的视觉复看为 AI 复看，不是人工签收。
- 案例使用系统中文字体（Noto Sans CJK SC），未随稿内嵌字体。
- 不支持 PowerPoint 原生动画导出（按约定，HTML 是动态演示，三种文件是静态终态）。
- v33 的三个旧案例无源码，仍未恢复。
