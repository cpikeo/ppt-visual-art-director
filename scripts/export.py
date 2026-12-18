#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""export —— 唯一 CLI 入口：参数解析、任务编排、路径安全、原子写入、报告与 SHA-256。

    python scripts/export.py editable-pptx|image-pptx|pdf|all  deck.html  --out DIR
    python scripts/export.py serve deck.html --out dist [--host 127.0.0.1 --port 8765]   # 本地预览 + 页面内三种下载（复用 run()，只绑回环地址）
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
import shutil
import sys
import time
import urllib.parse
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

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
    # 只保护 skill 的受控目录（scripts/ web/ references/ schemas/）；deck 与 --out 可以放在 skill 目录内的其他位置。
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
        no_cjk = False      # V2.0：渲染机无任何中文字体（PDF-TEXT / 截图缺字的环境根因）
        try:
            meta = dp.meta()
            F["html"] += dp.check_contract()                       # 非 16:9 → InputError（退出码 2）
            n = dp.slide_count()
            if n < 1:
                raise InputError("E-STRUCTURE 没有找到 .slide 页面")
            for i in range(n):
                st = dp.freeze(i)                      # v41：每页恰好一次冻结；PDF 与其他格式复用这份快照
                doc = dp.extract(i)
                F["html"] += pe.validate_extract(doc)
                F["html"] += pe.check_assets(doc)
                F["html"] += pe.check_scenes(doc)
                F["html"] += pe.check_charts(doc)
                for p in doc["problems"]:
                    F["html"].append(Finding(p["code"], "BLOCK" if p["status"] == "BLOCK" else "NOTE", p["detail"], f"slide {i + 1}"))
                for d in doc["disclosures"]:
                    disclosures.setdefault(d["code"], set()).add(d["detail"])
                rasters.update({(i, k): v for k, v in dp.raster_layers(i, doc).items()})
                dp.page.evaluate("DKExtract.clear()")
                png, stable = dp.stable_screenshot(i)       # v41：不再固定等待 450 ms——终态由 Deck.settle 的帧级探测与 Deck.whenIdle 证明，此处连续 3 张截图一致是第三重证据
                F["html"] += dp.freeze_findings(st, stable, dp.poster_evidence(i, st, png, stable))
                for d in doc["counters"]["dynamic"]:
                    proven = ((st.get("freeze") or {}).get("status") == "PASS") and bool(d["freeze"])     # v39：声明策略 ≠ 证明终态；只有冻结回报的 t = freeze.t 才算
                    F["html"].append(Finding("W-DYNAMIC", "NOTE" if proven else "UNVERIFIED",
                                             f"{d['kind']}{'#' + d['id'] if d['id'] else ''} " + (f"静态化策略：{d['freeze']}（终态已由冻结回报证明）" if proven else (f"已声明 data-freeze={d['freeze']!r}，但终态未被证明（见 W-FREEZE-UNPROVEN）" if d["freeze"] else "未声明 data-freeze：终态画面无法证明与指定状态一致")), f"slide {i + 1}"))

                F["html"] += pe.verify_png(png, f"slide {i + 1}")
                fus_f, fus_rec = pe.check_fusion(doc, png)
                F["html"] += fus_f
                leg_f, leg_rec = pe.check_legibility(doc, png)          # v38：字号与真实像素对比度（只报告测量值）
                F["html"] += leg_f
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
                pages.append({"slide": i + 1, "title": doc["title"], "role": doc["role"], "state": {k: st[k] for k in ("fonts", "hook", "freeze", "gsap", "animations", "videos", "motion")},
                              "stable": stable, "stable_attempts": dp.last_attempts, "screenshot_sha256": sha256_bytes(png), "native": doc["counters"]["native"], "raster": doc["counters"]["raster"], "fusion": fus_rec, "rhythm": doc.get("rhythm"), "relations": doc.get("relations") or [], "legibility": leg_rec,
                              "raster_regions": [{"layer_id": n["layer_id"], "reason": n["reason"], "box": [round(n["x"]), round(n["y"]), round(n["w"]), round(n["h"])]} for n in doc["nodes"] if n["kind"] == "raster"]})
            F["html"] += pe.check_story(meta, docs)
            serif_declared = any((f or "").lower() in pe._CJK_SERIF for d in docs for f in d.get("fonts", []))
            cjk = br.cjk_installed(dp.page)
            no_cjk = not cjk["sans"] and not cjk["serif"]
            if no_cjk:      # V2.0：渲染机没有任何中文字体 → 中文在截图/PDF/图像型 PPTX 中无字形，PDF 文字层不可检索；这是环境问题，不是作品内容缺陷
                F["html"].append(Finding("W-FONT-NONE", "UNVERIFIED", "渲染机没有任何已安装的中文字体（无衬线与衬线均缺）：中文无法正确出字，截图/PDF/图像型 PPTX 不可信，PDF-TEXT 将 BLOCK；先安装中文字体（见 references/ops.md 字体章节）再判断作品", "html"))
            elif serif_declared and not cjk["serif"]:        # v37：渲染机没有任何中文衬线字体 → 截图/PDF/图像型 PPTX 里的衬线标题实际由回退字体绘制
                F["html"].append(Finding("W-FONT-RENDER", "UNVERIFIED", "deck 声明了中文衬线字体，但渲染机没有任何已安装的中文衬线字体：HTML 截图、PDF 与图像型 PPTX 中的衬线实际由回退字体绘制，字重与字形不可信", "html"))
            pdf_bytes = dp.pdf() if "pdf" in tasks else None
            if pdf_bytes is not None:
                F["pdf"].append(Finding("PDF-FREEZE-REUSE", "PASS" if dp.pdf_new_freezes == 0 else "NOTE", f"PDF 复用 {len(dp.frozen)} 页已缓存的冻结快照；PDF 阶段新增冻结 {dp.pdf_new_freezes} 次（目标 0）", "pdf", {"pdf_new_freezes": dp.pdf_new_freezes, "reused_snapshots": len(dp.frozen)}))
            F["html"] += dp.runtime_findings()
        finally:
            dp.close()
        F["html"] += br.check_responsive(s, P["deck"], roots)
        F["html"] += br.check_terminal_consistency(s, P["deck"], roots, pngs)      # v39：播放终态 ≡ Reduced Motion ≡ Export 截图
        browser_version = s.version

    titles = [d["title"] for d in docs]
    outputs: Dict[str, bytes] = {}
    extra: Dict[str, Any] = {}
    out = P["out"]; stem = P["name"]

    if "editable-pptx" in tasks:
        data, info = pe.build_editable(meta, docs, rasters, lambda src: safe_read(src, roots), args.ea_font)
        F["editable-pptx"] += pe.verify_pptx(data, "editable", len(docs), info["slides"])
        F["editable-pptx"].append(Finding("FONT-SUBSTITUTION", "UNVERIFIED" if info["fonts"] else "PASS",
                                          f"{len(info['fonts'])} 种 CSS 字体经有损映射写入 PPTX；其中 {sum(1 for f in info['fonts'] if f['css'].lower() not in (f['latin'].lower(), f['ea'].lower()))} 种的 CSS 首选字体与 PPTX 字体不同（字形、宽度、字重会与 HTML/PDF 不一致），{sum(1 for f in info['fonts'] if not f.get('office_default'))} 种不是 Windows Office 随装字体；目标机是否安装/替换不可在此验证", "pptx", {"fonts": info["fonts"]}))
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
        pdf_bytes, n_norm = pe.normalize_pdf_text_layer(pdf_bytes)      # 部首码位 → 常规汉字（只改 ToUnicode，视觉不变；PDF-MATCHES-HTML 随后复核）
        pdf_bytes = pe.pin_pdf_dates(pdf_bytes)
        fp = pe.verify_pdf(pdf_bytes, len(docs), titles)
        if n_norm:
            fp.append(Finding("PDF-TEXT-NORM", "NOTE", f"PDF 文字层改写 {n_norm} 处康熙部首码位为常规汉字（视觉不变；仍存在的部首见 W-PDF-RADICALS）", "pdf"))
        try:
            scores = [pe.diff_score(a, b) for a, b in zip(pngs, pe.render_pdf_pages(pdf_bytes))]
            worst = max(scores) if scores else 0.0
            fp.append(Finding("PDF-MATCHES-HTML", "PASS" if worst <= PDF_DIFF_MAX else "UNVERIFIED",
                              f"PDFium 渲染与 HTML 截图的平均绝对差：最大 {worst:.2f}/255（阈值 {PDF_DIFF_MAX}，经验阈值，非设计评价）", "pdf", {"per_page": [round(x, 2) for x in scores]}))
        except Exception as e:      # noqa: BLE001
            fp.append(Finding("PDF-MATCHES-HTML", "UNVERIFIED", f"无法完成 PDF 渲染对照：{type(e).__name__}: {e}", "pdf"))
        if no_cjk:      # V2.0：状态不放宽（仍 BLOCK、不发布），只补根因，避免把环境缺字误判为内容缺陷
            for _f in fp:
                if _f.code == "PDF-TEXT" and _f.status == "BLOCK":
                    _f.detail += "；根因提示：渲染机无任何中文字体（W-FONT-NONE），先修环境再重导"
        F["pdf"] += fp; outputs[f"{stem}.pdf"] = pdf_bytes

    # ───── v40 发布协议：构建 → 验证 → 暂存（截图、产物、报告）→ 统一提交 ─────
    # v39 的顺序是“先发布产物、再写截图与报告”：截图/报告写入失败时，正式产物已经落盘，却带着 BLOCK 的整体结论。
    # v40：全部写入先进入同目录暂存区；任何 BLOCK 或必要写入失败 → 不发布任何正式产物并清除旧产物；只有全部就绪才逐个 os.replace（SHA256SUMS 最后落盘 = 完成标记）。
    task_file = {"editable-pptx": f"{stem}.editable.pptx", "image-pptx": f"{stem}.image.pptx", "pdf": f"{stem}.pdf"}
    stage = out / f".stage-{os.getpid()}"
    ok_task = {t: not (pe.blocked(F[t]) or pe.blocked(F["html"])) for t in tasks}
    try:
        for t in tasks:
            if ok_task[t]:
                write_atomic(stage / task_file[t], outputs[task_file[t]])
        if args.screenshots and pngs:
            for k, png in enumerate(pngs, 1):
                write_atomic(stage / "screenshots" / f"{stem}-p{k:02d}.png", png)
    except (OSError, InputError) as e:
        F["html"].append(Finding("E-WRITE", "BLOCK", f"暂存区写入失败：{e}；必要写入失败 = 本次不发布任何正式产物", "html"))
        ok_task = {t: False for t in tasks}
        for t in tasks:
            F[t].append(Finding("E-WRITE", "BLOCK", "暂存失败，未发布", t))
    published: List[str] = [task_file[t] for t in tasks if ok_task[t]]
    files = [{"name": task_file[t], "task": t, "bytes": len(outputs[task_file[t]]), "sha256": sha256_bytes(outputs[task_file[t]])} for t in tasks if ok_task[t]]
    # 未发布的任务：磁盘上遗留的同名旧文件必须清除（提交阶段执行），否则目录里会留着“看起来是本次结果”的过期产物
    stale_removed: List[str] = [task_file[t] for t in tasks if task_file[t] not in published and (out / task_file[t]).is_file() and not (out / task_file[t]).is_symlink()]

    overall = {t: status_of(F[t] + F["html"]) for t in tasks}
    report = {
        "tool": {"name": "ppt-visual-art-director", "version": pe.__version__},
        "canvas": {"aspect": "16:9", "px": [pe.CANVAS_W, pe.CANVAS_H], "pptx_emu": [pe.SLIDE_CX, pe.SLIDE_CY], "pdf_pt": [pe.PDF_W_PT, pe.PDF_H_PT]},
        "env": {"python": platform.python_version(), "platform": platform.platform(), "browser": browser_version, "viewport": [pe.CANVAS_W, pe.CANVAS_H], "device_scale_factor": args.scale},
        "params": {"task": args.task, "scale": args.scale, "ea_font": args.ea_font, "math_random": "seeded (export mode)", "motion": "reduced; Deck.settleSlide(i) = show(i) + unified freeze (freeze.t, verified by ack)"},
        "deck": {"path": str(P["deck"]), "sha256": sha256_file(P["deck"]), "slides": len(docs), "title": meta.get("title"), "resources": resources},
        "contract": pe.CONTRACT_VERSION,
        "story": pe.story_summary(meta, docs),
        "summary": pe.report_summary(F, extra, len(rasters or []), len(docs)),
        "fingerprint": pe.deck_fingerprint(docs, pngs or [], (extra.get("editable-pptx") or {}).get("fonts") or []),
        "pages": pages,
        "status": overall,
        "findings": {k: [f.to_json() for f in v] for k, v in F.items()},
        "disclosures": {k: sorted(v) for k, v in disclosures.items()},
        "details": extra,
        "files": files,
        "not_published": [task_file[t] for t in tasks if task_file[t] not in published],
        "stale_removed": stale_removed,
        "publish": {"protocol": "stage-verify-commit", "committed_after": "all-verified", "sums_last": True},
        "screenshots": bool(args.screenshots),
        "powerpoint": "UNVERIFIED — 未在 Microsoft PowerPoint 实机验证；LibreOffice/WPS/Keynote 的结果不能替代",
        "elapsed_s": round(time.time() - t0, 2),
    }
    rerr = pe._validate(report, "report")          # 报告本身也受同一份 Schema 约束（serve 与下载面板读取的就是它）
    if rerr:
        print("E-REPORT 导出报告不符合 schemas/deck.schema.json#/$defs/report：" + "; ".join(rerr), file=sys.stderr); return EXIT_BLOCK
    rb = json.dumps(report, ensure_ascii=False, indent=1).encode("utf-8")
    report_name = f"{stem}.export-report.json"
    # 现存其他格式的交付物（单任务重导时）以磁盘实况计入 SHA256SUMS；本次任务以暂存内容计
    sum_lines = []
    for n_ in (f"{stem}.editable.pptx", f"{stem}.image.pptx", f"{stem}.pdf"):
        if n_ in published:
            sum_lines.append(f"{sha256_bytes(outputs[n_])}  {n_}\n")
        elif n_ not in task_file.values() or n_ not in [task_file[t] for t in tasks]:
            if (out / n_).is_file() and not (out / n_).is_symlink():
                sum_lines.append(f"{sha256_file(out / n_)}  {n_}\n")
    sum_lines.append(f"{sha256_bytes(rb)}  {report_name}\n")
    committed: List[Path] = []
    backups: List[Tuple[Path, Path]] = []
    bakdir = stage / ".bak"

    def take(dst: Path) -> None:
        """被替换 / 被清除的旧文件先移入暂存区备份（同一文件系统内 rename）：提交失败时原样还原，不留半套、也不丢旧产物。"""
        if dst.is_symlink():
            raise InputError(f"拒绝覆盖符号链接：{dst}")
        if dst.exists():
            bakdir.mkdir(parents=True, exist_ok=True)
            bk = bakdir / f"{len(backups)}-{dst.name}"
            os.replace(dst, bk); backups.append((dst, bk))

    try:
        write_atomic(stage / report_name, rb)
        write_atomic(stage / "SHA256SUMS", "".join(sum_lines).encode("utf-8"))
        for name in stale_removed:
            take(out / name)
        for name in published + [report_name]:
            take(out / name)
            os.replace(stage / name, out / name); committed.append(out / name)
        if (stage / "screenshots").is_dir():
            (out / "screenshots").mkdir(parents=True, exist_ok=True)
            for old in (out / "screenshots").glob(f"{stem}-p*.png"):
                take(old)
            for shot in sorted((stage / "screenshots").glob("*.png")):
                os.replace(shot, out / "screenshots" / shot.name); committed.append(out / "screenshots" / shot.name)
        take(out / "SHA256SUMS")
        os.replace(stage / "SHA256SUMS", out / "SHA256SUMS"); committed.append(out / "SHA256SUMS")
    except (OSError, InputError) as e:
        for c_ in committed:                       # 提交中途失败：撤销本次已落盘的全部文件，并把被替换的旧文件放回原位（SHA256SUMS 与磁盘保持一致）
            c_.unlink(missing_ok=True)
        restore_err = []
        for dst, bk in reversed(backups):
            try:
                os.replace(bk, dst)
            except OSError as e2:
                restore_err.append(f"{dst.name}: {e2}")
        print(f"E-PUBLISH 提交失败，已撤销本次已落盘文件并还原被替换的旧文件：{e}" + (f"；还原失败（请人工核对）：{'; '.join(restore_err)}" if restore_err else ""), file=sys.stderr)
        return EXIT_BLOCK
    finally:
        shutil.rmtree(stage, ignore_errors=True)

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


