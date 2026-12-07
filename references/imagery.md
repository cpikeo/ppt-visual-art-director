> 何时读：用到图片、背景、材质、光影；与此无关时跳过。

# 图片与视觉资产

图不是同一种东西，也不是配图。**先定整组图片的叙事关系，再选单张**：整组共享主体语言、色温、光影、材质与尺度（定一次，换页最多变一个），每张承担下列职责之一：**解释**（帮助理解概念与机制）｜**证明**（真实证据）｜**展示**（呈现对象、产品、成果）｜**营造**（情绪与品牌气质）｜**叙事**（推动内容发展）。图不能提升理解、表达或叙事时，**优先删除**，不用装饰强行保留。**统一不得以牺牲真实为代价**：证明类图像的信息、比例、色彩不得为统一而修改（不 duotone、不调色、不裁掉关键信息）。整稿光色世界见 `design.md`，导出降级见 `web.md` 四。

## 一、四类资产，四种策略（`asset_type`）

| 类型 | 职责 | 必须决定 | 常见失败 |
| --- | --- | --- | --- |
| `background` 背景图 | 建立空间、气氛、材质与光；为文字留出**自然连续**的空间 | 构图、光、色、文字落区 | 机械地左/右挖空；把背景糊成无意义渐变；主体被字压住；局部高对比让字不可读 |
| `hero` 主题视觉 | 全稿最有辨识度的主体，代表整份概念 | 原创概念、主体、焦点、光向、色彩战略、真实材质、镜头语言 | 商业图库式模板：居中、蓝紫渐变、通用抛光物体 |
| `illustration` 插图/独立对象 | 可独立使用并融入页面的对象 | 主体完整、比例正确、轮廓干净、视觉语言统一；是否透明底 | 边缘脏、结构错、带无意义的文字/标志/伪造数据 |
| `atmosphere` 氛围/情绪图 | 情绪、环境、品牌气质与叙事 | 色温、明暗、光源、景深、材质、视角、主体与环境关系 | 只靠颜色滤镜造情绪 |

## 二、资产描述契约（唯一出处 `schemas/asset_types.json`）

15 个字段：`asset_type` `visual_role` `concept` `subject` `composition` `focal_point` `negative_space` `lighting` `palette` `material` `camera_language` `aspect_ratio` `placement` `text_safe_area` `provenance`。写在 `data-asset` 的 `generation.brief`。**现代格式是唯一格式**：旧字段 `intent / quiet_zone / reject` 已移除（intent→concept，quiet_zone→text_safe_area），出现只给 NOTE 提示迁移。

**不要求全填，也不因为填了而告警**：`schemas/asset_types.json` 的 `require` 是必须由作者决定的字段（`a|b` 表示任一即可）；`derive` 是系统可由画框与登记来源推导的字段（`visual_role` `aspect_ratio` `placement` `provenance` `text_safe_area|negative_space`），写了不告警、不写不要求。一份字段完整的新格式简报不产生任何 `W-ASSET`。`aspect_ratio` 描述素材画框，不是演示画幅（演示画幅全局只有 16:9）；声明比例与实际像素比偏差 > 3% 只给 NOTE。

## 三、工作流

内容理解 → 资产职责 → 视觉概念 → 构图 → 光影 → 色彩 → 材质 → 生成或选择 → 裁切适配 → 页面融合 → 验收。图不对时改简报，不改形容词；先改裁切与选图，再 duotone，最后重做，**不靠遮罩与阴影**。

**光影**：主光（方向、软硬、色温）｜辅光/反射光（暗部不死黑的理由）｜轮廓光（分离主体）｜环境光｜接触阴影与衰减｜高光位置。整稿一个主光向；阴影必须能指回光源，高光必须落在受光面。同组图片可有不同表达，但光向与色温要能连成一个世界——**生成图常自带反向光，入稿前核对；必要时镜像并在 `notes` 记录**。
**材质**：金属、玻璃、石、木、纸、布、皮、陶、液体、植物、有机面、数字/工业材料。检查纹理、反射、粗糙度、透光、边缘与光的关系；模糊、噪点、叠加滤镜不是材质。
**色彩**：图片色域并入整稿的世界/结构/事件三层（`craft.md` 三）；图片色不破坏强调色语义。

## 四、来源、角色、职责（三个维度，互不替代）

| 维度 | 回答 | HTML 写法 |
| --- | --- | --- |
| 来源 | 从哪来、权利归谁 | `data-asset='{"source","reference","generation":{tool,prompt,brief},"notes"}'` `data-rights` |
| 角色 | 在版面里是什么 | `data-x-role`：`background texture hero subject illustration icon detail` |
| 职责 | 删掉它损失什么 | `data-duty`：`explain evidence show mood narrate none`（旧值 `structure identity atmosphere material` 仍可写，不校验） |

