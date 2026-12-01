#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""设计意图核对（release 的 design 步骤）。只量可计算的事实，不输出「好看 / 不好看」。

复用，不重写：空间量测与 V-SPACE / V-RHYTHM 来自 spatial.py；主角主导来自 checks.hero_measure；
整稿模式信号来自 checks.design_signals；阈值只读 limits.json（model.LIMITS）。
本脚本只做三件新事：灰度层级量测、联系表 / 灰度总览、「待人看的页与数字依据」清单。

python3 scripts/design_report.py --plan plan.json --shots DIR --out DIR [--json design-report.json]
退出码：0 = 已生成报告（发现是 SOFT / 待人看，不是 PASS）；2 = 输入错误。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import model as M  # noqa: E402
import spatial  # noqa: E402
import checks  # noqa: E402

SCOPE = "机器只量可计算的事实（占用率、最大连续空白、版面签名、主角重量比、灰度层级、跨页重复）；原创性、叙事、审美由人签收。"
TEXT_TYPES = ("title", "body", "text", "number", "caption", "footer")


def _gray_weight(gray, box, page_in, bg_l) -> float:
    """元素包围盒内 |L − 页底 L| 的均值 × 面积占比：灰度总览里「谁最抢眼」的数字化。"""
    W, H = gray.size
    x, y, w, h = box
    x0, y0 = max(int(x / page_in[0] * W), 0), max(int(y / page_in[1] * H), 0)
    x1, y1 = min(int((x + w) / page_in[0] * W), W), min(int((y + h) / page_in[1] * H), H)
    if x1 <= x0 or y1 <= y0:
        return 0.0
    crop = gray.crop((x0, y0, x1, y1)).tobytes()
    dev = sum(abs(v - bg_l) for v in crop) / len(crop) / 255.0
    return dev * ((x1 - x0) * (y1 - y0)) / (W * H)


