#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""plan 模型：诊断（Issue / Report）、载入与 Schema 校验、plan 层取值。

几何、色彩、文字度量、图片、图表模型、包安全、文件系统已按职责拆到同目录模块；这里重新导出，旧接口不变。不依赖 python-pptx。
"""

from __future__ import annotations

import collections
import hashlib
import json
import math
import os
import re
import sys
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from lxml import etree

from contract import (  # noqa: F401  重新导出，保持旧接口
    EMU,
    HERE,
    LIMITS,
    PT_EMU,
)
from color import (  # noqa: F401  重新导出，保持旧接口
    _LIN,
    _lab,
    _lum_rgb,
    contrast_limit,
    contrast_ratio,
    deck_palette,
    hex_rgb,
    is_dark,
    lightness,
    mix_toward,
    page_bg,
    rel_luminance,
)
from geometry import (  # noqa: F401  重新导出，保持旧接口
    Box,
    CARRIERS,
    EMU_PER_PX,
    FIT_MODES,
    PX_PER_IN,
    _PAGE,
    all_elements,
    anchor_point,
    canvas,
    canvas_emu,
    canvas_px,
    corner_adj,
    crop_geometry,
    explicit_box,
    flatten,
    intersection,
    media_box,
    page_label,
    presentation_format,
    px,
    resolve_bg,
    resolve_page,
    rot_box,
    rotated_ancestors,
    set_page,
    substantive_overlap,
    union_box,
)
from package_security import (  # noqa: F401  重新导出，保持旧接口
    PPTX_MAIN_CT,
    SAFE_PARSER,
    _NS,
    _XML_BAD,
    _rel_target,
    _xml_part_problems,
    content_types,
    effective_content_types,
    package_integrity,
    package_problems,
    parse_xml,
    qn,
    ser_name,
    xml_illegal,
)
from filesystem import (  # noqa: F401  重新导出，保持旧接口
    guard_paths,
    place_atomic,
    temp_beside,
    utf8_stdio,
    write_atomic,
)
from typography import (  # noqa: F401  重新导出，保持旧接口
    LIST_INDENT_IN,
    _boundary_em,
    _em_width,
    _is_cjk,
    fit_height_in,
    fit_lines,
    line_pitch_em,
    list_indent,
    list_indent_for,
    para_width_em,
    paragraph_runs,
    text_pad,
    text_style,
)
from imagery import (  # noqa: F401  重新导出，保持旧接口
    ASSET_TYPES,
    aspect_mismatch,
    corners_transparent,
    derive_asset_brief,
    _RGB_CACHE,
    _RGB_CACHE_MAX_PIXELS,
    _RGB_CACHE_SLOTS,
    _SIZE_CACHE,
    backdrop_image,
    image_probe,
    image_signature,
    image_size,
    rgb_view,
    zone_contrast,
    zone_probe,
)
from chart_model import (  # noqa: F401  重新导出，保持旧接口
    LABEL_INK_MIN,
    NF,
    _chart_numbers,
    allowed_label_positions,
    best_ink,
    chart_color_map,
    chart_data_problems,
    chart_flags,
    chart_items,
    chart_label_plan,
    chart_min_value,
    chart_mode,
    chart_non_negative,
    chart_palette,
    chart_readout_problems,
    chart_style,
    chart_surface,
    chart_surface_known,
    chart_type_name,
    chart_unit,
    gray_conflicts,
    is_finite_number,
    legend_label,
    nice_floor,
    non_finite_series,
    series_ink,
)

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""plan 模型与共用工具：诊断、载入、度量、颜色、几何、成品包校验。

compile / verify / web_verify 共用这一份实现；这里不依赖 python-pptx，可单独校验 plan。
"""

SCHEMA: Dict[str, Any] = json.loads((HERE / "plan.schema.json").read_text(encoding="utf-8-sig"))

TEXT_TYPES = ("title", "body", "text", "number", "caption", "footer")