# ───────────────────────────── 本地预览与导出服务（serve）─────────────────────────────
# 浏览器里的静态 HTML 不能调用本机 Python。serve 只做一件事：把「启动时指定的那一份 deck」与「三种白名单导出」
# 暴露在 127.0.0.1 上，并且**完全复用 run()**（同样的 Schema、资源锁、定格、报告、哈希、验证与 BLOCK 清理）。
# 没有第二套导出逻辑，没有第二个服务框架，没有新增 Python 文件。

PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
FORMATS: Dict[str, Dict[str, str]] = {
    "editable-pptx": {"suffix": ".editable.pptx", "mime": PPTX_MIME, "label": "可编辑 PPTX", "hint": "原生文字、形状、表格、图表；复杂场景以披露的局部图像进入"},
    "image-pptx": {"suffix": ".image.pptx", "mime": PPTX_MIME, "label": "不可编辑 PPTX", "hint": "每页一张 ≥2560×1440 全幅图，不含可编辑对象"},
    "pdf": {"suffix": ".pdf", "mime": "application/pdf", "label": "PDF", "hint": "960×540 pt，文字可搜索"},
}
STATIC_MIME = {".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
               ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
               ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon", ".woff": "font/woff",
               ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".bin": "application/octet-stream",
               ".mp4": "video/mp4", ".webm": "video/webm"}
