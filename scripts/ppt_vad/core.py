from __future__ import annotations

# ===== merged from contract.py =====
# -*- coding: utf-8 -*-
"""契约载入：limits.json 的唯一读取点与单位常量（EMU、pt）。其余模块都从这里取 LIMITS，不再各自读文件。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""

import json
from pathlib import Path
from typing import Any, Dict


HERE = Path(__file__).resolve().parents[2] / "schemas"   # 契约数据只在 schemas/

LIMITS: Dict[str, Any] = json.loads((HERE / "limits.json").read_text(encoding="utf-8-sig"))

EMU = float(LIMITS["units"]["emu_per_in"])   # limits.json units：Node 与核验脚本读同一处

PT_EMU = float(LIMITS["units"]["emu_per_pt"])

# ===== merged from color.py =====
# -*- coding: utf-8 -*-
"""色彩：sRGB 相对亮度、WCAG 对比度、CIELAB、混色。系数读 limits.json color；浏览器审计读同一份。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""

from typing import Any, Dict, List, Tuple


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

# ===== merged from geometry.py =====
# -*- coding: utf-8 -*-
"""页面几何与单位：页面解析（resolve_page）、px/in/EMU、盒子运算、图片 Fit/Fill/Stretch 裁切（crop_geometry / media_box）。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""

import math
from typing import Any, Dict, List, Optional, Tuple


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

# ===== merged from filesystem.py =====
# -*- coding: utf-8 -*-
"""文件系统：输出路径守卫、原子写入、暂存文件、标准输出编码。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""

import hashlib
import os
import sys
import tempfile
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Tuple

if TYPE_CHECKING:   # 仅用于类型标注，避免与 model.py 循环导入
    from .model import Report


def guard_paths(rep: "Report", inputs: Dict[str, Optional[Path]], outputs: List[Tuple[str, Optional[Path], str]],
                force: bool = False, dirs: Optional[Dict[str, Optional[Path]]] = None) -> None:
    """所有 CLI 共用的路径守卫：输入、输出、报告三类路径只在这一处判定。

    outputs = [(标签, 路径, 必须的扩展名)]。规则：输出不得与任何输入（含硬链接 / 符号链接指向的同一文件）
    相同；输出之间不得相同；扩展名必须匹配（报告只能是 .json，所以不可能覆盖图片或 PPTX）；不得经符号链接写出；
    已存在默认不覆盖。dirs = 专用输出目录（渲染目录），不得是任何输入文件所在目录——那是用户的工作目录，不是产物目录。
    """
    ins = {k: Path(v).resolve() for k, v in inputs.items() if v is not None}

    def same(a: Path, b: Path) -> bool:
        if a == b:
            return True
        try:
            return a.exists() and b.exists() and a.samefile(b)
        except OSError:
            return False

    seen: List[Tuple[str, Path]] = []
    for label, raw, suffix in outputs:
        if raw is None:
            continue
        raw = Path(raw)
        target = raw.resolve()
        if raw.is_symlink():
            rep.hard("E-EXIST", str(raw), f"{label}是符号链接，拒绝经链接写出")
        for in_label, in_path in ins.items():
            if same(target, in_path):
                rep.hard("E-EXIST", str(target), f"{label}与输入（{in_label}）是同一个文件，会覆盖它")
        for other_label, other in seen:
            if same(target, other):
                rep.hard("E-EXIST", str(target), f"{label}与{other_label}同路径，会互相覆盖")
        seen.append((label, target))
        if suffix and target.suffix.lower() != suffix:
            rep.hard("E-FORMAT", str(target), f"{label}只能是 {suffix} 文件；收到 {target.name!r}")
        try:
            if target.is_file() and target.stat().st_nlink > 1:
                rep.hard("E-EXIST", str(target), f"{label}是硬链接（链接数 {target.stat().st_nlink}），拒绝覆盖：它可能同时是别处的输入")
        except OSError:
            pass
        if target.is_dir():
            rep.hard("E-EXIST", str(target), f"{label}路径是目录")
        elif not target.parent.is_dir():
            rep.hard("E-EXIST", str(target.parent), f"{label}所在目录不存在，先建目录")
        elif target.exists() and not force:
            rep.hard("E-EXIST", str(target), f"{label}已存在，未写入；确认要替换就加 --force")
    for label, raw in (dirs or {}).items():
        if raw is None:
            continue
        target = Path(raw).resolve()
        if target.exists() and not target.is_dir():
            rep.hard("E-EXIST", str(target), f"{label}不是目录")
        for in_label, in_path in ins.items():
            if in_path.parent == target:
                rep.hard("E-EXIST", str(target), f"{label}是输入（{in_label}）所在的目录；产物须写进专用子目录，不碰工作目录")
                break

