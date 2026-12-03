# -*- coding: utf-8 -*-
"""色彩：sRGB 相对亮度、WCAG 对比度、CIELAB、混色。系数读 limits.json color；浏览器审计读同一份。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""
from __future__ import annotations

from typing import Any, Dict, List, Tuple
from contract import LIMITS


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
    """文字对比度门槛（WCAG 口径，唯一实现）：≥ large_pt，或粗体 ≥ large_bold_pt 算大字。web_audit.mjs 读同一份 limits.json。"""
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

# 相对亮度系数与 sRGB 线性化阈值只在 limits.json color；浏览器审计（web_audit.mjs）读同一份。
LUMA = tuple(LIMITS["color"]["luma"])
_SRGB_T = LIMITS["color"]["srgb_linear_threshold"]
_LIN = [((v / 255.0) / 12.92 if v / 255.0 <= _SRGB_T else (((v / 255.0) + 0.055) / 1.055) ** 2.4) for v in range(256)]

def _lum_rgb(rgb: Tuple[int, int, int]) -> float:
    return LUMA[0] * _LIN[rgb[0]] + LUMA[1] * _LIN[rgb[1]] + LUMA[2] * _LIN[rgb[2]]


def luma_weighted(rgb) -> float:
    """gamma 编码值的加权灰度（0–255 量纲，非线性光）：图像纹理 / 灰度代理用，系数与 rel_luminance 同源。"""
    return LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2]
