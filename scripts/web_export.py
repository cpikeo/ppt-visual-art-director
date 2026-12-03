# -*- coding: utf-8 -*-
"""Web 导出：终态 DOM → shots / pdf / pptx-image / plan / pptx。绝不整页截图当 PPTX；降级写进报告。
浏览器内抽取在 web/probe.js（extractSlide），这里只做调度、素材登记、契约落盘与 PPTX 编译。
shots 的逐页 PNG 是 PDF 与展示版 PPTX 共同的唯一像素来源（--from-shots 直接装配同一批字节）。"""
from __future__ import annotations

import base64
import contextlib
import io
import json
import re
import shutil
import tempfile
import urllib.parse
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from . import compiler
from .browser import lock_network, open_deck
from .color import color_system_of, resolve_chart_colors
from .core import CliError, LIMITS, place_atomic, sha256_bytes, sha256_file, temp_beside
from .geometry import resolve_page
from .model import SCHEMA, TEXT_TYPES


PPI = LIMITS["canvas"]["px_per_in"]
SUPPORTED_IMG = ("png", "jpg", "jpeg", "webp")
ROLES = SCHEMA["$defs"]["page"]["properties"]["role"]["enum"]
_COMP = SCHEMA["$defs"]["page"]["properties"]["composition"]["properties"]
TEMPERAMENTS = _COMP["temperament"]["enum"]
NEG_ROLES = _COMP["negative_space"]["properties"]["role"]["enum"]
ISO_CSS = ("html.dk-iso,html.dk-iso body,html.dk-iso .dk-stage,html.dk-iso .dk-viewport,html.dk-iso .dk-fit{background:transparent!important}"
           "html.dk-iso .slide{background:transparent!important}html.dk-iso .slide *{visibility:hidden!important}"
           "html.dk-iso .slide [data-dk-iso],html.dk-iso .slide [data-dk-iso] *{visibility:visible!important}"
           "html.dk-iso .slide [data-dk-iso=self] *{visibility:hidden!important}")


class Deck:
    """一份 deck.html 的解析上下文：路径、页面几何（deck-meta.page）、覆盖开关。"""

    def __init__(self, deck: str, force: bool = False) -> None:
        self.path = Path(deck).resolve()
        if not self.path.exists():
            raise CliError(f"deck 不存在: {self.path}")
        self.url = self.path.as_uri()
        self.force = force
        try:
            self.page_px = resolve_page(self.meta().get("page"))
        except ValueError as e:
            raise CliError(f"deck-meta.page 无效: {e}") from e

    def meta(self) -> Dict[str, Any]:
        m = re.search(r'<script[^>]*id="deck-meta"[^>]*>([\s\S]*?)</script>', self.path.read_text("utf-8"))
        try:
            return json.loads(m.group(1)) if m else {}
        except ValueError:
            return {}

    def open(self, browser: Any, **kw: Any) -> Tuple[Any, Any, List[str]]:
        return open_deck(browser, self.url, self.page_px, **kw)

    def guard_out(self, label: str, p: Path, suffix: Optional[str], inputs: Tuple[Path, ...] = ()) -> List[str]:
        errs: List[str] = []
        t = Path(p).resolve()
        if Path(p).is_symlink():
            errs.append(f"{label} 是符号链接，拒绝经链接写出: {t}")
        if suffix and t.suffix.lower() != suffix:
            errs.append(f"{label} 只能是 {suffix} 文件: {t.name}")
        for i in (self.path, *inputs):
            if t == Path(i).resolve():
                errs.append(f"{label} 与输入是同一个文件，会覆盖它: {t}")
        if t.is_dir():
            errs.append(f"{label} 路径是目录: {t}")
        elif not t.parent.exists():
            errs.append(f"{label} 所在目录不存在，先建目录: {t.parent}")
        elif t.exists() and t.stat().st_nlink > 1:
            errs.append(f"{label} 是硬链接，拒绝覆盖: {t}")
        elif t.exists() and not self.force:
            errs.append(f"{label} 已存在，未写入；确认要替换就加 --force: {t}")
        return errs

    def place(self, tmp: Path, dest: Path) -> None:
        place_atomic(Path(tmp), Path(dest), force=self.force)

    def write_atomic(self, dest: Path, data: bytes) -> None:
        t = temp_beside(dest)
        t.write_bytes(data)
        self.place(t, dest)