def place_atomic(tmp: Path, dest: Path, force: bool = False) -> None:
    """把已写好的临时文件放到交付名：所有 CLI（compile / verify / web_verify）唯一的落点。

    默认不覆盖：os.link 在目标已存在时原子失败（FileExistsError），关闭“检查后、放入前”被并发进程抢占的窗口；
    force 才 os.replace。成功后临时文件已被移走或删除。
    """
    tmp, dest = Path(tmp), Path(dest)
    if force:
        os.replace(tmp, dest)
    else:
        os.link(tmp, dest)
        tmp.unlink()

def temp_beside(path: Path, suffix: str = ".part") -> Path:
    """与目标同目录的唯一临时文件（O_EXCL 创建，不可预测、不经符号链接、并发互不踩踏）。调用方负责清理。"""
    path = Path(path)
    fd, name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=suffix, dir=str(path.parent))
    os.close(fd)
    umask = os.umask(0)
    os.umask(umask)
    os.chmod(name, 0o666 & ~umask)   # mkstemp 默认 0600；交付物应取普通文件权限，而不是只有属主可读
    return Path(name)

def write_atomic(path: Path, data: bytes, force: bool = False, verify: Any = None) -> None:
    """所有 CLI 共用的落盘：同目录临时文件 → 写后回读校验 → 原子放入。

    默认不覆盖：用 os.link 放入（目标已存在则失败，关闭“检查后、写入前”被抢占的窗口）；force 才 os.replace。
    任何一步失败都清掉临时文件，已有目标一个字节不动。verify(bytes) 返回错误串或 None，写后对回读内容再验一遍。
    """
    path = Path(path)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        back = tmp.read_bytes()
        if hashlib.sha256(back).digest() != hashlib.sha256(data).digest():
            raise OSError("写后回读哈希不一致")
        err = verify(back) if verify else None
        if err:
            raise ValueError(f"写后校验失败：{err}")
        place_atomic(tmp, path, force)
    finally:
        if tmp.exists():
            tmp.unlink()

def utf8_stdio() -> None:
    """控制台代码页不是 UTF-8 时（Windows 中文终端很常见），中文与 ⏎ 会抛 UnicodeEncodeError。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
        except (AttributeError, ValueError):
            pass

# ===== merged from typography.py =====
# -*- coding: utf-8 -*-
"""文字度量：字宽估算、折行、行高、列表缩进、装载估高（W-FIT 的依据）。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""

import math
from typing import Any, Dict, List, Optional, Tuple


def _em_width(ch: str) -> float:
    if ch in " \u00a0\t":
        return 0.30
    code = ord(ch)
    if code < 128:
        if ch.isdigit():
            return 0.58          # 粗体数字偏宽；按 0.55 估，100pt 的“41%”会被低估到刚好放下
        if ch in "%@&":
            return 0.90          # 百分号、@、& 接近一个字宽；按标点的 0.34 估会漏掉大字号数字的折行
        return 0.55 if ch.isalnum() else 0.34
    if ch in "×÷±":
        return 1.00          # 实测：衬线 × 约 1.0 em；按 0.9 估，“2.3×”在 138pt 时被低估而折行
    if ch in "，。、；：？！（）【】《》「」『』“”‘’—…·～":
        return 1.0
    if code >= 0x2E80:
        return 1.0
    return 0.6

