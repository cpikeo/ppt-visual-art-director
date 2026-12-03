# -*- coding: utf-8 -*-
"""发行门禁（唯一决策点）与发行流程。

检查项 PASS｜BLOCK｜UNVERIFIED；门禁 PASS｜PASS_WITH_LIMITATIONS｜BLOCKED。
- BLOCK 或「不被允许的 UNVERIFIED」→ BLOCKED
- 任何 UNVERIFIED（被允许）、NOTE/WARN、provisional（暂定阈值通过但未校准）、待人工签收 → PASS_WITH_LIMITATIONS
- 其余 → PASS
定义性约束 / 工程错误 / 经验阈值 / 事实测量 / 人工审美判断 / 未验证能力分别归类，不互相冒充。"""
from __future__ import annotations

import contextlib
import io
import json
import re
import shutil
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

from . import evidence, verify
from . import __version__
from .core import WEB_DIR, CliError, sha256_file
from .web_audit import run_audit
from .web_export import Deck, cmd_image_export, cmd_plan, cmd_shots


VERSION = __version__   # 版本号唯一出处：scripts/__init__.py（pyproject 动态读取）


def check_kind(c: Dict[str, Any]) -> str:
    n = c.get("name", "")
    return "powerpoint" if "PowerPoint" in n else "contrast" if "text contrast" in n else "libreoffice" if re.search(r"LibreOffice|visual fidelity", n) else "other"


def decide_gate(checks: List[Dict[str, Any]], allow: Optional[Set[str]] = None, review_count: int = 0, signed_off: bool = False) -> Dict[str, Any]:
    allow = allow or set()
    blocks = [c for c in checks if c["status"] == "BLOCK"]
    unv = [c for c in checks if c["status"] == "UNVERIFIED"]
    disallowed = [c for c in unv if not (check_kind(c) == "powerpoint" or (check_kind(c) == "libreoffice" and "libreoffice" in allow) or (check_kind(c) == "contrast" and "contrast" in allow))]
    warns = [c for c in checks if c.get("warn")]
    provisional = [c for c in checks if c.get("provisional") and c["status"] == "PASS"]
    need_signoff = review_count > 0 and not signed_off
    gate = "BLOCKED" if blocks or disallowed else "PASS_WITH_LIMITATIONS" if unv or warns or provisional or need_signoff else "PASS"
    return {"gate": gate, "blocks": blocks, "unv": unv, "disallowed": disallowed, "warns": warns, "provisional": provisional, "need_signoff": need_signoff}


def validate_signoff(ev: Any, design_sha: str, editable_sha: str, page_ids: List[str]) -> Dict[str, Any]:
    """人工签收必须覆盖完整页面集合与整稿序列，并绑定本次渲染、报告与可编辑 PPTX 的 SHA-256；任一变化即失效。"""
    if not isinstance(ev, dict):
        return {"ok": False, "note": "签收文件不是 JSON 对象"}
    if not ev.get("reviewer") or not ev.get("date") or ev.get("decision") != "accept":
        return {"ok": False, "note": "签收缺 reviewer / date，或 decision 不是 accept"}
    if ev.get("design_report_sha256") != design_sha:
        return {"ok": False, "note": "签收绑定的 design-report.json SHA-256 与本次不符（稿件或渲染已变化，须重新签收）"}
    if ev.get("editable_pptx_sha256") != editable_sha:
        return {"ok": False, "note": "签收绑定的可编辑 PPTX SHA-256 与本次不符（须重新签收）"}
    miss = [i for i in page_ids if i not in {str(x) for x in ev.get("pages_reviewed") or []}]
    if miss:
        return {"ok": False, "note": f"签收未覆盖全部页面，缺: {','.join(miss)}"}
    if ev.get("sequence_reviewed") is not True:
        return {"ok": False, "note": "签收缺 sequence_reviewed: true（整稿序列：节奏、转折、高潮、停顿、首尾回扣，须单独审查）"}
    return {"ok": True, "note": None}


_PPT_APP = re.compile(r"microsoft\s+(office\s+)?powerpoint", re.I)