J = lambda o: json.dumps(o, ensure_ascii=False, indent=2)  # noqa: E731
shot_name = lambda i: f"slide-{i + 1:02d}.png"  # noqa: E731


def render_static(deck: Deck, browser: Any, dpr: int, on_page: Callable[[int, bytes], None]) -> Dict[str, Any]:
    """固定环境的静态终态渲染：同一 Chromium、页面尺寸视口、固定 DPR、reduced-motion、字体与图片就绪、动画终态。
    pdf（像素）与 shots（基准）共用这一个函数，差异只可能来自 PDF 封装本身。"""
    ctx, page, logs = deck.open(browser, dpr=dpr, q="export")
    try:
        page.add_style_tag(content="*{caret-color:transparent!important}")
        count = page.evaluate("() => window.Deck.count")
        env = page.evaluate("() => ({ua: navigator.userAgent, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight})")
        env["fonts"] = page.evaluate("() => window.__vad.slideFonts()")
        for i in range(count):
            page.evaluate("(k) => window.Deck.show(k)", i)
            page.evaluate("""async () => { await document.fonts.ready;
              await Promise.all([...document.images].map((im) => im.decode().catch(() => 0)));
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }""")
            png = page.screenshot(type="png", animations="disabled", caret="hide", scale="device",
                                  clip={"x": 0, "y": 0, "width": deck.page_px[0], "height": deck.page_px[1]})
            on_page(i, png)
        return {"count": count, "env": {**env, "browser": browser.version}, "logs": logs}
    finally:
        ctx.close()


def cmd_shots(deck: Deck, browser: Any, out_dir: str, dpr: int, emit: Callable[[str], None]) -> int:
    d = Path(out_dir).resolve()
    if d == deck.path.parent:
        raise CliError(f"--shots 不能是 deck 所在目录: {d}")
    d.mkdir(parents=True, exist_ok=True)
    exist = [f.name for f in d.iterdir() if re.match(r"slide-\d+\.png$|baseline\.json$", f.name)]
    if exist and not deck.force:
        raise CliError(f"{d} 已有基准产物（{', '.join(exist[:3])}），未授权覆盖；换目录或显式加 --force")
    pages: List[Dict[str, Any]] = []

    def on_page(i: int, png: bytes) -> None:
        deck.write_atomic(d / shot_name(i), png)
        pages.append({"page": i + 1, "file": shot_name(i), "sha256": sha256_bytes(png)})

    r = render_static(deck, browser, dpr, on_page)
    for f in exist:
        m = re.match(r"slide-(\d+)\.png$", f)
        if m and int(m.group(1)) > r["count"]:
            (d / f).unlink()
    deck.write_atomic(d / "baseline.json", J({"dpr": dpr, **r["env"], "canvas": {"w": deck.page_px[0], "h": deck.page_px[1]}, "pages": pages}).encode())
    emit(J({"status": "DONE", "shots": str(d), "pages": r["count"], "dpr": dpr, "console": r["logs"]}))
    return 0


def load_shots(deck: Deck, dirp: str) -> Dict[str, Any]:
    d = Path(dirp).resolve()
    bj = d / "baseline.json"
    if not bj.exists():
        raise CliError(f"--from-shots 目录没有 baseline.json: {d}")
    meta = json.loads(bj.read_text("utf-8"))
    if (meta.get("canvas") or {}).get("w") != deck.page_px[0] or (meta.get("canvas") or {}).get("h") != deck.page_px[1]:
        raise CliError(f"--from-shots 基准图的页面 {meta.get('canvas')} ≠ deck-meta.page {deck.page_px}")
    pages = []
    for p in meta["pages"]:
        f = d / p["file"]
        if not f.exists():
            raise CliError(f"缺少基准图 {p['file']}")
        buf = f.read_bytes()
        if sha256_bytes(buf) != p["sha256"]:
            raise CliError(f"基准图被改动（SHA-256 不符）: {p['file']}")
        pages.append({"name": p["file"], "buf": buf, "sha256": p["sha256"]})
    return {"dpr": meta["dpr"], "pages": pages, "logs": [],
            "env": {k: meta.get(k) for k in ("ua", "dpr", "vw", "vh", "fonts", "browser")}}


