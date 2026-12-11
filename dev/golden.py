#!/usr/bin/env python3
"""图表 golden snapshot（开发期，不进发行包）：11 种图 spec → 真实 Chromium 中渲染的 SVG → SHA-256。
python dev/golden.py            比对 dev/golden/charts.json（不一致退出 1）
python dev/golden.py --update   重写快照（仅在有意改动图表渲染后）"""
import hashlib, json, re, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parent.parent
CAT = ["A", "B", "C", "D"]
S2 = [{"id": "s1", "name": "甲", "values": [10, 20, 15, 30]}, {"id": "s2", "name": "乙", "values": [8, 12, 22, 18]}]
SPECS = {
 "bar": {"kind": "bar", "unit": "%", "value_axis": {"min": 0}, "data": {"categories": CAT, "category_ids": list("abcd"), "series": S2[:1]}},
 "line": {"kind": "line", "legend": "direct", "data": {"categories": CAT, "category_ids": list("abcd"), "series": S2}},
 "area": {"kind": "area", "value_axis": {"min": 0}, "data": {"categories": CAT, "category_ids": list("abcd"), "series": S2[:1]}},
 "pie": {"kind": "pie", "data": {"categories": CAT, "category_ids": list("abcd"), "series": [{"id": "s1", "name": "占比", "values": [40, 30, 20, 10]}]}},
 "donut": {"kind": "donut", "data": {"categories": CAT, "category_ids": list("abcd"), "series": [{"id": "s1", "name": "占比", "values": [40, 30, 20, 10]}]}},
 "scatter": {"kind": "scatter", "data": {"series": [{"id": "s1", "name": "甲", "points": [{"x": 1, "y": 3, "r": 5, "label": "p1"}, {"x": 4, "y": 8, "r": 20, "label": "p2"}, {"x": 7, "y": 5, "r": 10}]}]}},
 "slope": {"kind": "slope", "data": {"categories": ["前", "后"], "series": [{"id": "s1", "name": "甲", "values": [10, 20]}, {"id": "s2", "name": "乙", "values": [8, 12]}]}},
 "dumbbell": {"kind": "dumbbell", "data": {"categories": CAT, "series": S2}},
 "waterfall": {"kind": "waterfall", "data": {"categories": ["起", "增", "减", "终"], "series": [{"id": "s1", "name": "变动", "values": [50, 20, -15, 55]}], "totals": [0, 3]}},
 "heatmap": {"kind": "heatmap", "data": {"categories": CAT, "rows": [{"name": "r1", "values": [1, 5, 3, 9]}, {"name": "r2", "values": [4, 2, 8, 6]}], "series": [{"id": "h", "name": "h", "values": [0]}]}},
 "stacked-area": {"kind": "stacked-area", "data": {"categories": [1, 2, 3, 4], "series": S2}},
}
def main():
    snap = {}
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--force-color-profile=srgb", "--font-render-hinting=none"]); pg = b.new_page(viewport={"width": 640, "height": 360})
        pg.set_content("<body style='margin:0;background:#fff;color:#111;font-family:sans-serif'>" + "".join(f"<div id='h-{k}' style='width:640px;height:360px' data-chart='{json.dumps(v, ensure_ascii=False)}'></div>" for k, v in SPECS.items()) + "</body>")
        for f in ("color.js", "chart.js", "chart-ext.js"):
            pg.add_script_tag(content=(ROOT / "web" / f).read_text("utf-8"))
        pg.evaluate("DeckChart.redraw()")
        for k in SPECS:
            err = pg.evaluate(f"document.getElementById('h-{k}').dataset.chartError || ''")
            html = pg.evaluate(f"document.getElementById('h-{k}').innerHTML")
            html = re.sub(r'(?:id|aria-labelledby)="[^"]*"|url\(#[^)]*\)|#[A-Za-z]+\d+', "", html)     # 去掉自增 id
            snap[k] = {"error": err, "sha256": hashlib.sha256(html.encode()).hexdigest()[:16]}
        b.close()
    f = ROOT / "dev" / "golden" / "charts.json"
    if "--update" in sys.argv:
        f.write_text(json.dumps(snap, ensure_ascii=False, indent=1), "utf-8"); print("updated", len(snap))
    bad = [k for k, v in snap.items() if v["error"]]
    old = json.loads(f.read_text("utf-8")) if f.exists() else {}
    diff = [k for k in snap if old.get(k) != snap[k]]
    print(json.dumps({"kinds": len(snap), "errors": {k: snap[k]["error"] for k in bad}, "changed": diff}, ensure_ascii=False))
    sys.exit(1 if bad or diff else 0)
main()