def _is_cjk(ch: str) -> bool:
    return ord(ch) >= 0x2E80 and ch not in "，。、；：？！（）【】《》「」『』“”‘’—…·～"

def _boundary_em(text: str) -> float:
    """中文与数字/西文相接处，渲染器（LibreOffice 必然、PowerPoint 视设置）会自动加约 0.1 em 的间距。
    估宽不计它，“估 1 行、实 2 行”会成批出现（渲染实测：「84%，只比一店低4个点」多出一行）。"""
    n = 0
    for a, b in zip(text, text[1:]):
        if (_is_cjk(a) and b.isascii() and (b.isalnum() or b == "%")) or \
           (_is_cjk(b) and a.isascii() and (a.isalnum() or a == "%")):
            n += 1
    return 0.1 * n

def para_width_em(seg: str, pieces: List[Dict[str, Any]], pt: float) -> float:
    """一段的宽度，以"基准字号 1 em"计。逐 run 按各自字号折算：
    标题里放一个 96pt 数字加 24pt 单位，按整段取同一个字号估高会差出好几行。"""
    if not pieces:
        return sum(_em_width(c) for c in seg) + _boundary_em(seg)
    total = 0.0
    for piece in pieces:
        size = float(piece.get("font_size") or pt)
        text = str(piece.get("text", ""))
        total += (sum(_em_width(c) for c in text) + _boundary_em(text)) * size / pt
    return total

LIST_INDENT_IN = 0.32  # 原生列表的悬挂缩进（英寸）；估宽与 compile 共用这一个数

def list_indent_for(kind: Any, size_pt: float) -> float:
    """悬挂缩进随字号走：固定 0.32 in 在 26pt 以上的编号（如“1.”）与正文几乎贴在一起，
    会把“1.” + “10 月”读成“1.10 月”。编号取 1.5 em，符号取 1.1 em，不小于 LIST_INDENT_IN。"""
    if not kind:
        return 0.0
    em = 1.5 if kind == "number" else 1.1
    return round(max(LIST_INDENT_IN, em * float(size_pt) / 72.0), 3)

def list_indent(el: Dict[str, Any], size_pt: Optional[float] = None) -> float:
    if not el.get("list"):
        return 0.0
    if size_pt is None:
        size_pt = float(el.get("font_size") or 0) or 20.0
    return list_indent_for(el.get("list"), size_pt)

def fit_lines(el: Dict[str, Any], st: Dict[str, Any], box_w: float) -> List[int]:
    """逐段行数。按每段最大字号与逐 run 折算的宽度算，不用元素级字号一刀切。"""
    inset = st["pad"][0]
    usable = max(box_w - 2 * inset - list_indent(el, st["size"]), 0.05)
    paras = paragraph_runs(el)
    if paras is None:
        paras = [(str(el.get("content", "")), [])]
    out: List[int] = []
    for seg, pieces in paras:
        base = max([float(p.get("font_size") or st["size"]) for p in pieces] or [st["size"]])
        cap = usable / (base / 72.0)
        out.append(max(1, math.ceil(para_width_em(seg, pieces, base) / cap - 1e-9)))
    return out or [1]

def line_pitch_em(family: Optional[str]) -> float:
    """单倍行距的行高（em）：按字体族名子串匹配 limits.json，未知字体取默认。"""
    cfg = LIMITS["type"]["line_pitch_em"]
    key = str(family or "").lower().replace(" ", "")
    for name, value in cfg["by_font"].items():
        if name in key:
            return float(value)
    return float(cfg["default"])

