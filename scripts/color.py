# -*- coding: utf-8 -*-
"""色彩：sRGB 相对亮度、WCAG 对比度、CIELAB、混色；三层色彩系统（color_system）与图表取色的唯一解析（resolve_chart_colors；web/chart.js 为同一算法的浏览器端实现，audit 逐图比对）。"""
from __future__ import annotations

import re as _re
from typing import Any, Dict, List, Optional, Tuple

from .core import LIMITS


def hex_rgb(hex_color: str) -> Tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)

def rel_luminance(hex_color: str) -> float:
    return _lum_rgb(hex_rgb(hex_color))

def contrast_ratio(a: str, b: str) -> float:
    la, lb = rel_luminance(a), rel_luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)

def contrast_limit(size_pt: float, bold: bool = False) -> float:
    """文字对比度门槛（WCAG 口径，唯一实现）：≥ large_pt，或粗体 ≥ large_bold_pt 算大字。web_audit.py 读同一份 limits.json。"""
    c = LIMITS["contrast"]
    return c["large"] if size_pt >= c["large_pt"] or (bold and size_pt >= c["large_bold_pt"]) else c["normal"]

def mix_toward(fg: str, bg: str, t: float) -> str:
    """把 fg 向 bg 混合 t（0=原色，1=bg），只用于图表退隐色。"""
    fa, ba = hex_rgb(fg), hex_rgb(bg)
    out = [round(a + (b - a) * t) for a, b in zip(fa, ba)]
    return "#" + "".join(f"{v:02X}" for v in out)

def is_dark(hex_color: str) -> bool:
    return rel_luminance(hex_color) < LIMITS["contrast"]["dark_background_luminance"]

def page_bg(page: Dict[str, Any]) -> str:
    return (page.get("background") or LIMITS["defaults"]["background"]).upper()

def deck_palette(plan: Dict[str, Any]) -> List[str]:
    return [c.upper() for c in (plan.get("palette") or LIMITS["defaults"]["palette"])]

def lightness(hex_color: str) -> float:
    """CIE L*（0–100）：颜色转成灰度后的感知明度。灰度打印、投影与色觉差异下，区分系列靠的是它。"""
    y = rel_luminance(hex_color)
    return 116.0 * (y ** (1 / 3)) - 16.0 if y > 216 / 24389 else y * 24389 / 27

def _lab(rgb: Tuple[int, int, int]) -> Tuple[float, float, float]:
    """sRGB → CIELAB（D65）。图像世界指纹只需要 L*、b*、色度，不引入色彩管理。"""
    r, g, b = (_LIN[v] for v in rgb)
    x, y, z = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, LUMA[0] * r + LUMA[1] * g + LUMA[2] * b, \
              (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    fx, fy, fz = f(x), f(y), f(z)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)

# 相对亮度系数与 sRGB 线性化阈值只在 limits.json color；浏览器审计（web_audit.py）读同一份。
LUMA = tuple(LIMITS["color"]["luma"])

_SRGB_T = LIMITS["color"]["srgb_linear_threshold"]

_LIN = [((v / 255.0) / 12.92 if v / 255.0 <= _SRGB_T else (((v / 255.0) + 0.055) / 1.055) ** 2.4) for v in range(256)]

def _lum_rgb(rgb: Tuple[int, int, int]) -> float:
    return LUMA[0] * _LIN[rgb[0]] + LUMA[1] * _LIN[rgb[1]] + LUMA[2] * _LIN[rgb[2]]

def luma_weighted(rgb) -> float:
    """gamma 编码值的加权灰度（0–255 量纲，非线性光）：图像纹理 / 灰度代理用，系数与 rel_luminance 同源。"""
    return LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2]

_HEX = _re.compile(r"^#[0-9A-Fa-f]{6}$")

NEUTRAL_FAMILIES = ("environment", "structure", "text", "material")

