"""设计观察信号（ADVISORY）：只产出 Observation（事实 → 证据 → 位置 → 复核问题），永不产出 HARD / SOFT。

输入是 plan 的几何与字段（不是渲染图；渲染图上的像素量测在 spatial.py）。
本模块的每个数值都是有限的代理量，不能推出“好看 / 有主次 / 有节奏 / 原创”：
  - size_proxy_in2：文字 = 字号² × 字数（em 方块面积）；图 / 图表 / 色块 = 包围盒面积。两类量纲不同，只能粗略比较尺度，
    既不是视觉重量，也不是视觉显著性（色彩、位置、对比、留白、动态都没有计入）；
  - 跨页指纹：元素类型 + 0.5 in 量化后的包围盒，相同只说明骨架相同，不说明构图雷同是缺陷。
没有任何信号 ≠ 设计合格；有信号 ≠ 设计有问题。结果只引导人 / AI 去看对应页的真实渲染。
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from model import LIMITS, TEXT_TYPES, Report, all_elements, canvas, page_views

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


def field_signals(rep: Report, plan: Dict[str, Any]) -> None:
    """字段文本 Lint 的复核信号（L-COPY / L-CARD）。原先只由 compile 路径的 checks 产出，design-report 与 release 读不到；
    现在与其他信号同出一处。整稿字段仍是占位时不做复制比较（占位词互相相似没有意义）。"""
    import brief_lint
    from checks import _UNDECLARED
    cfg = LIMITS["brief_lint"]
    brief = plan.get("brief") or {}
    undeclared = any(_UNDECLARED in str(plan.get(k) or "") for k in ("audience", "goal", "core_claim")) or \
        any(_UNDECLARED in str(brief.get(k) or "") for k in ("insight", "concept")) or \
        any(_UNDECLARED in str(v) for v in (brief.get("veto") or []))
    for lint in ([] if undeclared else brief_lint.check_deck(plan, cfg)) + brief_lint.check_pages(plan.get("pages") or [], cfg):
        if lint.kind in ("copy", "card_empty"):
            rep.signal("L-COPY" if lint.kind == "copy" else "L-CARD", lint.where, lint.observation, lint.question)


def review_signals(plan: Dict[str, Any], views: Optional[List[Dict[str, Any]]] = None) -> Report:
    """页面级 + 整稿级信号。返回的 Report 只有 signals，没有 items。"""
    rep = Report()
    views = page_views(plan) if views is None else views
    for page, view in zip(plan.get("pages") or [], views):
        _page_signals(rep, page, view)
    if len(plan.get("pages") or []) >= 2:
        _deck_signals(rep, plan, views, LIMITS["evidence"])
    field_signals(rep, plan)
    return rep
