#!/usr/bin/env python3
"""web/archetypes.svg：16 个原型缩略图（symbol，viewBox 1280×720）。区块坐标 = archetypes.css 的默认参数换算值。python dev/gen_thumbs.py"""
from pathlib import Path
M, CX, G = 96, 92, 16
def col(k): return M + k * CX
def cw(n): return n * CX - G
Z = {  # 名称: [(x, y, w, h, 角色)]；角色 h=主体 t=文字 c=图表 l=线 b=底
 "golden-l": [(0, 0, 456, 720, "h"), (504, 96, 680, 528, "t")], "golden-r": [(824, 0, 456, 720, "h"), (96, 96, 680, 528, "t")],
 "thirds": [(240, 120, 368, 240, "h"), (896, 480, 288, 200, "t")], "axis96": [(96, 72, cw(7), 144, "t"), (96, 304, cw(6), 200, "t"), (96, 616, 1088, 24, "t")],
 "throughline": [(732, 0, 2, 720, "l"), (96, 96, 588, 400, "t"), (780, 96, 404, 400, "t")], "bleed-crop": [(-96, -72, 824, 560, "h"), (col(7), 392, cw(5), 200, "t")],
 "offset": [(648, 216, 536, 408, "h"), (96, 96, cw(5), 240, "t")], "negative": [(96, 408, 384, 216, "h"), (1280 - 96 - cw(4), 96, cw(4), 160, "t")],
 "depth3": [(0, 0, 1280, 720, "b"), (320, 160, 640, 400, "h"), (-48, 552, 420, 200, "h"), (96, 96, cw(5), 200, "t")], "giant-num": [(96, 120, 560, 232, "t"), (496, 160, 220, 96, "t"), (104, 400, cw(6), 160, "t")],
 "chart-callout": [(96, 72, cw(7), 144, "t"), (96, 232, cw(8), 408, "c"), (col(8) + G, 296, cw(4) - G, 208, "t")],
 "multiples-2x3": [(96, 56, cw(8), 96, "t")] + [(col(4 * c), y, cw(4), 224, "c") for y in (176, 440) for c in range(3)],
 "chart-on-image": [(0, 0, 1280, 720, "b"), (col(5), 120, cw(7), 472, "c"), (96, 96, cw(4), 200, "t")],
 "diagonal-split": [(96, 96, 340, 240, "t"), (800, 480, 380, 160, "t")],
 "timeline-thru": [(0, 360, 1280, 2, "l")] + [(col(3 * i), 152 if i % 2 == 0 else 384, cw(3), 192, "t") for i in range(4)],
 "before-after": [(96, 56, cw(8), 80, "t"), (96, 160, cw(5), 400, "c"), (col(5), 160, cw(7), 400, "c"), (96, 592, 1088, 48, "t")],
}
FILL = {"h": ".55", "t": ".18", "c": ".32", "l": ".6", "b": ".1"}
out = ['<svg xmlns="http://www.w3.org/2000/svg" style="display:none"><!-- 由 dev/gen_thumbs.py 生成：<svg viewBox="0 0 1280 720"><use href="web/archetypes.svg#arch-golden-l"/></svg> -->']
for k, zs in Z.items():
    body = "".join(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="currentColor" fill-opacity="{FILL[r]}"/>' for x, y, w, h, r in zs)
    extra = '<polygon points="0,0 768,0 512,720 0,720" fill="currentColor" fill-opacity=".55"/><polygon points="768,0 1280,0 1280,720 512,720" fill="currentColor" fill-opacity=".1"/>' if k == "diagonal-split" else ""
    frame = '<rect width="1280" height="720" fill="none" stroke="currentColor" stroke-opacity=".3" stroke-width="4"/>'
    out.append(f'<symbol id="arch-{k}" viewBox="0 0 1280 720">{frame}{extra}{body}</symbol>')
out.append("</svg>")
Path(__file__).resolve().parent.parent.joinpath("web/archetypes.svg").write_text("\n".join(out) + "\n", "utf-8"); print(len(Z), "thumbs")