# 定义性约束：WCAG 2.x 1.4.3（文字 4.5:1）与 1.4.11（图形对象 3:1）；其余一律 NOTE（设计判断，机器不替代）。
EVENT_MIN_CONTRAST = 3.0

def color_system_of(plan: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """整稿色彩系统的唯一入口：brief.system.color_system（HTML 的 deck-meta 与 plan 同一结构）。"""
    return (((plan.get("brief") or {}).get("system") or {}).get("color_system")) or None

def _flat_tokens(cs: Dict[str, Any]) -> List[Tuple[str, str]]:
    out: List[Tuple[str, str]] = []
    for layer in ("world", "structure", "event"):
        for k, v in (cs.get(layer) or {}).items():
            if isinstance(v, str) and _HEX.match(v):
                out.append((f"{layer}.{k}", v.upper()))
    for fam, toks in (cs.get("neutrals") or {}).items():
        for k, v in (toks or {}).items():
            if isinstance(v, str) and _HEX.match(v):
                out.append((f"neutrals.{fam}.{k}", v.upper()))
    return out

def color_system_problems(cs: Dict[str, Any]) -> List[Tuple[str, str, str]]:
    """色彩系统的工程核验 → [(BLOCK|NOTE, code, message)]。只验证色值、对比度与映射事实；
    品牌辨识度、色彩与概念是否一致、是否有原创性只有 [人] 能判断，这里不输出任何美学结论。"""
    out: List[Tuple[str, str, str]] = []
    bad = [n for n, v in _iter_color_values(cs) if not _HEX.match(str(v))]
    if bad:
        return [("BLOCK", "C-FORMAT", f"色值必须是 #RRGGBB：{', '.join(bad[:6])}")]
    bg = ((cs.get("world") or {}).get("background") or "#FFFFFF").upper()
    dark_lum = LIMITS["contrast"]["dark_background_luminance"]
    actual = "dark" if rel_luminance(bg) < dark_lum else "light"
    if cs.get("mode") and cs["mode"] != actual:
        out.append(("BLOCK", "C-MODE", f"声明 mode={cs['mode']}，但 world.background {bg} 的相对亮度判为 {actual}"))
    txt = (cs.get("neutrals") or {}).get("text") or {}
    for key, need, level in (("primary", LIMITS["contrast"]["normal"], "BLOCK"), ("secondary", LIMITS["contrast"]["normal"], "BLOCK"),
                             ("tertiary", LIMITS["contrast"]["large"], "NOTE")):
        if txt.get(key):
            r = contrast_ratio(txt[key], bg)
            if r < need:
                out.append((level, "C-TEXT", f"text.{key} {txt[key]} 对 world.background {bg} 仅 {r:.2f}:1（需 ≥ {need}:1）"))
    if txt.get("inverse"):
        surf = (cs.get("event") or {}).get("primary")
        if surf and contrast_ratio(txt["inverse"], surf) < LIMITS["contrast"]["normal"]:
            out.append(("NOTE", "C-INVERSE", f"text.inverse 压在 event.primary 上仅 {contrast_ratio(txt['inverse'], surf):.2f}:1；反白文字落在强调色块上时须复核"))
    for k, v in (cs.get("event") or {}).items():
        if isinstance(v, str) and contrast_ratio(v, bg) < EVENT_MIN_CONTRAST:
            out.append(("BLOCK", "C-EVENT", f"event.{k} {v} 对 world.background {bg} 仅 {contrast_ratio(v, bg):.2f}:1（图形对象需 ≥ {EVENT_MIN_CONTRAST}:1）"))
    ev = cs.get("event") or {}
    if ev.get("positive") and ev.get("negative"):
        if ev["positive"].upper() == ev["negative"].upper():
            out.append(("BLOCK", "C-EVENT-SEM", "event.positive 与 event.negative 同色：正负语义无法区分"))
        elif abs(lightness(ev["positive"]) - lightness(ev["negative"])) < LIMITS["chart"]["min_series_delta_lstar"]:
            out.append(("NOTE", "C-EVENT-GRAY", "正/负事件色灰度下明度差偏小：须用符号/文字冗余编码（暂定阈值，未校准）"))
    dm = cs.get("data") or {}
    for mapname in ("series_map", "category_map"):
        seen: Dict[str, str] = {}
        for ident, col in (dm.get(mapname) or {}).items():
            c = str(col).upper()
            if c in seen:
                out.append(("BLOCK", "C-DATA-DUP", f"data.{mapname}: {seen[c]} 与 {ident} 同色 {c}，数据身份无法区分"))
            seen[c] = ident
    exc = {str(e.get("token")) for e in (cs.get("exceptions") or [])}
    owner: Dict[str, str] = {}
    for tok, col in _flat_tokens(cs):
        if not tok.startswith("neutrals."):
            continue
        fam = tok.split(".")[1]
        if col in owner and owner[col] != fam and tok not in exc:
            out.append(("NOTE", "C-NEUTRAL-ALIAS", f"{tok} 与 neutrals.{owner[col]} 同色 {col}：四类中性是独立语义，若有意复用请写入 exceptions"))
        owner.setdefault(col, fam)
    return out

def _iter_color_values(cs: Dict[str, Any]):
    for layer in ("world", "structure", "event"):
        for k, v in (cs.get(layer) or {}).items():
            if k != "temperature":
                yield f"{layer}.{k}", v
    for fam, toks in (cs.get("neutrals") or {}).items():
        for k, v in (toks or {}).items():
            yield f"neutrals.{fam}.{k}", v
    for m in ("series_map", "category_map"):
        for k, v in ((cs.get("data") or {}).get(m) or {}).items():
            yield f"data.{m}.{k}", v

def resolve_chart_colors(cs: Optional[Dict[str, Any]], chart: Dict[str, Any], palette: List[str]) -> Dict[str, Any]:
    """图表取色的规范解析：数据实体 ID → color_system.data 映射 → 颜色。绝不按数组位置临时分配。
    优先级：chart.color_map（按名称显式覆盖）＞ color_system.data（按 id）＞ 位置色序（仅当整稿未声明 data 映射，source=palette，只给 NOTE）。
    声明了 data 映射却缺 id / 缺映射 → issues（调用方 BLOCK），不静默补色。chart.js 实现同一算法，审计逐图比对。"""
    kind, d = chart.get("kind"), chart.get("data") or {}
    if kind == "table":
        return {"items": [], "issues": []}
    by_cat = kind in ("pie", "donut")
    names = [str(c) for c in (d.get("categories") or [])] if by_cat else [str(s.get("name")) for s in (d.get("series") or [])]
    ids = list(d.get("category_ids") or []) if by_cat else [s.get("id") for s in (d.get("series") or [])]
    idmap = {str(k): str(v).upper() for k, v in (((cs or {}).get("data") or {}).get("category_map" if by_cat else "series_map") or {}).items()}
    explicit = {str(k): str(v).upper() for k, v in (chart.get("color_map") or {}).items()}
    items, issues = [], []
    for i, name in enumerate(names):
        ident = ids[i] if i < len(ids) and ids[i] not in (None, "") else None
        if name in explicit:
            col, src = explicit[name], "color_map"
        elif cs and idmap:
            if ident is None:
                issues.append(f"{name}: 缺 {'category_ids' if by_cat else 'series.id'}，色彩系统按身份取色而不是按位置")
                col, src = None, "unresolved"
            elif str(ident) not in idmap:
                issues.append(f"{name}({ident}): color_system.data.{'category_map' if by_cat else 'series_map'} 没有该 id")
                col, src = None, "unresolved"
            else:
                col, src = idmap[str(ident)], "color_system"
        else:
            col, src = palette[i % len(palette)].upper(), "palette"
        items.append({"item": name, "id": None if ident is None else str(ident), "role": "identity", "color": col, "source": src})
    return {"items": items, "issues": issues}
