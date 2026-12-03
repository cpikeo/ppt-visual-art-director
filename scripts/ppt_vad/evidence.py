from __future__ import annotations

# ===== merged from review_signals.py =====
"""设计观察信号（ADVISORY）：只产出 Observation（事实 → 证据 → 位置 → 复核问题），永不产出 HARD / SOFT。

输入是 plan 的几何与字段（不是渲染图；渲染图上的像素量测在 design_report.py）。
本模块的每个数值都是有限的代理量，不能推出“好看 / 有主次 / 有节奏 / 原创”：
  - size_proxy_in2：文字 = 字号² × 字数（em 方块面积）；图 / 图表 / 色块 = 包围盒面积。两类量纲不同，只能粗略比较尺度，
    既不是视觉重量，也不是视觉显著性（色彩、位置、对比、留白、动态都没有计入）；
  - 跨页指纹：元素类型 + 0.5 in 量化后的包围盒，相同只说明骨架相同，不说明构图雷同是缺陷。
没有任何信号 ≠ 设计合格；有信号 ≠ 设计有问题。结果只引导人 / AI 去看对应页的真实渲染。
"""

import re
from typing import Any, Dict, List, Optional, Tuple

from . import design as brief_lint
from .model import LIMITS, TEXT_TYPES, Report, all_elements, canvas, page_views

CAPS_LABEL = re.compile(r"^[A-Z][A-Z0-9 &/·.\-–—]{2,23}$")
DECOR_KINDS = ("shape", "divider", "path", "legend")


def size_proxy_in2(el: Dict[str, Any], box: Tuple[float, float, float, float]) -> float:
    kind = el.get("type")
    _x, _y, w, h = box
    if kind in TEXT_TYPES:
        pt = float(el.get("font_size") or 0) or 20.0
        chars = len(str(el.get("content") or "").replace("\n", "")) or 1
        return min(pt * pt * chars * 0.9 / 5184.0, w * h)
    if kind in ("image", "chart"):
        return w * h
    if kind == "shape":
        return w * h * (1.0 if el.get("color") else 0.0)
    return 0.0


