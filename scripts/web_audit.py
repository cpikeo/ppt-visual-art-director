# -*- coding: utf-8 -*-
"""Web 审计：静态终态 + 键盘通关 + 375/768/1440 + WAAPI 实测动效 + 中断/减少动态/无 JS。
浏览器内测量在 web/probe.js；这里只做 PASS / BLOCK / UNVERIFIED 判定。
阈值治理：定义性约束（属性白名单、枚举、稳定终态、WCAG）可 BLOCK；经验阈值（并发、步数、入场时长、帧间隔）只产生 NOTE 并标 provisional。"""
from __future__ import annotations

import json
import re
import re as _re
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Tuple

from .core import CliError, EXIT_BLOCK, EXIT_UNVERIFIED, LIMITS, RESOURCES
from .web_export import Deck, J, shot_name


WL = LIMITS["motion"]["property_whitelist"]
MO = LIMITS["motion"]
px = lambda pt: round(pt * 4 / 3 - 0.01, 2)  # noqa: E731
MIN_PX = {"text": px(LIMITS["type"]["min_pt"]["text"]), "footer": px(LIMITS["type"]["min_pt"]["footer"])}
CONTRAST = {"normal": LIMITS["contrast"]["normal"], "large": LIMITS["contrast"]["large"], "largePx": px(LIMITS["contrast"]["large_pt"]),
            "largeBoldPx": px(LIMITS["contrast"]["large_bold_pt"])}

MOTION_META_JS = """(k) => { const S = document.querySelectorAll('.dk-stage > .slide')[k], MI = %s, MODES = %s;
  const ms = [...S.querySelectorAll('[data-m]')];
  return { mode: S.dataset.motion || null, badMode: S.dataset.motion && !MODES.includes(S.dataset.motion) ? S.dataset.motion : null,
    n: ms.length, badIntent: ms.filter((e) => e.dataset.mi && !MI.includes(e.dataset.mi)).map((e) => e.dataset.mi),
    noIntent: ms.filter((e) => !e.dataset.mi).length, why: S.dataset.transitionWhy || null }; }""" % (json.dumps(MO["intents"]), json.dumps(MO["modes"]))

STABLE_JS = """() => { const S = document.querySelector('.slide.is-active') || document.querySelectorAll('.dk-stage > .slide')[window.Deck.index];
  const live = S.getAnimations({ subtree: true }).filter((a) => a.effect && a.effect.getComputedTiming().iterations !== Infinity && a.playState === 'running').length;
  const st = window.Deck.motionStates;
  return { live, revealing: st.revealing || 0, errors: window.Deck.errors, index: window.Deck.index, states: st }; }"""

NOJS_JS = """() => [...document.querySelectorAll('.slide')].map((s) => { const t = s.querySelector('h1,h2'); const r = t && t.getBoundingClientRect(), cs = t && getComputedStyle(t);
  return { ok: !!t && r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none', vis: getComputedStyle(s).visibility }; })"""

RM_JS = """() => { const S = document.querySelector('.slide.is-active'); const vis = (e) => e.textContent.trim() && (getComputedStyle(e).visibility === 'hidden' || +getComputedStyle(e).opacity < 0.99);
  return { anim: S.getAnimations({ subtree: true }).length, hidden: [...S.querySelectorAll('[data-m]:not([data-step])')].filter(vis).length,
    pendingSteps: [...S.querySelectorAll('[data-step]')].filter(vis).length, all: [...S.querySelectorAll('[data-m],[data-step]')].filter(vis).length }; }"""


