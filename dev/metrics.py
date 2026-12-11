#!/usr/bin/env python3
"""Phase 0 度量脚本（开发期工具，不进发行包）。一条命令、一次输出：
   python dev/metrics.py [--root .] [--json out.json]
输出：每文件字节/Token/行数｜重复规则计数｜Schema 字段→代码消费者｜诊断码文档/代码差集｜函数长度｜必读集。
Token 估算 = 汉字×1 + 其余字符/4（无分词器时的保守近似，只用于前后对比，不是计费值）。"""
import argparse, ast, json, re
from pathlib import Path

CJK = re.compile(r"[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]")
CODE = ("scripts", "web", "extensions/motion-3d")
SKIP = {".git", "node_modules", "dist", "__pycache__", "dev"}


def tokens(text):
    c = len(CJK.findall(text))
    return round(c + (len(text) - c) / 4)


def files(root):
    for p in sorted(root.rglob("*")):
        if p.is_file() and not (set(p.relative_to(root).parts) & SKIP):
            yield p


def sizes(root):
    out = []
    for p in files(root):
        t = p.read_text("utf-8", errors="ignore")
        out.append({"file": str(p.relative_to(root)), "bytes": p.stat().st_size, "tokens": tokens(t), "lines": t.count("\n") + 1})
    return out


# 重复规则：同一条规则应只在一处出现。
DUP = [
    ("两轮无实质改善", r"两轮无实质改善"),
    ("差一点出血", r"差一点出血"),
    ("安静区", r"安静区"),
    ("六种空间关系定义", r"尺度.{0,6}位置.{0,6}边界.{0,6}遮挡|scale.{0,3}position.{0,3}boundary.{0,3}occlusion"),
    ("五段式交付回复", r"交付回复(固定)?五段|交付回复五段"),
    ("删除→合并处置链", r"删除\s*[→＞>]\s*合并"),
]


def dup_counts(root):
    res = {}
    for label, rx in DUP:
        hits = {}
        for p in files(root):
            if p.suffix in {".md", ".json", ".py", ".js", ".html", ".css"}:
                n = len(re.findall(rx, p.read_text("utf-8", errors="ignore")))
                if n:
                    hits[str(p.relative_to(root))] = n
        res[label] = {"total": sum(hits.values()), "files": hits}
    return res


def schema_props(node, out=None):
    out = {} if out is None else out
    if isinstance(node, dict):
        for k, v in node.get("properties", {}).items():
            out.setdefault(k, 0)
            out[k] += 1
        for v in node.values():
            schema_props(v, out)
    elif isinstance(node, list):
        for v in node:
            schema_props(v, out)
    return out


def py_funcs(text):
    try:
        t = ast.parse(text)
    except SyntaxError:
        return []
    return sorted(((n.lineno, n.end_lineno, n.name) for n in ast.walk(t) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))))


JS_DEF = re.compile(r"^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(|^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>)|^\s*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{\s*$")


def js_funcs(text):
    lines, res = text.split("\n"), []
    for i, ln in enumerate(lines):
        m = JS_DEF.match(ln)
        if not m:
            continue
        name = next(g for g in m.groups() if g)
        if name in {"if", "for", "while", "switch", "catch", "function"}:
            continue
        depth, started, end = 0, False, i
        for j in range(i, min(i + 800, len(lines))):
            depth += lines[j].count("{") - lines[j].count("}")
            started = started or "{" in lines[j]
            if started and depth <= 0:
                end = j
                break
        res.append((i + 1, end + 1, name))
    return res


def code_index(root):
    idx = {}
    for d in CODE:
        for p in sorted((root / d).glob("*")):
            if p.suffix in {".py", ".js"}:
                t = p.read_text("utf-8")
                idx[str(p.relative_to(root))] = (t.split("\n"), py_funcs(t) if p.suffix == ".py" else js_funcs(t))
    return idx


def enclosing(funcs, ln):
    best = None
    for a, b, n in funcs:
        if a <= ln <= b and (best is None or a >= best[0]):
            best = (a, b, n)
    return best[2] if best else "<module>"