def size_proxy_compare(focus: str, boxes: Dict[str, Any], items: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """focus 与同页“最大的其他元素”的尺寸代理值之比；无从比较返回 None。承载层（底图、色场）不参与。
    design_report 与 compile 共用，口径只此一处。"""
    prox: Dict[str, float] = {}
    for it in items:
        el = it["el"]
        eid = el.get("id")
        if el.get("overlap_allowed") and el.get("type") in ("image", "shape"):
            continue
        if eid in boxes:
            prox[eid] = size_proxy_in2(el, boxes[eid])
    others = {k: v for k, v in prox.items() if k != focus and v > 0}
    if focus not in prox or not others:
        return None
    top_id, top = max(others.items(), key=lambda kv: kv[1])
    return {"focus_in2": round(prox[focus], 3), "largest_other": top_id, "largest_other_in2": round(top, 3),
            "ratio": round(prox[focus] / top, 2)}


def _page_signals(rep: Report, page: Dict[str, Any], view: Dict[str, Any]) -> None:
    pid = str(page.get("id"))
    focus = page.get("focus_element")
    if not focus:
        return
    kind = next((e.get("type") for e in all_elements(page) if e.get("id") == focus), None)
    if kind in DECOR_KINDS:
        rep.signal("S-FOCUS-KIND", f"{pid}/{focus}", f"focus_element 指向 {kind} 类型元素",
                   "这个元素确实是本页第一眼要看的东西吗？（主角通常是文字、数字、图像或图表，但不是规则）")
    m = size_proxy_compare(focus, view["boxes"], view["items"])
    if not m:
        return
    declared = (page.get("composition") or {}).get("hero_ratio")
    below_declared = bool(declared) and m["ratio"] < float(declared)
    if m["ratio"] < 1 or below_declared:
        obs = f"主角「{focus}」的尺寸代理值 {m['focus_in2']} in²，「{m['largest_other']}」为 {m['largest_other_in2']} in²（比值 {m['ratio']}）"
        if below_declared:
            obs += f"；页面声明 hero_ratio={declared}"
        rep.signal("S-SIZE-PROXY", pid, obs,
                   "主角是否靠尺度以外的手段（位置、色彩、对比、留白、动态）成立？并列主角是否应记为 dual / multi？",
                   "文字取 字号²×字数，其他取包围盒面积；不是视觉重量，色彩与位置未计入")


def _deck_signals(rep: Report, plan: Dict[str, Any], views: List[Dict[str, Any]], cfg: Dict[str, Any]) -> None:
    pages = plan.get("pages") or []
    w, h = canvas()
    prints: List[Tuple] = []
    rule_pages: List[str] = []
    label_pages: List[str] = []
    image_use: Dict[str, List[str]] = {}
    for page, view in zip(pages, views):
        boxes, items = view["boxes"], view["items"]
        pid = str(page.get("id"))
        prints.append(tuple(sorted(
            (it["el"].get("type"), *(round(v / 0.5) for v in boxes[str(it["el"].get("id"))]))
            for it in items if boxes.get(str(it["el"].get("id"))) is not None)))
        titles = [boxes[str(e.get("id"))] for e in view["elems"] if e.get("type") == "title" and boxes.get(str(e.get("id")))]
        for el in view["elems"]:
            box = boxes.get(str(el.get("id")))
            if box is None:
                continue
            thin = el.get("type") == "divider" or (el.get("type") == "shape" and box[3] <= 0.08)
            if thin and any(tb[1] + tb[3] - 0.15 <= box[1] <= tb[1] + tb[3] + 0.5 and abs(box[0] - tb[0]) <= 0.8 and box[2] <= 3.2
                            for tb in titles):
                rule_pages.append(pid)
            if el.get("type") in TEXT_TYPES and CAPS_LABEL.match(str(el.get("content") or "").strip()):
                label_pages.append(pid)
            if el.get("type") == "image":
                image_use.setdefault(str(el.get("image_id")), []).append(pid)

    run = max(int(cfg["layout_repeat_page_runs"]), 2)
    i = 0
    while i < len(prints):
        j = i
        while j + 1 < len(prints) and prints[j + 1] == prints[i]:
            j += 1
        if j - i + 1 >= run:
            ids = [str(p.get("id")) for p in pages[i:j + 1]]
            rep.signal("S-LAYOUT-REPEAT", f"{ids[0]}–{ids[-1]}", f"连续 {len(ids)} 页的元素类型与 0.5 in 量化后的包围盒完全相同",
                       "这是同轴比较、连续数据阅读或有意建立的视觉秩序，还是同一骨架被重复使用？", f"页：{', '.join(ids)}")
        i = j + 1

    n = len(pages)
    if len(set(rule_pages)) >= max(3, int(n * cfg["rule_under_title_page_share"])):
        rep.signal("S-RULE-UNDER-TITLE", "整稿", f"{len(set(rule_pages))}/{n} 页在标题下方同一位置有细线",
                   "这条线在承担分隔 / 引导，还是逐页复制的装饰？删掉后层级与读序是否仍成立？", f"页：{', '.join(sorted(set(rule_pages)))}")
    if len(set(label_pages)) >= cfg["caps_label_pages"]:
        rep.signal("S-CAPS-LABEL", "整稿", f"{len(set(label_pages))} 页出现全大写英文短标签",
                   "它们是导航或品牌语言所需，还是模板惯性？", f"页：{', '.join(sorted(set(label_pages)))}")
    for k, v in image_use.items():
        if len(v) >= cfg["image_reuse_pages"]:
            rep.signal("S-IMAGE-REUSE", "整稿", f"素材 {k} 出现在 {len(v)} 页", "重复是有意的母题回扣，还是填充版面？", f"页：{', '.join(v)}")

    if n:
        canvas_area = max(w * h, 1e-6)
        centered = any(t.get("type") == "title" and t.get("align") == "center" for t in views[0]["elems"])
        for el in views[0]["elems"]:
            box = views[0]["boxes"].get(str(el.get("id")))
            if el.get("type") == "image" and box and box[2] * box[3] >= 0.7 * canvas_area and centered:
                rep.signal("S-OPENING", str(pages[0].get("id")), "开场页含占画布 ≥ 70% 的图片与居中标题",
                           "这个开场来自本稿的概念，还是常见开场的惯性？")
                break


def field_signals(rep: Report, lint: brief_lint.Scan) -> None:
    """字段文本 Lint 的复核信号（L-COPY / L-CARD）：消费 brief_lint.scan 的同一份结果（checks 取其 placeholder / structure）。"""
    for item in lint.lints:
        if item.kind in ("copy", "card_empty"):
            rep.signal("L-COPY" if item.kind == "copy" else "L-CARD", item.where, item.observation, item.question)


def review_signals(plan: Dict[str, Any], views: Optional[List[Dict[str, Any]]] = None,
                   lint: Optional[brief_lint.Scan] = None) -> Report:
    """页面级 + 整稿级信号。返回的 Report 只有 signals，没有 items。"""
    rep = Report()
    views = page_views(plan) if views is None else views
    for page, view in zip(plan.get("pages") or [], views):
        _page_signals(rep, page, view)
    if len(plan.get("pages") or []) >= 2:
        _deck_signals(rep, plan, views, LIMITS["evidence"])
    field_signals(rep, brief_lint.scan(plan, LIMITS["brief_lint"]) if lint is None else lint)
    return rep

# ===== merged from design_report.py =====
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""视觉证据报告（Visual Evidence & Measurement Report）。

这不是设计质量报告，也不是评分器。它做三件事：
  1. 测量：对真实渲染的页面 PNG 与 plan 几何做确定性测量（py、review_signals.py）；
  2. 陈述：把“值得看一眼”的现象写成  事实 → 证据 → 位置 → 复核问题（Observation）；
  3. 备查：生成联系表 / 灰度总览，并列出完整的人工复核范围（全部页面 + 整稿序列）。

不做：评判空白是否合理、构图是否高级、主角是否真突出、整稿是否有节奏、是否原创、材质是否真实；
不改 HTML、不生成布局动作、不豁免任何页面的审查。没有 observation ≠ 设计合格；整稿设计状态永远是 UNVERIFIED，
直到有人对完整页面集合与整稿序列签收（release.mjs --design-signoff）。

用法：python3 scripts/design_report.py --plan plan.json --shots DIR --out DIR [--json design-report.json]
退出码：0 = 已生成；2 = 输入错误。
"""

import argparse
import hashlib
import json
import math
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Sequence, Tuple

from . import model as M

# ══ 渲染图与几何的纯测量（原 spatial.py；MEASURE，不评价；唯一消费者是下方 build）══
# 渲染图与几何的纯测量（MEASURE，不评价）。
#
# 输入：真实渲染出的页面 PNG（以及 plan 里的元素包围盒）。输出：数字与坐标。
# 本模块不读 limits.json、不读 composition 声明、不输出任何“应该 / 不足 / 过多 / 好 / 坏”。
# 措辞与阈值属于调用方（design_report.py）：同一个数字在不同页面里可能意味着相反的事。
#
# 量到的是“栅格化图像里哪些格子偏离页底色”，不是“内容”：
#   - 它不知道一块空白是留白、是图片的天空、还是渐变底色里恰好接近页底色的部分；
#   - 页底色取全页众数色：满版图、渐变背景、深浅分区的页，页底色会不具代表性，数字要对照渲染图读；
#   - 占用格 = 格内偏离页底色的像素覆盖 ≥ CELL_MIN/255 的格子，细线和页码会被忽略。
# 这些常量是工程取值，没有对真实稿件校准；改变它们会改变所有数字。
#
# 适用条件（v26.7）：以上全部占用量测都以“页底色 = 全页众数色”为参照。满版图、渐变底、深浅分区的页，
# 众数色只覆盖很小一部分像素，参照本身就不成立；此时不再输出看似精确的占用数字，而是把占用类量测标为 UNAVAILABLE
# （background_share 低于 BG_MIN_SHARE），由人看渲染图判断。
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

# ══ 视觉证据报告 ══

REPORT_VERSION = 2
SCOPE = ("机器只测量可核对的事实（像素占用、最大连续空白矩形、分区签名、像素分布相似度、尺寸代理、灰度偏离代理、元素位置差）。"
         "这些数字都是有限的代理量，不代表留白是否有功能、构图是否成立、主角是否突出、整稿是否有节奏或是否原创。")

METRIC_SEMANTICS = {
    "background_share": "与页底色（全页众数色）相差 ≤ 40/255 的像素占全页比例。它是占用类量测的适用条件：低于 50%（过半页面不是底色）时参照不成立，占用类量测标 UNAVAILABLE（满版图、渐变底、多色分区）。",
    "content_pixel_share": "栅格化后偏离页底色的占用格比例。不代表页面密度是否合理；满版图/渐变底会使页底色失真。",
    "unoccupied_cell_share": "未占用格比例（含被切碎的小块）。是空格总量，不是留白设计。",
    "largest_empty_rect_share": "最大连续全空矩形占画布比例，只是一块矩形，不是整页留白总量，不代表留白有无功能。",
    "largest_empty_rect_in": "该矩形的 [x, y, w, h]（英寸，页面坐标）。",
    "zone_signature": "4×3 分区是否有内容的 0/1 串。粗粒度；相同不等于构图相同，不同不等于构图不同。",
    "size_proxy": "文字取 字号²×字数，其余取包围盒面积的比较；不是视觉重量或显著性，色彩与位置未计入。",
    "gray_deviation_proxy": "元素包围盒内与页底灰度的平均偏离 × 面积占比；不是视觉显著性。",
    "visual_similarity": "两页占用网格（32×18）的像素分布差异比例；相近不代表创意重复，不同不代表原创。",
    "repeated_element_offsets": "同类型同尺寸元素的跨页最大位置差；不代表母题使用是否正确。",
}
STATUS_VOCABULARY = {
    "MEASURED": "获得有效测量结果", "UNAVAILABLE": "无法可靠获取（原因在 reason）", "NOT_APPLICABLE": "当前场景不适用（原因在 reason）",
    "ERROR": "测量执行失败（原因在 error）；不使用默认值或猜测值顶替",
}
EVIDENCE_NOTE = ("evidence.generation / render 由本工具按事实写入；review 恒为 NOT_OBSERVED——机器无法观察作品。"
                 "REVIEWED 只在 release.mjs 校验到绑定本次渲染的有效签收后写入 release.json。")
PER_PAGE_QUESTIONS = ["构图与视觉主次是否服务本页论断？", "层级、字体与中文排版是否成立？", "图像的主体、景别、裁切与融合是否成立？",
                      "色彩、材质、光影与空间是否属于同一个世界？", "删掉每个图形元素后，重心与读序是否仍成立？"]
SEQUENCE_QUESTIONS = ["开场、推进、转折、高潮、停顿与收束是否读得出来？", "品牌与视觉系统在整稿内是否一致，母题是否被有意使用与回扣？",
                      "重复的版面是有意的秩序，还是惯性？", "概念换主题还成立吗（盲评）？是否只是行业惯例的表面变化？"]
TEXT_TYPES = M.TEXT_TYPES


def _sheet(pngs: List[Path], out: Path, gray: bool, cols: int = 3, tw: int = 384) -> None:
    from PIL import Image, ImageDraw
    th = round(tw * 9 / 16)
    for p0 in pngs:                                          # 跟随页面真实比例（4:3 / 自定义），取第一张可读的页；都不可读才用 16:9 占位
        try:
            with Image.open(p0) as im0:
                th = max(round(tw * im0.height / im0.width), 1)
            break
        except OSError:
            continue
    rows = (len(pngs) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * (tw + 12) + 12, rows * (th + 34) + 12), (24, 24, 24))
    d = ImageDraw.Draw(sheet)
    for i, p in enumerate(pngs):
        x, y = 12 + (i % cols) * (tw + 12), 12 + (i // cols) * (th + 34)
        try:
            with Image.open(p) as im:
                t = im.convert("L").convert("RGB") if gray else im.convert("RGB")
                t = t.resize((tw, th), Image.LANCZOS)
            sheet.paste(t, (x, y))
            d.text((x, y + th + 8), f"p{i + 1:02d}", fill=(220, 220, 220))
        except OSError:                                      # 不可读的页如实标出，不留一块看似“空白页”的底色
            d.rectangle((x, y, x + tw, y + th), outline=(200, 80, 80))
            d.text((x + 8, y + 8), "RENDER_FAILED", fill=(200, 80, 80))
            d.text((x, y + th + 8), f"p{i + 1:02d}", fill=(220, 220, 220))
    sheet.save(out, "PNG")


class _Obs:
    """观察收集器：事实 → 证据 → 位置 → 复核问题。"""

    def __init__(self, ids: List[str]) -> None:
        self.ids, self.items = ids, []

    def add(self, code: str, kind: str, where: str, observation: str, question: str, evidence: str = "", pages: List[str] | None = None) -> None:
        if pages is None:
            blob = f"{where} {evidence}"
            pages = [i for i in self.ids if re.search(rf"(?<![\w-]){re.escape(i)}(?![\w-])", blob)]
        self.items.append({"code": code, "kind": kind, "where": where, "pages": pages, "observation": observation,
                           "evidence": evidence, "review_question": question})


def _group_pairs(ids: List[str], pairs: List[Tuple[int, int]]) -> List[List[str]]:
    link: Dict[int, set] = {}
    for i, j in pairs:
        link.setdefault(i, set()).add(j)
        link.setdefault(j, set()).add(i)
    seen, out = set(), []
    for i in range(len(ids)):
        if i in seen or i not in link:
            continue
        stack, comp = [i], []
        while stack:
            k = stack.pop()
            if k not in seen:
                seen.add(k); comp.append(k); stack.extend(link.get(k, ()))
        out.append([ids[k] for k in sorted(comp)])
    return out


def build(plan: Dict[str, Any], shots: Path, out: Path) -> Dict[str, Any]:
    pages = plan.get("pages") or []
    views = M.page_views(plan)
    w_in, h_in = M.canvas()
    ids = [str(p.get("id")) for p in pages]
    pngs = [shots / f"slide-{i + 1:02d}.png" for i in range(len(pages))]
    missing = [str(p) for p in pngs if not p.is_file()]
    if missing:
        raise FileNotFoundError(f"缺少页面 PNG: {missing[:3]}（先运行 web_export.mjs shots）")
    ev, sim = M.LIMITS["evidence"], M.LIMITS["visual_similarity"]
    obs = _Obs(ids)
    rows, measures = [], []

    for i, (page, view, png) in enumerate(zip(pages, views, pngs)):
        pid = ids[i]
        try:
            pm = measure(png, w_in, h_in)
            measure_error = None
        except Exception as e:  # noqa: BLE001  任一页的像素读取失败只影响该页：记 ERROR，不让整份报告消失，也不用默认值顶替
            pm, measure_error = None, f"{type(e).__name__}: {e}"
        measures.append(pm if pm is not None and pm.reliable else None)
        comp = page.get("composition") or {}
        focus_id = page.get("focus_element")
        declared = {k: comp.get(k) for k in ("temperament", "negative_space", "hero_ratio", "reading_path", "exception") if comp.get(k) is not None}
        if focus_id:
            declared["focus_element"] = focus_id
        usable = pm is not None and pm.reliable
        if usable:
            box = pm.largest_empty_rect_in
            rect_txt = f"矩形 x={box[0]} y={box[1]} w={box[2]} h={box[3]} in；画布 {w_in:.2f}×{h_in:.2f} in；截图 slide-{i + 1:02d}.png"

        if usable and pm.largest_empty_rect_share >= ev["empty_rect_report_share"]:
            obs.add("V-EMPTY-RECT", "render_measure", pid,
                    f"第 {i + 1} 页最大连续空白矩形占画布约 {pm.largest_empty_rect_share:.0%}",
                    "这片空白是否用于突出主体、建立分组或形成节奏？是否符合本页叙事意图？",
                    rect_txt + f"；页面职能 {page.get('role')}")
        if usable and (comp.get("temperament") or comp.get("negative_space")):
            neg = comp.get("negative_space") or {}
            fe = next((e for e in view["elems"] if e.get("id") == focus_id and "x" in e), None)
            gap_txt = ""
            if neg.get("role") == "focus" and fe is not None:
                fb = M.rot_box((float(fe["x"]), float(fe["y"]), float(fe["w"]), float(fe["h"])), fe.get("rotation"))
                gap_txt = f"；最大空白矩形与 {focus_id} 包围盒的最短距离 {rect_gap_in(box, fb):.2f} in"
            obs.add("V-DECLARED-SPACE", "render_measure+declaration", pid,
                    f"页面声明 temperament={comp.get('temperament')}、negative_space={neg.get('role')}；测得内容像素占比 {pm.content_pixel_share:.0%}，最大空白矩形 {pm.largest_empty_rect_share:.0%}",
                    "这一页读起来像声明的那样吗？声明与实际观感不一致时，应改声明还是改页面？",
                    rect_txt + gap_txt)

        size_proxy = {"status": "NOT_APPLICABLE", "reason": "本页没有声明 focus_element（data-focus-el），无从指定比较对象"}
        if focus_id:
            m = size_proxy_compare(focus_id, view["boxes"], view["items"])
            size_proxy = {"status": "MEASURED", **m} if m else {"status": "UNAVAILABLE", "reason": f"{focus_id} 没有几何或本页没有可比较的其他元素"}
        weights: Dict[str, float] = {}
        if usable:
            for it in view["items"]:
                el = it["el"]
                if el.get("overlap_allowed") and el.get("type") in ("image", "shape"):
                    continue
                b = view["boxes"].get(el.get("id"))
                if b is not None and el.get("type") in TEXT_TYPES + ("image", "chart"):
                    weights[str(el.get("id"))] = gray_deviation_proxy(pm, b, (w_in, h_in))
        if not focus_id:
            gray_info = {"status": "NOT_APPLICABLE", "reason": "本页没有声明 focus_element"}
        elif not usable:
            gray_info = {"status": "ERROR", "error": measure_error} if measure_error else {"status": "UNAVAILABLE", "reason": "页底色参照不成立，灰度偏离无从计算"}
        elif focus_id in weights and len(weights) > 1:
            ranked = sorted(weights.items(), key=lambda kv: -kv[1])
            rank = [k for k, _ in ranked].index(focus_id) + 1
            gray_info = {"status": "MEASURED", "focus_rank": rank, "of": len(ranked), "focus_value": round(weights[focus_id], 4),
                         "top": ranked[0][0], "top_value": round(ranked[0][1], 4)}
            if rank > 1:
                obs.add("V-GRAY-PROXY", "render_measure", pid,
                        f"灰度偏离代理值：声明主角 {focus_id} 排第 {rank}/{len(ranked)}（{weights[focus_id]:.4f}），最大者 {ranked[0][0]}（{ranked[0][1]:.4f}）",
                        "在灰度总览里，层级与读序是否仍然成立？主角是否依赖色相而不是明度（这有时是有意的）？",
                        "代理值 = 元素包围盒内平均灰度偏离 × 面积占比；grayscale-sheet.png")
        else:
            gray_info = {"status": "UNAVAILABLE", "reason": f"{focus_id} 没有几何或本页没有可比较的其他元素"}
        if pm is None:
            page_meas: Dict[str, Any] = {"status": "ERROR", "error": measure_error}
        else:
            page_meas = pm.public()
        rows.append({"page": i + 1, "id": pid, "role": page.get("role"), "png_sha256": pm.png_sha256 if pm else None, "declared": declared,
                     "evidence": {"generation": "GENERATED", "render": "RENDERED" if pm else "RENDER_FAILED", "review": "NOT_OBSERVED"},
                     "measurements": {**page_meas, "size_proxy": size_proxy, "gray_deviation_proxy": gray_info}})

    # 相邻页：像素分区签名连续相近（只描述现象）
    run, i = int(ev["layout_repeat_run"]), 0
    near_adj = lambda a, b: a is not None and b is not None and zone_diff(a, b) <= ev["layout_repeat_zone_diff"] and abs(a.content_pixel_share - b.content_pixel_share) <= ev["layout_repeat_content_share_diff"]
    while i < len(measures):
        j = i
        while j + 1 < len(measures) and near_adj(measures[i], measures[j + 1]):
            j += 1
        if measures[i] is not None and j - i + 1 >= run:
            obs.add("V-LAYOUT-REPEAT", "render_measure", f"{ids[i]}–{ids[j]}",
                    f"第 {i + 1}–{j + 1} 页的 4×3 分区签名相同或只差 {ev['layout_repeat_zone_diff']} 个分区，且内容像素占比相差 ≤ {ev['layout_repeat_content_share_diff']:.0%}",
                    "这种重复是否来自连续比较、数据阅读或有意建立的视觉秩序？还是同一骨架被惯性重复？",
                    f"页：{', '.join(ids[i:j + 1])}；签名 {measures[i].zone_signature}；contact-sheet.png", pages=ids[i:j + 1])
        i = j + 1

    # 像素分布相似度
    n = len(ids)
    near_pairs, group_pairs, near_idx = [], [], []
    for a in range(n):
        for b in range(a + 1, n):
            if measures[a] is None or measures[b] is None:
                continue
            d = pixel_distance(measures[a], measures[b])
            if d <= sim["near_pair_distance"]:
                near_pairs.append({"a": ids[a], "b": ids[b], "distance": round(d, 3)}); near_idx.append((a, b))
            if d <= sim["group_distance"]:
                group_pairs.append((a, b))
    for grp in _group_pairs(ids, near_idx):
        dmax = max(p["distance"] for p in near_pairs if p["a"] in grp and p["b"] in grp)
        obs.add("V-VISUAL-SIM", "render_measure", "、".join(grp),
                f"{'、'.join(grp)} 的栅格化像素分布差异 ≤ {dmax:.1%}（报告阈值 {sim['near_pair_distance']:.0%}）",
                "相似是有意的同构（对比、序列、母题），还是不同内容套用了同一种视觉处理？",
                "32×18 占用网格逐格比较；contact-sheet.png", pages=grp)
    groups = _group_pairs(ids, group_pairs)
    entries = [(pid, el.get("type"), v["boxes"][el.get("id")]) for pid, v in zip(ids, views) for el in (it["el"] for it in v["items"])
               if el.get("type") in ("shape", "divider") and el.get("id") in v["boxes"]]
    offsets = repeated_element_offsets(entries)
    for o in offsets:
        o["status"] = "same_position" if o["max_offset_in"] <= sim["position_offset_same_in"] else "slight_offset" if o["max_offset_in"] <= sim["position_offset_drift_in"] else "varies"
        if o["status"] == "slight_offset":
            obs.add("V-POSITION-OFFSET", "plan_geometry", "/".join(o["pages"]),
                    f"同类型同尺寸元素（{o['type']} {o['size_in'][0]}×{o['size_in'][1]} in）跨页最大位置差 {o['max_offset_in']} in（> {sim['position_offset_same_in']} in，≤ {sim['position_offset_drift_in']} in）",
                    "这是有意的位移，还是想对齐但没对齐？母题是否应保持同位？", f"页：{', '.join(o['pages'])}", pages=o["pages"])

    # plan 几何 / 字段层面的复核信号（review_signals.py、brief_lint.py）
    sig = review_signals(plan, views)
    for o in sig.signals:
        kind = "field_lint" if o.code.startswith("L-") else "plan_geometry"
        obs.add(o.code, kind, o.where, o.observation, o.question, o.evidence)

    # Story Spine：字段记录与分布
    spine = [{"page": k + 1, "id": ids[k], "role": p.get("role"), "claim": p.get("claim"), "weight": p.get("weight")} for k, p in enumerate(pages)]
    ws = [s["weight"] for s in spine if s["weight"]]
    if n >= 3:
        if not ws:
            obs.add("V-SPINE-FIELDS", "record", "整稿", "没有任何页写 data-weight", "整稿的高潮与停顿是否已在别处（叙事大纲）规划？", pages=[])
        else:
            if len(ws) < n:
                obs.add("V-SPINE-FIELDS", "record", "整稿", f"{n - len(ws)} 页没有有效 data-weight", "这些页在整稿节奏里承担什么分量？", pages=[ids[k] for k, s in enumerate(spine) if not s["weight"]])
            elif len(set(ws)) == 1:
                obs.add("V-SPINE-SHAPE", "record", "整稿", f"所有页 data-weight 都是 {ws[0]}", "这是有意的匀速，还是尚未区分轻重？", pages=[])
            elif sum(1 for x in ws if x >= 4) > n / 2:
                obs.add("V-SPINE-SHAPE", "record", "整稿", f"过半页 data-weight ≥ 4（{sum(1 for x in ws if x >= 4)}/{n}）", "整稿的高潮是否仍然可辨？", pages=[])
        if spine[0]["role"] != "open":
            obs.add("V-SPINE-FIELDS", "record", ids[0], f"首页职能记录为 {spine[0]['role']}，不是 open", "这份稿是否不需要建立问题？", pages=[ids[0]])
        if spine[-1]["role"] not in ("close", "hold"):
            obs.add("V-SPINE-FIELDS", "record", ids[-1], f"末页职能记录为 {spine[-1]['role']}，不是 close / hold", "整稿是否有收束？", pages=[ids[-1]])

    out.mkdir(parents=True, exist_ok=True)
    _sheet(pngs, out / "contact-sheet.png", False)
    _sheet(pngs, out / "grayscale-sheet.png", True)

    attention = []
    for r in rows:
        mine = [o for o in obs.items if r["id"] in o["pages"]]
        if mine:
            attention.append({"page": r["page"], "id": r["id"], "observation_codes": [o["code"] for o in mine]})
    return {
        "version": REPORT_VERSION, "kind": "visual-evidence-report", "deck_id": plan.get("deck_id"), "scope": SCOPE,
        "status": "UNVERIFIED",
        "status_note": "设计质量只能由人 / AI 对真实渲染的完整页面集合与整稿序列签收；本报告没有任何通过 / 不通过的含义，observations 为空也不等于合格。",
        "metric_semantics": METRIC_SEMANTICS, "status_vocabulary": STATUS_VOCABULARY,
        "pages": rows,
        "visual_similarity": {"grid": "32x18", "near_pairs": near_pairs, "groups": groups, "repeated_element_offsets": offsets},
        "story_spine": spine,
        "observations": obs.items,
        "attention_list": attention,
        "review_scope": {
            "note": "attention_list 只是机器额外点名的页，不决定哪些页可以免于审查。签收必须覆盖下列全部页面与整稿序列。",
            "pages": ids, "per_page_questions": PER_PAGE_QUESTIONS, "sequence_questions": SEQUENCE_QUESTIONS,
            "originality": "原创性不由像素或字段判断：靠内容理解、概念分析、行业惯例识别、反事实测试与人工盲评（references/review.md）。",
        },
        "evidence_note": EVIDENCE_NOTE,
        "artifacts": {"contact_sheet": "contact-sheet.png", "grayscale_sheet": "grayscale-sheet.png"},
    }


def main(argv=None) -> int:
    M.utf8_stdio()
    ap = argparse.ArgumentParser(description="视觉证据报告（只测量与陈述，不评分）")
    ap.add_argument("--plan", required=True)
    ap.add_argument("--shots", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--json", default=None)
    a = ap.parse_args(argv)
    try:
        plan = json.load(open(a.plan, encoding="utf-8"))
        M.set_page(plan.get("page"))     # 页面几何以 plan 为准（4:3 / 自定义），旧版漏了这一步，非 16:9 稿的英寸换算会错
        rep = build(plan, Path(a.shots), Path(a.out))
    except (OSError, ValueError, FileNotFoundError) as e:
        print(f"ERROR {e}", file=sys.stderr)
        return 2
    dest = Path(a.json) if a.json else Path(a.out) / "design-report.json"
    dest.write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
    for o in rep["observations"]:
        print(f"NOTE  {o['code']:18} {o['where']}: {o['observation'][:110]}")
    print(f"EVIDENCE status={rep['status']} pages={len(rep['pages'])} observations={len(rep['observations'])} attention_pages={len(rep['attention_list'])}（全部 {len(rep['pages'])} 页仍须人工复核）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
