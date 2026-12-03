> 何时读：用到图片、背景、材质、光影；与此无关时跳过。

# 图片与视觉资产

图不是同一种东西。先判**用途**，再按用途定创作策略；整稿的光色世界见 `design.md`，导出降级见 `web.md` 四。

## 一、四类资产，四种策略（`asset_type`）

| 类型 | 职责 | 必须决定 | 常见失败 |
| --- | --- | --- | --- |
| `background` 背景图 | 建立空间、气氛、材质与光；为文字留出**自然连续**的空间 | 构图、光、色、文字落区 | 机械地左/右挖空；把背景糊成无意义渐变；主体被字压住；局部高对比让字不可读 |
| `hero` 主题视觉 | 全稿最有辨识度的主体，代表整份概念 | 原创概念、主体、焦点、光向、色彩战略、真实材质、镜头语言 | 商业图库式模板：居中、蓝紫渐变、通用抛光物体 |
| `illustration` 插图/独立对象 | 可独立使用并融入页面的对象 | 主体完整、比例正确、轮廓干净、视觉语言统一；是否透明底 | 边缘脏、结构错、带无意义的文字/标志/伪造数据 |
| `atmosphere` 氛围/情绪图 | 情绪、环境、品牌气质与叙事 | 色温、明暗、光源、景深、材质、视角、主体与环境关系 | 只靠颜色滤镜造情绪 |

## 二、资产描述契约（唯一出处 `scripts/asset_types.json`）

15 个字段：`asset_type` `visual_role` `concept` `subject` `composition` `focal_point` `negative_space` `lighting` `palette` `material` `camera_language` `aspect_ratio` `placement` `text_safe_area` `provenance`。写在 `data-asset` 的 `generation.brief`（旧的 `intent / quiet_zone / reject` 仍可用）。

**不要求全填**：系统按 `asset_type` 推导能推的——`visual_role`（类型默认）、`aspect_ratio` 与 `placement`（画框）、`provenance`（登记的来源）、`text_safe_area / negative_space`（旧 `quiet_zone`）；推导不出的决定（各类的 `require`）缺失时 `checks` 报 `W-ASSET`，只指出「缺哪些决定」，不评图好坏。可测事实：声明的 `aspect_ratio` 与像素比例偏差 > 3%；`transparent_background: true` 但四角不透明。

## 三、工作流

内容理解 → 资产职责 → 视觉概念 → 构图 → 光影 → 色彩 → 材质 → 生成或选择 → 裁切适配 → 页面融合 → 验收。图不对时改简报，不改形容词；先改裁切与选图，再 duotone，最后重做，**不靠遮罩与阴影**。

**光影**：主光（方向、软硬、色温）｜辅光/反射光（暗部不死黑的理由）｜轮廓光（分离主体）｜环境光｜接触阴影与衰减｜高光位置。整稿一个主光向；阴影必须能指回光源，高光必须落在受光面。同组图片可有不同表达，但光向与色温要能连成一个世界——**生成图常自带反向光，入稿前核对；必要时镜像并在 `notes` 记录**（`dev/cases/c3` 的背景图即如此）。
**材质**：金属、玻璃、石、木、纸、布、皮、陶、液体、植物、有机面、数字/工业材料。检查纹理、反射、粗糙度、透光、边缘与光的关系；模糊、噪点、叠加滤镜不是材质。
**色彩**：图片色域并入整稿的世界/结构/事件三层（`craft.md` 三）；图片色不破坏强调色语义。

## 四、来源、角色、职责（三个维度，互不替代）

| 维度 | 回答 | HTML 写法 |
| --- | --- | --- |
| 来源 | 从哪来、权利归谁 | `data-asset='{"source","reference","generation":{tool,prompt,brief},"notes"}'` `data-rights` |
| 角色 | 在版面里是什么 | `data-x-role`：`background texture hero subject illustration icon detail` |
| 职责 | 删掉它损失什么 | `data-duty`：`evidence structure identity atmosphere mood material none` |

`data-duty=evidence` **只能**指向真实素材，生成图作证据 `E-ASSET`；`none` 即纯装饰（`W-ASSET`）。路线：真实素材（产品、人物、现场；核实来源、权利、肖像）｜原生图形（数值、结构、流程本身是内容）｜生成图（氛围、概念、静物）。文字落在图的安静区，不靠浓遮罩；文字压图的对比度是 [机] 实测像素（`I-CONTRAST` `W-CONTRAST`），纹理过强 `W-BUSY`。

## 五、与 PowerPoint 的边界

文字用原生文本；简单几何用原生形状；数据用原生图表；复杂摄影、纹理、视觉主体用图像。不为可编辑牺牲关键表现，也不把整页栅格化。
- 局部放大：`data-crop-zoom` 导出为原生 `srcRect`（PPT 内可再调），**但 LibreOffice 7.4.7 对该 `srcRect` 还原失败（实测 SSIM 0.434，触发硬线 BLOCK），PowerPoint 未验证**。要稳定外观时把局部**预裁成独立素材**（失去 PPT 内调裁切，须在交付说明披露）。
- 不再支持蒙版预设、柔边、圆形图（会整元素栅格并披露 `W-RASTER`）。
- 图的 duotone / 融合量测 `S-IMAGE-TONE` 只是复核信号，不代表好看。
