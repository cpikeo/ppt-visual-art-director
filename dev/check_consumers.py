#!/usr/bin/env python3
"""x-consumer CI：Schema 每个 x-consumer = `路径:符号`（符号可附括号注释；<module> 表示文件级）。
路径必须存在、符号必须能在该文件 grep 到；否则退出 1。无消费者的字段直接从 Schema 删除，不留「以防万一」。
python dev/check_consumers.py [--list-bad]"""
import json, re, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
FILES = [ROOT / "schemas" / "deck.schema.json", ROOT / "extensions" / "motion-3d" / "motion.schema.json"]
def walk(o, path=""):
    if isinstance(o, dict):
        for k, v in o.items():
            if k == "x-consumer" and isinstance(v, str): yield path, v
            else: yield from walk(v, f"{path}/{k}")
    elif isinstance(o, list):
        for i, v in enumerate(o): yield from walk(v, f"{path}/{i}")
def check():
    bad, n = [], 0; cache = {}
    for f in FILES:
        for where, spec in walk(json.loads(f.read_text("utf-8"))):
            n += 1; m = re.match(r"^([\w./\-]+):([^\s(]+)", spec)
            if not m: bad.append((f.name, where, spec, "格式应为 path:symbol")); continue
            rel, sym = m.groups(); fp = ROOT / rel
            if not fp.is_file(): bad.append((f.name, where, spec, "路径不存在")); continue
            if sym == "<module>": continue
            txt = cache.setdefault(fp, fp.read_text("utf-8")); leaf = re.split(r"[.:]", sym)[-1]
            if not re.search(r"(?<![\w$])" + re.escape(leaf) + r"(?![\w$])", txt): bad.append((f.name, where, spec, "符号 grep 不到"))
    return n, bad
if __name__ == "__main__":
    n, bad = check()
    print(f"x-consumer {n} 处，失败 {len(bad)}")
    if "--list-bad" in sys.argv or bad:
        for b in bad[:60]: print("  ", *b)
    sys.exit(1 if bad else 0)
