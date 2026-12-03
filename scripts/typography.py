# -*- coding: utf-8 -*-
"""文字度量：字宽估算、折行、行高、列表缩进、装载估高（W-FIT 的依据）。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple
from contract import LIMITS
from color import is_dark, page_bg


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