DASH = {"solid": "solid", "dash": "dash", "dot": "sysDot", "dash_dot": "dashDot", "long_dash": "lgDash"}

@dataclass
class Issue:
    level: str          # HARD | SOFT | INFO
    code: str
    where: str
    message: str

    def __str__(self) -> str:
        return f"[{self.level}] {self.code} {self.where}: {self.message}"

@dataclass
class Observation:
    """复核信号（不是工程问题）：事实 → 证据 → 位置 → 复核问题。

    与 Issue 是两种数据类型：Issue 可以是 HARD（契约不满足，阻断）；Observation 永远不阻断、不计入 warn、
    不触发任何自动改稿，只把“可核对的现象”和“该由人 / AI 看图回答的问题”交给复核者。
    """
    code: str
    where: str
    observation: str        # 事实：可被独立核对的现象，不含“应该 / 必须 / 太 / 过”等判断
    question: str           # 复核问题：把判断留给看过真实渲染的人
    evidence: str = ""      # 证据：坐标、尺寸、数值、来源页

    def to_dict(self) -> Dict[str, str]:
        return {"code": self.code, "where": self.where, "observation": self.observation,
                "evidence": self.evidence, "review_question": self.question}

    def __str__(self) -> str:
        ev = f"（{self.evidence}）" if self.evidence else ""
        return f"[NOTE] {self.code} {self.where}: {self.observation}{ev} → 复核：{self.question}"

class Report:
    def __init__(self) -> None:
        self.items: List[Issue] = []
        self.signals: List[Observation] = []

    def signal(self, code: str, where: str, observation: str, question: str, evidence: str = "") -> None:
        self.signals.append(Observation(code, where, observation, question, evidence))

    def signals_dict(self) -> List[Dict[str, str]]:
        return [o.to_dict() for o in self.signals]

    def add(self, level: str, code: str, where: str, message: str) -> None:
        self.items.append(Issue(level, code, where, message))

    def hard(self, code: str, where: str, message: str) -> None:
        self.add("HARD", code, where, message)

    def soft(self, code: str, where: str, message: str) -> None:
        self.add("SOFT", code, where, message)

    def info(self, code: str, where: str, message: str) -> None:
        self.add("INFO", code, where, message)

    def extend(self, other: "Report") -> None:
        self.items.extend(other.items)
        self.signals.extend(other.signals)

    @property
    def blocked(self) -> bool:
        return any(i.level == "HARD" for i in self.items)

    def count(self, level: str) -> int:
        return sum(1 for i in self.items if i.level == level)

    def to_dict(self) -> List[Dict[str, str]]:
        return [{"level": i.level, "code": i.code, "where": i.where, "message": i.message} for i in self.items]

def _common_tail(msgs: List[str]) -> str:
    """多条文案的共同后缀，截到子句边界（：；，。），太短（<24 字）视为没有。"""
    tail = os.path.commonprefix([m[::-1] for m in msgs])[::-1]
    for i, ch in enumerate(tail):
        if ch in "：；，。":
            tail = tail[i:]
            break
    else:
        return ""
    return tail if len(tail) >= 24 else ""

def show(items: List[Issue]) -> None:
    """打印诊断，减少常驻输出与重读成本（JSON 报告 Report.to_dict 仍逐条保留）：
    ① 同级别、同代码、同文案、仅位置不同 → 合并一行；
    ② 同代码、细节不同但共有一段样板说明（如 7 条 W-PUNCT）→ 逐条只留“位置：细节”，样板只印一次。"""
    by_code: Dict[Any, List[Issue]] = {}
    for i in items:
        by_code.setdefault((i.level, i.code), []).append(i)
    for (level, code), g in by_code.items():
        uniq = {i.message for i in g}
        tail = _common_tail(sorted(uniq)) if len(uniq) >= 3 else ""
        if tail:
            print(f"[{level}] {code}（×{len(g)}）{tail[1:] if tail[0] == '：' else tail}")
            for i in g:
                print(f"  {i.where}: {i.message[:-len(tail)]}")
            continue
        groups: Dict[str, List[Issue]] = {}
        for i in g:
            groups.setdefault(i.message, []).append(i)
        for message, gg in groups.items():
            if len(gg) == 1:
                print(gg[0])
            else:
                print(f"[{level}] {code} {'、'.join(i.where for i in gg)}（×{len(gg)}）: {message}")