def cmd_image_export(deck: Deck, browser: Any, cmd: str, out: Optional[str], dpr: int, from_shots: Optional[str], vector: bool,
                     emit: Callable[[str], None]) -> int:
    is_pdf = cmd == "pdf"
    suffix = ".pdf" if is_pdf else ".pptx"
    if not out:
        raise CliError(f"{cmd} 需要输出路径")
    dest = Path(out).resolve()
    report_path = Path(re.sub(r"\.(pdf|pptx)$", ".pdf-report.json" if is_pdf else ".image-pptx-report.json", str(dest), flags=re.I))
    errs = deck.guard_out("PDF" if is_pdf else "Image PPTX", dest, suffix) + deck.guard_out("report", report_path, ".json")
    if errs:
        raise CliError(errs)
    tmp, tmp_rep = temp_beside(dest, suffix), temp_beside(report_path)
    work = Path(tempfile.mkdtemp(prefix=".img-", dir=dest.parent))
    W, H = deck.page_px
    try:
        if from_shots:
            shots = load_shots(deck, from_shots)
        else:
            pgs: List[Dict[str, Any]] = []
            r = render_static(deck, browser, dpr, lambda i, png: pgs.append({"name": shot_name(i), "buf": png, "sha256": sha256_bytes(png)}))
            shots = {"dpr": dpr, "pages": pgs, "env": r["env"], "logs": r["logs"]}
        names = []
        for p in shots["pages"]:
            (work / p["name"]).write_bytes(p["buf"])
            names.append(p["name"])
        pages = [{"page": i + 1, "png_sha256": p["sha256"], "px_w": W * shots["dpr"], "px_h": H * shots["dpr"]} for i, p in enumerate(shots["pages"])]
        if is_pdf and vector:
            ctx, page, logs = deck.open(browser, dpr=1, q="export")
            try:
                page.emulate_media(media="print")
                page.evaluate("""async () => { await document.fonts.ready; await Promise.all([...document.images].map((im) => im.decode().catch(() => 0))); }""")
                page.pdf(path=str(tmp), width=f"{W}px", height=f"{H}px", print_background=True, prefer_css_page_size=True, outline=True, tagged=True)
            finally:
                ctx.close()
            report = {"mode": "vector", "page": {"width_px": W, "height_px": H}, "dpr": shots["dpr"],
                      "claim": "Chromium print path: selectable text layer + outline; layout vs bitmap baseline checked by SSIM", "pages": pages, **shots["env"], "console": logs}
        elif is_pdf:
            (work / "index.html").write_text(
                f"<!doctype html><meta charset=utf-8><style>@page{{size:{W}px {H}px;margin:0}}html,body{{margin:0;background:#fff}}"
                f"img{{display:block;width:{W}px;height:{H}px;break-after:page;image-rendering:pixelated}}img:last-child{{break-after:auto}}</style>"
                + "".join(f'<img src="{n}">' for n in names), "utf-8")
            ctx = browser.new_context()
            lock_network(ctx, [])
            pg = ctx.new_page()
            pg.goto((work / "index.html").as_uri(), wait_until="load")
            pg.evaluate("() => Promise.all([...document.images].map((im) => im.decode()))")
            pg.pdf(path=str(tmp), width=f"{W}px", height=f"{H}px", print_background=True, prefer_css_page_size=True)
            ctx.close()
            if tmp.read_bytes()[:5] != b"%PDF-":
                raise RuntimeError("生成物不是有效 PDF")
            report = {"mode": "pixel", "page": {"width_px": W, "height_px": H}, "dpr": shots["dpr"],
                      "claim": "raster-identical image pages (lossless PNG at DPR×) for the same render environment; text is NOT selectable and NOT vector-editable",
                      "pages": pages, **shots["env"], "console": shots["logs"]}
        else:
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = compiler.main(["image-deck", str(work), str(tmp), "--title", deck.meta().get("title") or "Deck", "--width-px", str(W), "--height-px", str(H)])
            if code != 0:
                raise RuntimeError("compiler image-deck 失败: " + buf.getvalue()[-600:])
            report = {"mode": "image", "page": {"width_px": W, "height_px": H}, "dpr": shots["dpr"],
                      "claim": "one full-slide lossless PNG per slide (same bytes as the PDF pages); NOT editable", "pages": pages, **shots["env"], "console": shots["logs"]}
        report["file_sha256"] = sha256_file(tmp)
        if is_pdf:
            report["pdf_sha256"] = report["file_sha256"]
        report["file_bytes"] = tmp.stat().st_size
        tmp_rep.write_text(J(report), "utf-8")
        deck.place(tmp, dest)
        deck.place(tmp_rep, report_path)
        emit(J({"status": "DONE", "file": out, "report": str(report_path), "mode": report["mode"], "dpr": shots["dpr"], "sha256": report["file_sha256"]}))
        return 0
    finally:
        for f in (tmp, tmp_rep):
            if f.exists():
                f.unlink()
        shutil.rmtree(work, ignore_errors=True)