def fit_height_in(el: Dict[str, Any], st: Dict[str, Any], box_w: float) -> float:
    """框高需求（英寸）。估不准时以真实渲染为准。

    按 LibreOffice 渲染实测校准：
    首行只有字形本身占可见高度，行盒里超出字形的部分是字体的 ascent/descent 余量，
    不会把墨迹推出框外；只有首行之后的每一行才按整条行盒推进。旧模型把首行也按
    pitch 计入，等于多算一整行的行距余量——11.0.0 在该样本上 5 条 W-FIT 告警里
    没有一条在渲染中形成可见溢出（最大 +3.1pt），而真正越框的 channels/note3（横向
    +11pt）它又不看宽度、一次都没响。现在：首行 base×行距，其余行 base×pitch×行距，
    再加上下内边距；纵向告警回到"框确实装不下可见文字"的语义上。
    """
    pitch = line_pitch_em(st.get("family"))
    ls = float(st["line_spacing"])
    paras = paragraph_runs(el) or [(str(el.get("content", "")), [])]
    lines = fit_lines(el, st, box_w)
    total = 2.0 * float(st["pad"][1])
    # 只有整个文本框的第一行按字形高度计；其后每一行（含后续段落的首行）都按整条行盒推进。
    # 旧版把每一段的首行都当"第一行"，\n 分段的文字（标题两行、要点列表）被系统性低估。
    first = True
    for (seg, pieces), count in zip(paras, lines):
        base = max([float(p.get("font_size") or st["size"]) for p in pieces] or [st["size"]])
        step = base * pitch * ls / 72.0
        if first:
            total += base * ls / 72.0 + max(count - 1, 0) * step
            first = False
        else:
            total += count * step
    space_after = float(el.get("space_after_pt") or 0)
    if space_after:
        total += space_after * max(len(paras) - 1, 1) / 72.0
    return total

def text_pad(el: Dict[str, Any]) -> Tuple[float, float]:
    """文本框内边距：缺省 0.05/0.03 in。贴网格轴线的文字写 pad_in: 0，否则光学边缘会偏 0.05in。"""
    if el.get("pad_in") is not None:
        pad = float(el["pad_in"])
        return pad, pad
    return LIMITS["type"]["inset_in"]["x"], LIMITS["type"]["inset_in"]["y"]

def text_style(plan: Dict[str, Any], page: Dict[str, Any], el: Dict[str, Any]) -> Dict[str, Any]:
    kind = el["type"]
    size = float(el.get("font_size") or LIMITS["type"]["default_pt"].get(kind, 18))
    fonts = plan.get("fonts") or {}
    if kind == "number":
        family = el.get("font") or fonts.get("number") or fonts.get("heading")
    else:
        family = el.get("font") or fonts.get("heading" if kind == "title" else "body")
    family = family or LIMITS["defaults"]["fonts"]["heading" if kind in ("title", "number") else "body"]
    color = el.get("color")
    if not color:
        color = LIMITS["defaults"]["ink_on_dark"] if is_dark(page_bg(page)) else LIMITS["defaults"]["ink"]
    pad_x, pad_y = text_pad(el)
    return {
        "size": size,
        "family": family,
        "color": (color or LIMITS["defaults"]["ink"]).upper(),
        "bold": bool(el.get("bold", LIMITS["type"]["bold"].get(kind, False))),
        "line_spacing": float(el.get("line_spacing") or LIMITS["type"]["line_spacing"].get(kind, 1.25)),
        "italic": bool(el.get("italic", False)),
        "alpha": float(el.get("alpha") or 1.0),
        "align": el.get("align", "left"),
        "valign": el.get("valign", "top"),
        "spacing": float(el.get("letter_spacing_pt") or 0),
        "pad": (pad_x, pad_y),
    }

