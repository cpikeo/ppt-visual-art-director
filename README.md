# PPT Visual Art Director · v46.0.0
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
│       ├── asset_types.motion.json
│       ├── motion.md
│       ├── motion.schema.json
│       ├── scene.js
│       └── web-full.md
├── references/
│   ├── chart.md
│   ├── craft.md
│   ├── design-core.md
│   ├── imagery.md
│   ├── narrative.md
│   ├── ops.md
│   ├── review.md
│   ├── space-fusion.md
│   ├── tables.generated.md
│   └── type.md
├── schemas/
│   ├── asset_types.json
│   └── deck.schema.json
├── scripts/
│   ├── browser.py
│   ├── export.py
│   ├── pptx_engine.py
│   └── probe.py
└── web/
    ├── archetypes.css
    ├── archetypes.svg
    ├── chart-core.js
    ├── chart-ext.js
    ├── chart.js
    ├── color.js
    ├── deck.css
    ├── deck.js
    ├── extract.js
    ├── gold.html
    ├── template.html
    └── samples/
        ├── atelier.html
        └── signal.html
```
开发期工具（度量、发行自检、golden、表格生成）在 `dev/`，不进发行包，另行打包。

## 发行记录
**v46.0.0（契约 46）**：契约与隔离——color_map / series_map 统一以稳定 id 为键（name 兜底），series_map 改深浅孪生；核心 Schema 只留 meta / chart / asset / report（73KB → 50KB 内），动效定义移入 `extensions/motion-3d/motion.schema.json`，检测到 `data-scene` 才加载；x-consumer 成为 CI 校验。色彩与图表——`derive()` 世界层取与事件层相反色温的低彩中性，事件层保留品牌硬值；分类色板 CVD 最优排序并接入 audit；新增 `chart-core.js`（chart / chart-ext 共享）、`sort` / `annotation` / `scale_group`；`scripts/probe.py` 图像取样 / 文字安全区 / 光向。文档——必读集 3.86k → 2.79k Token；诊断码 83 → 50；原型 10 → 16（12 列 + 8px 基线 + 缩略 SVG）；新增两套对照样稿 `web/samples/`。PowerPoint 实机、目标机字体、真实 Chromium 全量 export 在本次交付环境中为 UNVERIFIED。