# ---------------------------------------------------------------- plan（DOM → plan.json）
def _inside(root: Path, p: Path) -> bool:
    try:
        rel = p.resolve().relative_to(root.resolve())
    except ValueError:
        return False
    return str(rel) != "."


def _design_composition(ex: Dict[str, Any], els: List[Dict[str, Any]], report: Dict[str, Any], i: int) -> Dict[str, Any]:
    d = ex.get("design") or {}
    comp: Dict[str, Any] = {"strategy": "free", "source": "author"}
    bad = lambda m: report["flags"].append({"page": i + 1, "id": ex["id"], "code": "W-DESIGN", "msg": m})  # noqa: E731

    def plan_id(hid: str) -> Optional[str]:
        return next((e["id"] for e in els if e["id"] == hid or e["id"].endswith("_" + hid)), None)

    if d.get("focusEl"):
        pid = plan_id(d["focusEl"])
        if pid:
            comp["focus_mode"] = "single"
            ex["_focusElement"] = pid
        else:
            bad(f'data-focus-el="{d["focusEl"]}" 没有对应的已导出元素（须是文字 / 图 / 图表的 id）')
    if d.get("temperament"):
        if d["temperament"] in TEMPERAMENTS:
            comp["temperament"] = d["temperament"]
        else:
            bad(f'data-temperament="{d["temperament"]}" 不在 {"|".join(TEMPERAMENTS)}')
    if d.get("negative"):
        role, _, where = d["negative"].partition(":")
        if role.strip() in NEG_ROLES:
            comp["negative_space"] = {"role": role.strip(), **({"where": where.strip()} if where.strip() else {})}
        else:
            bad(f'data-negative 的角色 "{role}" 不在 {"|".join(NEG_ROLES)}（写法 role 或 role:位置）')
    if d.get("heroRatio"):
        try:
            n = float(d["heroRatio"])
            if n >= 1:
                comp["hero_ratio"] = n
            else:
                raise ValueError
        except ValueError:
            bad(f'data-hero-ratio="{d["heroRatio"]}" 须为 ≥ 1 的数（主角:次要的量级比）')
    if d.get("readingPath"):
        ids = [x.strip() for x in re.split(r"[,→>]+", d["readingPath"]) if x.strip()]
        miss = [x for x in ids if not plan_id(x)]
        if miss:
            bad(f'data-reading-path 引用了不存在的元素: {",".join(miss)}')
        else:
            comp["reading_path"] = [plan_id(x) for x in ids]
    if d.get("exception"):
        comp["exception"] = d["exception"].strip()
    return comp


def chart_summary(c: Dict[str, Any]) -> Dict[str, Any]:
    d = c.get("data") or {}
    out = {"kind": c.get("kind"), "horizontal": c.get("horizontal"), "stacked": c.get("stacked"), "categories": d.get("categories"),
           "series": [{"name": x.get("name"), "id": x.get("id"), "values": x.get("values"), "points": x.get("points")} for x in d.get("series") or []],
           "headers": d.get("headers"), "rows": len(d["rows"]) if d.get("rows") else None,
           "cells": [[str(v) for v in r] for r in d["rows"]] if d.get("rows") else None, "column_align": c.get("column_align"),
           "legend": c.get("legend"), "data_labels": c.get("data_labels"), "palette": c.get("palette"), "color_map": c.get("color_map"),
           "item_ids": c.get("item_ids"), "color_source": c.get("color_source"), "unit": c.get("unit"),
           "axis_min": (c.get("value_axis") or {}).get("min"), "highlight": c.get("highlight_category")}
    return {k: v for k, v in out.items() if v is not None}