LOOPBACK = {"127.0.0.1", "localhost", "::1"}


class ExportService:
    """一次 serve 会话的全部状态：固定的 deck / 输出目录 / 令牌 / 每种格式的最近一次结果（只在内存里，进程结束即失效）。"""

    def __init__(self, deck: str, root: Optional[str], out: str, name: Optional[str], host: str, port: int, scale: int, ea_font: Optional[str]) -> None:
        import secrets
        import threading
        if host not in LOOPBACK:
            raise InputError(f"serve 只允许绑定本机回环地址（127.0.0.1 / localhost / ::1），得到 {host!r}；不提供远程访问")
        if not (0 <= port <= 65535):       # 0 = 由系统分配（与 --port 的帮助文字一致）；真实端口在 serve() 绑定后回填，allowed_hosts 随之重建
            raise InputError(f"端口必须在 0–65535（0 = 系统分配）：{port}")
        # 复用 run() 的同一套入口校验（deck 必须是 .html、out 不得在受保护目录、name 白名单）；对每种格式的子目录再校验一次
        self.P = resolve_inputs(deck, root, out, name)
        for f in FORMATS:
            resolve_inputs(deck, root, str(self.P["out"] / f), name)
        self.host, self.port, self.scale, self.ea_font = host, port, scale, ea_font
        self.token = secrets.token_urlsafe(24)
        self.lock = threading.Lock()
        self.state: Dict[str, Dict[str, Any]] = {f: {"status": "idle"} for f in FORMATS}
        self.allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"}
        self.closed = False
        for f in FORMATS:                                   # 上次被强制结束的会话可能遗留原子写入的临时文件
            if self.outdir(f).is_dir():
                for t in self.outdir(f).glob(".*.tmp"):
                    t.unlink(missing_ok=True)

    def filename(self, fmt: str) -> str:
        return f"{self.P['name']}{FORMATS[fmt]['suffix']}"

    def outdir(self, fmt: str) -> Path:
        return self.P["out"] / fmt           # 每种格式一个子目录 = 各自独立的报告 / SHA256SUMS / 过期清理，互不覆盖

    def session(self) -> Dict[str, Any]:
        return {"ok": True, "tool": "ppt-visual-art-director", "version": pe.__version__, "deck": self.P["deck"].name, "token": self.token,
                "out": str(self.P["out"]), "formats": [{"id": f, "label": s["label"], "hint": s["hint"], "filename": self.filename(f), "mime": s["mime"], **self.state[f]} for f, s in FORMATS.items()]}

    @staticmethod
    def _brief(findings: List[Dict[str, Any]], status: str, limit: int = 8) -> List[Dict[str, str]]:
        return [{"code": x["code"], "scope": x.get("scope", ""), "detail": x["detail"][:260]} for x in findings if x["status"] == status][:limit]

    def export(self, fmt: str) -> Any:
        """返回 (http_status, json)。同一时刻只跑一个导出（浏览器实例与输出目录互斥）；BLOCK 的产物不进入可下载状态。"""
        if fmt not in FORMATS:
            return 404, {"ok": False, "code": "E-FORMAT", "error": f"不支持的格式：{fmt!r}（只有 {', '.join(FORMATS)}）"}
        if self.closed:
            return 503, {"ok": False, "code": "E-STOPPED", "error": "服务正在停止"}
        if not self.lock.acquire(blocking=False):
            return 409, {"ok": False, "code": "E-BUSY", "error": "另一个导出正在进行，请等它结束后再试", **self.session()}
        t0 = time.time()
        try:
            import contextlib
            import io as _io
            self.state[fmt] = {"status": "running"}
            d, fname = self.outdir(fmt), self.filename(fmt)
            if (d / fname).is_file() and not (d / fname).is_symlink():
                (d / fname).unlink()                      # 开始前先删旧文件：失败时磁盘上不会留着看起来像本次结果的旧产物
            ns = argparse.Namespace(task=fmt, deck=str(self.P["deck"]), root=str(self.P["root"]), out=str(d), name=self.P["name"], scale=self.scale, ea_font=self.ea_font, screenshots=False)
            code, err, errcode, status = None, None, None, 500
            buf = _io.StringIO()
            try:
                with contextlib.redirect_stdout(buf):
                    code = run(ns)
            except InputError as e:
                err, errcode, status = str(e), "E-INPUT", 422
            except br.BrowserUnavailable as e:
                err, errcode, status = f"浏览器不可用：{e.reason} — {e.detail}（{e.hint}）", "E-ENV", 503
            except Exception as e:      # noqa: BLE001
                err, errcode, status = f"{type(e).__name__}: {e}", "E-INTERNAL", 500
            rep: Dict[str, Any] = {}
            rp = d / f"{self.P['name']}.export-report.json"
            if err is None and rp.is_file():
                try:
                    rep = json.loads(rp.read_text("utf-8"))
                except ValueError:
                    err, errcode, status = "导出报告不是合法 JSON", "E-REPORT", 500
            finfo = next((x for x in rep.get("files", []) if x.get("task") == fmt), None)
            verdict = (rep.get("status") or {}).get(fmt)
            if err is None and (verdict is None or verdict == "BLOCK" or not finfo or not (d / finfo["name"]).is_file()):
                err = "导出被 BLOCK，产物未发布（没有可下载的文件）"; errcode = "E-BLOCK"; status = 422
            if err is None and sha256_file(d / finfo["name"]) != finfo["sha256"]:
                err = "磁盘文件的 SHA-256 与导出报告不一致，拒绝提供下载"; errcode = "E-HASH"; status = 500
            allf = [*(rep.get("findings") or {}).get("html", []), *(rep.get("findings") or {}).get(fmt, [])]
            blocks, risks = self._brief(allf, "BLOCK"), self._brief(allf, "UNVERIFIED")
            if err is not None:
                self.state[fmt] = {"status": "failed", "error": err, "code": errcode, "verdict": verdict or ("BLOCK" if errcode == "E-BLOCK" else "UNVERIFIED"),
                                   "blocks": blocks, "exit_code": code, "elapsed_s": round(time.time() - t0, 1)}
                return status, {"ok": False, "code": errcode, "error": err, "blocks": blocks, "format": self.state[fmt]}
            self.state[fmt] = {"status": "done", "verdict": verdict, "file": {"name": finfo["name"], "bytes": finfo["bytes"], "sha256": finfo["sha256"], "mime": FORMATS[fmt]["mime"]},
                               "risks": risks, "slides": (rep.get("deck") or {}).get("slides"), "disclosures": rep.get("disclosures", {}) if fmt == "editable-pptx" else {},
                               "report": rp.name, "powerpoint": rep.get("powerpoint") if "pptx" in fmt else None, "exit_code": code, "elapsed_s": round(time.time() - t0, 1)}
            return 200, {"ok": True, "format": self.state[fmt]}
        finally:
            self.lock.release()