def _sheet(pngs: List[Path], out: Path, gray: bool, cols: int = 3, tw: int = 384) -> None:
    from PIL import Image, ImageDraw
    th = tw * 9 // 16
    rows = (len(pngs) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * (tw + 12) + 12, rows * (th + 34) + 12), (24, 24, 24))
    d = ImageDraw.Draw(sheet)
    for i, p in enumerate(pngs):
        with Image.open(p) as im:
            t = im.convert("L").convert("RGB") if gray else im.convert("RGB")
            t = t.resize((tw, th), Image.LANCZOS)
        x, y = 12 + (i % cols) * (tw + 12), 12 + (i // cols) * (th + 34)
        sheet.paste(t, (x, y))
        d.text((x, y + th + 8), f"p{i + 1:02d}", fill=(220, 220, 220))
    sheet.save(out, "PNG")



def _grid_bits(png: Path, cols: int = 32, rows: int = 18, thr: int = 24) -> List[int]:
    """页面的粗粒度“墨迹分布”：下采样到 cols×rows，偏离底色的格记 1。只用来比版面，不读内容。"""
    from PIL import Image
    with Image.open(png) as im:
        g = im.convert("L").resize((cols, rows), Image.BOX)
    px = list(g.tobytes())
    bg = max(set(px), key=px.count)
    return [1 if abs(v - bg) > thr else 0 for v in px]


def originality(rows: List[Dict[str, Any]], pngs: List[Path], views: List[Dict[str, Any]], cfg: Dict[str, Any], add) -> Dict[str, Any]:
    """原创性防线（只量事实）：整稿版面签名聚类、近重复页、跨页重复元素的位置一致性。阈值为 provisional → 只出 SOFT。"""
    import math
    ids = [r["id"] for r in rows]
    bits = [_grid_bits(p) for p in pngs]
    dist = lambda a, b: sum(x != y for x, y in zip(a, b)) / float(len(a))
    n, near, link = len(ids), [], {}
    for i in range(n):
        for j in range(i + 1, n):
            d = dist(bits[i], bits[j])
            if d <= cfg["near_duplicate"]:
                near.append({"a": ids[i], "b": ids[j], "distance": round(d, 3)})
                add("SOFT", "V-ORIG", f"{ids[i]}~{ids[j]}", f"近重复页：墨迹分布差异 {d:.1%} ≤ {cfg['near_duplicate']:.0%}。同构是有意的节奏就在 rationale 里说明，否则合并或重构")
            if d <= cfg["cluster"]:
                link.setdefault(i, set()).add(j); link.setdefault(j, set()).add(i)
    seen, clusters = set(), []
    for i in range(n):
        if i in seen: continue
        stack, comp = [i], []
        while stack:
            k = stack.pop()
            if k in seen: continue
            seen.add(k); comp.append(k); stack.extend(link.get(k, ()))
        clusters.append(sorted(ids[k] for k in comp))
    biggest = max((len(c) for c in clusters), default=0)
    if n >= 4 and biggest / n > cfg["cluster_share_max"]:
        add("SOFT", "V-ORIG", "整稿", f"版面签名聚类：最大一簇占 {biggest}/{n} 页（> {cfg['cluster_share_max']:.0%}）：整稿像同一个模板填空")
    # 跨页重复元素：同类型、同尺寸（±0.1in）视为同一母题实例；位置应当“完全一致”或“明显不同”，差一点点是漂移
    groups: Dict[Any, List[Any]] = {}
    for pid, v in zip(ids, views):
        for it in v["items"]:
            el = it["el"]; box = v["boxes"].get(el.get("id"))
            if box and el.get("type") in ("shape", "divider"):
                groups.setdefault((el.get("type"), round(box[2], 1), round(box[3], 1)), []).append((pid, box))
    motifs = []
    for key, mem in groups.items():
        if len({m[0] for m in mem}) < 2: continue
        off = max(math.hypot(a[1][0] - b[1][0], a[1][1] - b[1][1]) for a in mem for b in mem)
        status = "CONSISTENT" if off <= cfg["motif_exact_in"] else "DRIFT" if off <= cfg["motif_drift_in"] else "VARIES"
        motifs.append({"type": key[0], "size_in": [key[1], key[2]], "pages": sorted({m[0] for m in mem}), "max_offset_in": round(off, 3), "status": status})
        if status == "DRIFT":
            add("SOFT", "V-MOTIF", "/".join(sorted({m[0] for m in mem})), f"重复元素 {key[0]} {key[1]}×{key[2]} in 跨页位置差 {off:.2f} in：像同一母题但没对齐（≤ {cfg['motif_exact_in']} in 才算同位）")
    return {"signature_grid": "32x18", "clusters": clusters, "near_duplicates": near, "motif_consistency": motifs,
            "blind_review": {"protocol": "references/review.md 一", "status": "NOT_RUN_BY_MACHINE", "note": "“换主题测试”只能由人盲评；机器不给原创性评分"}}


def build(plan: Dict[str, Any], shots: Path, out: Path) -> Dict[str, Any]:
    from PIL import Image
    pages = plan.get("pages") or []
    views = M.page_views(plan)
    w_in, h_in = M.canvas()
    pngs = [shots / f"slide-{i + 1:02d}.png" for i in range(len(pages))]
    missing = [str(p) for p in pngs if not p.is_file()]
    if missing:
        raise FileNotFoundError(f"缺少页面 PNG: {missing[:3]}（先运行 web_export.mjs shots）")
    findings: List[Dict[str, str]] = []
    add = lambda lv, code, where, msg: findings.append({"level": lv, "code": code, "where": where, "message": msg})
    rows, spatial_rows = [], []
    space_cfg = M.LIMITS.get("space", {})
    for i, (page, view, png) in enumerate(zip(pages, views, pngs)):
        pid = str(page.get("id"))
        sm = spatial.page_metrics(png, w_in, h_in)
        spatial_rows.append((pid, sm))
        focus_id = page.get("focus_element")
        fe = next((e for e in view["elems"] if e.get("id") == focus_id and "x" in e), None)
        fbox = M.rot_box((float(fe["x"]), float(fe["y"]), float(fe["w"]), float(fe["h"])), fe.get("rotation")) if fe else None
        spatial.check_page(pid, page, sm, fbox, space_cfg, add)
        comp = page.get("composition") or {}
        hero = None
        if focus_id:
            m = checks.hero_measure(page, focus_id, view["boxes"], view["items"])
            if m:
                mine, top_id, top_w = m
                hero = {"focus_weight_in2": round(mine, 3), "top_other": top_id, "top_other_weight_in2": round(top_w, 3), "measured_ratio": round(mine / top_w, 2)}
                declared = comp.get("hero_ratio")
                if declared and mine < top_w * float(declared):
                    add("SOFT", "V-HERO", pid, f"声明 hero_ratio={declared}，量得主角:最重配角 = {hero['measured_ratio']}（{focus_id} {mine:.2f} in² vs {top_id} {top_w:.2f} in²）")
        # 灰度层级：主角在灰度图里是否仍是最抢眼的元素
        gray_info = None
        with Image.open(png) as im:
            g = im.convert("L").resize((640, 360))
        bg_l = max(g.getcolors(maxcolors=256), key=lambda c: c[0])[1]
        weights = {}
        for it in view["items"]:
            el = it["el"]; eid = str(el.get("id"))
            if el.get("overlap_allowed") and el.get("type") in ("image", "shape"):
                continue
            box = view["boxes"].get(el.get("id"))
            if box is not None and el.get("type") in TEXT_TYPES + ("image", "chart"):
                weights[eid] = _gray_weight(g, box, (w_in, h_in), bg_l)
        if focus_id and focus_id in weights and len(weights) > 1:
            ranked = sorted(weights.items(), key=lambda kv: -kv[1])
            rank = [k for k, _ in ranked].index(focus_id) + 1
            gray_info = {"focus_rank": rank, "of": len(ranked), "focus_weight": round(weights[focus_id], 4), "top": ranked[0][0], "top_weight": round(ranked[0][1], 4)}
            if rank > 1:
                add("SOFT", "V-GRAY", pid, f"灰度层级：主角 {focus_id} 排第 {rank}/{len(ranked)}（{weights[focus_id]:.4f}），最抢眼是 {ranked[0][0]}（{ranked[0][1]:.4f}）：看灰度总览确认主次")
        rows.append({"page": i + 1, "id": pid, "role": page.get("role"),
                     "declared": {k: comp.get(k) for k in ("temperament", "negative_space", "hero_ratio", "reading_path", "exception") if comp.get(k) is not None} | ({"focus_element": focus_id} if focus_id else {}),
                     "metrics": {"ink_share": sm["ink_share"], "empty_share": sm["empty_share"], "empty_box_in": sm["empty_box"], "layout_signature": sm["layout"], "hero": hero, "gray": gray_info}})
    spatial.rhythm(spatial_rows, w_in, h_in, space_cfg, add)
    rep = checks.design_signals(plan, views)   # 整稿模式信号（连续同构、素材复用、待主张页…），复用既有口径
    for it in rep.items:
        add(it.level, it.code, it.where, it.message)
    orig = originality(rows, pngs, views, M.LIMITS["originality"], add)
    out.mkdir(parents=True, exist_ok=True)
    _sheet(pngs, out / "contact-sheet.png", False)
    _sheet(pngs, out / "grayscale-sheet.png", True)
    # 待人看的页与数字依据：被任何发现点名的页 + 声明了空间气质的页（核对声明与观感是否相符）+ 转折页
    by_page: Dict[str, List[Dict[str, Any]]] = {}
    ids = [r["id"] for r in rows]
    for f in findings:
        for pid in ids:
            if f["code"] in ("V-RHYTHM",) and pid in f["message"].split(" 连续")[0]:
                by_page.setdefault(pid, []).append(f)
            elif f["where"].split("/")[0] == pid:
                by_page.setdefault(pid, []).append(f)
    review = []
    for r in rows:
        why = [f"{f['code']}: {f['message']}" for f in by_page.get(r["id"], [])]
        if r["declared"].get("temperament"):
            why.append(f"声明 temperament={r['declared']['temperament']}：量得占用 {r['metrics']['ink_share']:.0%}、最大连续空白 {r['metrics']['empty_share']:.0%}，请看这一页是否真的像声明的那样")
        if r["role"] == "turn":
            why.append("转折页：叙事是否在这里真的转向，由人判断")
        if why:
            review.append({"page": r["page"], "id": r["id"], "why": why, "numbers": r["metrics"]})
    spine = [{"page": i + 1, "role": p.get("role"), "claim": p.get("claim"), "weight": p.get("weight")}
             for i, p in enumerate(plan.get("pages") or [])]
    # Story Spine 跨页一致性：只量事实（缺失、扁平、无顶点、首尾职能），好不好由人判断
    ws = [s["weight"] for s in spine if s["weight"]]
    n = len(spine)
    if n >= 3:
        if not ws:
            add("SOFT", "V-SPINE", "整稿", "没有任何页写 data-weight：Story Spine 无法判断高潮与停顿")
        else:
            if len(ws) < n:
                add("SOFT", "V-SPINE", "整稿", f"{n - len(ws)} 页没有有效 data-weight：分量只写了一部分，Story Spine 不完整")
            if max(ws) < 5:
                add("SOFT", "V-RHYTHM", "整稿", "没有分量 5 的页：schema 定义 5 = 全稿最重，整稿没有顶点")
            if len(ws) == n and len(set(ws)) == 1:
                add("SOFT", "V-RHYTHM", "整稿", f"所有页分量都是 {ws[0]}：整稿没有轻重")
            elif len(ws) == n and sum(1 for w in ws if w >= 4) > n / 2:
                add("SOFT", "V-RHYTHM", "整稿", "过半页分量 ≥ 4：页页都重等于没有高潮")
        if spine[0]["role"] != "open":
            add("SOFT", "V-SPINE", "第 1 页", f"首页职能是 {spine[0]['role']}，不是 open：确认这份稿不需要建立问题")
        if spine[-1]["role"] not in ("close", "hold"):
            add("SOFT", "V-SPINE", f"第 {n} 页", f"末页职能是 {spine[-1]['role']}，不是 close：确认整稿有收束")
    return {"story_spine": spine, "version": 1, "deck_id": plan.get("deck_id"), "scope": SCOPE, "pages": rows, "originality": orig, "findings": findings, "review_list": review,
            "artifacts": {"contact_sheet": "contact-sheet.png", "grayscale_sheet": "grayscale-sheet.png"},
            "status": "REVIEW" if review or findings else "NO_FINDINGS", "note": "REVIEW = 有页面待人看；本报告不是通过 / 不通过，也不评价好看与否"}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--plan", required=True); ap.add_argument("--shots", required=True); ap.add_argument("--out", required=True); ap.add_argument("--json")
    a = ap.parse_args()
    try:
        plan = json.load(open(a.plan, encoding="utf-8"))
        rep = build(plan, Path(a.shots), Path(a.out))
    except (OSError, ValueError, FileNotFoundError) as e:
        print(f"ERROR {e}", file=sys.stderr); return 2
    dest = Path(a.json) if a.json else Path(a.out) / "design-report.json"
    dest.write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
    for f in rep["findings"]:
        print(f"{f['level']:5} {f['code']:10} {f['where']}: {f['message'][:140]}")
    print(f"DESIGN {rep['status']} pages={len(rep['pages'])} findings={len(rep['findings'])} review_pages={len(rep['review_list'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
