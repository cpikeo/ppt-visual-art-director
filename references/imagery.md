> 何时读：用到图片、背景、材质、光影；与此无关时跳过。

# 图片与视觉资产

图不是配图。**先定整组图片的叙事关系，再选单张**：整组共享主体语言、色温、光影、材质与尺度（定一次，换页最多变一个），每张承担下列职责之一：**解释**（概念与机制）｜**证明**（真实证据）｜**展示**（对象、产品、成果）｜**营造**（情绪与品牌气质）｜**叙事**（推动内容）。承担不了就**删除**，不用装饰强行保留。**统一不得以牺牲真实为代价**：证明类图像的信息、比例、色彩不得为统一而修改（不 duotone、不调色、不裁掉关键信息）。光色世界见 `design.md`，导出降级见 `web.md` 四。

## 一、四类资产（`asset_type`）
| 类型 | 职责 | 必须决定 |
| --- | --- | --- |
| `background` | 建立空间、气氛、材质与光；为文字留出**自然连续**的空间 | 构图、光、色、文字落区 |
| `hero` | 全稿最有辨识度的主体，代表整份概念 | 原创概念、主体、焦点、光向、色彩战略、真实材质、镜头语言 |
| `illustration` | 可独立使用并融入页面的对象 | 主体完整、比例正确、轮廓干净、语言统一；是否透明底 |
| `atmosphere` | 情绪、环境、品牌气质与叙事 | 色温、明暗、光源、景深、材质、视角、主体与环境关系 |

## 二、资产描述契约（唯一出处 `schemas/asset_types.json`）
15 个字段：`asset_type` `visual_role` `concept` `subject` `composition` `focal_point` `negative_space` `lighting` `palette` `material` `camera_language` `aspect_ratio` `placement` `text_safe_area` `provenance`，写在 `data-asset` 的 `generation.brief`；旧字段 `intent / quiet_zone / reject` 已移除（intent→concept，quiet_zone→text_safe_area），出现只给 NOTE 提示迁移。简报写结构化字段，不是堆叠 cinematic / luxury / editorial。
不要求全填：`require` 是必须由作者决定的字段（`a|b` 任一即可）；`derive` 是系统可由画框与登记来源推导的字段（`visual_role` `aspect_ratio` `placement` `provenance` `text_safe_area|negative_space`），写了不告警、不写不要求；字段完整的简报不产生 `W-ASSET`。`aspect_ratio` 描述素材画框，不是演示画幅；与实际像素比偏差 > 3% 只给 NOTE。

## 三、工作流与光影材质
内容理解 → 资产职责 → 视觉概念 → 构图 → 光影 → 色彩 → 材质 → 生成或选择 → 裁切适配 → 页面融合 → 验收。图不对时改简报，不改形容词；先改裁切与选图，再 `data-duotone`，最后重做，**不靠遮罩与阴影**。
**光影**：主光（方向、软硬、色温）｜辅光/反射光｜轮廓光｜环境光｜接触阴影与衰减｜高光位置。整稿一个主光向，阴影指回光源，高光落在受光面；**生成图常自带反向光，入稿前核对，必要时镜像并在 `notes` 记录**。
**材质**：金属、玻璃、石、木、纸、布、皮、陶、液体、植物、有机面、数字材料；检查纹理、反射、粗糙度、透光与光的关系；模糊、噪点、滤镜不是材质。
**色彩**：图片色域并入世界/结构/事件三层（`craft.md` 三）。

**取景即版面（HTML ↔ PPTX 同一套裁切）**：先定主体在画面中的位置（三分点 / 偏置 / 居中）与文字安全区，再裁。`object-fit:cover` + `object-position` 是唯一裁切手段，导出器把它们解析为 PPTX 图片的 crop（`srcRect`，`W-OBJPOS-UNPARSED` 披露无法解析的写法），HTML 与 PPTX 共用同一矩形、不另写第二套坐标；主体的视觉重心不得落在被裁掉的一侧——用 `--screenshots` 的真实终态帧确认主体仍在安全区内。裁切比例偏离原图 ≥ 35% 时先换图或重新取景，不靠放大。**3D 场景的 poster 与镜头同一原则**：poster 取自 `freeze.t` 终态帧，焦段、景深、光向与 3D 一致，否则降级后画面会“换了一个世界”。

## 四、整组摄影语言（先于单张）
先写整组摄影语言（写在 `deck-meta.space_fusion` 的 `light` / `material` / `identity` 与每张 `generation.brief`），再逐张出简报：
| 维度 | 整组决定 | 逐张变化 |
| --- | --- | --- |
| 景别 | 远景｜中景｜近景｜特写序列对应叙事节拍（open 多远景，证明多近景/特写） | 相邻两页景别不同；整组不全是同一构图 |
| 镜头与透视 | 焦段感、视角高度、透视收敛度、主体占比 | 主体位置与取景方向可变，视线朝向服务读路 |
| 光 | 一个主光向、主/辅/轮廓/环境光、色温与明度区间 | 不得页页换光向 |
| 材质 | 来源于主题的真实材质、纹理、反射、粗糙度 | 跨页连续，不是每页换一种质感 |
| 空间 | 焦点、景深、环境关系、负空间与文字安全区 | 文字落在照片自带的安静区 |

## 五、来源、角色、职责（三个维度，互不替代）
| 维度 | 回答 | HTML 写法 |
| --- | --- | --- |
| 来源 | 从哪来、权利归谁 | `data-asset='{"source","reference","generation":{tool,prompt,brief},"notes"}'` `data-rights` |
| 角色 | 在版面里是什么 | `data-x-role`：`background texture hero subject illustration icon detail` |
| 职责 | 删掉它损失什么 | `data-duty`：`explain evidence show mood narrate none`（旧值 `structure identity atmosphere material` 仍可写，不校验） |

**证明类必须是真实素材**：`data-duty=evidence` 指向生成图（或 `used_as_evidence:true`）= `E-ASSET` BLOCK；`none` 即纯装饰，按“承担不了职责就删”处理。路线：真实素材（产品、人物、现场；核实来源、权利、肖像）｜原生图形（数值、结构、流程本身是内容）｜生成图（氛围、概念、静物）。Editorial（证据/案例照片）不被滤镜伪装成数据；Atmosphere 低对比、可被文字覆盖。文字落在图的安静区，不靠浓遮罩；文字压图的对比度看文字所在单元格/文本盒自己的真实像素 [人]，纹理过强就换图或换落区。机器只报告 `W-SEAM` / `W-BLEED` / `W-ASSET` / `W-RIGHTS` 这些可测量或可登记的事实；整组是否连贯、空间割裂（先改素材、取景、尺度、光影与材质，不用蒙版、模糊、浓重渐变掩盖）是 [人] 判断。

## 六、HTML ↔ PowerPoint 边界
文字用原生文本；简单几何、线性渐变用原生形状；数据用原生图表；复杂摄影、纹理、视觉主体用图像。不为可编辑牺牲关键表现，也不整页栅格化。
- 图片 `object-fit` / `object-position` / 祖先裁剪 → 原生图片 + `srcRect`，圆角与圆形 → 原生几何，`opacity` → 图片 alpha。
- 无法原生映射的 CSS（`mask` / `mix-blend-mode` / `backdrop-filter` / 复杂伪元素）→ 局部栅格化并写入 `RASTER-DISCLOSURE`；Canvas/WebGL → 终态截图（`W-DYNAMIC`）；图像型 PPTX 整页即图。完整映射表见 `web.md` 四。
- 局部放大请预裁成独立素材（PPT 内失去再裁切，须在交付说明披露）。融合判断见 `space-fusion.md`。