def _reject_constant(name: str) -> Any:
    raise ValueError(f"不允许 {name}（JSON 标准没有 NaN / Infinity；它们会让几何与图表静默出错）")

def _reject_duplicate_keys(pairs: List[Tuple[str, Any]]) -> Dict[str, Any]:
    seen: Dict[str, Any] = {}
    for key, value in pairs:
        if key in seen:
            raise ValueError(f"对象里键 {key!r} 重复出现（标准解析器会静默取最后一个，改动会无声失效）")
        seen[key] = value
    return seen

def strict_json_loads(raw: str) -> Any:
    """plan / edit / outline 共用的严格 JSON 读取：拒绝 NaN/Infinity、重复键，深度炸弹按 ValueError 报告。"""
    try:
        return json.loads(raw, parse_constant=_reject_constant, object_pairs_hook=_reject_duplicate_keys)
    except RecursionError:
        raise ValueError("JSON 嵌套过深，拒绝解析")

def schema_errors(plan: Any) -> List[str]:
    """plan 对 plan.schema.json 的违例（路径排序，文案截断）；load_plan 使用。"""
    from jsonschema import Draft202012Validator
    errs = sorted(Draft202012Validator(SCHEMA).iter_errors(plan), key=lambda e: list(map(str, e.absolute_path)))
    return [f"{'/'.join(map(str, e.absolute_path)) or '(根)'}: {e.message[:300]}" for e in errs]

def load_plan(path: Path, rep: Report) -> Optional[Dict[str, Any]]:
    try:
        raw = path.read_text(encoding="utf-8-sig")
    except OSError as exc:
        rep.hard("E-SCHEMA", str(path), f"无法读取：{exc}")
        return None
    try:
        plan = strict_json_loads(raw)
    except ValueError as exc:   # JSONDecodeError 是 ValueError 的子类
        rep.hard("E-SCHEMA", str(path), f"JSON 无效：{exc}")
        return None
    try:
        errors = schema_errors(plan)
    except ImportError:
        rep.hard("E-SCHEMA", "环境", "缺少 jsonschema：pip install -r requirements.txt")
        return plan
    for line in errors:
        where, _, msg = line.partition(": ")
        rep.hard("E-SCHEMA", where, msg)
    if isinstance(plan, dict) and not errors:
        try:
            set_page(plan.get("page"))   # 页面几何在载入期定下，之后所有消费者只读 canvas*()
        except ValueError as exc:
            rep.hard("E-SCHEMA", "page", str(exc))
        for where in xml_illegal(plan):
            rep.hard("E-SCHEMA", where, "含 XML 不允许的控制字符（\\x00–\\x08、\\x0b、\\x0c、\\x0e–\\x1f 等）：删掉它，换行用 \\n")
    return plan if isinstance(plan, dict) else None

if int(EMU) % PX_PER_IN:
    raise ValueError(f"limits.json canvas.px_per_in={PX_PER_IN} 必须整除 {EMU}，否则 px→EMU 会取整漂移")

def page_numbers(plan: Dict[str, Any]) -> Dict[str, Any]:
    cfg = dict(plan.get("page_numbers") or {})
    cfg.setdefault("corner", LIMITS["page_number"]["corner"])
    cfg.setdefault("start", LIMITS["page_number"]["start"])
    cfg.setdefault("hide", [])
    return cfg

