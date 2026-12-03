# -*- coding: utf-8 -*-
"""浏览器自动化：Playwright（Python）是唯一的浏览器驱动。启动、资源锁、探针注入、环境诊断（doctor）只在这里。
浏览器内执行的测量代码在 web/probe.js（Chromium 内的脚本，不是第二套服务端运行时）。"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .core import EXIT_UNVERIFIED

ROOT = Path(__file__).resolve().parents[2]
PROBE_JS = (ROOT / "web" / "probe.js").read_text("utf-8")


class BrowserUnavailable(Exception):
    """浏览器起不来 = 环境 UNVERIFIED（退出码 4），不是稿件问题，也不得视为 PASS。"""

    def __init__(self, info: Dict[str, str]) -> None:
        self.info = info
        super().__init__(info.get("detail", "browser unavailable"))


def classify_launch_error(e: BaseException) -> Dict[str, str]:
    m = str(e)
    lib = re.search(r"error while loading shared libraries: (\S+?):", m)
    if lib:
        return {"reason": "ENV_BROWSER_LIBS", "detail": f"缺系统库 {lib.group(1)}", "hint": "Linux: python -m playwright install --with-deps chromium（需 root），或 apt 安装 libnspr4 libnss3 libgbm1 libasound2"}
    if re.search(r"Executable doesn't exist|playwright install", m, re.I):
        return {"reason": "ENV_BROWSER_MISSING", "detail": "未安装 Chromium", "hint": "python -m playwright install chromium"}
    if re.search(r"sandbox|EPERM|EACCES", m, re.I):
        return {"reason": "ENV_BROWSER_SANDBOX", "detail": "沙箱/权限限制", "hint": "以非 root 运行，或检查 user namespace 权限"}
    return {"reason": "ENV_BROWSER_LAUNCH", "detail": m.split("\n")[0][:200], "hint": "运行 python -m ppt_vad doctor"}


class Session:
    """一次命令（或一次 release）唯一的 Chromium 实例。"""

    def __enter__(self) -> "Session":
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as e:
            raise BrowserUnavailable({"reason": "ENV_PLAYWRIGHT_MISSING", "detail": "未安装 playwright（Python）", "hint": "pip install -r requirements.txt"}) from e
        self._pw = sync_playwright().start()
        try:
            self.browser = self._pw.chromium.launch()
        except Exception as e:  # noqa: BLE001
            self._pw.stop()
            raise BrowserUnavailable(classify_launch_error(e)) from e
        return self

    def __exit__(self, *exc: Any) -> None:
        try:
            self.browser.close()
        finally:
            self._pw.stop()


def lock_network(ctx: Any, logs: List[str]) -> None:
    """只放行 file: / data: / blob: / about:；任何 http(s) 请求中止并记入 logs（audit 判 BLOCK）。远程资源会让渲染随网络漂移。"""
    def handler(route: Any) -> None:
        logs.append("external-request-blocked: " + route.request.url)
        route.abort()
    ctx.route(re.compile(r"^(?!file:|data:|blob:|about:)", re.I), handler)


def open_deck(browser: Any, deck_url: str, page_px: Tuple[int, int], w: Optional[int] = None, h: Optional[int] = None,
              dpr: int = 2, q: str = "export", mobile: bool = False) -> Tuple[Any, Any, List[str]]:
    ctx = browser.new_context(viewport={"width": w or page_px[0], "height": h or page_px[1]}, device_scale_factor=dpr,
                              has_touch=mobile, reduced_motion="reduce" if q else "no-preference")
    ctx.add_init_script(script=PROBE_JS)
    page = ctx.new_page()
    logs: List[str] = []
    lock_network(ctx, logs)
    page.on("console", lambda m: logs.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: logs.append("pageerror: " + str(e)))
    page.on("requestfailed", lambda r: logs.append("requestfailed: " + r.url))
    page.goto(deck_url + (f"?{q}" if q else ""), wait_until="load")
    page.wait_for_selector('html[data-dk-ready="1"]', state="attached", timeout=8000)
    return ctx, page, logs


def doctor(as_json: bool = False) -> int:
    rows: List[Dict[str, Any]] = []

    def add(required: bool, name: str, ok: bool, detail: str, hint: str = "") -> None:
        rows.append({"required": required, "name": name, "status": "OK" if ok else ("UNVERIFIED" if required else "MISSING(optional)"),
                     "detail": detail, **({} if ok else {"hint": hint})})

    v = sys.version_info
    add(True, "python >= 3.10", v >= (3, 10), f"{v.major}.{v.minor}.{v.micro}", "安装 Python 3.10+")
    for mod, pipn in (("pptx", "python-pptx"), ("jsonschema", "jsonschema"), ("PIL", "Pillow"), ("lxml", "lxml"), ("numpy", "numpy"),
                      ("pypdf", "pypdf"), ("pypdfium2", "pypdfium2"), ("playwright", "playwright")):
        try:
            __import__(mod)
            add(True, f"py:{pipn}", True, "import ok")
        except ImportError:
            add(True, f"py:{pipn}", False, "missing", "pip install -r requirements.txt（PEP 668 环境请用 venv）")
    try:
        with Session() as s:
            add(True, "chromium launch", True, s.browser.version)
    except BrowserUnavailable as e:
        add(True, "chromium launch", False, f"{e.info['reason']}: {e.info['detail']}", e.info["hint"])
    so = shutil.which("soffice")
    ver = ""
    if so:
        try:
            ver = subprocess.run([so, "--version"], capture_output=True, text=True, timeout=30).stdout.strip()
        except Exception:  # noqa: BLE001
            ver = ""
    add(False, "LibreOffice (PPTX render check)", bool(ver), ver or "未安装：PPTX 真实渲染对照为 UNVERIFIED", "安装 libreoffice-impress")
    fc = shutil.which("fc-list")
    cjk = bool(fc and subprocess.run([fc, ":lang=zh"], capture_output=True, text=True).stdout.strip())
    add(False, "CJK font", cjk, "见 fc-list :lang=zh", "apt install fonts-noto-cjk")
    bad = [r for r in rows if r["required"] and r["status"] != "OK"]
    status = "UNVERIFIED" if bad else "OK"
    if as_json:
        print(json.dumps({"status": status, "exit_code": EXIT_UNVERIFIED if bad else 0, "checks": rows}, ensure_ascii=False, indent=2))
    else:
        for r in rows:
            print(f"{r['status']:<18} {'[必需]' if r['required'] else '[可选]'} {r['name']} — {r['detail']}" + (f"  → {r['hint']}" if r.get("hint") else ""))
        print(f"DOCTOR {status}" + ("（环境问题，不是稿件问题；exit 4）" if bad else ""))
    return EXIT_UNVERIFIED if bad else 0
