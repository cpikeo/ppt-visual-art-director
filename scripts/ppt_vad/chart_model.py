# -*- coding: utf-8 -*-
"""图表数据模型：口径、色彩映射、轴刻度、标签方案（HTML 视图与原生图表共用的契约计算；写 PPTX 的部分在 charts.py）。

由 model.py 按职责拆出（v28）；model.py 重新导出全部公开名，旧的 `from model import ...` 保持可用。
"""
from __future__ import annotations

import collections
import math
from typing import Any, Dict, List, Optional, Tuple
from .core import LIMITS
from .core import contrast_ratio, deck_palette, lightness, page_bg
from .core import resolve_bg, color_system_of, resolve_chart_colors


def chart_palette(plan: Dict[str, Any], chart: Dict[str, Any]) -> List[str]:
    """图表取色序列：图自带 palette 优先，否则用整稿 palette。compile、checks、verify 共用这一处。"""
    return [c.upper() for c in (chart.get("palette") or [])] or deck_palette(plan)

def is_finite_number(v: Any) -> bool:
    """图表数值的唯一判定：真实有限数值。bool、字符串、None、NaN、±Infinity 一律不是。

    plan 校验（checks）与核验（verify）共用这一处。
    """
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)

def non_finite_series(series: List[Dict[str, Any]]) -> List[str]:
    """返回含非有限数值（values 或 points 坐标）的系列名。"""
    bad = []
    for s in series or []:
        flat = list(s.get("values") or []) + [c for pt in (s.get("points") or []) for c in pt]
        if not all(is_finite_number(v) for v in flat):
            bad.append(str(s.get("name")))
    return bad

def chart_data_problems(kind: str, categories: Optional[List[Any]], series: List[Dict[str, Any]], unit: str = "",
                        stacked: Any = None, data_labels: bool = False) -> List[Tuple[str, str, str]]:
    """图表数据契约的唯一实现：checks.check_chart 与 verify 共用。

    返回 [(严重度 HARD|SOFT, 诊断码, 说明)]。规则：系列名与类别名唯一、数值有限、值数=类别数；
    饼/环单系列、不得为负、合计不得为 0、以 % 表示时合计应为 100；百分比堆叠每列合计应为 100。
    """
    out: List[Tuple[str, str, str]] = []
    names = [str(s.get("name")) for s in series]
    cnt = collections.Counter(names)
    if any(c > 1 for c in cnt.values()):
        out.append(("HARD", "E-CHART", f"系列名重复 {sorted(n for n, c in cnt.items() if c > 1)}：名称是颜色、组合线与图例的唯一键"))
    cats = [str(c) for c in (categories or [])]
    ccnt = collections.Counter(cats)
    if any(c > 1 for c in ccnt.values()):
        out.append(("HARD", "E-CHART", f"类别名重复 {sorted(n for n, c in ccnt.items() if c > 1)}：类别是饼/环取色与 color_map 的键"))
    for name in non_finite_series(series):
        out.append(("HARD", "E-CHART", f"系列「{name}」含非有限数值（NaN / Infinity / 布尔 / 非数字）"))
    if categories is None:
        return out
    lengths_ok = True
    for s in series:
        n = len(s.get("values") or [])
        if n != len(cats):
            lengths_ok = False
            out.append(("HARD", "E-CHART", f"系列「{s.get('name')}」有 {n} 个值，类别 {len(cats)} 个"))
    if kind in ("pie", "donut"):
        if len(series) != 1:
            out.append(("HARD", "E-CHART", f"{kind} 只能单系列，现有 {len(series)} 个"))
        for s in series:
            vals = [v for v in (s.get("values") or []) if is_finite_number(v)]
            if any(v < 0 for v in vals):
                out.append(("HARD", "E-CHART", "饼/环不能有负值"))
            if vals and sum(vals) <= 0:
                out.append(("HARD", "E-CHART", f"系列「{s.get('name')}」各扇区合计为 0：占比无定义，改用表格或补数据"))
            elif str(unit or s.get("unit") or "").strip() in ("%", "％", "百分比") and vals and abs(sum(vals) - 100) > 0.5:
                out.append(("SOFT", "W-SUM", f"系列「{s.get('name')}」各扇区合计 {sum(vals):g}%，不是 100%：补“其他”或核对口径；不要让读者自己发现缺口"))
    if stacked == "percent" and kind == "bar" and lengths_ok and not non_finite_series(series):
        bad = []
        for j, cat in enumerate(categories):
            total = sum(float(s["values"][j]) for s in series)
            if abs(total - 100) > 0.5:
                bad.append(f"{cat}={total:g}")
        if bad:
            out.append(("HARD" if data_labels else "SOFT", "E-CHART" if data_labels else "W-CHART",
                        f"百分比堆叠要求每列合计 100，实际 {bad}；图形会归一化而直标仍是原值"))
    return out

