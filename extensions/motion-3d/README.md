# 可选扩展：动态 / 3D / 冻结协议（默认路径不读、不加载）
内容：`motion.md`（动效）、`web-full.md`（原 web.md 全文，含 `data-scene` 契约与「当前契约」）、`scene.js`（Three.js 场景运行时，`Scene3D.mount`）。仅在用户明确要 `data-scene` / Three.js / 多场景冻结证明时读取，并在页面里 `<script src="extensions/motion-3d/scene.js">`。
不变：**PPTX / PDF 只导出静态终态**，不是 PowerPoint 原生动画。ack / settled / render 三态是内部实现，不进创作者文档。
边界说明（如实）：`deck.js` 的 registerMotion / settle 与 `browser.py` 的冻结证明仍在运行时内（导出确定性需要），Schema 的 `scene` 与 `freeze_*` 定义尚未拆出；`motion.trigger / path / interrupt / reverse` 这类只是设计记录的字段已从 Schema 删除。