def make_handler(svc: ExportService):
    import hmac
    import http.server
    import urllib.parse as up

    out_dir = svc.P["out"]
    web_dir = pe.ROOT / "web"

    class Handler(http.server.BaseHTTPRequestHandler):
        server_version = "dk-export"
        protocol_version = "HTTP/1.0"      # 每个响应后关闭连接：服务停止后不会有 keep-alive 连接继续应答（v35 实测：HTTP/1.1 下已停止的服务仍在应答旧连接）

        def log_message(self, fmt: str, *a: Any) -> None:
            sys.stderr.write(f"[serve] {self.address_string()} {fmt % a}\n")

        # ── 响应工具 ──
        def _send(self, code: int, body: bytes, ctype: str, extra: Optional[Dict[str, str]] = None) -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store"); self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer"); self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers(); self.wfile.write(body)

        def _json(self, code: int, obj: Any) -> None:
            self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        def _deny(self, code: int, why: str) -> None:
            self._json(code, {"ok": False, "code": "E-FORBIDDEN" if code == 403 else "E-REQUEST", "error": why})

        # ── 校验：Host（防 DNS rebinding）→ Origin / Sec-Fetch-Site（防跨站）→ 令牌（防盲发）──
        def _host_ok(self) -> bool:
            return (self.headers.get("Host") or "").lower() in svc.allowed_hosts

        def _origin_ok(self, required: bool) -> bool:
            o = self.headers.get("Origin")
            if o is None:
                return not required
            return o.lower() in {f"http://{h}" for h in svc.allowed_hosts}

        def _token_ok(self, supplied: Optional[str]) -> bool:
            return bool(supplied) and hmac.compare_digest(supplied, svc.token)

        def _same_site_ok(self) -> bool:
            return self.headers.get("Sec-Fetch-Site", "same-origin") in ("same-origin", "none")

        def do_POST(self) -> None:
            if not self._host_ok():
                return self._deny(403, "Host 不在允许范围")
            if not self._origin_ok(True) or not self._same_site_ok():
                return self._deny(403, "跨站请求被拒绝（Origin 必须是本服务地址）")
            if not self._token_ok(self.headers.get("X-DK-Token")):
                return self._deny(403, "缺少或错误的会话令牌（请从本服务地址打开页面）")
            path = up.urlsplit(self.path).path
            m = re.fullmatch(r"/api/export/([a-z-]+)", path)
            if not m:
                return self._deny(404, "未知接口")
            try:
                n = int(self.headers.get("Content-Length") or 0)
                if n:
                    self.rfile.read(min(n, 1 << 16))      # 请求体被忽略：格式只取自路径白名单，不接受任何路径/文件参数
            except (ValueError, OSError):
                pass
            code, obj = svc.export(m.group(1))
            self._json(code, obj)

        def do_GET(self) -> None:
            if not self._host_ok():
                return self._deny(403, "Host 不在允许范围")
            u = up.urlsplit(self.path); path = up.unquote(u.path); q = up.parse_qs(u.query)
            if path == "/api/health":
                return self._json(200, {"ok": True, "version": pe.__version__})
            if path == "/api/session":
                if not self._origin_ok(False) or not self._same_site_ok():
                    return self._deny(403, "跨站请求被拒绝")
                return self._json(200, svc.session())
            m = re.fullmatch(r"/download/([a-z-]+)", path)
            if m:
                return self._download(m.group(1), (q.get("t") or [None])[0])
            self._static(path)

        def _download(self, fmt: str, tok: Optional[str]) -> None:
            if not self._token_ok(tok) or not self._same_site_ok():
                return self._deny(403, "下载需要本次会话令牌")
            if fmt not in FORMATS:
                return self._deny(404, "不支持的格式")
            st = svc.state[fmt]
            if st.get("status") != "done" or st.get("verdict") == "BLOCK" or not st.get("file"):
                return self._deny(409, "该格式本次会话尚无成功导出的文件（先导出；BLOCK 的产物不提供下载）")
            f = svc.outdir(fmt) / st["file"]["name"]
            if not f.is_file() or f.is_symlink():
                return self._deny(409, "磁盘文件已变化或消失，拒绝提供（请重新导出）")
            data = f.read_bytes()                      # 只读一次：对「将要发送的这份字节」校验，校验与交付之间没有第二次读盘（避免竞态）
            if sha256_bytes(data) != st["file"]["sha256"]:
                return self._deny(409, "磁盘文件已变化或消失，拒绝提供（请重新导出）")
            name = st["file"]["name"]
            self._send(200, data, FORMATS[fmt]["mime"], {"Content-Disposition": f"attachment; filename=\"{name}\"; filename*=UTF-8''{up.quote(name)}",
                                                         "X-DK-Verdict": st["verdict"], "X-DK-SHA256": st["file"]["sha256"]})

        def _static(self, path: str) -> None:
            """只服务 deck 所在根目录与 skill 的 web/ 目录里、扩展名在白名单内的文件；不列目录、不碰点文件、不碰输出目录。"""
            if "\x00" in path or "\\" in path or not path.startswith("/"):
                return self._deny(400, "非法路径")
            if path in ("/", "/index.html", "/" + svc.P["deck"].name):
                f: Optional[Path] = svc.P["deck"]
            else:
                rel = path.lstrip("/")
                if any(part.startswith(".") or part == ".." for part in rel.split("/")):
                    return self._deny(404, "不存在")
                f = None
                for base, sub in ((svc.P["root"], rel), (web_dir, rel[4:] if rel.startswith("web/") else None)):
                    if sub is None:
                        continue
                    c = (base / sub).resolve()
                    if (c == base or base in c.parents) and c.is_file():
                        f = c; break
            if f is None or f.suffix.lower() not in STATIC_MIME or f == out_dir or out_dir in f.parents or f.is_symlink():
                return self._deny(404, "不存在")
            self._send(200, f.read_bytes(), STATIC_MIME[f.suffix.lower()])

    return Handler