def consumers(root, schema):
    idx = code_index(root)
    res = {}
    for name in schema_props(schema):
        e = re.escape(name)
        rx = re.compile(r"""["']%s["']|\.%s\b|\b%s\s*[:=]""" % (e, e, e))
        hit = None
        for f, (lines, funcs) in idx.items():
            for i, ln in enumerate(lines, 1):
                if not ln.strip().startswith(("#", "//", "*", "/*")) and rx.search(ln):
                    hit = f"{f}:{enclosing(funcs, i)}"
                    break
            if hit:
                break
        res[name] = hit
    return res


def diag(root):
    docs, code = set(), set()
    drx = r"\b(?:E|W)-[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*\b"
    for p in files(root):
        if p.suffix == ".md":
            docs |= set(re.findall(drx, p.read_text("utf-8")))
        if p.suffix in {".py", ".js"} and p.parts[-2] in ("scripts","web","motion-3d"):
            code |= set(re.findall(r"""["'](%s)["']""" % drx, p.read_text("utf-8")))
    return {"docs": len(docs), "code": len(code), "code_not_in_docs": sorted(code - docs), "docs_not_in_code": sorted(docs - code)}


def func_lengths(root, top=8):
    out = sorted(((b - a + 1, f"{f}:{n}") for f, (_, fs) in code_index(root).items() for a, b, n in fs), reverse=True)
    return [{"lines": n, "fn": f} for n, f in out[:top]]


def count_lines(root):
    tot = {}
    for d in CODE:
        for p in (root / d).glob("*"):
            if d == "extensions/motion-3d":
                continue
            if p.suffix in {".py", ".js", ".css", ".html"}:
                tot[p.suffix[1:]] = tot.get(p.suffix[1:], 0) + p.read_text("utf-8").count("\n") + 1
    tot["total"] = sum(tot.values())
    return tot


def x_cov(schema):
    miss, tot = [], 0

    def walk(n, path):
        nonlocal tot
        if isinstance(n, dict):
            for k, v in n.get("properties", {}).items():
                tot += 1
                if isinstance(v, dict) and "x-consumer" not in v:
                    miss.append(f"{path}/{k}")
                walk(v, f"{path}/{k}")
            for k, v in n.items():
                if k != "properties" and isinstance(v, (dict, list)):
                    walk(v, path)
        elif isinstance(n, list):
            for v in n:
                walk(v, path)
    walk(schema, "")
    return {"fields": tot, "missing_x_consumer": len(miss), "sample": miss[:5]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=".")
    ap.add_argument("--json")
    a = ap.parse_args()
    root = Path(a.root).resolve()
    sz = sizes(root)
    docs = [x for x in sz if x["file"].endswith(".md") and not x["file"].startswith(("extensions/", "README"))]
    must_names = ("SKILL.md", "references/design-core.md", "references/craft.md") if (root / "references/design-core.md").exists() else ("SKILL.md", "references/design.md", "references/craft.md", "references/space-fusion.md", "references/web.md", "references/motion.md")
    must = [x for x in sz if x["file"] in must_names]
    schema = json.loads((root / "schemas/deck.schema.json").read_text("utf-8"))
    cons = consumers(root, schema)
    rep = {
        "totals": {"doc_bytes": sum(x["bytes"] for x in docs), "doc_tokens": sum(x["tokens"] for x in docs),
                   "code_bytes": sum(x["bytes"] for x in sz if x["file"].split("/")[0] in ("scripts", "web")),
                   "code_lines": count_lines(root),
                   "schema_bytes": sum(x["bytes"] for x in sz if x["file"].startswith("schemas/"))},
        "must_read": {"tokens": sum(x["tokens"] for x in must), "files": [x["file"] for x in must]},
        "duplicates": dup_counts(root),
        "schema_fields": {"unique_names": len(cons), "no_code_consumer": sorted(k for k, v in cons.items() if not v), "x_consumer": x_cov(schema)},
        "diag_codes": diag(root),
        "longest_functions": func_lengths(root),
    }
    if a.json:
        Path(a.json).write_text(json.dumps({**rep, "files": sz, "consumers": cons}, ensure_ascii=False, indent=1), "utf-8")
    print("bytes  tokens  lines  file")
    for x in sz:
        print(f"{x['bytes']:>7} {x['tokens']:>7} {x['lines']:>6}  {x['file']}")
    print(json.dumps(rep, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