def paragraph_runs(el: Dict[str, Any]) -> Optional[List[Tuple[str, List[Dict[str, Any]]]]]:
    """把 content 与 runs 归一成 [(段文本, [run…]), …]。

    runs 里的 \\n 就是分段：内联样式可以跨段，标题第一行深墨、第二行强调色不必拆成两个文本框。
    拼接与 content 不等时返回 None，由校验报错，不猜。
    """
    content = str(el.get("content", ""))
    paras = content.split("\n")
    runs = el.get("runs")
    if not runs:
        return [(seg, [{"text": seg}] if seg else []) for seg in paras]
    if "".join(str(r.get("text", "")) for r in runs) != content:
        return None
    buckets: List[List[Dict[str, Any]]] = [[]]
    for spec in runs:
        style = {k: v for k, v in spec.items() if k != "text"}
        for i, piece in enumerate(str(spec.get("text", "")).split("\n")):
            if i:
                buckets.append([])
            if piece:
                buckets[-1].append({**style, "text": piece})
    if len(buckets) != len(paras):
        return None
    return [(paras[i], buckets[i]) for i in range(len(paras))]


# ===== v29：退出码、哈希、三层色彩系统、契约生成块 =====
import colorsys as _colorsys
import hashlib as _hashlib
import re as _re

EXIT_PASS, EXIT_BLOCK, EXIT_ERROR, EXIT_UNVERIFIED = 0, 1, 2, 4   # 4 = 环境/能力未验证，不是稿件 BLOCK


class CliError(Exception):
    """输入/路径/参数错误（退出码 2）：不是稿件问题，也不是环境问题。"""

    def __init__(self, errors: Any) -> None:
        self.errors = [errors] if isinstance(errors, str) else list(errors)
        super().__init__("\n".join(self.errors))


def sha256_file(path: Any) -> str:
    h = _hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return _hashlib.sha256(data).hexdigest()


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


_GEN_RE = lambda name: _re.compile(rf"/\* >>> (?:GENERATED {name}|{name})[\s\S]*?/\* <<< (?:GENERATED {name}|{name}) \*/")


def _gen_blocks() -> Dict[str, Tuple[str, str]]:
    L = LIMITS
    J = lambda v: json.dumps(v, indent=1, ensure_ascii=False)
    chart_body = "window.DK_CONTRACT = " + J({
        "dark_luminance": L["contrast"]["dark_background_luminance"],
        "color": {"luma": L["color"]["luma"], "srgb_linear_threshold": L["color"]["srgb_linear_threshold"]},
        "page": {**L["canvas"], "px_per_in": L["canvas"]["px_per_in"]},
        "contract": L["chart"]["contract"], "deemphasis": L["chart"]["deemphasis"], "palette": L["defaults"]["palette"],
        "style": L["chart"]["style"], "font_pt": L["chart"]["font_pt"],
    }) + ";"
    page_body = "const DK_PAGE = " + J({"min_px": L["canvas"]["min_px"], "max_px": L["canvas"]["max_px"], "default": L["canvas"]["default"]}) + ";"
    motion_body = "const DK_MOTION = " + J({k: L["motion"][k] for k in ("modes", "intents", "states", "property_whitelist")}) + ";"
    return {"web/chart.js": ("DK_CONTRACT", chart_body), "web/deck.js": ("DK_PAGE", page_body), "web/deck.js#motion": ("DK_MOTION", motion_body)}


def contract_sync(check: bool) -> List[str]:
    """浏览器读不到 schemas/limits.json：把浏览器必须知道的部分写进 web/ 的生成块（替代 v28 的 gen_contract.mjs）。
    check=True 只比对；漂移返回非空列表。"""
    root = HERE.parent
    drift: List[str] = []
    for key, (name, body) in _gen_blocks().items():
        rel = key.split("#")[0]
        f = root / rel
        cur = f.read_text("utf-8")
        wrapped = f"/* >>> GENERATED {name}：由 `python -m ppt_vad contract` 从 schemas/limits.json 生成，禁止手改 */\n{body}\n/* <<< GENERATED {name} */"
        rx = _GEN_RE(name)
        if not rx.search(cur):
            drift.append(f"{rel}: 缺少 {name} 生成块标记")
            continue
        nxt = rx.sub(lambda _m: wrapped, cur, count=1)
        if nxt != cur:
            if check:
                drift.append(f"{rel}: {name} 与 limits.json 不一致")
            else:
                f.write_text(nxt, "utf-8")
    return drift
