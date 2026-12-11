> 触发：图片、背景、材质、生成图、提示词。
# 图片与视觉资产
## §role 职责与类型
每张图只承担一个职责：解释｜证明｜展示｜营造｜叙事；承担不了就删。`asset_type`：background（空间与文字安全区）｜hero（全稿概念主体）｜illustration（独立对象，主体完整）｜atmosphere（情绪与环境）。一页最多一个主视觉；辅助图景别与主视觉不同、尺度明显更小；细节特写来自同一对象或同一光。来源 ≠ 角色 ≠ 职责：`data-asset`（来源、权利）｜`data-x-role`｜`data-duty`。
## §brief 简报与提示词
字段唯一出处 `schemas/asset_types.json`（`require` 必填；13 个字段，均有编译 / 校验消费者）。`python scripts/export.py --prompt brief.json` 编译为一条提示词：**主体｜构图与文字安全区｜光向 / 色温 / 软硬｜材质微观｜镜头（焦段 / 光圈 / 视角）｜色板 hex｜情绪｜比例｜负面约束**。默认负面：无文字、Logo、水印、塑料感、过度锐化、过度对称、反向光、肢体与结构畸形。`generation.prompt` 与简报不一致 → `W-ASSET`（NOTE）。简报改字段，不堆形容词。
## §accept 生成图入稿：先 probe，再人看
一次调用：`python scripts/probe.py img.jpg --ratio 16:9 --frame 1280x720 --ink "#FFFFFF" --palette "#E8743B,#8FA3B8" --deck-light left`（Pillow，一次读图）。输出：①`samples` → `derive({samples})`（彩度加权，剔除高光与死黑）②块方差图 → `text_safe_area` 候选（% 框）③明度梯度 → 光向估计，与整稿主光比较（≤ 45° = match；conf < .08 = 无方向，交人）④`accept.measured`：比例｜分辨率｜色板偏差 ΔE｜安全区对比度｜光向。**人只看三项**：主体正确｜材质可信｜结构无畸形（含文字伪影）。不合格最多重生成一次；边缘越过画布边 ≥ 10px，不「差一点」。
## §truth 真实与授权
生成图只能是推断 / 观点层，`data-duty=evidence` 指向生成图 = `E-ASSET` BLOCK。证明类图像不改色、不裁关键信息。授权五级：自有｜图库｜开放许可｜生成｜来源不明（不用）；`data-rights` 写级别。肖像、第三方 Logo、艺术家风格不进简报。可编辑内容（文字、数字、Logo、图表标签）永远在图外。
## §crop 取景即版面
`object-fit:cover` + `object-position` 是唯一裁切手段，导出为 PPTX `srcRect`（无法解析 `W-OBJPOS-UNPARSED`）。先标主体最小外接框与视线方向，再画安静区（明度方差小的连续面），文字只落安静区并留一字高呼吸边；用 `--screenshots` 确认主体仍在安全区。裁切偏离原图 ≥ 35% 先换图。景别阶梯：远→全→中→近→特写，相邻页至少差一档。