def _native_asset(it: Dict[str, Any], aid: str, buf: bytes) -> Dict[str, Any]:
    prov = it.get("_prov") or {}
    m = (prov.get("metas") or [{}])[0] or {}
    g, h = m.get("generation"), sha256_bytes(buf)
    a: Dict[str, Any] = {"source": m.get("source") or f"web deck asset {Path(str(it.get('_src'))[:80]).name}", "rights": prov.get("rights") or "pending",
                         "reference": m.get("reference") or str(it.get("_src"))[:60], "sha256": h}
    if m.get("notes"):
        a["notes"] = str(m["notes"])
    if g:
        a["generation"] = {"status": "generated", **g, "file": aid, "sha256": str(g["sha256"]) if g.get("sha256") and str(g["sha256"]).lower() != h else h}
    a["generated"] = bool(g)
    if m.get("used_as_evidence") is True or it.get("info_duty") == "evidence":
        a["used_as_evidence"] = True
    return a


def _raster_asset(it: Dict[str, Any]) -> Dict[str, Any]:
    prov = it.get("_prov") or {}
    ms = prov.get("metas") or []
    srcs = sorted({m.get("source") for m in ms if m.get("source")})
    a: Dict[str, Any] = {"source": f"rasterized from web deck: {' | '.join(srcs) or 'element-level'}" if ms else "rasterized from web deck (element-level)",
                         "rights": prov.get("rights") or "pending", "reference": next((m["reference"] for m in ms if m.get("reference")), it.get("_raster"))}
    if any(m.get("generation") for m in ms):
        a["derived_from_generated"] = True
    if any(m.get("used_as_evidence") is True for m in ms) or it.get("info_duty") == "evidence":
        a["used_as_evidence"] = True
    return a


def _load_native_bytes(deck: Deck, src: str) -> Tuple[bytes, str]:
    if src.startswith("data:"):
        m = re.match(r"^data:image/([\w.+-]+)[^,]*?(;base64)?,(.*)$", src, re.S)
        if not m:
            raise ValueError("malformed data URI")
        ext = re.sub(r"\+.*$", "", m.group(1).lower().replace("jpeg", "jpg"))
        return (base64.b64decode(m.group(3)) if m.group(2) else urllib.parse.unquote_to_bytes(m.group(3))), ext
    if re.match(r"^https?:", src, re.I):
        raise ValueError("remote URL is never fetched")
    p = Path(urllib.parse.urlparse(src).path) if src.startswith("file:") else (deck.path.parent / urllib.parse.unquote(re.split(r"[?#]", src)[0]))
    if not _inside(deck.path.parent, p):
        raise ValueError("outside the deck directory")
    return p.read_bytes(), p.suffix[1:].lower()


