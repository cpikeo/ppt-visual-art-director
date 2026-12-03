# PPT Visual Art Director · v30.0.0

以 `deck.html` 为唯一创作源，导出 Web、PDF、展示版 PPTX 与**可编辑 PPTX**，并给出带证据的发行门禁。设计方法论与工作流见 [`SKILL.md`](SKILL.md)（唯一主入口），深度知识见 `references/`。

## 安装与运行（只有一套代码）

```bash
pip install .                              # 或 pip install -e .（开发）；依赖只在 pyproject.toml 声明
python -m playwright install chromium
python -m ppt_vad doctor                   # 环境诊断
python scripts doctor                      # 不安装，直接用源码树（同一份代码）
```

## 目录

```
SKILL.md        主入口：方法论、流程、约束、调度
references/     按需阅读的深度知识（design / web / motion / imagery / craft / review / ops）
scripts/        Python 实现（逻辑包 ppt_vad）
schemas/        limits.json（数值唯一出处）· plan.schema.json · asset_types.json
web/            浏览器运行时：deck.js / deck.css / chart.js / probe.js
```

## 状态口径

检查项 `PASS | BLOCK | UNVERIFIED`；发行门禁 `PASS | PASS_WITH_LIMITATIONS | BLOCKED`。未经真实 Microsoft PowerPoint 渲染证据的项一律 `UNVERIFIED`；LibreOffice 不能替代 PowerPoint。
