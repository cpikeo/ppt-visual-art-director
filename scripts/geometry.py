# -*- coding: utf-8 -*-
"""页面几何与单位：页面解析（resolve_page）、px/in/EMU、盒子运算、图片 Fit/Fill/Stretch 裁切（crop_geometry / media_box）。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple
from contract import EMU, LIMITS
from color import mix_toward, page_bg


Box = Tuple[float, float, float, float]

# ---------------------------------------------------------------- 页面几何（唯一权威）
# 页面尺寸只有一处定义：plan.page（缺省 = limits.json canvas.default）。resolve_page 校验范围，
# set_page 在 load_plan 时设定本进程的当前页面；canvas / canvas_px / canvas_emu / px 都只读这里。
# Node 侧 scripts/page.mjs 是同一规则的镜像，tests/test_page_contract 做跨语言对拍。
PX_PER_IN: int = LIMITS["canvas"]["px_per_in"]

EMU_PER_PX: int = int(EMU) // PX_PER_IN

_PAGE: List[int] = [LIMITS["canvas"]["default"]["width_px"], LIMITS["canvas"]["default"]["height_px"]]

def resolve_page(spec: Optional[Dict[str, Any]]) -> Tuple[int, int]:
    """plan.page → (width_px, height_px)。None = 默认；非法抛 ValueError（load_plan 转 E-SCHEMA）。"""
    cv = LIMITS["canvas"]
    if spec is None:
        return cv["default"]["width_px"], cv["default"]["height_px"]
    if not isinstance(spec, dict):
        raise ValueError("page 必须是 {width_px, height_px}")
    vals = []
    for k in ("width_px", "height_px"):
        v = spec.get(k)
        if isinstance(v, bool) or not isinstance(v, int) or not cv["min_px"] <= v <= cv["max_px"]:
            raise ValueError(f"page.{k} 必须是 {cv['min_px']}–{cv['max_px']} 的整数，得到 {v!r}")
        vals.append(v)
    return vals[0], vals[1]

def set_page(spec: Optional[Dict[str, Any]]) -> Tuple[int, int]:
    _PAGE[0], _PAGE[1] = resolve_page(spec)
    return canvas_px()

def canvas_px() -> Tuple[int, int]:
    return _PAGE[0], _PAGE[1]

def canvas_emu() -> Tuple[int, int]:
    return _PAGE[0] * EMU_PER_PX, _PAGE[1] * EMU_PER_PX

def canvas() -> Tuple[float, float]:
    """页面英寸尺寸，由 EMU 推出——compile 页面、checks 出界、verify 渲染页尺寸的唯一来源。"""
    w, h = canvas_emu()
    return w / EMU, h / EMU

def presentation_format(w: Optional[int] = None, h: Optional[int] = None) -> str:
    """docProps/app.xml 的 PresentationFormat：由页面几何推出（16:9 → Widescreen，4:3 → On-screen Show (4:3)，其余 Custom）。
    compile.py（含 image-deck 模式）共用；不再有固定值。"""
    if w is None or h is None:
        w, h = canvas_px()
    if w * 9 == h * 16:
        return "Widescreen"
    if w * 3 == h * 4:
        return "On-screen Show (4:3)"
    return "Custom"

def page_label() -> str:
    """16:9 / 4:3 / 自定义时的 W×H，仅用于报告。"""
    from math import gcd
    w, h = canvas_px()
    g = gcd(w, h)
    rw, rh = w // g, h // g
    return f"{rw}:{rh}" if max(rw, rh) <= 21 else f"{w}×{h}"

def px(inches: float) -> float:
    """英寸 → 设计像素（96 px/in）。"""
    return inches * PX_PER_IN

def explicit_box(el: Dict[str, Any]) -> Optional[Box]:
    if all(k in el for k in ("x", "y", "w", "h")):
        return (float(el["x"]), float(el["y"]), float(el["w"]), float(el["h"]))
    return None

def anchor_point(box: Box, anchor: str, at: float = 0.5) -> Tuple[float, float]:
    x, y, w, h = box
    t = min(max(at, 0.0), 1.0)
    if anchor == "left":
        return x, y + h * t
    if anchor == "right":
        return x + w, y + h * t
    if anchor == "top":
        return x + w * t, y
    if anchor == "bottom":
        return x + w * t, y + h
    return x + w / 2.0, y + h / 2.0

def rotated_ancestors(page: Dict[str, Any]) -> Dict[str, Tuple[str, ...]]:
    """每个元素身上带旋转的祖先组，用于判断锚点会不会被组旋转带走。"""
    out: Dict[str, Tuple[str, ...]] = {}

    def walk(items: List[Dict[str, Any]], chain: Tuple[str, ...]) -> None:
        for el in items:
            eid = str(el.get("id"))
            out[eid] = chain
            if el.get("type") == "group":
                nxt = chain + (eid,) if float(el.get("rotation") or 0) else chain
                walk(el.get("elements") or [], nxt)

    walk(page.get("elements") or [], ())
    return out

def flatten(page: Dict[str, Any]) -> List[Dict[str, Any]]:
    """声明顺序展开：group 子元素就地展开并带上 group id，供校验与查背景用。"""
    out: List[Dict[str, Any]] = []

    def walk(items: List[Dict[str, Any]], gid: Optional[str]) -> None:
        for el in items:
            if el.get("type") == "group":
                walk(el.get("elements") or [], el.get("id"))
            else:
                out.append({"el": el, "group": gid})

    walk(page.get("elements") or [], None)
    return out

def union_box(boxes: List[Box]) -> Optional[Box]:
    if not boxes:
        return None
    x0 = min(b[0] for b in boxes)
    y0 = min(b[1] for b in boxes)
    x1 = max(b[0] + b[2] for b in boxes)
    y1 = max(b[1] + b[3] for b in boxes)
    return (x0, y0, x1 - x0, y1 - y0)

def all_elements(page: Dict[str, Any]) -> List[Dict[str, Any]]:
    """页内全部元素，含 group 自身与其子元素（id 引用与锚点解析用这一份）。"""
    out: List[Dict[str, Any]] = []

    def walk(items: List[Dict[str, Any]]) -> None:
        for el in items:
            out.append(el)
            if el.get("type") == "group":
                walk(el.get("elements") or [])

    walk(page.get("elements") or [])
    return out

def intersection(a: Box, b: Box) -> Tuple[float, float]:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix = max(0.0, min(ax + aw, bx + bw) - max(ax, bx))
    iy = max(0.0, min(ay + ah, by + bh) - max(ay, by))
    return ix, iy

def substantive_overlap(a: Box, b: Box) -> bool:
    ix, iy = intersection(a, b)
    if min(ix, iy) < LIMITS["geometry"]["overlap_min_edge_in"]:
        return False
    area = ix * iy
    smaller = min(a[2] * a[3], b[2] * b[3])
    if smaller <= 0:
        return False
    return area >= LIMITS["geometry"]["overlap_area_sq_in"] and area / smaller >= LIMITS["geometry"]["overlap_ratio"]

CARRIERS = ("shape", "divider", "path")

def resolve_bg(page: Dict[str, Any], target: Dict[str, Any]) -> Optional[str]:
    """文字实际落在什么颜色上：页面底色 + 其下覆盖 ≥90% 的色块；其下有图则无法静态判定。"""
    base = page_bg(page)
    box = explicit_box(target)
    if box is None:
        return base
    area = max(box[2] * box[3], 1e-6)
    for item in flatten(page):
        el = item["el"]
        if el is target:
            break
        below = explicit_box(el)
        if below is None or el.get("type") not in ("shape", "divider", "image"):
            continue
        ix, iy = intersection(below, box)
        cover = ix * iy / area
        if el["type"] == "image" and cover >= 0.6:
            return None
        if el["type"] not in ("shape", "divider") or cover < 0.9:
            continue
        if el.get("gradient"):
            return None
        alpha = float(el.get("fill_alpha", 1.0))
        color = str(el.get("color") or LIMITS["defaults"]["background"]).upper()
        base = color if alpha >= 0.999 else mix_toward(base, color, alpha)
    return base

def corner_adj(radius_in: float, w: float, h: float) -> int:
    """圆角半径 → adj（短边的百分比，0.5 即胶囊）。编译与核验共用这一个换算。"""
    short = max(min(w, h), 1e-6)
    return int(round(min(max(radius_in / short, 0.0), 0.5) * 100000))

FIT_MODES = ("fill", "fit", "stretch")

def crop_geometry(src_w: float, src_h: float, w: float, h: float, focus: Optional[Dict[str, float]],
                  zoom: Optional[float] = None, fit: str = "fill"):
    """cover 裁切窗（左右上下各裁掉的比例）。`zoom`（≥1，`crop_zoom`）在 cover 窗内再等比放大：
    同一张素材既做整体、又做局部细节。裁窗在源图里的左缘 = (1 − 窗宽) × focus，即 focus 点在窗内的相对位置
    不随放大改变——cover 窗只是 zoom=1 的特例，所以只有这一份算法，compile / verify / 量测共用。"""
    if fit != "fill":   # fit / stretch 不裁切：fit 靠 media_box 缩小绘制框，stretch 铺满框
        return 0.0, 0.0, 0.0, 0.0
    fx = 0.5 if not focus else float(focus.get("x", 0.5))
    fy = 0.5 if not focus else float(focus.get("y", 0.5))
    z = max(float(zoom), 1.0) if zoom else 1.0
    src_ratio, dst_ratio = src_w / src_h, w / h
    win_w = win_h = 1.0
    if src_ratio > dst_ratio:
        win_w = dst_ratio / src_ratio
    elif src_ratio < dst_ratio:
        win_h = src_ratio / dst_ratio
    win_w, win_h = win_w / z, win_h / z
    l, t = (1 - win_w) * fx, (1 - win_h) * fy
    return l, 1 - l - win_w, t, 1 - t - win_h

def media_box(src_w: float, src_h: float, box: Box, fit: str = "fill",
              focus: Optional[Dict[str, float]] = None) -> Box:
    """图片实际绘制框（与 crop_geometry 成对，Web / Python / PPTX 同一解释）。
    fill / stretch：绘制框 = 声明框（fill 靠裁切，stretch 靠非等比拉伸）；
    fit：保持比例完整显示，缩小到框内，并按 focus（object-position）对齐，不裁切。"""
    x, y, w, h = box
    if fit != "fit" or src_w <= 0 or src_h <= 0:
        return box
    s = min(w / src_w, h / src_h)
    dw, dh = src_w * s, src_h * s
    fx = 0.5 if not focus else float(focus.get("x", 0.5))
    fy = 0.5 if not focus else float(focus.get("y", 0.5))
    return (x + (w - dw) * fx, y + (h - dh) * fy, dw, dh)

def rot_box(box: Box, rotation: Any) -> Box:
    """旋转后的外接框。声明的框是没转过的，页角与遮挡要按真实占位算。

    外接框的两边是 |w·cos| + |h·sin| 与 |w·sin| + |h·cos|：只用 cos/sin 会把
    100°–170° 这一类角度算成负数宽度。
    """
    import math

    if not rotation:
        return box
    x, y, w, h = box
    a = math.radians(float(rotation) % 180)
    c, s = abs(math.cos(a)), abs(math.sin(a))
    nw, nh = w * c + h * s, w * s + h * c
    return (x + w / 2 - nw / 2, y + h / 2 - nh / 2, nw, nh)