def validate_powerpoint_evidence(ev: Any, base: Path, edit_sha: str, baseline: List[Dict[str, Any]], page_px: Any) -> Dict[str, Any]:
    """Microsoft PowerPoint 实机渲染证据：必须是可复核的材料，而不是一句声明。

    要求：application 为 Microsoft PowerPoint（LibreOffice / WPS / Keynote 不能替代）、app_version / platform / reviewer / date；
    editable_pptx_sha256 绑定本次可编辑 PPTX；renders 覆盖全部页面，每页给出渲染图文件（证据文件同目录内）、其 SHA-256、
    与本次 HTML 基准图 SHA-256 的绑定、逐页对照结论（match | acceptable_difference + note | mismatch）。
    渲染图必须与基准图不是同一文件、彼此不同、长宽比与页面一致。
    局限：这里只能核对材料自洽与绑定关系，无法密码学证明截图来自 PowerPoint；证据本身的 SHA-256 写入 release.json 供复核。
    ok=False 时 PowerPoint 项保持 UNVERIFIED；block=True 仅用于证据自称存在 mismatch。"""
    def bad(note: str, block: bool = False) -> Dict[str, Any]:
        return {"ok": False, "block": block, "note": note}
    if not isinstance(ev, dict):
        return bad("证据文件不是 JSON 对象")
    if not _PPT_APP.search(str(ev.get("application") or "")):
        return bad("application 必须是 Microsoft PowerPoint（LibreOffice / WPS / Keynote 不能替代）")
    missing = [k for k in ("app_version", "platform", "reviewer", "date") if not str(ev.get(k) or "").strip()]
    if missing:
        return bad(f"证据缺字段: {','.join(missing)}")
    if ev.get("editable_pptx_sha256") != edit_sha:
        return bad("证据绑定的可编辑 PPTX SHA-256 与本次不符（成品已变化，须重新在 PowerPoint 中渲染）")
    renders = ev.get("renders")
    if not isinstance(renders, list) or not renders:
        return bad("证据缺 renders（逐页 PowerPoint 渲染图清单）")
    by: Dict[int, Dict[str, Any]] = {}
    for r in renders:
        if not isinstance(r, dict) or not isinstance(r.get("page"), int):
            return bad("renders 项必须是含整数 page 的对象")
        by[r["page"]] = r
    root = base.resolve()
    seen: Dict[str, int] = {}
    base_hashes = {b["sha256"] for b in baseline}
    from PIL import Image  # 局部导入：仅此处需要读图像尺寸
    for b in baseline:
        r = by.get(b["page"])
        if r is None:
            return bad(f"renders 未覆盖第 {b['page']} 页（须覆盖全部页面）")
        f = (root / str(r.get("file") or "")).resolve()
        if root not in f.parents or not f.is_file() or f.suffix.lower() not in (".png", ".jpg", ".jpeg"):
            return bad(f"第 {b['page']} 页渲染图缺失、不在证据目录内或不是 PNG/JPG: {r.get('file')}")
        sha = sha256_file(f)
        if sha != r.get("sha256"):
            return bad(f"第 {b['page']} 页渲染图 SHA-256 与证据声明不符")
        if r.get("baseline_sha256") != b["sha256"]:
            return bad(f"第 {b['page']} 页未绑定本次 HTML 基准图（baseline_sha256 不符，稿件或渲染已变化）")
        if sha in base_hashes:
            return bad(f"第 {b['page']} 页渲染图与 HTML 基准图是同一文件：不是 PowerPoint 渲染")
        if sha in seen:
            return bad(f"第 {b['page']} 页与第 {seen[sha]} 页渲染图完全相同")
        seen[sha] = b["page"]
        with Image.open(f) as im:
            w, h = im.size
        if w < 640 or abs(w / h - page_px[0] / page_px[1]) > 0.01 * page_px[0] / page_px[1]:
            return bad(f"第 {b['page']} 页渲染图尺寸 {w}x{h} 过小或长宽比与页面 {page_px[0]}x{page_px[1]} 不一致")
        cmp_ = r.get("comparison")
        if cmp_ == "mismatch":
            return bad(f"第 {b['page']} 页在 PowerPoint 中与 HTML 基准不一致（证据自述 mismatch）", block=True)
        if cmp_ not in ("match", "acceptable_difference") or (cmp_ == "acceptable_difference" and not str(r.get("note") or "").strip()):
            return bad(f"第 {b['page']} 页 comparison 必须是 match，或 acceptable_difference 且附 note")
    return {"ok": True, "block": False, "note": None}


