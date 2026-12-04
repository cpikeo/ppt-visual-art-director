#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""export —— 唯一 CLI 入口：参数解析、任务编排、路径安全、原子写入、报告与 SHA-256。

    python scripts/export.py editable-pptx|image-pptx|pdf|all  deck.html  --out DIR
    python scripts/export.py --doctor

退出码：0 = 无 BLOCK（可能含 UNVERIFIED，见报告）｜1 = 工程阻断（BLOCK，被阻断的产物不发布）｜
        2 = 参数、配置或输入错误（含非 16:9 画幅的旧稿）｜4 = 环境不可验证（浏览器起不来）。
画幅：全项目唯一 16:9 · 1280×720。任何任务都不提供其他比例。
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import platform
import re
import sys
import time
import urllib.parse
from pathlib import Path
from typing import Any, Dict, List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

import browser as br                       # noqa: E402
import pptx_engine as pe                   # noqa: E402
from pptx_engine import EXIT_BLOCK, EXIT_INPUT, EXIT_PASS, EXIT_UNVERIFIED, Finding, InputError  # noqa: E402

TASKS = ("editable-pptx", "image-pptx", "pdf")
PROTECTED_DIRS = ("scripts", "web", "references", "schemas", ".git")
SAFE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$")
PDF_DIFF_MAX = 12.0          # HTML 截图 vs PDFium 渲染的平均绝对差上限（0–255）；超出 = UNVERIFIED，不是 PASS


# ───────────────────────────── 路径安全 / 原子写入 / 哈希 ─────────────────────────────

def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def resolve_inputs(deck: str, root: Optional[str], out: str, name: Optional[str]) -> Dict[str, Any]:
    d = Path(deck)
    if not d.exists() or not d.is_file():
        raise InputError(f"输入不存在或不是文件：{deck}")
    if d.suffix.lower() not in (".html", ".htm"):
        raise InputError("输入必须是 .html 文件（HTML 是唯一创作源）")
    d = d.resolve()
    r = Path(root).resolve() if root else d.parent
    if not r.is_dir() or not (r == d.parent or r in d.parents):
        raise InputError(f"--root 必须是包含 deck 的目录：{r}")
    o = Path(out)
    if o.exists() and not o.is_dir():
        raise InputError(f"--out 不是目录：{out}")
    if o.is_symlink():
        raise InputError("--out 不得是符号链接")
    o = o.resolve()
    # v33：只保护 skill 的受控目录。v32 把整个 skill 目录树都禁掉，导致文档规定的 cases/<案例>/export 无法由本工具产出。
    protected = [pe.ROOT / n for n in PROTECTED_DIRS]
    if o == Path(o.anchor) or o in d.parents or o == pe.ROOT or o in pe.ROOT.parents \
            or any(o == q or q in o.parents for q in protected):
        raise InputError(f"--out 位置不安全（不得是文件系统根、deck 的上级目录、skill 目录自身及其上级，或 {'/'.join(PROTECTED_DIRS)} 目录内）：{o}")
    stem = name or d.stem
    if not SAFE_NAME.match(stem):
        raise InputError(f"--name 只允许字母数字及 ._-（得到 {stem!r}）")
    return {"deck": d, "root": r, "out": o, "name": stem}


def safe_read(src: str, roots: List[Path]) -> bytes:
    """读取页面引用的图片：只接受 roots 内的 file:// 与 data:；http(s) 与越界路径拒绝。"""
    u = urllib.parse.urlparse(src)
    if u.scheme == "data":
        head, _, payload = src.partition(",")
        return base64.b64decode(payload) if ";base64" in head else urllib.parse.unquote_to_bytes(payload)
    if u.scheme == "file":
        p = Path(urllib.parse.unquote(u.path)).resolve()
        if any(p == r or r in p.parents for r in roots):
            return p.read_bytes()
    raise InputError(f"E-RESOURCE 图片路径不在允许范围内或不是本地资源：{src[:100]}")