def run_audit(deck: Deck, browser: Any, shots: str, emit: Callable[[str], None]) -> int:
    shots_dir = Path(shots).resolve()
    if shots_dir.exists() and not shots_dir.is_dir():
        raise CliError(f"--shots 不是目录: {shots_dir}")
    if shots_dir == deck.path.parent:
        raise CliError(f"--shots 不能是 deck 所在目录: {shots_dir}")
    shots_dir.mkdir(parents=True, exist_ok=True)
    exist = [f.name for f in shots_dir.iterdir() if re.match(r"slide-\d+\.png$|audit\.json$|resp-\d+\.png$|motion-report\.json$", f.name)]
    if exist and not deck.force:
        raise CliError(f"{shots_dir} 已有审计产物（{', '.join(exist[:3])}…），未覆盖；换目录或加 --force")
    W, H = deck.page_px
    R: Dict[str, Any] = {"deck": str(deck.path), "checks": [], "slides": []}

    def add(area: str, name: str, status: str, detail: str, provisional: bool = False) -> None:
        """三态 PASS|BLOCK|UNVERIFIED；WARN 记为 PASS + note；provisional = 经验阈值（未校准），只能是 NOTE，绝不 BLOCK。"""
        if provisional and status == "BLOCK":
            status = "WARN"
        R["checks"].append({"area": area, "name": name, "status": "PASS" if status == "WARN" else status, "detail": detail,
                            **({"note": True} if status == "WARN" else {}), **({"provisional": True} if provisional else {})})

    def shot(pg: Any, name: str) -> None:
        dest = shots_dir / name
        t = dest.with_name(f".{name}.part.png")
        pg.screenshot(path=str(t))
        deck.place(t, dest)

    # 1 静态终态
    ctx, page, logs = deck.open(browser, q="export")
    count = page.evaluate("() => window.Deck.count")
    for i in range(count):
        page.evaluate("(k) => window.Deck.show(k)", i)
        s = page.evaluate("(a) => window.__vad.auditSlide(a)", [i, MIN_PX, CONTRAST])
        shot(page, shot_name(i))
        s["contrastPx"], s["contrastResidual"] = [], []
        if s["unkRects"]:
            st = page.add_style_tag(content=".dk-stage .slide *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important}")
            import base64
            buf = page.screenshot()
            st.evaluate("(n) => n.remove()")
            res = page.evaluate("(a) => window.__vad.pixelContrast(a)", [base64.b64encode(buf).decode(), s["unkRects"], CONTRAST])
            for r in res:
                (s["contrastResidual"].append(r["id"]) if r.get("unmeasurable") else s["contrastPx"].append(r))
        R["slides"].append({"page": i + 1, **s})
    allk = lambda k: [f"p{s['page']} {x}" for s in R["slides"] for x in s[k]]  # noqa: E731
    add("Web", "deck loads, slides found", "PASS" if count > 0 else "BLOCK", f"{count} slides")
    add("Web", "no console errors / failed requests", "BLOCK" if logs else "PASS", " | ".join(logs[:5]) or "clean")
    want = {"dark_luminance": LIMITS["contrast"]["dark_background_luminance"], "color": {"luma": LIMITS["color"]["luma"], "srgb_linear_threshold": LIMITS["color"]["srgb_linear_threshold"]},
            "page": LIMITS["canvas"], "contract": LIMITS["chart"]["contract"], "deemphasis": LIMITS["chart"]["deemphasis"], "palette": LIMITS["defaults"]["palette"],
            "style": LIMITS["chart"]["style"], "font_pt": LIMITS["chart"]["font_pt"]}
    got = page.evaluate("() => window.DK_CONTRACT || null")
    drift = [k for k in want if (got or {}).get(k) != want[k]] if got else ["(window.DK_CONTRACT 缺失)"]
    add("图表", "chart.js DK_CONTRACT = limits.json（HTML 图表与原生图表同一契约）", "BLOCK" if drift else "PASS", f"漂移：{', '.join(drift)}" if drift else "identical")
    g = page.evaluate("() => window.__vad.pageGeometry()")
    ok_geom = bool(g) and g["w"] == W and g["h"] == H and (g.get("page") or {}).get("width_px") == W and (g.get("page") or {}).get("height_px") == H
    add("Web", f"页面几何 {W}×{H}：运行时舞台 = deck-meta.page", "PASS" if ok_geom else "BLOCK", f"slide {g['w']}×{g['h']}; Deck.page {g['page']}" if g else "no .slide")
    add("设计", "text overflow / outside stage", "BLOCK" if allk("overflow") else "PASS", "; ".join(allk("overflow")[:6]) or "none")
    add("设计", f"min text size ≥ {MIN_PX['text']}px (limits.json min_pt.text {LIMITS['type']['min_pt']['text']}pt; footer {LIMITS['type']['min_pt']['footer']}pt) / image resolution",
        "WARN" if allk("small") else "PASS", "; ".join(allk("small")[:6]) or "none")
    add("设计", "charts drawn (HTML ↔ PPTX parity; chart color identity resolved)", "BLOCK" if allk("chartErr") else "PASS", "; ".join(allk("chartErr")) or "none")
    add("设计", "broken images", "BLOCK" if allk("broken") else "PASS", "; ".join(allk("broken")) or "none")
    px_rows = [{**r, "id": f"p{s['page']} {r['id']}"} for s in R["slides"] for r in s["contrastPx"]]
    blk = [r for r in px_rows if r["med"] < r["need"]]
    wrn = [r for r in px_rows if r["med"] >= r["need"] and r["p5"] < r["need"]]
    resid = [f"p{s['page']} {x}" for s in R["slides"] for x in s["contrastResidual"]]
    fmt = lambda r: f"{r['id']} p5 {r['p5']}:1 / median {r['med']}:1 (need {r['need']})"  # noqa: E731
    add("设计", "text contrast: flat bg computed statically; image/gradient bg measured on rendered pixels (worst 5%)",
        "BLOCK" if allk("contrast") or blk else "WARN" if wrn else "UNVERIFIED" if resid else "PASS",
        "; ".join([*allk("contrast"), *map(fmt, blk), *map(fmt, wrn)][:6]) or (f"{len(resid)} text runs not measurable (transparent/clipped/off-stage) — needs human review: {'; '.join(resid[:4])}" if resid else f"{len(px_rows)} runs measured on pixels, all ≥ AA at worst-5%"))
    fonts = sorted({f for s in R["slides"] for f in s["fonts"]})
    add("PDF/PPTX", "declared fonts installed on this machine", "WARN" if fonts else "PASS",
        f"missing: {', '.join(fonts)} → substituted in PDF; PPTX depends on the target machine" if fonts else "all resolved")
    add("设计", "every slide has a title (h1/h2) for outline + a11y", "PASS" if all(s["hasTitle"] for s in R["slides"]) else "BLOCK",
        ",".join(f"p{s['page']}" for s in R["slides"] if not s["hasTitle"]) or "ok")
    badm = [f"p{s['page']} {x}" for s in R["slides"] for x in s["motion"]["bad"]]
    add("动态", "motion tokens valid (presets)", "BLOCK" if badm else "PASS", "; ".join(badm) or "ok")
    add("动态", "every slide declares role + notes (narrative intent / presenter)", "WARN" if not all(s["role"] and s["hasNotes"] for s in R["slides"]) else "PASS",
        ",".join(f"p{s['page']}" for s in R["slides"] if not s["role"] or not s["hasNotes"]) or "ok")
    ctx.close()

    # 1b 动态审计：WAAPI 实测时序 + 动态意图契约
    ctx, pm, _ = deck.open(browser, q="", dpr=1)
    rows, metas = [], []
    for i in range(count):
        pm.evaluate("(k) => window.Deck.go(k, { instant: true, force: true })", i)
        pm.wait_for_timeout(60)
        rows.append(pm.evaluate("(a) => window.__vad.motionRow(a)", [i, WL]))
        metas.append(pm.evaluate(MOTION_META_JS, i))
    css_bad = pm.evaluate("(wl) => window.__vad.motionCss(wl)", WL)
    ctx.close()
    conc = [(i + 1, r["peak"]) for i, r in enumerate(rows) if r["peak"] > MO["max_concurrent"]]
    stp = [(i + 1, r["steps"]) for i, r in enumerate(rows) if r["steps"] > MO["max_steps"]]
    bp = [f"p{i + 1} {x}" for i, r in enumerate(rows) for x in r["bad"]] + css_bad
    slow = [(i + 1, r["endMs"] / 1000) for i, r in enumerate(rows) if r["endMs"] / 1000 > MO["max_entrance_s"]]
    seen, conflicts = {}, []
    for i, r in enumerate(rows):
        for k, m in r["objs"].items():
            if k in seen and seen[k][0] != m:
                conflicts.append(f"{k}: p{seen[k][1]} {seen[k][0]} ≠ p{i + 1} {m}")
            elif k not in seen:
                seen[k] = (m, i + 1)
    wrong_t = [f"p{i + 1} transition={r['transition']} without data-transition-why" for i, r in enumerate(rows) if r["transition"] and r["transition"] != "push" and not r["why"]]
    mx = lambda key, f=lambda v: v: max([f(r[key]) for r in rows] + [0])  # noqa: E731
    add("动态", f"animated properties ⊆ {{{', '.join(WL)}}} (definitional: single writer, compositor-only, no layout)", "BLOCK" if bp else "PASS", "; ".join(bp[:6]) or "ok")
    bad_modes = [f"p{i + 1} data-motion={m['badMode']}" for i, m in enumerate(metas) if m["badMode"]]
    bad_int = [f"p{i + 1} data-mi={x}" for i, m in enumerate(metas) for x in m["badIntent"]]
    still_m = [f"p{i + 1}: stillness 页却声明了 {m['n']} 个 data-m" for i, m in enumerate(metas) if m["mode"] == "stillness" and m["n"]]
    add("动态", f"motion mode ∈ {MO['modes']} and intent ∈ {MO['intents']}; stillness pages carry no motion (definitional enums)",
        "BLOCK" if bad_modes or bad_int or still_m else "PASS", "; ".join([*bad_modes, *bad_int, *still_m][:6]) or "ok")
    undeclared = sum(m["noIntent"] for m in metas)
    add("动态", "every animated object declares one primary intent (data-mi) — authoring note", "WARN" if undeclared else "PASS",
        f"{undeclared} 个 data-m 未声明 data-mi（动作须有明确主导意图，见 motion.md）" if undeclared else "all declared")
    add("动态", f"concurrent animations per slide ≤ {MO['max_concurrent']} (WAAPI measured; provisional, uncalibrated → NOTE)", "BLOCK" if conc else "PASS",
        "; ".join(f"p{p} {v}" for p, v in conc) or f"max {mx('peak')}", provisional=True)
    add("动态", f"build steps per slide ≤ {MO['max_steps']} (provisional, uncalibrated → NOTE)", "BLOCK" if stp else "PASS",
        "; ".join(f"p{p} {v} steps" for p, v in stp) or f"max {mx('steps')}", provisional=True)
    add("动态", f"entrance end time ≤ {MO['max_entrance_s']} s (measured endTime incl. runtime stagger; provisional → NOTE)", "WARN" if slow else "PASS",
        "; ".join(f"p{p} {v:.2f}s" for p, v in slow) or f"max {mx('endMs', lambda v: v / 1000):.2f}s", provisional=True)
    add("动态", "same object → same motion across slides", "WARN" if conflicts else "PASS", "; ".join(conflicts[:4]) or "consistent")
    add("动态", "non-default transition declares data-transition-why (motion.md)", "WARN" if wrong_t else "PASS", "; ".join(wrong_t[:4]) or "ok / undeclared")
    R["motion"] = {"limits": MO, "slides": [{"page": i + 1, "mode": metas[i]["mode"], "animations": r["n"], "peak_concurrent": r["peak"], "end_ms": round(r["endMs"]), "steps": r["steps"],
                                             "bad_properties": r["bad"], "role": r["role"], "transition": r["transition"], "undeclared_intents": metas[i]["noIntent"]} for i, r in enumerate(rows)]}
    deck.write_atomic(shots_dir / "motion-report.json", J(R["motion"]).encode())

    # 2 键盘通关 + 中断稳定性
    ctx, p2, l2 = deck.open(browser, q="", dpr=1)
    t0, seq = time.time(), []
    p2.evaluate("() => window.Deck.go(0, { instant: true, force: true })")
    total = p2.evaluate("() => window.Deck.count")
    for k in range(total * 4 + 4):
        idx = p2.evaluate("() => window.Deck.index")
        seq.append(idx)
        p2.keyboard.press("ArrowRight")
        p2.wait_for_timeout(90)
        if idx == total - 1 and p2.evaluate("() => window.Deck.index") == total - 1 and k > total:
            break
    p2.wait_for_timeout(900)
    reached = p2.evaluate("() => window.Deck.index === window.Deck.count - 1")
    p2.keyboard.press("Home"); p2.wait_for_timeout(100); home = p2.evaluate("() => window.Deck.index")
    p2.keyboard.press("End"); p2.wait_for_timeout(100); end = p2.evaluate("() => window.Deck.index")
    p2.keyboard.press("ArrowLeft"); p2.wait_for_timeout(900); back = p2.evaluate("() => window.Deck.index")
    p2.keyboard.press("o"); ov = p2.evaluate("() => document.querySelectorAll('.dk-thumb').length"); p2.keyboard.press("Escape")
    p2.keyboard.press("p"); pn = p2.evaluate("() => document.querySelector('.dk-panel').classList.contains('is-open')"); p2.keyboard.press("p")
    jt = min(3, total)
    p2.keyboard.type(str(jt)); p2.keyboard.press("Enter"); p2.wait_for_timeout(900)
    jump = p2.evaluate("() => window.Deck.index")
    p2.reload(wait_until="load"); p2.wait_for_selector('html[data-dk-ready="1"]', state="attached")
    rec = p2.evaluate("() => window.Deck.index")
    errs = p2.evaluate("() => window.Deck.errors")
    add("Web", "keyboard playthrough start→end with motion on", "PASS" if reached else "BLOCK", f"{len(seq)} presses, {int((time.time() - t0) * 1000)} ms")
    add("Web", "Home/End/←/jump(n⏎)", "PASS" if home == 0 and end == total - 1 and back == total - 2 and jump == jt - 1 else "BLOCK", f"home={home} end={end} back={back} jump={jump}")
    add("Web", "overview (O) + presenter panel (P)", "PASS" if ov == total and pn else "BLOCK", f"thumbs={ov}/{total}, panel={pn}")
    add("Web", "refresh recovery (hash/localStorage)", "PASS" if rec == jt - 1 else "BLOCK", f"restored index {rec}")
    add("动态", "runtime motion errors / console during playthrough", "BLOCK" if errs or l2 else "PASS", " | ".join(l2[:4]) or f"Deck.errors={errs}")
    # 中断：快速连按前进/后退 → 静置后必须落在稳定终态（无运行中动画、无 revealing 状态、无运行时错误）
    bad_int2 = []
    for label, key, n in (("rapid forward", "ArrowRight", MO["interrupt"]["rapid_presses"]), ("rapid backward", "ArrowLeft", MO["interrupt"]["rapid_presses"] - 2)):
        p2.evaluate("() => window.Deck.go(0, { instant: true, force: true })") if label == "rapid forward" else None
        for _ in range(n):
            p2.keyboard.press(key)
            p2.wait_for_timeout(35)
        p2.wait_for_timeout(MO["interrupt"]["settle_ms"])
        st = p2.evaluate(STABLE_JS)
        if st["live"] or st["revealing"] or st["errors"]:
            bad_int2.append(f"{label}: live={st['live']} revealing={st['revealing']} errors={st['errors']}")
    add("动态", "interruption: rapid forward/backward navigation settles to a stable final state (no running animation, no stale 'revealing')", "BLOCK" if bad_int2 else "PASS",
        "; ".join(bad_int2) or f"states {st['states']}")
    fp = p2.evaluate("() => window.__vad.framePacing()")
    add("性能", f"frame pacing during transition (headless software GL; indicative only, p95 < {MO['frame_p95_ms']} ms provisional → NOTE)", "WARN" if fp["p95"] >= MO["frame_p95_ms"] else "PASS",
        f"avg {fp['avg']:.1f} ms, p95 {fp['p95']:.1f} ms over {fp['frames']} frames", provisional=True)
    R["frame"] = fp
    ctx.close()

    # 2b 减少动态：系统偏好 reduce 但不带 ?still —— 终态必须完整，且不创建动画
    ctx, pr, _ = deck.open(browser, q="rm", dpr=1)
    rm_bad = []
    for i in range(count):
        pr.evaluate("(k) => window.Deck.go(k, { instant: true, force: true })", i)
        pr.wait_for_timeout(80)
        r = pr.evaluate(RM_JS)
        pr.evaluate("(k) => window.Deck.show(k)", i)   # 静态等价终态：逐步揭示由演讲者控制，终态必须包含全部信息
        fin = pr.evaluate(RM_JS)
        if r["anim"] or r["hidden"] or fin["all"] or fin["anim"]:
            rm_bad.append(f"p{i + 1} animations={r['anim']} hidden-info={r['hidden']} final-state hidden={fin['all']}")
    add("动态", "prefers-reduced-motion: no animation is created, nothing important is hidden by motion, and the static final state carries all information (build steps stay presenter-controlled)", "BLOCK" if rm_bad else "PASS", "; ".join(rm_bad[:4]) or f"{count} slides complete")
    ctx.close()
    # 2c 无 JavaScript 可读性
    nctx = browser.new_context(viewport={"width": W, "height": H}, java_script_enabled=False)
    npg = nctx.new_page()
    npg.goto(deck.url, wait_until="load")
    titles = npg.locator(".slide h1, .slide h2")
    seen_vis = [titles.nth(k).is_visible() for k in range(titles.count())]
    nctx.close()
    add("Web", "no-JavaScript fallback: every slide title remains readable", "PASS" if seen_vis and all(seen_vis) else "BLOCK", f"{sum(seen_vis)}/{len(seen_vis)} titles visible")

    # 3 响应式
    R["responsive"] = []
    for w, h, name in ((375, 812, "mobile"), (768, 1024, "tablet"), (1440, 900, "desktop")):
        c3, p3, _ = deck.open(browser, w=w, h=h, dpr=1, q="still", mobile=w < 800)
        p3.evaluate("() => window.Deck.go(1, { instant: true, force: true })")
        p3.wait_for_timeout(200)
        m = p3.evaluate("() => window.__vad.responsive()")
        shot(p3, f"resp-{w}.png")
        fits = m["sw"] <= m["iw"] and m["stage"][2] >= -1 and m["stage"][2] + m["stage"][0] <= w + 1 and m["stageBottom"] <= m["barTop"] + 1
        R["responsive"].append({"w": w, "h": h, "name": name, **m, "fits": fits})
        add("响应式", f"{w}px: stage fits, no horizontal scroll, controls clear of stage, buttons ≥ 32px", "PASS" if fits and m["minBtn"] >= 32 else "BLOCK",
            f"stage {m['stage'][0]}×{m['stage'][1]} scale {m['scale']:.3f}; minBtn {m['minBtn']}px; scrollW {m['sw']}/{m['iw']}" + (" · text <40% scale: preview-grade legibility" if m["scale"] < 0.4 else ""))
        c3.close()
    deck.write_atomic(shots_dir / "audit.json", J(R).encode())
    bad = sum(c["status"] == "BLOCK" for c in R["checks"])
    unv = sum(c["status"] == "UNVERIFIED" for c in R["checks"])
    emit(J({"status": "BLOCK" if bad else "UNVERIFIED" if unv else "PASS", "checks": R["checks"], "shots": str(shots_dir)}))
    return EXIT_BLOCK if bad else EXIT_UNVERIFIED if unv else 0