def chart_items(chart: Dict[str, Any]) -> List[str]:
    """这张图按什么顺序消费颜色：饼/环按**类别**（扇区），其余按**系列**。着色与图例共用这一份顺序。"""
    kind = chart.get("kind")
    data = chart.get("data") or {}
    if kind == "table":
        return []
    if kind in ("pie", "donut"):
        return [str(c) for c in (data.get("categories") or [])]
    return [str(s.get("name")) for s in (data.get("series") or [])]

def chart_color_map(plan: Dict[str, Any], chart: Dict[str, Any]) -> List[str]:
    """类别/系列 → 颜色的**唯一**映射。编译、校验、核验与自定义图例都读这里，不存在第二份实现。

    优先级（高到低）：
      0. `brief.system.color_system.data` 按数据实体 id 取色（v29：不按位置）；
      1. `chart.color_map`  按名称显式指派：改了类别/系列名就对不上，编译期报 E-CHART；
      2. `chart.palette`    本图专用序列（整稿强调色只属于某类数据时用它隔离）；
      3. `plan.palette`     整稿数据色序列，按 chart_items 的顺序循环取用；
      4. `limits.json` 的 defaults.palette。

    主题强调色（accent1）不参与数据着色：主题只服务使用者在 PowerPoint 里新建的对象，
    把它注入图表会让"主题色覆盖数据色"这类错色无从追查。
    """
    items = chart_items(chart)
    if not items:
        return []
    base = chart_palette(plan, chart) or LIMITS["defaults"]["palette"]
    # 身份绑定的唯一解析在 core.resolve_chart_colors（chart.js 是同一算法的浏览器端实现，audit 比对）。
    r = resolve_chart_colors(color_system_of(plan), chart, base)
    return [it["color"] or base[i % len(base)] for i, it in enumerate(r["items"])]   # 未解析项由 checks 以 E-CHART-COLOR 阻断，不会流入成品

def chart_type_name(chart: Dict[str, Any]) -> str:
    """plan 图表声明 → python-pptx XL_CHART_TYPE 成员名。图表“种类契约”的唯一来源：
    charts.add_chart 据此建图，verify.py 据此比对成品里由 python-pptx 从 XML 读回的类型。"""
    kind, stacked, horiz = chart["kind"], chart.get("stacked"), chart.get("horizontal")
    if kind == "bar":
        shape = "BAR" if horiz else "COLUMN"
        return f"{shape}_STACKED_100" if stacked == "percent" else f"{shape}_STACKED" if stacked else f"{shape}_CLUSTERED"
    if kind == "area":
        return "AREA_STACKED" if stacked else "AREA"
    return {"line": "LINE", "pie": "PIE", "donut": "DOUGHNUT"}.get(kind, "XY_SCATTER")

def _chart_numbers(chart: Dict[str, Any]) -> List[float]:
    return [v for s in (chart.get("data") or {}).get("series") or [] for v in s.get("values") or []
            if isinstance(v, (int, float)) and not isinstance(v, bool)]

def chart_min_value(chart: Dict[str, Any]) -> Optional[float]:
    """坐标轴契约：数据最小值（无数值为 None）。"""
    values = _chart_numbers(chart)
    return min(values) if values else None

NF = LIMITS["chart"]["contract"]["axis_negative_floor"]

def nice_floor(v: float) -> float:
    """不大于 v（负数）的整齐刻度：limits.json 的 axis_negative_floor.steps × 10^n（HTML、编译、核验同源；原 charts._nice_floor）。"""
    m = abs(v)
    mag = 10 ** math.floor(math.log10(m))
    for k in NF["steps"]:
        if k * mag >= m:
            return -k * mag
    return -10 * mag

def chart_non_negative(chart: Dict[str, Any]) -> bool:
    """坐标轴契约：全部数据 ≥ 0 时，柱/面积的值轴从 0 起。charts 设轴、verify 核轴共用。"""
    low = chart_min_value(chart)
    return low is not None and low >= 0

def legend_label(spec: Dict[str, Any], item: str, values: List[Any], i: int, show_value: bool) -> str:
    """图例契约：标签 = 类别/系列名，饼/环可附与直标同源的读数（柱线图的图例只列名）。"""
    if show_value and i < len(values):
        read = f"{float(values[i]):g}%" if spec.get("stacked") == "percent" else f"{float(values[i]):g}" + chart_unit(spec)
        return f"{item} · {read}"
    return str(item)

