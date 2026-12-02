#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""渲染图与几何的纯测量（MEASURE，不评价）。

输入：真实渲染出的页面 PNG（以及 plan 里的元素包围盒）。输出：数字与坐标。
本模块不读 limits.json、不读 composition 声明、不输出任何“应该 / 不足 / 过多 / 好 / 坏”。
措辞与阈值属于调用方（design_report.py）：同一个数字在不同页面里可能意味着相反的事。

量到的是“栅格化图像里哪些格子偏离页底色”，不是“内容”：
  - 它不知道一块空白是留白、是图片的天空、还是渐变底色里恰好接近页底色的部分；
  - 页底色取全页众数色：满版图、渐变背景、深浅分区的页，页底色会不具代表性，数字要对照渲染图读；
  - 占用格 = 格内偏离页底色的像素覆盖 ≥ CELL_MIN/255 的格子，细线和页码会被忽略。
这些常量是工程取值，没有对真实稿件校准；改变它们会改变所有数字。

适用条件（v26.7）：以上全部占用量测都以“页底色 = 全页众数色”为参照。满版图、渐变底、深浅分区的页，
众数色只覆盖很小一部分像素，参照本身就不成立；此时不再输出看似精确的占用数字，而是把占用类量测标为 UNAVAILABLE
（background_share 低于 BG_MIN_SHARE），由人看渲染图判断。
"""
from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Sequence, Tuple

GRID_W, GRID_H = 96, 54          # 占用网格（16:9 约 0.14 in/格；其他比例按页面等分）
INK_DELTA = 40                   # 与页底色的通道差超过它，该像素记为“偏离底色”
CELL_MIN = 20                    # 格内偏离底色的像素覆盖 ≥ 20/255（≈ 8%）才记为占用格
BG_MIN_SHARE = 0.50              # 页底色（众数色，±INK_DELTA）至少覆盖这么多像素，占用量测才有参照；工程取值，未校准
GRAY_SIZE = (640, 360)           # 灰度代理的采样尺寸（只用于比例映射，不保持宽高比也成立）

Box = Tuple[float, float, float, float]


@dataclass
class PageMeasure:
    """一页 PNG 只解码一次，所有像素量测共用它。occ / gray 不写入 JSON。"""
    png_sha256: str
    occ: List[List[bool]]
    gray: Any                    # PIL.Image, mode L
    gray_bg: int
    content_pixel_share: float   # 占用格 / 全部格
    unoccupied_cell_share: float # 未占用格 / 全部格（整页“空”的总量，含被切碎的小块）
    largest_empty_rect_share: float  # 最大全空矩形 / 全部格（只是一块，不是留白总量）
    largest_empty_rect_in: List[float]   # [x, y, w, h]，英寸，页面坐标
    zone_signature: str          # 4×3 分区占用 0/1 串（行主序）
    background_share: float      # 与页底色相差 ≤ INK_DELTA 的像素占全页比例（参照是否成立的依据）

    @property
    def reliable(self) -> bool:
        return self.background_share >= BG_MIN_SHARE

    def public(self) -> Dict[str, Any]:
        """MEASURED：全部占用量测；UNAVAILABLE：参照不成立，只给 background_share 与原因，不给伪精确数字。"""
        if not self.reliable:
            return {"status": "UNAVAILABLE", "background_share": self.background_share,
                    "reason": f"页底色（众数色）只覆盖 {self.background_share:.0%} 的像素 < {BG_MIN_SHARE:.0%}：满版图、渐变或多色分区使“偏离底色”失去参照，占用类量测不输出"}
        return {"status": "MEASURED", "background_share": self.background_share,
                "content_pixel_share": self.content_pixel_share, "unoccupied_cell_share": self.unoccupied_cell_share,
                "largest_empty_rect_share": self.largest_empty_rect_share,
                "largest_empty_rect_in": self.largest_empty_rect_in, "zone_signature": self.zone_signature}


def measure(png: Path, page_w_in: float, page_h_in: float) -> PageMeasure:
    from PIL import Image, ImageChops

    raw = Path(png).read_bytes()
    with Image.open(png) as img:
        rgb = img.convert("RGB")
        small = rgb.resize((GRID_W * 4, GRID_H * 4), Image.BOX)
        bg = max(small.getcolors(maxcolors=GRID_W * GRID_H * 16), key=lambda c: c[0])[1]
        diff = ImageChops.difference(rgb, Image.new("RGB", rgb.size, bg)).convert("L")
        cells = diff.point(lambda v: 255 if v > INK_DELTA else 0).resize((GRID_W, GRID_H), Image.BOX).tobytes()
        sd = ImageChops.difference(small, Image.new("RGB", small.size, bg)).convert("L").histogram()
        background_share = round(sum(sd[:INK_DELTA + 1]) / float(sum(sd)), 3)
        gray = rgb.convert("L").resize(GRAY_SIZE)
    occ = [[cells[r * GRID_W + c] > CELL_MIN for c in range(GRID_W)] for r in range(GRID_H)]
    total = GRID_W * GRID_H
    n_occ = sum(sum(row) for row in occ)
    area, (c0, r0, cw, rh) = largest_empty_rect(occ)
    sx, sy = page_w_in / GRID_W, page_h_in / GRID_H
    gray_bg = max(gray.getcolors(maxcolors=256), key=lambda c: c[0])[1]
    return PageMeasure(
        png_sha256=hashlib.sha256(raw).hexdigest(), occ=occ, gray=gray, gray_bg=gray_bg,
        content_pixel_share=round(n_occ / total, 3), unoccupied_cell_share=round(1 - n_occ / total, 3),
        largest_empty_rect_share=round(area / total, 3),
        largest_empty_rect_in=[round(c0 * sx, 2), round(r0 * sy, 2), round(cw * sx, 2), round(rh * sy, 2)],
        zone_signature=zone_signature(occ), background_share=background_share)


def zone_signature(occ: List[List[bool]], cols: int = 4, rows: int = 3, floor: float = 0.06) -> str:
    """4×3 分区里哪些分区占用格 ≥ 6%，行主序 0/1 串。粗粒度：同签名不等于同构图。"""
    cw, rh = len(occ[0]) // cols, len(occ) // rows
    out = []
    for r in range(rows):
        for c in range(cols):
            n = sum(occ[y][x] for y in range(r * rh, (r + 1) * rh) for x in range(c * cw, (c + 1) * cw))
            out.append("1" if n / (cw * rh) >= floor else "0")
    return "".join(out)


def largest_empty_rect(occ: List[List[bool]]) -> Tuple[int, Tuple[int, int, int, int]]:
    """最大全空矩形（直方图单调栈，O(行×列)）。返回 (格数, (列, 行, 宽, 高))；全占用返回 (0, (0,0,0,0))。
    每行末尾用一根高度 0 的哨兵列清空栈，哨兵只参与比较与出栈，不入栈。并列时取先出现者，结果确定。"""
    cols = len(occ[0]) if occ else 0
    heights = [0] * cols
    best, box = 0, (0, 0, 0, 0)
    for r, row in enumerate(occ):
        for c in range(cols):
            heights[c] = 0 if row[c] else heights[c] + 1
        stack: List[int] = []
        for c in range(cols + 1):
            cur = heights[c] if c < cols else 0
            while stack and heights[stack[-1]] >= cur:
                h = heights[stack.pop()]
                left = stack[-1] + 1 if stack else 0
                if h * (c - left) > best:
                    best, box = h * (c - left), (left, r - h + 1, c - left, h)
            if c < cols:
                stack.append(c)
    return best, box


def pixel_distance(a: PageMeasure, b: PageMeasure, block: int = 3) -> float:
    """两页占用网格的差异比例（96×54 按 3×3 合并成 32×18，块内任一格占用即记 1）。
    只说明“偏离底色的像素分布”有多接近，不说明两页的创意、内容或构图意图是否相同。"""
    def reduce(occ):
        return [any(occ[y][x] for y in range(r, min(r + block, len(occ))) for x in range(c, min(c + block, len(occ[0]))))
                for r in range(0, len(occ), block) for c in range(0, len(occ[0]), block)]
    ra, rb = reduce(a.occ), reduce(b.occ)
    return sum(x != y for x, y in zip(ra, rb)) / float(len(ra))


def zone_diff(a: PageMeasure, b: PageMeasure) -> int:
    return sum(x != y for x, y in zip(a.zone_signature, b.zone_signature))


def gray_deviation_proxy(m: PageMeasure, box: Box, page_in: Tuple[float, float]) -> float:
    """元素包围盒内 |灰度 − 页底灰度| 的均值 × 包围盒占页面面积比。
    量的是“该矩形里平均偏离页底多少灰度”，一块大而淡的图与一个小而黑的字可以得到相同的值；
    它不是视觉显著性（位置、形状、边缘、色相、运动都没有计入）。"""
    W, H = m.gray.size
    x, y, w, h = box
    x0, y0 = max(int(x / page_in[0] * W), 0), max(int(y / page_in[1] * H), 0)
    x1, y1 = min(int((x + w) / page_in[0] * W), W), min(int((y + h) / page_in[1] * H), H)
    if x1 <= x0 or y1 <= y0:
        return 0.0
    crop = m.gray.crop((x0, y0, x1, y1)).tobytes()
    dev = sum(abs(v - m.gray_bg) for v in crop) / len(crop) / 255.0
    return dev * ((x1 - x0) * (y1 - y0)) / (W * H)


def rect_gap_in(a: Sequence[float], b: Box) -> float:
    """两个 [x, y, w, h] 矩形边缘间的最短距离（相交为 0）。"""
    dx = max(b[0] - (a[0] + a[2]), a[0] - (b[0] + b[2]), 0.0)
    dy = max(b[1] - (a[1] + a[3]), a[1] - (b[1] + b[3]), 0.0)
    return math.hypot(dx, dy)


def repeated_element_offsets(entries: Sequence[Tuple[str, str, Box]]) -> List[Dict[str, Any]]:
    """跨页重复元素的几何位置差。entries = [(页 id, 元素类型, 包围盒)]；同类型且尺寸（四舍五入到 0.1 in）相同视为同一组。
    只量最大位置差，不判断“该不该对齐”。"""
    groups: Dict[Any, List[Tuple[str, Box]]] = {}
    for pid, kind, box in entries:
        groups.setdefault((kind, round(box[2], 1), round(box[3], 1)), []).append((pid, box))
    out = []
    for (kind, w, h), mem in groups.items():
        pages = sorted({m[0] for m in mem})
        if len(pages) < 2:
            continue
        off = max(math.hypot(a[1][0] - b[1][0], a[1][1] - b[1][1]) for a in mem for b in mem)
        out.append({"type": kind, "size_in": [w, h], "pages": pages, "max_offset_in": round(off, 3)})
    return out
