> 何时读：用到图片、背景、材质；与此无关时跳过。

# 图片与视觉资产

一张对的图抵十段文字，一张错的图让整稿掉价。整稿光色世界见 `design.md` 二，导出降级见 `web.md` 四。

## 一、三个维度，互不替代
| 维度 | 回答 | HTML 写法 |
| --- | --- | --- |
| 来源 | 从哪来、权利归谁 | `data-asset='{"source","reference","generation":{tool,prompt,brief:{intent,quiet_zone,reject[]}},"used_as_evidence"}'` `data-rights` |
| 角色 | 在版面里是什么 | `data-x-role`：`background texture hero subject illustration icon detail` |
| 职责 | 删掉它损失什么 | `data-duty`：`evidence structure identity atmosphere mood material none` |

来源不能由角色推断：`data-duty=evidence` **只能**指向真实素材，生成图作证据 `E-ASSET`。`none` 即纯装饰（`W-ASSET`），说不出删掉的损失就删。素材路线：真实素材（产品、人物、现场；核实来源、权利、肖像隐私）｜原生图形（数值、结构、流程本身是内容，不进素材登记）｜生成图（氛围、概念、静物）。

## 二、简报与图像世界 [人]
生成图先写简报：**图像世界**（光、景别、材质、色域、颗粒，同 `design.md` 二）、构图（主体偏置、留出安静区）、用途（职责）、**禁区**（不要的东西）。一份稿一套简报模板，只换主体。一致性检查：整稿的图排在一起，光向连得成线吗？色温同一个世界吗？主体尺度在跳吗？图不对时改简报，不改形容词。文字落在图的安静区，不靠浓遮罩；文字压图的对比度是 [机] 实测像素（`I-CONTRAST` `W-CONTRAST`），纹理过强 `W-BUSY`。

## 三、裁切与调色（已接通 HTML）
- `data-crop-zoom="1–8"` + `object-position`：围绕焦点在 cover 窗内等比放大，导出为原生 `srcRect`（PowerPoint 内可继续调裁切）。局部来自同一素材才是“远近”；放大后有效 ppi 须 ≥ 72（`W-PPI`），故意放大不再报 `W-CROP`。
- `data-duotone="#暗,#亮"`：把图映射到整稿墨色与强调色之间，让图并入色域；先改裁切与选图，再用 duotone，不用整页滤镜。
- 不再支持：蒙版预设、柔边、圆形图（HTML `mask` / `border-radius` 的图会触发整元素栅格并披露 `W-RASTER`）。需要斜切/圆形，先用预渲染图（`data-x="raster"` 或在素材里裁好）。

## 四、融合量测 [机]
`S-IMAGE-TONE`（复核信号，不是警告，不影响门禁）只量同页图的明度 L*、冷暖 b*、色度 C*（承载层 `background` 不参与明度与色度比较）；有意差异写 `data-exception`，已声明则不再提示。**它不代表好看**，由人签收。