def build_plan(deck: Deck, browser: Any, assets_dir: Path) -> Dict[str, Any]:
    ctx, page, logs = deck.open(browser, dpr=2, q="export")
    W, H = deck.page_px
    try:
        meta = page.evaluate("() => JSON.parse(document.getElementById('deck-meta')?.textContent || '{}')")
        count = page.evaluate("() => window.Deck.count")
        assets_dir.mkdir(parents=True, exist_ok=True)
        page.add_style_tag(content=ISO_CSS)
        assets: Dict[str, Any] = {}
        pages, manifest, page_info = [], [], []
        report: Dict[str, Any] = {"flags": [], "logs": logs}
        aid, motifs = 0, []
        for i in range(count):
            page.evaluate("(k) => window.Deck.show(k)", i)
            page.wait_for_timeout(60)
            ex = page.evaluate("(a) => window.__vad.extractSlide(a)", [i, TEXT_TYPES])
            motifs += [y.strip() for y in re.split(r"[,，]", (ex.get("design") or {}).get("motif") or "") if y.strip()]
            els: List[Dict[str, Any]] = []
            for e in ex["items"]:
                if e.get("skipped"):
                    manifest.append({"page": i + 1, "page_id": ex["id"], "id": e["id"], "type": e.get("type"), "strategy": e.get("strategy"),
                                     "result": e["skipped"], "src": e.get("src"), "reason": e.get("reason")})
                    continue
                it = e["item"]
                result = "native" if e["strategy"].startswith("native") else "raster"
                reason = None
                if it.get("_src") and not it.get("_raster"):
                    why, buf, ext = "", b"", ""
                    try:
                        buf, ext = _load_native_bytes(deck, it["_src"])
                        if ext not in SUPPORTED_IMG:
                            why = f"unsupported native image format .{ext or '?'}"
                    except Exception as err:  # noqa: BLE001
                        why = str(err)[:100]
                    if why:  # 原生图片失败 → 元素级栅格并披露，不跳过
                        it["_raster"], it["_mode"] = it.get("_eid"), it.get("_emode")
                        e["strategy"], result, reason = "raster", "raster", why
                        report["flags"].append({"page": i + 1, "id": it["id"], "code": "W-RASTER", "msg": f"native image downgraded to element raster: {why}"})
                    else:
                        aid += 1
                        pid = f"img{aid}"
                        ext = "jpg" if ext == "jpeg" else ext
                        (assets_dir / f"{pid}.{ext}").write_bytes(buf)
                        assets[pid] = _native_asset(it, pid, buf)
                        it["image_id"] = pid
                        pos = []
                        for v in (it.get("_pos") or "50% 50%").split(" "):
                            pos.append(float(v[:-1]) / 100 if v.endswith("%") else 0 if v in ("left", "top") else 1 if v in ("right", "bottom") else 0.5)
                        it["crop_focus"] = {"x": pos[0] if pos else 0.5, "y": pos[1] if len(pos) > 1 else 0.5}
                if it.get("_cz"):
                    try:
                        it["crop_zoom"] = min(8, max(1, float(it["_cz"]) or 1))
                    except ValueError:
                        it["crop_zoom"] = 1
                if it.get("_dt"):
                    parts = [v.strip().upper() for v in it["_dt"].split(",")]
                    if len(parts) >= 2 and parts[0] and parts[1]:
                        it["duotone"] = {"dark": parts[0], "light": parts[1]}
                if it.get("_raster"):
                    page.evaluate("""([id, mode]) => { document.documentElement.classList.add('dk-iso');
                        document.querySelector(`[data-dk-eid="${id}"]`).setAttribute('data-dk-iso', mode); }""", [it["_raster"], it["_mode"]])
                    x0, y0 = max(0, it["x"] * PPI), max(0, it["y"] * PPI)
                    clip = {"x": x0, "y": y0, "width": min(W, (it["x"] + it["w"]) * PPI) - x0, "height": min(H, (it["y"] + it["h"]) * PPI) - y0}
                    fpath = assets_dir / f"{it['id']}.png"
                    page.screenshot(path=str(fpath), clip=clip, omit_background=True)
                    rf = next((f for f in ex["flags"] if f["id"] == it["_raster"]), None)
                    it["_rinfo"] = {"dpr": 2, "px_w": round(clip["width"] * 2), "px_h": round(clip["height"] * 2),
                                    "scope": "element + descendants" if it["_mode"] == "tree" else "element only", "why": rf["msg"] if rf else None}
                    page.evaluate("""() => { document.documentElement.classList.remove('dk-iso');
                        document.querySelectorAll('[data-dk-iso]').forEach((e) => e.removeAttribute('data-dk-iso')); }""")
                    assets[it["id"]] = _raster_asset(it)
                    it["image_id"] = it["id"]
                    it["x"], it["y"], it["w"], it["h"] = (round(clip["x"] / PPI, 4), round(clip["y"] / PPI, 4), round(clip["width"] / PPI, 4), round(clip["height"] / PPI, 4))
                rinfo = it.get("_rinfo")
                sel = (ex.get("marks") or {}).get(it.get("_raster") or it.get("_eid"))
                text_len = len(re.sub(r"\s+", "", it["content"])) if isinstance(it.get("content"), str) else 0
                for k in [k for k in it if k.startswith("_") or it[k] is None]:
                    del it[k]
                els.append(it)
                row: Dict[str, Any] = {"page": i + 1, "page_id": ex["id"], "id": it["id"], "type": it.get("type"), "strategy": e["strategy"], "result": result, "src": e.get("src")}
                if sel:
                    row["sel"] = sel
                if reason or (rinfo and rinfo.get("why")):
                    row["reason"] = reason or rinfo["why"]
                if rinfo:
                    row["raster"] = {k: rinfo[k] for k in ("dpr", "px_w", "px_h", "scope")}
                if text_len:
                    row.update(text_len=text_len, text=it["content"])
                if it.get("type") == "chart":
                    row["chart"] = chart_summary(it["chart"])
                if it.get("fit"):
                    row["fit"] = it["fit"]
                    if it.get("crop_focus"):
                        row["focus"] = it["crop_focus"]
                row.update(x=it["x"], y=it["y"], w=it["w"], h=it["h"])
                manifest.append(row)
            for f in ex["flags"]:
                if re.match(r"^W-(SHADOW|DECOR|GRADIENT|WEIGHT|TEXT-|FONT-|RTL)", f["code"]):
                    m = next((x for x in manifest if x["page"] == i + 1 and x["id"] == f["id"] and x["result"] == "native"), None)
                    if m:
                        m["result"], m["reason"] = "downgraded", f["code"] + " " + f["msg"]
                report["flags"].append({"page": i + 1, **f})
            page_info.append({"page": i + 1, "page_id": ex["id"], "title": ex["title"], "notes_declared": bool(ex["notes"]), "notes_len": len(ex["notes"])})
            spine_bad = lambda m, ex=ex, i=i: report["flags"].append({"page": i + 1, "id": ex["id"], "code": "W-DESIGN", "msg": m})  # noqa: E731
            role_ok = ex.get("role") in ROLES
            if not role_ok:
                spine_bad(f'data-role="{ex.get("role")}" 不在 {"|".join(ROLES)}' if ex.get("role") else "data-role 缺失（必填）；暂按 build 处理")
            w_raw = ex.get("weight", "")
            try:
                w_num = float(w_raw)
            except (TypeError, ValueError):
                w_num = float("nan")
            weight_ok = w_raw != "" and w_num == int(w_num) and 1 <= w_num <= 5 if w_num == w_num else False
            if w_raw != "" and not weight_ok:
                spine_bad(f'data-weight="{w_raw}" 须为 1–5 的整数，已丢弃')
            pg = {"id": ex["id"], "role": ex["role"] if role_ok else "build", "focus": ex.get("focus") or f"【待判断】{ex['title']}",
                  "composition_rationale": ex.get("rationale") or None, "claim": ex.get("claim") or None, "weight": int(w_num) if weight_ok else None,
                  "concept": ex.get("concept") or None, "background": ex.get("bg"), "speaker_notes": ex.get("notes") or None,
                  "design_state": "judged" if ex.get("focus") and ex.get("rationale") and role_ok else "draft",
                  "composition": _design_composition(ex, els, report, i), "elements": els}
            if ex.get("_focusElement"):
                pg["focus_element"] = ex["_focusElement"]
            pages.append({k: v for k, v in pg.items() if v is not None})
        brief = meta.get("brief") or {"insight": "未声明", "concept": "未声明", "veto": ["未声明"]}
        mo = list(dict.fromkeys([*(brief.get("motif") or []), *motifs]))
        if mo:
            brief = {**brief, "motif": mo}
        plan = {"schema_version": 2, "page": {"width_px": W, "height_px": H}, "deck_id": meta.get("deck_id") or deck.path.stem, "title": meta.get("title") or "Untitled",
                "audience": meta.get("audience") or "未声明", "goal": meta.get("goal") or "未声明", "core_claim": meta.get("core_claim") or "未声明", "brief": brief,
                "page_numbers": {"hide": [p["id"] for p in pages]}, "fonts": meta.get("fonts"), "palette": meta.get("palette"), "assets": assets, "pages": pages}
        plan = {k: v for k, v in plan.items() if v is not None}
        # 色彩一致性：浏览器解析（chart.js）与 Python 规范解析（color.resolve_chart_colors）必须一致，否则 HTML 与 PPTX 会各说各话
        cs, pal = color_system_of(plan), [c.upper() for c in (plan.get("palette") or LIMITS["defaults"]["palette"])]
        for pg in pages:
            for it in pg["elements"]:
                ch = it.get("chart")
                if ch and ch.get("kind") != "table":
                    r = resolve_chart_colors(cs, ch, [c.upper() for c in (ch.get("palette") or pal)])
                    py = {x["item"]: x["color"] for x in r["items"]}
                    drift = [k for k, v in (ch.get("color_map") or {}).items() if py.get(k) != v]
                    if drift:
                        report["flags"].append({"page": pg["id"], "id": it["id"], "code": "E-CHART-COLOR", "msg": f"浏览器与 Python 的图表取色解析不一致: {drift}"})
        return {"plan": plan, "manifest": manifest, "report": report, "page_info": page_info}
    finally:
        ctx.close()