def write_atomic(path: Path, data: bytes) -> None:
    """同目录临时文件 → fsync → os.replace；任何异常都清理临时文件，不留半成品。拒绝覆盖符号链接。"""
    if path.is_symlink():
        raise InputError(f"拒绝写入符号链接：{path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with tmp.open("wb") as f:
            f.write(data); f.flush(); os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


# ───────────────────────────── 编排 ─────────────────────────────

def status_of(findings: List[Finding]) -> str:
    if pe.blocked(findings):
        return "BLOCK"
    return "UNVERIFIED" if any(f.status == "UNVERIFIED" for f in findings) else "PASS"


def run(args: argparse.Namespace) -> int:
    t0 = time.time()
    P = resolve_inputs(args.deck, args.root, args.out, args.name)
    tasks = list(TASKS) if args.task == "all" else [args.task]
    roots = [P["root"]]
    F: Dict[str, List[Finding]] = {"html": [], **{t: [] for t in tasks}}
    pages: List[Dict[str, Any]] = []
    docs: List[dict] = []
    rasters: Dict[Any, bytes] = {}
    pngs: List[bytes] = []
    disclosures: Dict[str, set] = {}
    resources: Dict[str, str] = {}
    files: List[Dict[str, Any]] = []
    meta: dict = {}

    with br.Session(scale=args.scale) as s:
        dp = s.open(P["deck"], roots, "export")
        try:
            meta = dp.meta()
            F["html"] += dp.check_contract()                       # 非 16:9 → InputError（退出码 2）
            n = dp.slide_count()
            if n < 1:
                raise InputError("E-STRUCTURE 没有找到 .slide 页面")
            for i in range(n):
                st = dp.freeze(i)
                F["html"] += dp.freeze_findings(st)
                doc = dp.extract(i)
                F["html"] += pe.validate_extract(doc)
                F["html"] += pe.check_assets(doc)
                for p in doc["problems"]:
                    F["html"].append(Finding(p["code"], "BLOCK" if p["status"] == "BLOCK" else "NOTE", p["detail"], f"slide {i + 1}"))
                for d in doc["counters"]["dynamic"]:
                    F["html"].append(Finding("W-DYNAMIC", "NOTE" if d["freeze"] else "UNVERIFIED",
                                             f"{d['kind']}{'#' + d['id'] if d['id'] else ''} " + (f"静态化策略：{d['freeze']}" if d["freeze"] else "未声明 data-freeze：终态画面无法证明与指定状态一致"), f"slide {i + 1}"))
                for d in doc["disclosures"]:
                    disclosures.setdefault(d["code"], set()).add(d["detail"])
                rasters.update({(i, k): v for k, v in dp.raster_layers(i, doc).items()})
                dp.page.evaluate("DKExtract.clear()")
                png, stable = dp.stable_screenshot(i)
                F["html"] += pe.verify_png(png, f"slide {i + 1}")
                if not stable:
                    F["html"].append(Finding("W-UNSTABLE", "UNVERIFIED", f"同一定格状态在 {dp.last_attempts} 次截图内未能连续 3 张一致：画面不具确定性", f"slide {i + 1}"))
                for r in doc["resources"]:
                    try:
                        u = urllib.parse.urlparse(r)
                        if u.scheme == "file":
                            rp = Path(urllib.parse.unquote(u.path)).resolve()
                            if rp.is_file():
                                resources[str(rp.relative_to(P["root"])) if P["root"] in rp.parents else str(rp)] = sha256_file(rp)
                    except OSError:
                        pass
                docs.append(doc); pngs.append(png)
                pages.append({"slide": i + 1, "title": doc["title"], "role": doc["role"], "state": {k: st[k] for k in ("fonts", "hook", "gsap", "animations", "videos", "motion")},
                              "stable": stable, "stable_attempts": dp.last_attempts, "screenshot_sha256": sha256_bytes(png), "native": doc["counters"]["native"], "raster": doc["counters"]["raster"]})
            pdf_bytes = dp.pdf() if "pdf" in tasks else None
            F["html"] += dp.runtime_findings()
        finally:
            dp.close()
        F["html"] += br.check_responsive(s, P["deck"], roots)
        browser_version = s.version

    titles = [d["title"] for d in docs]
    outputs: Dict[str, bytes] = {}
    extra: Dict[str, Any] = {}
    out = P["out"]; stem = P["name"]

    if "editable-pptx" in tasks:
        data, info = pe.build_editable(meta, docs, rasters, lambda src: safe_read(src, roots), args.ea_font)
        F["editable-pptx"] += pe.verify_pptx(data, "editable", len(docs), info["slides"])
        F["editable-pptx"].append(Finding("FONT-SUBSTITUTION", "UNVERIFIED" if info["fonts"] else "PASS",
                                          f"{len(info['fonts'])} 种 CSS 字体写入 PPTX；PowerPoint 机器上是否安装/替换不可在此验证", "pptx", {"fonts": info["fonts"]}))
        if rasters:
            F["editable-pptx"].append(Finding("RASTER-DISCLOSURE", "NOTE", f"{len(rasters)} 个局部图像层（原因见 disclosures）；其余为原生对象", "pptx"))
        outputs[f"{stem}.editable.pptx"] = data; extra["editable-pptx"] = info
    if "image-pptx" in tasks:
        data = pe.build_image_pptx(meta, pngs, [d["notes"] for d in docs])
        fi = pe.verify_pptx(data, "image", len(docs))
        embedded = set(pe.pptx_media_hashes(data))
        same = all(sha256_bytes(p) in embedded for p in pngs)
        fi.append(Finding("IMAGE-PPTX-MATCHES-HTML", "PASS" if same else "BLOCK", "每页嵌入图的 SHA-256 与 HTML 定格截图一致" if same else "嵌入图与 HTML 截图不一致", "pptx"))
        F["image-pptx"] += fi; outputs[f"{stem}.image.pptx"] = data
    if "pdf" in tasks:
        pdf_bytes = pe.pin_pdf_dates(pdf_bytes)
        fp = pe.verify_pdf(pdf_bytes, len(docs), titles)
        try:
            scores = [pe.diff_score(a, b) for a, b in zip(pngs, pe.render_pdf_pages(pdf_bytes))]
            worst = max(scores) if scores else 0.0
            fp.append(Finding("PDF-MATCHES-HTML", "PASS" if worst <= PDF_DIFF_MAX else "UNVERIFIED",
                              f"PDFium 渲染与 HTML 截图的平均绝对差：最大 {worst:.2f}/255（阈值 {PDF_DIFF_MAX}，经验阈值，非设计评价）", "pdf", {"per_page": [round(x, 2) for x in scores]}))
        except Exception as e:      # noqa: BLE001
            fp.append(Finding("PDF-MATCHES-HTML", "UNVERIFIED", f"无法完成 PDF 渲染对照：{type(e).__name__}: {e}", "pdf"))
        F["pdf"] += fp; outputs[f"{stem}.pdf"] = pdf_bytes

    # 发布：被 BLOCK 的产物不落盘（不留可被误用的半成品）；其余原子写入
    task_file = {"editable-pptx": f"{stem}.editable.pptx", "image-pptx": f"{stem}.image.pptx", "pdf": f"{stem}.pdf"}
    published: List[str] = []
    write_errors: List[str] = []
    for t in tasks:
        name = task_file[t]
        if pe.blocked(F[t]) or pe.blocked(F["html"]):
            continue
        try:
            write_atomic(out / name, outputs[name]); published.append(name)
            files.append({"name": name, "task": t, "bytes": len(outputs[name]), "sha256": sha256_bytes(outputs[name])})
        except (OSError, InputError) as e:
            write_errors.append(f"{name}: {e}")
            F[t].append(Finding("E-WRITE", "BLOCK", f"写入失败：{e}", t))

    # v33：被 BLOCK 的产物不发布，同时必须清除上一次导出遗留的同名旧文件，否则目录里会留着“看起来是本次结果”的过期产物
    stale_removed: List[str] = []
    for t in tasks:
        name = task_file[t]
        if name not in published and (out / name).is_file() and not (out / name).is_symlink():
            try:
                (out / name).unlink(); stale_removed.append(name)
            except OSError as e:
                F[t].append(Finding("E-WRITE", "BLOCK", f"无法清除过期产物 {name}：{e}", t))

    if args.screenshots and pngs:
        shots_dir = out / "screenshots"
        try:
            for k, png in enumerate(pngs, 1):
                write_atomic(shots_dir / f"{stem}-p{k:02d}.png", png)
        except (OSError, InputError) as e:
            F["html"].append(Finding("E-WRITE", "BLOCK", f"截图写入失败：{e}", "html"))

    overall = {t: status_of(F[t] + F["html"]) for t in tasks}
    report = {
        "tool": {"name": "ppt-visual-art-director", "version": pe.__version__},
        "canvas": {"aspect": "16:9", "px": [pe.CANVAS_W, pe.CANVAS_H], "pptx_emu": [pe.SLIDE_CX, pe.SLIDE_CY], "pdf_pt": [pe.PDF_W_PT, pe.PDF_H_PT]},
        "env": {"python": platform.python_version(), "platform": platform.platform(), "browser": browser_version, "viewport": [pe.CANVAS_W, pe.CANVAS_H], "device_scale_factor": args.scale},
        "params": {"task": args.task, "scale": args.scale, "ea_font": args.ea_font, "math_random": "seeded (export mode)", "motion": "reduced; Deck.show(i) final state"},
        "deck": {"path": str(P["deck"]), "sha256": sha256_file(P["deck"]), "slides": len(docs), "title": meta.get("title"), "resources": resources},
        "pages": pages,
        "status": overall,
        "findings": {k: [f.to_json() for f in v] for k, v in F.items()},
        "disclosures": {k: sorted(v) for k, v in disclosures.items()},
        "details": extra,
        "files": files,
        "not_published": [task_file[t] for t in tasks if task_file[t] not in published],
        "stale_removed": stale_removed,
        "screenshots": bool(args.screenshots),
        "powerpoint": "UNVERIFIED — 未在 Microsoft PowerPoint 实机验证；LibreOffice/WPS/Keynote 的结果不能替代",
        "elapsed_s": round(time.time() - t0, 2),
    }
    rb = json.dumps(report, ensure_ascii=False, indent=1).encode("utf-8")
    try:
        write_atomic(out / f"{stem}.export-report.json", rb)
        # v33：SHA256SUMS 以磁盘实况为准，覆盖该 stem 下全部现存交付物（v32 只列本次任务，单任务重导会丢掉其他产物的哈希）
        present = [n for n in (f"{stem}.editable.pptx", f"{stem}.image.pptx", f"{stem}.pdf") if (out / n).is_file()]
        sums = "".join(f"{sha256_file(out / n)}  {n}\n" for n in present) + f"{sha256_bytes(rb)}  {stem}.export-report.json\n"
        write_atomic(out / "SHA256SUMS", sums.encode("utf-8"))
    except (OSError, InputError) as e:
        print(f"报告写入失败：{e}", file=sys.stderr); return EXIT_BLOCK

    sym = {"PASS": "PASS", "BLOCK": "BLOCK", "UNVERIFIED": "UNVERIFIED"}
    print(f"deck: {P['deck'].name} · {len(docs)} 页 · 画幅 16:9 {pe.CANVAS_W}×{pe.CANVAS_H} · Chromium {browser_version}")
    for t in tasks:
        n_block = sum(f.status == "BLOCK" for f in F[t] + F["html"]); n_un = sum(f.status == "UNVERIFIED" for f in F[t] + F["html"])
        print(f"  {t:14s} {sym[overall[t]]:10s} BLOCK={n_block} UNVERIFIED={n_un}  → {task_file[t] if task_file[t] in published else '(未发布)'}")
    for f in F["html"] + [x for t in tasks for x in F[t]]:
        if f.status == "BLOCK":
            print(f"    BLOCK  {f.code} [{f.scope}] {f.detail}")
    print(f"  报告：{out / (stem + '.export-report.json')}")
    return EXIT_BLOCK if any(v == "BLOCK" for v in overall.values()) else EXIT_PASS


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(prog="export.py", description="HTML → 可编辑 PPTX / 图像型 PPTX / PDF（唯一画幅 16:9 · 1280×720）")
    ap.add_argument("task", nargs="?", choices=(*TASKS, "all"), help="导出任务")
    ap.add_argument("deck", nargs="?", help="deck.html 路径（唯一创作源）")
    ap.add_argument("--out", help="输出目录")
    ap.add_argument("--root", help="允许加载本地资源的根目录（缺省 = deck 所在目录）")
    ap.add_argument("--name", help="输出文件名前缀（缺省 = deck 文件名）")
    ap.add_argument("--scale", type=int, choices=(1, 2, 3), default=2, help="截图倍率（1280×720 的整数倍；图像型 PPTX 要求 ≥2）")
    ap.add_argument("--ea-font", help="覆盖 PPTX 中文字体（缺省按字体栈映射：黑体系 → Microsoft YaHei，宋体系 → SimSun）")
    ap.add_argument("--screenshots", action="store_true", help="把每页定格截图（与图像型 PPTX 嵌入图字节一致）写入 <out>/screenshots/，供人工视觉评审")
    ap.add_argument("--doctor", action="store_true", help="环境诊断")
    ap.add_argument("--version", action="version", version=f"ppt-visual-art-director {pe.__version__}")
    a = ap.parse_args(argv)
    if a.doctor:
        info = br.doctor(); print(json.dumps(info, ensure_ascii=False, indent=1))
        return EXIT_UNVERIFIED if "error" in info else EXIT_PASS
    if not (a.task and a.deck and a.out):
        ap.error("需要 task、deck 与 --out（或使用 --doctor）")
    if a.task in ("image-pptx", "all") and a.scale < 2:
        ap.error("图像型 PPTX 要求 --scale ≥ 2（≥2560×1440）")
    try:
        return run(a)
    except InputError as e:
        print(f"输入/配置错误：{e}", file=sys.stderr); return EXIT_INPUT
    except KeyboardInterrupt:
        print("已中断", file=sys.stderr); return EXIT_BLOCK
    except br.BrowserUnavailable as e:
        print(f"UNVERIFIED 浏览器不可用：{e.reason} — {e.detail}\n  提示：{e.hint}", file=sys.stderr); return EXIT_UNVERIFIED
    except Exception as e:      # noqa: BLE001 —— 浏览器中途崩溃/被关闭属于环境问题：UNVERIFIED（4），不是作品缺陷
        if type(e).__module__.startswith("playwright") and re.search(r"crash|closed|disconnected|Target page", str(e), re.I):
            print(f"UNVERIFIED E-BROWSER-CRASH 浏览器在导出中途退出：{type(e).__name__}: {str(e)[:200]}（未发布任何产物；可重试）", file=sys.stderr); return EXIT_UNVERIFIED
        print(f"E-INTERNAL 导出失败：{type(e).__name__}: {e}", file=sys.stderr); return EXIT_BLOCK


if __name__ == "__main__":
    sys.exit(main())