def chart_flags(chart: Dict[str, Any]) -> Dict[str, bool]:
    """原生图例与直标的**有效**开关：compile、checks、verify 只读这里，没有第二份缺省。

    缺省值（plan 里没写该键时）读 `limits.json` 的 `chart.contract`（HTML 的 chart.js 读同一份）：
      - 饼/环：`data_labels` 开（饼带类别名与读数，环只有读数）、`legend` 关。
      - 柱/线/面积/散点：`data_labels` 关；`legend` 在两个以上系列时开。
      - 表格：两者都不适用，恒为关。
    显式写了的值（含 false）永远优先；是否放行由 `chart_readout_problems` 判断。
    """
    kind = chart.get("kind")
    if kind == "table":
        return {"legend": False, "data_labels": False}
    ct = LIMITS["chart"]["contract"]
    n_series = len((chart.get("data") or {}).get("series") or [])
    legend, labels = chart.get("legend"), chart.get("data_labels")
    def pick(table: Dict[str, Any]) -> Any:
        return table.get(kind, table["*"])
    leg_rule = pick(ct["legend_default"])
    return {
        "legend": bool(legend) if legend is not None else (n_series > 1 if leg_rule == "multi_series" else bool(leg_rule)),
        "data_labels": bool(labels) if labels is not None else bool(pick(ct["data_labels_default"])),
    }

def chart_readout_problems(chart: Dict[str, Any], has_legend_element: bool = False) -> List[Tuple[str, str]]:
    """饼/环的读数闭环：每个扇区必须能认出“是什么”，最好还能读到“多少”。

    返回 [(HARD|SOFT, 说明)]。checks 据此阻断，compile 不另立规则。
      - 类别可识别：饼 = 直标（带类别名）/ 原生图例 / legend 元素；环 = 原生图例 / legend 元素（环内直标只有数值）。
      - 数值可读：直标，或带 show_value 的 legend 元素。纯图例只给占比的视觉印象，提示而不阻断。
    """
    kind = chart.get("kind")
    if kind not in ("pie", "donut"):
        return []
    flags = chart_flags(chart)
    out: List[Tuple[str, str]] = []
    names_ok = flags["legend"] or has_legend_element or (kind == "pie" and flags["data_labels"])
    if not names_ok:
        out.append(("HARD", f"{kind} 没有任何类别读数：" + (
            "环内直标只有数值，需要原生图例（legend: true）或 legend 元素" if kind == "donut"
            else "需要直标（data_labels）、原生图例或 legend 元素")))
    elif not flags["data_labels"] and not has_legend_element:
        out.append(("SOFT", f"{kind} 没有数值直标：读者只能凭扇区面积估数；"
                            "开 data_labels，或用 legend 元素并设 show_value"))
    return out

def gray_conflicts(colors: List[str], floor: Optional[float] = None) -> List[Tuple[int, int, float]]:
    """全部两两比较（不只相邻），返回灰度明度差 ΔL* 低于下限的 (i, j, ΔL*)。"""
    floor = LIMITS["chart"]["min_series_delta_lstar"] if floor is None else floor
    out = []
    for i in range(len(colors)):
        for j in range(i + 1, len(colors)):
            d = abs(lightness(colors[i]) - lightness(colors[j]))
            if d < floor:
                out.append((i, j, d))
    return out

LABEL_INK_MIN = LIMITS["contrast"]["normal"]          # 14pt 直标按正文算，同一份 limits.json

# PowerPoint 对 dLblPos 的取值限制按图表类型而不同；XSD 只认枚举，不认这张表，
# 写错不会被 XSD 拦下，但 PowerPoint 会提示“需要修复”。来源：ECMA-376 §21.2.2.48 与 python-pptx 分析文档。
def allowed_label_positions(plot_tag: str, grouping: str = "clustered") -> Optional[set]:
    """None 表示该类型不允许写 dLblPos（donut、area）；集合为允许值。"""
    if plot_tag == "barChart":
        return {"ctr", "inEnd", "inBase"} if grouping in ("stacked", "percentStacked") \
            else {"ctr", "inEnd", "inBase", "outEnd"}
    if plot_tag in ("lineChart", "scatterChart"):
        return {"t", "b", "l", "r", "ctr"}
    if plot_tag == "pieChart":
        return {"bestFit", "ctr", "inEnd", "outEnd"}
    return None

