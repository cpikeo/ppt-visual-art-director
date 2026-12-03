# -*- coding: utf-8 -*-
"""统一入口：python -m ppt_vad <命令>。唯一的服务端执行环境是 Python；退出码 0 PASS｜1 BLOCK｜2 输入错误｜4 环境/能力 UNVERIFIED。"""
from __future__ import annotations

import argparse
import json
import sys
from typing import List, Optional

from . import browser as br
from . import compiler, evidence, verify
from .core import CliError, EXIT_ERROR, EXIT_UNVERIFIED, contract_sync, utf8_stdio
from .release import gate_from_file, run_release
from .web_audit import run_audit
from .web_export import Deck, J, cmd_image_export, cmd_plan, cmd_shots

CMDS = "doctor | audit | shots | pdf | pptx-image | plan | pptx | compile | verify | evidence | release | gate | contract | contract-check"


def _unverified(e: br.BrowserUnavailable) -> int:
    print(json.dumps({"status": "UNVERIFIED", "exit_code": EXIT_UNVERIFIED, "scope": "environment", **e.info, "note": "浏览器无法启动：环境问题，不是稿件问题；不得视为 PASS"}, ensure_ascii=False, indent=2), file=sys.stderr)
    return EXIT_UNVERIFIED


def main(argv: Optional[List[str]] = None) -> int:
    utf8_stdio()
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] in ("-h", "--help"):
        print(f"usage: python -m ppt_vad <{CMDS}> ...")
        return 0 if argv else EXIT_ERROR
    cmd, rest = argv[0], argv[1:]
    try:
        if cmd == "doctor":
            return br.doctor("--json" in rest)
        if cmd in ("contract", "contract-check"):
            check = cmd == "contract-check" or "--check" in rest
            drift = contract_sync(check)
            if drift:
                print("\n".join(drift), file=sys.stderr)
                return 1
            print("CONTRACT OK：web/ 生成块与 schemas/limits.json 一致" if check else "已生成 web/ 契约块")
            return 0
        if cmd == "compile":
            return compiler.main(rest)
        if cmd == "verify":
            return verify.main(rest)
        if cmd == "evidence":
            return evidence.main(rest)
        ap = argparse.ArgumentParser(prog=f"ppt_vad {cmd}")
        if cmd == "gate":
            ap.add_argument("release_json"); ap.add_argument("--allow-unverified", default="")
            a = ap.parse_args(rest)
            return gate_from_file(a.release_json, {x for x in a.allow_unverified.split(",") if x})
        ap.add_argument("deck"); ap.add_argument("out", nargs="?")
        ap.add_argument("--force", action="store_true"); ap.add_argument("--dpr", type=int, default=2, choices=(1, 2, 3))
        ap.add_argument("--shots"); ap.add_argument("--from-shots"); ap.add_argument("--assets"); ap.add_argument("--vector", action="store_true")
        ap.add_argument("--production", action="store_true")
        ap.add_argument("--draft", action="store_true"); ap.add_argument("--vector-pdf", action="store_true")
        ap.add_argument("--allow-unverified", default=""); ap.add_argument("--powerpoint-evidence"); ap.add_argument("--design-signoff")
        ap.add_argument("--out", dest="out_opt")
        a = ap.parse_args(rest)
        if cmd == "release":
            if not a.out_opt:
                raise CliError("release 需要 --out dist/NAME")
            with br.Session() as s:
                return run_release(a.deck, a.out_opt, s.browser, a.dpr, a.force, a.draft, a.vector_pdf, {x for x in a.allow_unverified.split(",") if x},
                                   a.powerpoint_evidence, a.design_signoff)
        if cmd not in ("audit", "shots", "pdf", "pptx-image", "plan", "pptx"):
            raise CliError(f"unknown command {cmd}；可用：{CMDS}")
        deck = Deck(a.deck, a.force)
        if cmd == "pptx-image" and a.from_shots:   # 只装配已有 PNG，不需要浏览器
            return cmd_image_export(deck, None, cmd, a.out, a.dpr, a.from_shots, False, print)
        with br.Session() as s:
            if cmd == "audit":
                return run_audit(deck, s.browser, a.shots or "audit-shots", print)
            if cmd == "shots":
                return cmd_shots(deck, s.browser, a.shots or a.out or "shots", a.dpr, print)
            if cmd in ("pdf", "pptx-image"):
                return cmd_image_export(deck, s.browser, cmd, a.out, a.dpr, a.from_shots, a.vector, print)
            return cmd_plan(deck, s.browser, cmd, a.out, a.assets, a.production, print)
    except br.BrowserUnavailable as e:
        return _unverified(e)
    except CliError as e:
        print(json.dumps({"status": "ERROR", "errors": e.errors}, ensure_ascii=False, indent=2), file=sys.stderr)
        return EXIT_ERROR


if __name__ == "__main__":
    sys.exit(main())
