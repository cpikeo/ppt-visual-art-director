# PPT Visual Art Director · v45.0.0
HTML 为唯一创作源，导出可编辑 PPTX、图像型 PPTX、PDF。唯一画幅 16:9（1280×720）。入口 `SKILL.md`（≤ 1.2k Token 路由）。

## 发行文件结构
```
ppt-visual-art-director/
├── LICENSE
├── README.md
├── SKILL.md
├── pyproject.toml
├── extensions/
│   └── motion-3d/
│       ├── README.md
│       ├── motion.md
│       ├── scene.js
│       └── web-full.md
├── references/
│   ├── craft.md
│   ├── design-core.md
│   ├── imagery.md
│   ├── ops.md
│   ├── review.md
│   ├── space-fusion.md
│   └── tables.generated.md
├── schemas/
│   ├── asset_types.json
│   └── deck.schema.json
├── scripts/
│   ├── browser.py
│   ├── export.py
│   └── pptx_engine.py
└── web/
    ├── archetypes.css
    ├── chart-ext.js
    ├── chart.js
    ├── color.js
    ├── deck.css
    ├── deck.js
    ├── extract.js
    ├── gold.html
    └── template.html
```
开发期工具（度量、发行自检、golden、表格生成）在 `dev/`，不进发行包，另行打包。

## 发行记录
**v45.0.0（契约 45）**：必读集由约 28.7k 降到约 3.9k Token（文档总量 −82%）；references 改为触发式卡片；动态 / 3D 降为可选扩展 `extensions/motion-3d`；发行自检移出运行时；`export.run` 与 `check_legibility` 拆分；默认 2 帧稳定截图 + 全稿 contact sheet（彩色 / 灰度）；新增 6 种图表（栅格 + 数据旁路）、OKLCH 色彩推导与自检、字阶 `typography.scale`、构图原型库、`gold.html`、图像提示词编译；Schema 去 `x-history`，每个字段带 `x-consumer`。历史见 Release 说明。