def chart_surface(page: Dict[str, Any], el: Dict[str, Any]) -> str:
    """图表（或图例）真实落在的底色。被图片或渐变承载时无法静态判定，退回页面底色并由 checks 提示。"""
    return resolve_bg(page, el) or page_bg(page)

def chart_surface_known(page: Dict[str, Any], el: Dict[str, Any]) -> bool:
    return resolve_bg(page, el) is not None

def chart_style(surface: str) -> Dict[str, str]:
    """结构色：取在该承载面上对比更高的那一套（不是只看亮度阈值，中灰底也能选对）。"""
    cfg = LIMITS["chart"]["style"]
    return cfg["light"] if contrast_ratio(cfg["light"]["body"], surface) >= contrast_ratio(cfg["dark"]["body"], surface) \
        else cfg["dark"]

def chart_mode(surface: str) -> str:
    return "light" if chart_style(surface) is LIMITS["chart"]["style"]["light"] else "dark"

def best_ink(surface: str) -> str:
    """色块里的字：先在深墨与白墨里选高对比的；两者都不到 4.5（中明度色块，如 #C55A11 上白字 4.33）
    就改用纯黑——黑与白对任何底色至少有一个 ≥ 4.58，所以总能读清。"""
    dark = LIMITS["chart"]["style"]["light"]["title"]
    best = max((dark, "#FFFFFF"), key=lambda c: contrast_ratio(c, surface))
    if contrast_ratio(best, surface) >= LABEL_INK_MIN:
        return best
    return max((best, "#000000", "#FFFFFF"), key=lambda c: contrast_ratio(c, surface))

def series_ink(color: str, surface: str, fallback: str) -> str:
    """线/点直标：能用系列色读得清（≥4.5）就用，保持归属；读不清退回结构色，可读性优先。"""
    return color.upper() if contrast_ratio(color, surface) >= LABEL_INK_MIN else fallback

def chart_unit(chart: Dict[str, Any]) -> str:
    """直标与图例的单位：图表级优先，否则取各系列声明的同一个单位。checks 保证多系列单位一致。"""
    unit = str(chart.get("unit") or "").strip()
    if unit:
        return unit
    units = {str(s["unit"]).strip() for s in ((chart.get("data") or {}).get("series") or []) if s.get("unit")}
    return units.pop() if len(units) == 1 else ""

def chart_label_plan(plan: Dict[str, Any], chart: Dict[str, Any], surface: str) -> List[Dict[str, Any]]:
    """直标的唯一决策：每个系列（饼/环为唯一系列）的位置、墨色、衬底、逐点墨色。

    位置决定墨色落在哪种表面上，所以两者必须一起定：
      柱（簇）  outEnd  → 落在承载面，结构色
      柱（堆叠）ctr     → 落在系列色块，深/白墨按该色块取
      面积      不写位置（PowerPoint 不允许），默认居中落在系列色块，深/白墨
      线、散点  t（多线时最后一条 b，避免相近的线标签叠压）→ 落在承载面；多系列沿用系列色（读得清时），否则结构色
      组合折线  t       → 可能压在柱体上，加承载面色衬底，墨色在衬底上取
      饼        outEnd  → 落在承载面，结构色
      环        不写位置（不允许），默认居中落在环带，逐扇区深/白墨
    """
    kind, stacked = chart.get("kind"), chart.get("stacked")
    items, colors = chart_items(chart), chart_color_map(plan, chart)
    body = chart_style(surface)["body"].upper()
    combo = set(chart.get("combo_line_series") or [])
    multi = len(items) > 1
    if kind == "pie":
        return [{"name": items[0] if items else "", "position": "outEnd", "ink": body, "plate": None, "points": None}]
    if kind == "donut":
        return [{"name": "", "position": None, "ink": body, "plate": None,
                 "points": [best_ink(c) for c in colors]}]
    out = []
    for k, (name, color) in enumerate(zip(items, colors)):
        entry = {"name": name, "position": "outEnd", "ink": body, "plate": None, "points": None}
        if kind == "line" or kind == "scatter":
            # 多条线靠得近时同在上方的标签会叠在一起（真实渲染里见过）：最后一条放到线下，其余在线上
            below = kind == "line" and multi and k == len(items) - 1
            entry.update(position="b" if below else "t", ink=series_ink(color, surface, body) if multi else body)
        elif kind == "area":
            entry.update(position=None, ink=best_ink(color))
        elif name in combo:
            entry.update(position="t", plate=surface.upper(), ink=series_ink(color, surface, body))
        elif stacked:
            entry.update(position="ctr", ink=best_ink(color))
        out.append(entry)
    return out
