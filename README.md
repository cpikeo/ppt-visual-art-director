# PPT Visual Art Director · v32.0.0

以 `deck.html` 为唯一创作源，导出**可编辑 PPTX**、**图像型 PPTX** 与 **PDF**。全项目唯一画幅 **16:9 · 1280×720**。设计方法论见 [SKILL.md](SKILL.md)，深度知识见 `references/`。

```bash
pip install -e .
python -m playwright install chromium
python scripts/export.py --doctor
python scripts/export.py all deck.html --out dist
```

```
SKILL.md     主入口        references/  按需阅读（含 space-fusion.md）
schemas/     deck.schema.json · asset_types.json
web/         deck.js · deck.css · chart.js · extract.js · template.html
scripts/     export.py · browser.py · pptx_engine.py   （Python 源文件仅此 3 个）
```

v32：设计判断体系整合（空间关系、色彩推导、图片叙事、专业图表、六层回溯、整体性检查与停止），工程架构与导出接口不变；验证案例见 `cases/PPT_CASE_006_VISUAL_SYSTEM/`。

状态口径：检查项 `PASS | BLOCK | UNVERIFIED`。未经真实 Microsoft PowerPoint 渲染证据的项一律 `UNVERIFIED`。