def cmd_plan(deck: Deck, browser: Any, cmd: str, out: Optional[str], assets: Optional[str], production: bool, emit: Callable[[str], None]) -> int:
    if not out:
        raise CliError(f"{cmd} 需要输出路径")
    outp = Path(out).resolve()
    assets_dir = Path(assets).resolve() if assets else outp.parent / "assets"
    plan_path = outp if cmd == "plan" else Path(re.sub(r"\.pptx$", ".plan.json", str(outp), flags=re.I))
    man_path = Path(re.sub(r"\.json$", ".manifest.json", str(plan_path)))
    errs = (deck.guard_out("PPTX", outp, ".pptx") if cmd == "pptx" else []) + deck.guard_out("plan.json", plan_path, ".json") + deck.guard_out("manifest", man_path, ".json")
    if assets_dir == deck.path.parent:
        errs.append(f"--assets 不能是 deck 所在目录: {assets_dir}")
    if assets_dir.exists() and not assets_dir.is_dir():
        errs.append(f"--assets 不是目录: {assets_dir}")
    if errs:
        raise CliError(errs)
    stage = Path(tempfile.mkdtemp(prefix=".wx-", dir=outp.parent))
    try:
        r = build_plan(deck, browser, stage / "assets")
        plan, manifest, report = r["plan"], r["manifest"], r["report"]
        s_plan, s_man, s_out = stage / "plan.json", stage / "plan.manifest.json", stage / "out.pptx"
        s_plan.write_text(J(plan), "utf-8")
        s_man.write_text(J({"version": 3, "page": {"width_px": deck.page_px[0], "height_px": deck.page_px[1]}, "pages": r["page_info"], "manifest": manifest, "flags": report["flags"]}), "utf-8")
        compile_info = None
        if cmd == "pptx":
            buf = io.StringIO()
            argv = [str(s_plan), str(s_out), "--assets", str(stage / "assets"), "--web", *(["--production"] if production else [])]
            with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
                code = compiler.main(argv)
            compile_info = {"exit": code, "log": [l for l in buf.getvalue().split("\n") if re.match(r"^\[(HARD|ERROR|SOFT|PENDING|INFO|NOTE)|E-|已写出", l)][:40]}
        compile_ok = compile_info is None or compile_info["exit"] == 0
        by, res = {}, {}
        for m in manifest:
            by[m["strategy"]] = by.get(m["strategy"], 0) + 1
            res[m["result"]] = res.get(m["result"], 0) + 1
        blockers = [f for f in report["flags"] if str(f["code"]).startswith("E-")]
        ok = compile_ok and not blockers   # E 类阻断必须先于任何正式文件落盘生效：BLOCK 不留下可被误认为交付物的 PPTX / plan / manifest / assets
        if ok:
            files = sorted((stage / "assets").iterdir()) if (stage / "assets").exists() else []
            clash = [] if deck.force else [f.name for f in files if (assets_dir / f.name).exists()]
            if clash:
                raise CliError(f"资产已存在，未覆盖（加 --force 才替换）: {', '.join(clash[:5])} @ {assets_dir}")
            assets_dir.mkdir(parents=True, exist_ok=True)
            for f in files:
                t = temp_beside(assets_dir / f.name)
                shutil.copyfile(f, t)
                deck.place(t, assets_dir / f.name)
            for src, dst in ([(s_out, outp)] if cmd == "pptx" else []) + [(s_plan, plan_path), (s_man, man_path)]:
                t = temp_beside(dst)
                shutil.copyfile(src, t)
                deck.place(t, dst)
        emit(J({"status": "DONE" if ok else "BLOCK", "plan": str(plan_path) if ok else None, "manifest": str(man_path) if ok else None,
                "pptx": str(outp) if ok and cmd == "pptx" else None, "assets": str(assets_dir) if ok else None, "elements": len(manifest), "by_strategy": by,
                "by_result": res, "flags": len(report["flags"]), "blocking_flags": blockers, "compile": compile_info,
                "note": None if ok else ("存在 E 类阻断：未写出任何文件（暂存已清理），修正后重跑" if compile_ok else "编译失败：未写出任何文件（暂存已清理）")}))
        return 0 if ok else 1
    finally:
        shutil.rmtree(stage, ignore_errors=True)