`data-duty=evidence` **只能**指向真实素材，生成图作证据 `E-ASSET`；`none` 即纯装饰，按“承担不了职责就删”处理。路线：真实素材（产品、人物、现场；核实来源、权利、肖像）｜原生图形（数值、结构、流程本身是内容）｜生成图（氛围、概念、静物）。文字落在图的安静区，不靠浓遮罩；文字压图的对比度要看实测像素 [人]，纹理过强就换图或换文字落区（没有对应的机器检查）。

## 五、与 PowerPoint 的边界

文字用原生文本；简单几何、线性渐变用原生形状；数据用原生图表；复杂摄影、纹理、视觉主体用图像。不为可编辑牺牲关键表现，也不把整页栅格化。
- 图片按 `object-fit` / `object-position` 与祖先裁剪换算为原生 `srcRect`；圆角与圆形图用原生 `roundRect` / `ellipse` 几何。
- 局部放大请预裁成独立素材（PPT 内失去再裁切，须在交付说明披露）。
- 图的 duotone / 融合只是复核信号，不代表好看；融合判断见 `space-fusion.md`。

## 六、整组图片的艺术指导（v38：先于单张）
先写一张**整组摄影语言**，再逐张出简报（写在 `deck-meta.space_fusion` 的 `light` / `material` / `identity` 与每张 `data-asset.generation.brief`）：
| 维度 | 整组决定 | 逐张变化 |
| --- | --- | --- |
| 景别 | 远景｜中景｜近景｜特写的序列要与叙事节拍对应（open 多远景，证明多近景/特写） | 相邻两页景别不同；整组不全是同一构图 |
| 镜头与透视 | 焦段感、视角高度、透视收敛度、主体占比 | 主体位置与取景方向可变，视线朝向服务读路 |
| 光 | 一个主光向、主/辅/轮廓/环境光、色温与明度区间 | 不得页页换光向；阴影必须能指回光源 |
| 材质 | 来源于主题的真实材质、纹理、反射、粗糙度 | 材质在跨页间连续，不是每页换一种质感 |
| 空间 | 焦点、景深、环境关系、负空间与文字安全区 | 文字落在照片自带的安静区，不靠蒙版 |
**职责先于画面**：每张只承担 解释｜证明｜展示｜营造｜叙事 之一。**证明类必须是真实素材**，生成图登记为证据 = `E-ASSET`（BLOCK）。生成简报写结构化字段（`asset_types.json` 的 15 个字段：主体 `subject`、概念 `concept`、构图 `composition`、焦点 `focal_point`、负空间 `negative_space`、光 `lighting`、材质 `material`、景别与镜头 `camera_language`、文字安全区 `text_safe_area`…），不是堆叠 cinematic / luxury / editorial。**空间割裂先改素材、取景、尺度、光影与材质，不用蒙版、模糊、浓重渐变掩盖。** 机器只报告 `W-SEAM`/`W-BLEED`/`W-ASSET`/`W-RIGHTS` 这些可测量或可登记的事实；整组是否连贯是 [人] 判断。


## v41 图像职责与 HTML ↔ PPTX 表达差异
- **五种图像职责**（`data-asset.role` / `data-x-role` 声明）：Background（建立空间与色温，不承载信息）｜Hero（唯一视觉主体，景别与主体选择服务于 `data-claim`）｜Editorial（证据/案例照片，不得被滤镜伪装成数据）｜Illustration（概念，不得充当证据）｜Atmosphere（光、材质、景深，低对比、可被文字覆盖）。同一 deck 保持一个图像世界观：主光方向、色温、颗粒、景深逻辑一致；生成图 `used_as_evidence:true` 会被拒绝。
- **融合**：图像与文字/背景靠渐变遮罩、色温对齐、共享主光融合；避免贴片边缘（`W-SEAM`）。对比度必须取真实像素：文字落在图像上时，机器按**文字所在单元格/文本盒自己的像素**取样，不用整页或整表的代表色。
- **HTML → PPTX 映射**：`object-fit:cover/contain` + `object-position` → 原生图片 + `srcRect` 裁切（QA T21 验证）；`opacity` → 图片 alpha；CSS `mask` / `mix-blend-mode` / `backdrop-filter` / 复杂伪元素 → 局部栅格化并写入 `RASTER-DISCLOSURE`；Canvas/WebGL → 终态截图作为图片（`W-DYNAMIC`）。可编辑 PPTX 不会整页栅格化；图像型 PPTX 则整页即图。