def gate_from_file(path: str, allow: Set[str]) -> int:
    rj = json.loads(Path(path).read_text("utf-8"))
    r = decide_gate(rj["checks"], allow, 1 if any(l.get("kind") == "HUMAN_REVIEW_PENDING" for l in rj.get("limitations", [])) else 0, False)
    print(json.dumps({"gate": r["gate"], "blocks": len(r["blocks"]), "unverified": len(r["unv"]), "disallowed": len(r["disallowed"]), "provisional": len(r["provisional"])}, ensure_ascii=False))
    return 1 if r["gate"] == "BLOCKED" else 0


def _step(label: str, fn: Any) -> Dict[str, Any]:
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            code = fn(lambda t: buf.write(t + "\n"))
        return {"label": label, "code": code, "out": buf.getvalue()}
    except CliError as e:
        return {"label": label, "code": 2, "out": str(e)}
    except Exception as e:  # noqa: BLE001
        return {"label": label, "code": 1, "out": f"{type(e).__name__}: {e}"}


def _call(main: Any, argv: List[str]) -> Dict[str, Any]:
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        code = main(argv)
    return {"code": code, "out": buf.getvalue()}


def run_release(deck_arg: str, out_arg: str, browser: Any, dpr: int = 2, force: bool = False, draft: bool = False, vector: bool = False,
                allow: Optional[Set[str]] = None, ppt_evidence: Optional[str] = None, signoff_file: Optional[str] = None) -> int:
    allow = allow or set()
    for a in allow:
        if a not in ("libreoffice", "contrast"):
            raise CliError(f"--allow-unverified 只接受 libreoffice | contrast（powerpoint 永远是披露例外）: {a}")
    deck = Deck(deck_arg)
    out = Path(out_arg).resolve()
    if out.exists() and not force:
        raise CliError(f"{out} 已有内容，未覆盖；换目录或加 --force")
    html = deck.path.read_text("utf-8")
    meta = deck.meta()
    slug = re.sub(r"^-|-$", "", re.sub(r"[^a-z0-9\u4e00-\u9fa5]+", "-", str(meta.get("deck_id") or deck.path.parent.name).lower())) or "deck"
    out.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix=f".release-{slug}-", dir=out.parent))
    try:
        dl, work, site, rep = (stage / d for d in ("downloads", "work", "site", "reports"))
        for d in (dl, work, site, rep):
            d.mkdir(parents=True)
        shutil.copytree(WEB_DIR, site / "web", ignore=shutil.ignore_patterns("*.map", "probe.js"))
        adir = deck.path.parent / "assets"
        if adir.exists():
            shutil.copytree(adir, site / "assets")
        W, H = deck.page_px
        page_css = f'<style id="dk-page-fallback">@page{{size:{W}px {H}px;margin:0}}</style>'
        site_html = re.sub(r"(?:\.\./)+web/", "web/", html)
        site_html = re.sub(r"</head>", lambda _m: page_css + "</head>", site_html, count=1, flags=re.I)
        (site / "deck.html").write_text(site_html, "utf-8")
        F = {"vpdf": f"{slug}-vector.pdf", "pdf": f"{slug}.pdf", "image": f"{slug}-image.pptx", "editable": f"{slug}-editable.pptx"}
        A, B = work / "frames", work / "baseline"
        sd = Deck(str(deck.path))   # 步骤内不覆盖已有（全部落在新建暂存目录）
        steps = [
            _step("frames", lambda e: cmd_shots(sd, browser, str(A), dpr, e)),
            _step("baseline", lambda e: cmd_shots(sd, browser, str(B), dpr, e)),   # 另起上下文再渲染一次：独立基准 + 渲染确定性
            _step("pdf", lambda e: cmd_image_export(sd, browser, "pdf", str(dl / F["pdf"]), dpr, str(A), False, e)),
        ]
        if vector:
            steps.append(_step("pdf-vector", lambda e: cmd_image_export(sd, browser, "pdf", str(dl / F["vpdf"]), dpr, str(A), True, e)))
        steps += [_step("pptx-image", lambda e: cmd_image_export(sd, browser, "pptx-image", str(dl / F["image"]), dpr, str(A), False, e)),
                  _step("pptx", lambda e: cmd_plan(sd, browser, "pptx", str(dl / F["editable"]), str(work / "assets"), not draft, e))]
        bad = next((s for s in steps if s["code"] != 0), None)
        if bad and bad["label"] == "pptx" and "E-PENDING" in bad["out"]:
            detail = [re.sub(r'^[\s"]+|[",\s]+$', "", l) for l in bad["out"].split("\n") if "E-PENDING" in l][:12]
            rj = {"name": slug, "version": VERSION, "gate": "BLOCKED", "mode": "production", "counts": {"PASS": 0, "BLOCK": len(detail), "UNVERIFIED": 0},
                  "checks": [{"area": "设计意图", "name": "E-PENDING: design judgement still a placeholder (production)", "status": "BLOCK", "detail": d} for d in detail],
                  "limitations": [{"kind": "BLOCK", "code": "E-PENDING", "detail": "设计判断仍是占位：补 data-focus / data-rationale / deck-meta 的受众、目标、主张与 brief 后重跑；--draft 可降为草稿口径（不得当作发行）"}], "files": []}
            dest = Path(str(out) + ".BLOCKED")
            shutil.rmtree(dest, ignore_errors=True)
            (stage / "release.json").write_text(json.dumps(rj, ensure_ascii=False, indent=2), "utf-8")
            shutil.rmtree(dl, ignore_errors=True)
            shutil.rmtree(work, ignore_errors=True)
            stage.rename(dest)
            print(json.dumps({"gate": "BLOCKED", "out": str(dest), "reason": "E-PENDING", "details": detail}, ensure_ascii=False, indent=2))
            return 1
        if bad:
            raise CliError(f"{bad['label']} 失败，未发布任何文件:\n{bad['out'][-1500:]}")
        # Web 审计跑在随包发布的 site/deck.html（生产形态）
        au = _step("audit", lambda e: run_audit(Deck(str(site / "deck.html")), browser, str(work / "audit"), e))
        try:
            audit_checks = [{**c, "area": "Web审计/" + c["area"]} for c in json.loads(au["out"][au["out"].index("{"):])["checks"]]
        except Exception:  # noqa: BLE001
            audit_checks = [{"area": "Web审计", "name": "web audit executed on production site", "status": "BLOCK", "detail": au["out"][-400:]}]
        for f in list(dl.iterdir()):
            if re.search(r"\.(plan(\.manifest)?|pdf-report|image-pptx-report)\.json$", f.name):
                shutil.move(str(f), str((work if ".plan" in f.name else rep) / f.name))
        stem = lambda n: re.sub(r"\.(pdf|pptx)$", "", n)  # noqa: E731
        plan_file = work / f"{stem(F['editable'])}.plan.json"
        design_dir = rep / "design"
        ds = _call(evidence.main, ["--plan", str(plan_file), "--shots", str(B), "--out", str(design_dir), "--json", str(rep / "design-report.json")])
        if ds["code"] != 0:
            raise CliError("design 步骤失败（输入错误）:\n" + ds["out"][-1000:])
        for f in ("contact-sheet.png", "grayscale-sheet.png"):
            shutil.move(str(design_dir / f), str(rep / f))
        shutil.rmtree(design_dir, ignore_errors=True)
        design_sha = sha256_file(rep / "design-report.json")
        design_rep = json.loads((rep / "design-report.json").read_text("utf-8"))
        plan = json.loads(plan_file.read_text("utf-8"))
        page_ids = [p["id"] for p in plan["pages"]]
        editable = dl / F["editable"]
        edit_sha = sha256_file(editable)
        signoff, signoff_note = None, None
        if signoff_file:
            try:
                ev = json.loads(Path(signoff_file).read_text("utf-8"))
                v = validate_signoff(ev, design_sha, edit_sha, page_ids)
                signoff, signoff_note = (ev, None) if v["ok"] else (None, v["note"])
            except Exception as e:  # noqa: BLE001
                signoff_note = f"签收文件无法读取: {e}"
        vj = work / "verify.json"
        v = _call(verify.main, ["--pptx", str(editable), "--manifest", str(work / f"{stem(F['editable'])}.plan.manifest.json"), "--pdf", str(dl / F["pdf"]),
                                "--pdf-report", str(rep / f"{stem(F['pdf'])}.pdf-report.json"), "--image-pptx", str(dl / F["image"]),
                                "--image-pptx-report", str(rep / f"{stem(F['image'])}.image-pptx-report.json"), "--shots", str(B), "--render-pptx",
                                "--out", str(work / "verify"), "--json", str(vj)])
        if v["code"] == 2 or not vj.exists():
            raise CliError("verify 输入错误:\n" + v["out"][-1500:])
        vr = json.loads(vj.read_text("utf-8"))
        checks = [({**c, "status": "PASS", "note": True} if c["status"] in ("WARN", "INFO") else c) for c in [*vr["checks"], *audit_checks]]
        vector_file = None
        if vector:
            vv = _call(verify.main, ["--pdf", str(dl / F["vpdf"]), "--pdf-report", str(rep / f"{stem(F['vpdf'])}.pdf-report.json"), "--shots", str(B),
                                     "--out", str(work / "verify-v"), "--json", str(work / "verify-v.json")])
            vjj = json.loads((work / "verify-v.json").read_text("utf-8")) if (work / "verify-v.json").exists() else None
            if vjj and vjj.get("status") == "PASS":
                vector_file = F["vpdf"]
                checks += [{**c, "area": "PDF(矢量)"} for c in vjj["checks"]]
            else:
                (dl / F["vpdf"]).unlink(missing_ok=True)
                checks.append({"area": "PDF(矢量)", "name": "vector PDF dropped; bitmap PDF is the fallback", "status": "PASS", "note": True,
                               "detail": "; ".join(c["detail"] for c in vjj["checks"] if c["status"] != "PASS") if vjj else vv["out"][-300:]})
        ba, bb = (json.loads((d / "baseline.json").read_text("utf-8")) for d in (A, B))
        diff = [p["page"] for i, p in enumerate(ba["pages"]) if i >= len(bb["pages"]) or p["sha256"] != bb["pages"][i]["sha256"]]
        checks.append({"area": "渲染", "name": "render determinism: two independent renders yield byte-identical PNGs", "status": "BLOCK" if diff or len(ba["pages"]) != len(bb["pages"]) else "PASS",
                       "detail": f"pages differ: {','.join(map(str, diff))}" if diff else f"{len(ba['pages'])} pages identical"})
        if not any("PowerPoint" in c["name"] for c in checks):
            checks.append({"area": "PPTX", "name": "Microsoft PowerPoint real render", "status": "UNVERIFIED", "detail": "not run in this environment (no PowerPoint); LibreOffice is a different layout engine"})
        ppt_ev, ppt_note, ppt_block, ppt_sha = None, None, False, None
        if ppt_evidence:
            try:
                ep = Path(ppt_evidence).resolve()
                ev = json.loads(ep.read_text("utf-8"))
                pv = validate_powerpoint_evidence(ev, ep.parent, edit_sha, bb["pages"], deck.page_px)
                if pv["ok"]:
                    ppt_ev, ppt_sha = ev, sha256_file(ep)
                else:
                    ppt_note, ppt_block = pv["note"], pv["block"]
            except Exception as e:  # noqa: BLE001
                ppt_note = f"证据文件无法读取: {e}"
        for c in checks:
            if c["status"] == "UNVERIFIED" and check_kind(c) == "powerpoint":
                if ppt_ev:
                    c["status"], c["detail"] = "PASS", f"{ppt_ev['application']} {ppt_ev['app_version']} / {ppt_ev['platform']}；{ppt_ev['reviewer']} @ {ppt_ev['date']}；{len(ppt_ev['renders'])} 页渲染图已逐页绑定 HTML 基准；证据 SHA-256 {ppt_sha}"
                elif ppt_note:
                    c["detail"] = f"已提供证据但未被接受，仍为 UNVERIFIED：{ppt_note}"
                    if ppt_block:
                        c["status"] = "BLOCK"
        g = decide_gate(checks, allow, len(page_ids), bool(signoff))
        obs = design_rep.get("observations", [])
        limitations: List[Dict[str, Any]] = [
            *[{"kind": "UNVERIFIED", "area": c["area"], "name": c["name"], "detail": c["detail"], "allowed": c not in g["disallowed"]} for c in g["unv"]],
            *[{"kind": "NOTE", "area": c["area"], "name": c["name"], "detail": c["detail"]} for c in checks if c.get("note")],
            *[{"kind": "UNCALIBRATED_THRESHOLD", "area": c["area"], "name": c["name"], "detail": "阈值为 provisional、未经真实基准样本校准：本项只说明「未超出暂定阈值」，不构成稳定生产质量的证据（见 limits.json _governance）"} for c in checks if c.get("provisional")],
            *[{"kind": "DOWNGRADE", "area": "导出降级", "name": f"{d['id']} @p{d['page']}", "detail": d["why"], **d} for d in vr.get("downgrades", [])],
            *[{"kind": "REVIEW_SIGNAL", "code": o["code"], "area": "复核信号（测量事实，不是设计结论）", "name": f"{o['code']} {o['where']}",
               "detail": f"{o['observation']}{'（' + o['evidence'] + '）' if o.get('evidence') else ''} → 复核：{o['review_question']}", "pages": o.get("pages")} for o in obs],
        ]
        if signoff:
            limitations.append({"kind": "DESIGN_SIGNOFF", "area": "人工签收", "name": signoff["reviewer"], "detail": f"{signoff['reviewer']} @ {signoff['date']} 签收完整页面集合 {len(page_ids)} 页与整稿序列"})
        elif g["need_signoff"]:
            limitations.append({"kind": "HUMAN_REVIEW_PENDING", "area": "人工签收", "name": "--design-signoff",
                                "detail": signoff_note or f"未提供有效的 --design-signoff：全部 {len(page_ids)} 页与整稿序列须由人对真实渲染审查并签收（对照 contact-sheet.png / grayscale-sheet.png）；机器不输出审美结论"})
        if draft:
            limitations.append({"kind": "DRAFT_MODE", "area": "设计意图", "name": "--draft", "detail": "以草稿口径发行：未启用 production 的 E-PENDING 阻断；不得当作正式发行"})
        limitations += [
            {"kind": "SCOPE", "detail": "像素一致只对应同一渲染环境（同一 Chromium、视口、DPR、字体、图片、动画终态）的基准；不同设备/播放器/投影/打印的色彩与显示差异未验证（无校准记录一律 UNVERIFIED）。"},
            {"kind": "SCOPE", "detail": "动画与转场只存在于 Web 运行时；PDF / PPTX 导出的是终态，未导出任何 PowerPoint 原生动画（UNVERIFIED，未实现）。"},
            {"kind": "SCOPE", "detail": "可编辑 PPTX 与 HTML 的换行、字重、行高可能存在差异；不承诺跨渲染器 100% 一致。"}]
        labels = {F["vpdf"]: "PDF · 矢量（Chromium 打印，带文字层、可检索）", F["pdf"]: "PDF · 像素一致图像页（文字不可选）", F["image"]: "PPTX · 展示版（整页图像，不可编辑）", F["editable"]: "PPTX · 可编辑（原生对象，含披露的局部栅格）"}
        files = [{"name": f, "path": f"downloads/{f}", "bytes": (dl / f).stat().st_size, "sha256": sha256_file(dl / f), "kind": Path(f).suffix[1:], "label": labels[f]}
                 for f in [F["pdf"], *([vector_file] if vector_file else []), F["image"], F["editable"]]]
        pdf_rep = json.loads((rep / f"{stem(F['pdf'])}.pdf-report.json").read_text("utf-8"))
        release = {"name": slug, "version": VERSION, "gate": g["gate"], "mode": "draft" if draft else "production",
                   "design": {"report": "reports/design-report.json", "sha256": design_sha, "status": design_rep.get("status"), "review_scope_pages": page_ids,
                              "signals": len(obs), "signed_off": bool(signoff),
                              "visual_evidence": {"generation": "GENERATED", "render": "RENDERED" if all((r.get("evidence") or {}).get("render") == "RENDERED" for r in design_rep.get("pages", [])) else "RENDER_FAILED",
                                                  "review": "REVIEWED" if signoff else "UNVERIFIED" if signoff_note else "NOT_OBSERVED"}},
                   "verify_status": vr.get("status"), "powerpoint": "PASS" if ppt_ev else "BLOCK" if ppt_block else "UNVERIFIED", "powerpoint_evidence": {"sha256": ppt_sha, "accepted": bool(ppt_ev), "note": ppt_note}, "pdf": {"mode": pdf_rep["mode"], "dpr": pdf_rep["dpr"], "claim": pdf_rep["claim"]},
                   "stats": vr.get("stats"), "files": files, "counts": {"PASS": sum(c["status"] == "PASS" for c in checks), "BLOCK": len(g["blocks"]), "UNVERIFIED": len(g["unv"])},
                   "limitations": limitations, "checks": [{k: (str(c[k])[:400] if k == "detail" else c[k]) for k in ("area", "name", "status", "detail") if k in c} | ({"provisional": True} if c.get("provisional") else {}) for c in checks]}
        (stage / "release.json").write_text(json.dumps(release, ensure_ascii=False, indent=2), "utf-8")
        (stage / "verify.json").write_text(json.dumps({**vr, "checks": checks}, ensure_ascii=False, indent=2), "utf-8")
        (stage / "SHA256SUMS").write_text("".join(f"{f['sha256']}  downloads/{f['name']}\n" for f in files), "utf-8")
        injected = ""
        if g["gate"] != "BLOCKED":
            payload = json.dumps({"gate": g["gate"], "files": [{k: f[k] for k in ("name", "path", "bytes", "sha256", "label")} for f in files]}, ensure_ascii=False)
            injected = f'<script type="application/json" id="deck-release">{payload}</script>'
        (site / "deck.html").write_text(re.sub(r"</head>", lambda _m: injected + "</head>", site_html, count=1, flags=re.I), "utf-8")
        if g["gate"] != "BLOCKED":
            (site / "downloads").mkdir()
            for f in files:
                shutil.copyfile(dl / f["name"], site / "downloads" / f["name"])
        else:
            shutil.rmtree(dl, ignore_errors=True)   # BLOCKED：不留可下载文件
        shutil.rmtree(work, ignore_errors=True)
        dest = Path(str(out) + ".BLOCKED") if g["gate"] == "BLOCKED" and out.exists() else out
        if dest != out and dest.exists():
            shutil.rmtree(dest)
        old = None
        if dest.exists():
            old = dest.with_name(dest.name + ".old")
            shutil.rmtree(old, ignore_errors=True)
            dest.rename(old)
        try:
            stage.rename(dest)
        except Exception:
            if old:
                old.rename(dest)
            raise
        if old:
            shutil.rmtree(old, ignore_errors=True)
        print(json.dumps({"gate": g["gate"], "out": str(dest), "verify_status": vr.get("status"), "counts": release["counts"],
                          "files": [{k: f[k] for k in ("name", "bytes", "sha256")} for f in files], "stats": (vr.get("stats") or {}).get("by_result"),
                          "limitations": len(limitations)}, ensure_ascii=False, indent=2))
        return 1 if g["gate"] == "BLOCKED" else 0
    finally:
        shutil.rmtree(stage, ignore_errors=True)