# ---- web/ 生成块：浏览器读不到 schemas/limits.json（contract / contract-check 命令）----
_GEN_RE = lambda name: _re.compile(rf"/\* >>> (?:GENERATED {name}|{name})[\s\S]*?/\* <<< (?:GENERATED {name}|{name}) \*/")

def _gen_blocks() -> Dict[str, Tuple[str, str]]:
    L = LIMITS
    J = lambda v: json.dumps(v, indent=1, ensure_ascii=False)
    chart_body = "window.DK_CONTRACT = " + J({
        "dark_luminance": L["contrast"]["dark_background_luminance"],
        "color": {"luma": L["color"]["luma"], "srgb_linear_threshold": L["color"]["srgb_linear_threshold"]},
        "page": {**L["canvas"], "px_per_in": L["canvas"]["px_per_in"]},
        "contract": L["chart"]["contract"], "deemphasis": L["chart"]["deemphasis"], "palette": L["defaults"]["palette"],
        "style": L["chart"]["style"], "font_pt": L["chart"]["font_pt"],
    }) + ";"
    page_body = "const DK_PAGE = " + J({"min_px": L["canvas"]["min_px"], "max_px": L["canvas"]["max_px"], "default": L["canvas"]["default"]}) + ";"
    motion_body = "const DK_MOTION = " + J({k: L["motion"][k] for k in ("modes", "intents", "states", "property_whitelist")}) + ";"
    return {"web/chart.js": ("DK_CONTRACT", chart_body), "web/deck.js": ("DK_PAGE", page_body), "web/deck.js#motion": ("DK_MOTION", motion_body)}

def contract_sync(check: bool) -> List[str]:
    """浏览器读不到 schemas/limits.json：把浏览器必须知道的部分写进 web/ 的生成块。
    check=True 只比对；漂移返回非空列表。"""
    root = RESOURCES
    drift: List[str] = []
    for key, (name, body) in _gen_blocks().items():
        rel = key.split("#")[0]
        f = root / rel
        cur = f.read_text("utf-8")
        wrapped = f"/* >>> GENERATED {name}：由 `python -m ppt_vad contract` 从 schemas/limits.json 生成，禁止手改 */\n{body}\n/* <<< GENERATED {name} */"
        rx = _GEN_RE(name)
        if not rx.search(cur):
            drift.append(f"{rel}: 缺少 {name} 生成块标记")
            continue
        nxt = rx.sub(lambda _m: wrapped, cur, count=1)
        if nxt != cur:
            if check:
                drift.append(f"{rel}: {name} 与 limits.json 不一致")
            else:
                f.write_text(nxt, "utf-8")
    return drift