def pn_box(plan: Dict[str, Any], page: Dict[str, Any]) -> Dict[str, float]:
    w, h = canvas()
    box = LIMITS["page_number"]["box_in"]
    mx, my = LIMITS["page_number"]["margin_in"]["x"], LIMITS["page_number"]["margin_in"]["y"]
    corner = page_numbers(plan)["corner"]
    return {"x": round(w - mx - box["w"], 4),
            "y": round(my if corner == "top_right" else h - my - box["h"], 4),
            "w": box["w"], "h": box["h"]}

def page_geometry(page: Dict[str, Any], elems: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Box]:
    """解析每页全部元素的盒子：显式坐标、path 点集、group 子元素并集。锚点在这里解析。
    elems：调用方已有的 all_elements(page)，传入则不再遍历。"""
    by_id: Dict[str, Dict[str, Any]] = {str(el.get("id")): el for el in (all_elements(page) if elems is None else elems)}
    boxes: Dict[str, Box] = {}

    def resolve(eid: str, stack: Tuple[str, ...]) -> Optional[Box]:
        if eid in boxes:
            return boxes[eid]
        el = by_id.get(eid)
        if el is None or eid in stack:
            return None
        kind = el.get("type")
        box: Optional[Box] = None
        if kind == "path":
            pts = [point_xy(p, resolve, stack + (eid,)) for p in el.get("points") or []]
            if any(p is None for p in pts) or len(pts) < 2:
                box = None
            else:
                xs = [p[0] for p in pts]  # type: ignore[index]
                ys = [p[1] for p in pts]  # type: ignore[index]
                box = (min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys))
        elif kind == "group":
            kids = [resolve(str(c.get("id")), stack + (eid,)) for c in el.get("elements") or []]
            box = union_box([b for b in kids if b is not None])
        else:
            box = explicit_box(el)
        if box is not None:
            boxes[eid] = box
        return box

    for eid in by_id:
        resolve(eid, ())
    return boxes

def point_xy(point: Any, resolve, stack: Tuple[str, ...]) -> Optional[Tuple[float, float]]:
    if isinstance(point, (list, tuple)) and len(point) == 2:
        return float(point[0]), float(point[1])
    if isinstance(point, dict):
        target = resolve(str(point.get("el")), stack)
        if target is None:
            return None
        return anchor_point(target, str(point.get("anchor", "center")), float(point.get("at", 0.5)))
    return None

def resolve_points(el: Dict[str, Any], boxes: Dict[str, Box]) -> List[Tuple[float, float]]:
    out: List[Tuple[float, float]] = []
    for point in el.get("points") or []:
        xy = point_xy(point, lambda eid, _s: boxes.get(eid), ())
        if xy is not None:
            out.append(xy)
    return out

def page_views(plan: Dict[str, Any]) -> List[Dict[str, Any]]:
    """每页遍历一次、几何解析一次：{"elems": all_elements, "items": flatten, "boxes": page_geometry}。
    只读视图，生命周期 = 一次 CLI 运行内对**同一份未被修改的 plan**；plan 变了就重建，不跨运行保存。"""
    views = []
    for page in plan.get("pages") or []:
        elems = all_elements(page)
        views.append({"elems": elems, "items": flatten(page), "boxes": page_geometry(page, elems)})
    return views

def default_asset_root(anchor: Path, explicit: Optional[str] = None) -> Path:
    """素材根目录：--assets 优先，否则取 anchor（plan 或 edit.json）同级 assets/，再否则取其所在目录。

    compile / verify 共用这一个解析，不会各看各的目录。
    """
    if explicit:
        return Path(explicit).resolve()
    anchor = Path(anchor).resolve()
    sub = anchor.parent / "assets"
    return sub if sub.is_dir() else anchor.parent

