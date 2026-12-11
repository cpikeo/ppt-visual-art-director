#!/usr/bin/env python3
"""由 Schema 与代码生成文档表格（消灭「文档 N 个诊断码 vs 代码 M 个」漂移）。python dev/gen_tables.py → references/tables.generated.md"""
import json, re
from pathlib import Path
R = Path(__file__).resolve().parent.parent
sch = json.loads((R / "schemas/deck.schema.json").read_text("utf-8"))
at = json.loads((R / "schemas/asset_types.json").read_text("utf-8"))
codes = {}
for p in list((R / "scripts").glob("*.py")) + list((R / "web").glob("*.js")):
    for m in re.finditer(r"""["']((?:E|W)-[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*)["']""", p.read_text("utf-8")):
        codes.setdefault(m.group(1), set()).add(p.name)
def enums(n, acc=None):
    acc = {} if acc is None else acc
    if isinstance(n, dict):
        pr = n.get("properties", {})
        for k in ("role", "density", "weight", "motion", "rhythm"):
            if k in pr and "enum" in pr[k]: acc[k] = pr[k]["enum"]
        for v in n.values(): enums(v, acc)
    elif isinstance(n, list):
        for v in n: enums(v, acc)
    return acc
en = enums(sch["$defs"].get("extract", {}))
L = ["<!-- 由 dev/gen_tables.py 生成，勿手改 -->", "# 生成表（权威 = Schema 与代码）", f"版本 {sch['x-skill-version']} · 契约 {sch['x-contract-version']}", "## 页面枚举", "| 字段 | 取值 |", "| --- | --- |"]
L += [f"| data-{k} | {' ｜ '.join(map(str, v))} |" for k, v in en.items()]
L += ["## 图种", "| kind |", "| --- |", "| " + " ｜ ".join(sch["$defs"]["chart_spec"]["properties"]["kind"]["enum"]) + " |", "## 图片简报字段", "| 字段 |", "| --- |", "| " + " ｜ ".join(at["fields"]) + " |",
      f"## 诊断码（{len(codes)}）", "| 码 | 出处 |", "| --- | --- |"]
L += [f"| {c} | {', '.join(sorted(f))} |" for c, f in sorted(codes.items())]
(R / "references/tables.generated.md").write_text("\n".join(L) + "\n", "utf-8")
print("codes", len(codes))