def serve(args: argparse.Namespace) -> int:
    import http.server
    import signal
    svc = ExportService(args.deck, args.root, args.out, args.name, args.host, args.port, args.scale, args.ea_font)
    import socket
    if ":" in args.host:
        http.server.ThreadingHTTPServer.address_family = socket.AF_INET6
    http.server.ThreadingHTTPServer.daemon_threads = True
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    srv = http.server.ThreadingHTTPServer((args.host, args.port), make_handler(svc))
    svc.port = srv.server_address[1]                           # --port 0 = 系统分配
    svc.allowed_hosts = {f"127.0.0.1:{svc.port}", f"localhost:{svc.port}", f"[::1]:{svc.port}"}
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    print(f"ppt-visual-art-director {pe.__version__} · 本地预览与导出服务\n  deck : {svc.P['deck']}\n  out  : {svc.P['out']}/<格式>/\n  打开 : http://{('[' + args.host + ']') if ':' in args.host else args.host}:{svc.port}/   （Ctrl+C 停止；服务停止后页面的下载入口会明确提示）", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("服务已停止；会话令牌与下载状态随进程失效（磁盘上的产物与报告保留，须重新启动服务才能再次下载）。", file=sys.stderr)
    finally:
        svc.closed = True
        srv.server_close()
        if svc.lock.locked():                               # 导出进行中被停止：浏览器线程无法优雅退出，直接结束进程；该格式的旧文件在导出开始时已删除，不会有旧产物冒充
            print("停止时有导出正在进行：已放弃（该格式没有可下载文件）。", file=sys.stderr, flush=True)
            os._exit(EXIT_BLOCK)
    return EXIT_PASS


def compare_reports(paths: List[str]) -> int:
    """v2.1 跨项目趋同代理：读取 ≥2 份 *.export-report.json 的 fingerprint，两两输出相似度。只读、不联网、不写盘；
    结果是 [机] 代理指标，不能证明原创或抄袭（见 references/review.md 十）。"""
    if len(paths) < 2:
        print("compare 需要至少两份 export-report.json", file=sys.stderr); return EXIT_INPUT
    fps: Dict[str, dict] = {}
    for p_ in paths:
        pp = Path(p_)
        if not pp.is_file() or pp.suffix != ".json":
            print(f"输入错误：{p_} 不是 .json 文件", file=sys.stderr); return EXIT_INPUT
        try:
            rep = json.loads(pp.read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            print(f"输入错误：{p_} 无法解析：{e}", file=sys.stderr); return EXIT_INPUT
        if not isinstance(rep.get("fingerprint"), dict):
            print(f"UNVERIFIED {p_} 没有 fingerprint（需 v2.1.0 以上导出的报告）", file=sys.stderr); return EXIT_UNVERIFIED
        fps[str(pp)] = rep["fingerprint"]
    names, pairs = list(fps), []
    for i in range(len(names)):
        for j in range(i + 1, len(names)):
            pairs.append({"a": names[i], "b": names[j], **pe.convergence(fps[names[i]], fps[names[j]])})
    print(json.dumps({"measure": "[机] 趋同代理（0–1，越大越相似）；flag=四项中 ≥3 项 ≥0.75 → 仅提示，须 [人] 复核（不设诊断码、不进门禁）", "pairs": pairs}, ensure_ascii=False, indent=1))
    return EXIT_PASS


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(prog="export.py", description="HTML → 可编辑 PPTX / 图像型 PPTX / PDF（唯一画幅 16:9 · 1280×720）")
    ap.add_argument("task", nargs="?", choices=(*TASKS, "all", "serve", "compare"), help="导出任务；serve = 本地预览与导出服务；compare = 比较多份 export-report.json 的趋同代理（deck 位置写第一份报告，其余写 more）")
    ap.add_argument("deck", nargs="?", help="deck.html 路径（唯一创作源）")
    ap.add_argument("more", nargs="*", help="compare 的其余报告路径")
    ap.add_argument("--out", help="输出目录")
    ap.add_argument("--root", help="允许加载本地资源的根目录（缺省 = deck 所在目录）")
    ap.add_argument("--name", help="输出文件名前缀（缺省 = deck 文件名）")
    ap.add_argument("--scale", type=int, choices=(1, 2, 3), default=2, help="截图倍率（1280×720 的整数倍；图像型 PPTX 要求 ≥2）")
    ap.add_argument("--ea-font", help="覆盖 PPTX 中文字体（缺省按字体栈映射：黑体系 → Microsoft YaHei，宋体系 → SimSun）")
    ap.add_argument("--screenshots", action="store_true", help="把每页定格截图（与图像型 PPTX 嵌入图字节一致）写入 <out>/screenshots/，供人工视觉评审")
    ap.add_argument("--host", default="127.0.0.1", help="serve 绑定地址（只允许回环：127.0.0.1 / localhost / ::1）")
    ap.add_argument("--port", type=int, default=8765, help="serve 端口（0 = 系统分配）")
    ap.add_argument("--doctor", action="store_true", help="环境诊断")
    ap.add_argument("--version", action="version", version=f"ppt-visual-art-director {pe.__version__}")
    a = ap.parse_args(argv)
    if a.doctor:
        info = br.doctor(); print(json.dumps(info, ensure_ascii=False, indent=1))
        drift = info.get("lock", {}).get("drift", []) + info.get("package", {}).get("mismatches", [])
        if drift:      # 发行物自身不一致（版本/契约漂移、web 头注释、README 文件树、Python 文件数）：确定性事实，优先于环境问题
            print("DOCTOR 发行包不一致：\n  " + "\n  ".join(drift), file=sys.stderr); return EXIT_BLOCK
        if info.get("warnings"):      # V2.0：浏览器可启动但环境不足以可信导出中文稿（无中文字体）：UNVERIFIED，不是 PASS
            print("DOCTOR 环境 UNVERIFIED：" + "；".join(w["detail"] for w in info["warnings"]), file=sys.stderr); return EXIT_UNVERIFIED
        return EXIT_UNVERIFIED if "error" in info else EXIT_PASS
    if a.task == "compare":
        return compare_reports([a.deck, *a.more] if a.deck else [])
    if not (a.task and a.deck and a.out):
        ap.error("需要 task、deck 与 --out（或使用 --doctor）")
    if a.task in ("image-pptx", "all", "serve") and a.scale < 2:
        ap.error("图像型 PPTX 要求 --scale ≥ 2（≥2560×1440）")
    try:
        return serve(a) if a.task == "serve" else run(a)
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