def resolve_asset(asset_root: Path, image_id: str) -> Optional[Path]:
    """image_id → 素材文件：先按原名，再补常见扩展名。只认这两个规则，且结果必须留在素材根内。

    不做"同名不同扩展名"的兜底：那会在 hero.png 与 hero-2.jpg 并存时悄悄取到另一张图，
    而核验器用的是同一个解析函数，两边一起错，谁也发现不了。

    边界：绝对路径、含 .. 的路径、经符号链接指向素材根之外的文件一律视为找不到。
    plan 与 edit.json 来自外部，image_id 不能成为读取任意本机文件的入口。
    """
    name = str(image_id or "")
    if not name or "\x00" in name or Path(name).is_absolute() or ".." in Path(name.replace("\\", "/")).parts:
        return None
    root = Path(asset_root).resolve()

    def inside(candidate: Path) -> Optional[Path]:
        if not candidate.is_file():
            return None
        real = candidate.resolve()
        try:
            real.relative_to(root)
        except ValueError:
            return None
        return real

    direct = root / name
    hit = inside(direct)
    if hit:
        return hit
    if direct.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
        return None
    for ext in (".png", ".jpg", ".jpeg", ".webp", ".PNG", ".JPG", ".JPEG", ".WEBP"):
        hit = inside(root / (name + ext))
        if hit:
            return hit
    return None

def pn_surface(plan: Dict[str, Any], page: Dict[str, Any], box: Dict[str, float]) -> str:
    """页码实际落在什么底色上：取最后绘制、且盖住页码中心的不透明色块或页面底色。

    图片与图表上无法靠一个色值判读，遇到就停在页面底色，由 page_number_tone 声明。
    """
    cx, cy = box["x"] + box["w"] / 2, box["y"] + box["h"] / 2
    boxes = page_geometry(page)
    surface = page_bg(page)
    for item in flatten(page):
        el = item["el"]
        if el["type"] in TEXT_TYPES or el["type"] in ("image", "chart", "path"):
            continue
        color = el.get("color")
        if not color:
            continue
        gb = boxes.get(str(el.get("id")))
        if gb is None:
            continue
        gb = rot_box(gb, el.get("rotation"))
        if gb[0] <= cx <= gb[0] + gb[2] and gb[1] <= cy <= gb[1] + gb[3]:
            surface = str(color).upper()
    return surface

def pn_ink(plan: Dict[str, Any], page: Dict[str, Any]) -> str:
    """页码墨色：声明优先；否则按页码实际落点，在两档墨里选能读的那个。

    只看 page.background 会漏掉"底色其实由一张铺满的色块给出"这种页——
    深蓝底上写深墨页码，等于没写。
    """
    box = pn_box(plan, page)
    tone = page.get("page_number_tone")
    if tone:
        return LIMITS["page_number"]["ink"][tone]
    surface = pn_surface(plan, page, box)
    base = "dark" if is_dark(page_bg(page)) else "light"
    ink = LIMITS["page_number"]["ink"][base]
    other = LIMITS["page_number"]["ink"]["light" if base == "dark" else "dark"]
    return ink if contrast_ratio(ink, surface) >= contrast_ratio(other, surface) else other

PENDING = "【待判断】"          # web 导出在 HTML 没写 data-focus 时的占位：设计判断还没做，不是理由

def pending_fields(page: Dict[str, Any]) -> List[str]:
    """页面里仍处于“待判断”的关键设计字段（占位符、draft、缺失的构图理由）。"""
    out = []
    if page.get("design_state") == "draft":
        out.append("design_state=draft")
    for k in ("claim", "focus", "composition_rationale"):
        if PENDING in str(page.get(k) or ""):
            out.append(k)
    if not str(page.get("composition_rationale") or "").strip():
        out.append("composition_rationale（缺失）")
    return out

def alt_text(el: Dict[str, Any]) -> str:
    """元素的替代文字：显式 alt 优先；图片缺省取 asset_reason，图表缺省取图题。装饰元素返回空串。"""
    if el.get("alt"):
        return str(el["alt"])
    if el.get("type") == "image":
        return str(el.get("asset_reason") or "")
    if el.get("type") == "chart":
        return str((el.get("chart") or {}).get("title") or "")
    return ""
