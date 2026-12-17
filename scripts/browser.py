# -*- coding: utf-8 -*-
"""browser —— HTML 加载、资源锁、确定性定格、DOM 提取、截图、PDF 打印渲染、浏览器侧验证。

唯一浏览器驱动：Playwright（Chromium）。浏览器内执行的脚本在 web/（deck.js / chart.js / extract.js），是页面内脚本，不是第二套服务端运行时。
本模块不决定输出路径、不写磁盘：返回 bytes / dict / Finding，由 export.py 落盘。

Export Mode（?export）确定性协议（v41 · 每页恰好一次冻结）：
  入口只有一个：Deck.settle(i, {timeout})（Deck.settleSlide 为别名）。浏览器侧 web/deck.js 依次完成：
  1. 导航到第 i 页终态（defer：此刻不冻结——v40 在字体/图片就绪之前就冻结，且 show() 被调用 2–3 次导致 registerMotion.freeze 被重复调用）
  2. 等待 document.fonts.ready 与 img.decode()；失败 = BLOCK（E-FONT / E-IMAGE）
  3. 恰好一次 freezeScene：每个 data-scene 各自 registerMotion.freeze(slide, ctx{t, sceneId, signal, gen}) → DKExport.settle 适配器；回报所绘 t = freeze.t 才是“完成确认(ack)”
  4. 等待终态：freeze Promise（带超时与 AbortSignal）→ 帧级采样探测 Canvas（settled：STABLE｜UNSTABLE｜UNVERIFIED｜NOT_APPLICABLE；render：VERIFIABLE｜UNVERIFIED｜NOT_APPLICABLE）
  5. 本模块再处理 GSAP / WAAPI / 视频（仅对未被作者冻结接管的页），最后 Deck.whenIdle(i) 确认转场、动画、字体、图片全部静止
  6. 同一页连续 3 次截图哈希一致 = 画面稳定（export.py）；PDF 复用这里已经缓存的冻结结果，不再重新导航/冻结
  三个状态互相独立：ack ≠ settled ≠ render。PASS 需要 ack=CONFIRMED 且 settled∈{STABLE,NOT_APPLICABLE} 且 render∈{VERIFIABLE,NOT_APPLICABLE}；WebGL drawing buffer 不可读、Canvas 空白或被污染 = UNVERIFIED，绝不是 PASS。
"""
from __future__ import annotations

import hashlib
import re
import re as _re
import urllib.parse
from pathlib import Path
from typing import Any, Dict, List, Optional

from pptx_engine import CANVAS_H, CANVAS_W, CONTRACT_VERSION, PAGE_ENUMS, RELATIONS, ROOT, Finding, InputError, validate_meta, validate_slide_size

WEB_DIR = ROOT / "web"
EXTRACT_JS = (WEB_DIR / "extract.js").read_text("utf-8")
LAUNCH_ARGS = ["--force-color-profile=srgb", "--font-render-hinting=none", "--hide-scrollbars", "--disable-lcd-text",
               "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"]
# 导出期确定性：Math.random 固定种子（生成式 Canvas / Three.js 粒子可复现）；窗口标记让页面脚本知道自己处于 Export Mode
INIT_SCRIPT = """
window.__DK_EXPORT = true;
(() => { let a = 0x9E3779B9; Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })();
"""

FREEZE_JS = """
async ([i, timeoutMs]) => {
  const out = { index: i, fonts: null, images: { total: 0, failed: [] }, hook: null, freeze: null, gsap: null, animations: { finished: 0, paused_infinite: 0 }, videos: [], motion: {}, idle: null };
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  if (!window.Deck || !Deck.settle) throw new Error('window.Deck.settle missing（需要 v41 web/deck.js）');
  const slide = document.querySelectorAll('.slide')[i];
  out.freeze = await Deck.settle(i, { timeout: timeoutMs });     // 唯一入口：导航 → 字体/图片 → 恰好一次冻结 → 终态探测
  const a = out.freeze && out.freeze.assets; if (a) { out.fonts = a.fonts; out.images = a.images; }
  out.hook = out.freeze && out.freeze.hook;
  const owned = out.freeze && out.freeze.needs && out.freeze.owned;
  if (window.gsap && !owned) {       // 被作者 freeze 接管的页不再被全局 GSAP 扫描改写（否则会覆盖 freeze.t 帧）
    let fin = 0, loops = 0;
    gsap.globalTimeline.getChildren(true, true, true).forEach((t) => { try { if (t.repeat && t.repeat() === -1) { t.pause(); t.time(0); loops++; } else { t.progress(1); fin++; } } catch (_) {} });
    out.gsap = { finished: fin, paused_loops: loops };
  }
  slide.getAnimations({ subtree: true }).forEach((a) => {
    try {
      const it = a.effect && a.effect.getComputedTiming().iterations;
      if (it === Infinity) { a.pause(); a.currentTime = 0; out.animations.paused_infinite++; } else { a.finish(); out.animations.finished++; }
    } catch (_) {}
  });
  for (const v of slide.querySelectorAll('video')) {
    const t = +v.dataset.exportT || 0; v.pause();
    try { await withTimeout(new Promise((res) => { if (v.readyState >= 2 && Math.abs(v.currentTime - t) < 0.01) return res(); v.addEventListener('seeked', res, { once: true }); v.currentTime = t; }), timeoutMs); out.videos.push({ t, ok: true }); }
    catch (e) { out.videos.push({ t, ok: false }); }
  }
  out.idle = await Deck.whenIdle(i, { timeout: timeoutMs });      // 可 await 的“已静止”：不再用固定帧数/毫秒假定完成
  out.motion = Deck.motionStates;
  return out;
}
"""

RASTER_CSS = {
    "own": '[data-dkx="{id}:own"]{{visibility:visible!important;color:transparent!important;text-shadow:none!important}}',
    "deep": '[data-dkx="{id}:deep"],[data-dkx="{id}:deep"] *{{visibility:visible!important}}',
    "shadow": '[data-dkx="{id}:shadow"]{{visibility:visible!important;background:transparent!important;background-image:none!important;border-color:transparent!important;color:transparent!important;outline:0!important}}',
}
BASE_ISOLATE = "html,body,.dk-stage,.dk-viewport,.dk-fit{background:transparent!important}body *{visibility:hidden!important}"


class BrowserUnavailable(Exception):
    """浏览器起不来 = 环境 UNVERIFIED（退出码 4），不是稿件问题，也不得视为 PASS。"""

    def __init__(self, reason: str, detail: str, hint: str) -> None:
        super().__init__(detail)
        self.reason, self.detail, self.hint = reason, detail, hint


def _classify(e: BaseException) -> BrowserUnavailable:
    m = str(e)
    lib = re.search(r"error while loading shared libraries: (\S+?):", m)
    if lib:
        return BrowserUnavailable("ENV_BROWSER_LIBS", f"缺系统库 {lib.group(1)}", "python -m playwright install --with-deps chromium")
    if re.search(r"Executable doesn't exist|playwright install", m, re.I):
        return BrowserUnavailable("ENV_BROWSER_MISSING", "未安装 Chromium", "python -m playwright install chromium")
    if re.search(r"sandbox|EPERM|EACCES", m, re.I):
        return BrowserUnavailable("ENV_BROWSER_SANDBOX", "沙箱/权限限制", "以非 root 运行，或检查 user namespace 权限")
    return BrowserUnavailable("ENV_BROWSER_LAUNCH", m.split("\n")[0][:200], "python scripts/export.py --doctor")


class Session:
    """一次命令唯一的 Chromium 实例。"""

    def __init__(self, scale: int = 2) -> None:
        self.scale = scale

    def __enter__(self) -> "Session":
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as e:
            raise BrowserUnavailable("ENV_PLAYWRIGHT_MISSING", "未安装 playwright（Python）", "pip install -e .   （依赖只在 pyproject.toml 声明）") from e
        self._pw = sync_playwright().start()
        try:
            self.browser = self._pw.chromium.launch(args=LAUNCH_ARGS)
        except Exception as e:  # noqa: BLE001
            self._pw.stop()
            raise _classify(e) from e
        return self

    def __exit__(self, *exc: Any) -> None:
        try:
            self.browser.close()
        finally:
            self._pw.stop()

    @property
    def version(self) -> str:
        return self.browser.version

    def open(self, html: Path, roots: List[Path], mode: str = "export", viewport=(CANVAS_W, CANVAS_H), rm: Optional[bool] = None) -> "DeckPage":
        return DeckPage(self, html, roots, mode, viewport, rm)


class DeckPage:
    """一份 deck.html 在一个模式下的页面。资源锁：只放行 roots 内的 file://、data:、blob:；其余请求被拦截并记录（导出时 BLOCK）。"""

    def __init__(self, s: Session, html: Path, roots: List[Path], mode: str, viewport, rm: Optional[bool] = None) -> None:
        self.html, self.roots = html.resolve(), [r.resolve() for r in roots] + [WEB_DIR.resolve()]
        self.blocked: List[str] = []
        self.console: List[Dict[str, str]] = []
        self.failed: List[str] = []
        self.frozen: Dict[int, Dict[str, Any]] = {}      # v41：页终态快照（所有输出格式共享）
        self.reused_freezes = 0
        self.pdf_new_freezes = 0
        self.ctx = s.browser.new_context(viewport={"width": viewport[0], "height": viewport[1]}, device_scale_factor=s.scale,
                                         reduced_motion="reduce" if (mode == "export" if rm is None else rm) else "no-preference", locale="zh-CN", color_scheme="light")
        self.ctx.add_init_script(INIT_SCRIPT) if mode == "export" else None
        self.ctx.route("**/*", self._route)
        self.page = self.ctx.new_page()
        self.page.on("console", lambda m: self.console.append({"type": m.type, "text": m.text[:300]}) if m.type in ("error", "warning") else None)
        self.page.on("pageerror", lambda e: self.console.append({"type": "pageerror", "text": str(e)[:300]}))
        self.page.on("requestfailed", lambda r: self.failed.append(r.url[-120:]))
        q = {"export": "?export", "design": "?design", "presentation": ""}[mode]
        self.page.goto(self.html.as_uri() + q, wait_until="load")
        try:
            self.page.wait_for_function("document.documentElement.dataset.dkReady !== undefined", timeout=20000)
        except Exception as e:      # noqa: BLE001
            self.ctx.close()
            raise InputError("E-RUNTIME 页面未就绪：须加载 web/deck.js（Web Runtime），且至少有一个 .slide。" + (f" 控制台：{self.console[0]['text']}" if self.console else "")) from e
        if self.page.evaluate("document.documentElement.dataset.dkReady") == "reject":
            raise InputError(self.page.evaluate("document.documentElement.dataset.dkReject"))
        rt = self.page.evaluate("window.Deck && Deck.contract")
        if str(rt) != str(CONTRACT_VERSION):
            self.ctx.close()
            raise InputError(f"E-RUNTIME deck 加载的 web/deck.js 契约号 {rt!r} ≠ 本工具契约 {CONTRACT_VERSION}（deck 旁边是旧版 web/ 副本？用 skill 自带的 web/ 覆盖，或删除副本让运行时回落到 skill 的 web/）")
        self.check_page_enums()      # 页面枚举前置校验：先于字体等待、DOM 提取、冻结、截图与任何导出
        self.page.evaluate("document.fonts.ready.then(() => 1)")
        self.page.add_script_tag(content=EXTRACT_JS)

    def check_page_enums(self) -> None:
        """data-role / data-density / data-weight / data-motion / data-rhythm 必须是枚举值，data-relations 的每个词必须属于 composition_relation（枚举读自 Schema，Python 与 Schema 同源）；非法 → E-SCHEMA，退出码 2。"""
        attrs = list(PAGE_ENUMS)
        rows = self.page.evaluate("(attrs) => [...document.querySelectorAll('.slide')].map((s) => [...attrs, 'data-relations'].map((a) => s.getAttribute(a)))", attrs)
        errs = []
        for i, vals in enumerate(rows):
            for a, v in zip(attrs, vals[:-1]):
                if v is not None and v not in PAGE_ENUMS[a]:
                    errs.append(f"第 {i + 1} 页 {a}=\"{v}\" 非法；合法值：{' / '.join(PAGE_ENUMS[a])}")
            toks = (vals[-1] or "").split()
            bad_t = [t for t in toks if t not in RELATIONS]
            if bad_t or len(set(toks)) != len(toks):
                errs.append(f"第 {i + 1} 页 data-relations=\"{vals[-1]}\" 非法（{'未知词 ' + '、'.join(bad_t) if bad_t else '重复词'}）；合法词：{' / '.join(RELATIONS)}，空白分隔、不重复")
        if errs:
            self.ctx.close()
            raise InputError("E-SCHEMA 页面属性不是枚举值（未执行任何截图、冻结或导出）：\n  " + "\n  ".join(errs[:12]) + (f"\n  …另有 {len(errs) - 12} 处" if len(errs) > 12 else ""))

    def _route(self, route, request) -> None:
        u = urllib.parse.urlparse(request.url)
        if u.scheme in ("data", "blob", "about"):
            return route.continue_()
        if u.scheme == "file":
            p = Path(urllib.parse.unquote(u.path)).resolve()
            web_root = self.html.parent / "web"
            if not p.exists() and web_root in p.parents:       # v36：deck 旁没有 web/ 副本时，运行时回落到 skill 自带的 web/（与 serve 的解析一致）
                fallback = (WEB_DIR / p.relative_to(web_root)).resolve()
                if fallback.is_file() and WEB_DIR.resolve() in fallback.parents:
                    return route.fulfill(path=str(fallback))
            if any(p == r or r in p.parents for r in self.roots):
                return route.continue_()
        self.blocked.append(request.url[:160])
        route.abort()

    def close(self) -> None:
        self.ctx.close()

    # ── 元数据 / 契约 ──
    def meta(self) -> dict:
        import json
        raw = self.page.evaluate("document.getElementById('deck-meta')?.textContent || ''")
        try:
            return json.loads(raw) if raw.strip() else {}
        except ValueError as e:
            raise InputError(f"E-SCHEMA deck-meta 不是合法 JSON：{e}") from e

    def slide_count(self) -> int:
        return self.page.evaluate("window.Deck ? Deck.count : document.querySelectorAll('.slide').length")

    def check_contract(self) -> List[Finding]:
        """画幅契约：meta.page（非 16:9 → InputError）+ 每页实测尺寸 + 资源锁 + 运行期错误。"""
        validate_meta(self.meta())
        out: List[Finding] = []
        sizes = self.page.evaluate("[...document.querySelectorAll('.slide')].map(s => [s.offsetWidth, s.offsetHeight])")
        for i, (w, h) in enumerate(sizes):
            f = validate_slide_size(w, h, i)
            if f:
                out.append(f)
        if not out:
            out.append(Finding("CANVAS-HTML", "PASS", f"{len(sizes)} 页 .slide 实测均为 {CANVAS_W}×{CANVAS_H}（16:9）", "html"))
        return out

    def runtime_findings(self) -> List[Finding]:
        out = []
        errs = [c for c in self.console if c["type"] in ("error", "pageerror")]
        out.append(Finding("RUNTIME-CONSOLE", "BLOCK" if errs else "PASS", f"控制台/页面错误 {len(errs)} 条" + (f"：{errs[0]['text']}" if errs else ""), "html", {"errors": errs[:5]}))
        out.append(Finding("RESOURCE-LOCK", "BLOCK" if self.blocked else "PASS",
                           f"被拦截的非本地资源 {len(self.blocked)} 个" + (f"：{self.blocked[:3]}（把库/图片放进 deck 目录再引用；导出不联网）" if self.blocked else "（导出期零外部请求）"), "html", {"blocked": self.blocked[:20]}))
        derr = self.page.evaluate("window.Deck ? Deck.errors : -1")
        out.append(Finding("RUNTIME-DECK", "PASS" if derr == 0 else "BLOCK", f"deck.js 运行期动效错误 {derr}", "html"))
        return out

    # ── 定格 / 提取 / 截图 / PDF ──
    def freeze(self, i: int, timeout_ms: int = 8000, force: bool = False) -> Dict[str, Any]:
        """每页只冻结一次：结果缓存在 self.frozen；PDF / 其他格式复用同一份终态快照（force=True 才重新执行）。"""
        if not force and i in self.frozen:
            self.reused_freezes += 1
            return self.frozen[i]
        st = self.page.evaluate(FREEZE_JS, [i, timeout_ms])
        self.frozen[i] = st
        return st

    # v40：逐场景诊断。code 由 web/deck.js 的 freezeOne 产生；此表是 code → (Finding 码, 状态, 说明) 的唯一映射。
    # BLOCK = 明确的工程错误（产物不发布）；UNVERIFIED = 证据不足（永远不是 PASS）。
    DIAG = {
        "scene-json-invalid": ("E-SCENE-ID", "BLOCK", "data-scene 不是合法 JSON"),
        "duplicate-scene-id": ("E-SCENE-ID", "BLOCK", "场景 id 重复：冻结状态无法按 id 独立管理，一个场景的回报可能被当作另一个的证明"),
        "freeze-t-declaration-conflict": ("E-FREEZE-DECL", "BLOCK", "freeze.t 与 data-freeze-t 同时声明且不一致（优先级：data-scene.freeze.t ＞ 场景元素 data-freeze-t；两者矛盾不做静默取舍）"),
        "ack-mismatch": ("E-FREEZE-CONFLICT", "BLOCK", "回报不一致：场景回报实际绘制的 t 与声明的 freeze.t 不同，画面不是指定终态"),
        "hook-ack-mismatch": ("E-FREEZE-CONFLICT", "BLOCK", "DKExport.settle 回报的 t 与声明的 freeze.t 不同"),
        "freeze-threw": ("E-FREEZE-FAILED", "BLOCK", "冻结失败：控制器 freeze 抛出异常或其 Promise 被拒绝"),
        "hook-error": ("E-FREEZE-HOOK", "BLOCK", "DKExport.settle 适配器失败"),
        "freeze-timeout": ("E-FREEZE-TIMEOUT", "BLOCK", "冻结超时：freeze 的 Promise 在限定时间内未完成，场景终态不可信"),
        "freeze-t-undeclared": ("W-FREEZE-UNPROVEN", "UNVERIFIED", "freeze.t 未声明：终态没有确定的时刻"),
        "no-controller": ("W-FREEZE-UNPROVEN", "UNVERIFIED", "该场景没有 Deck.registerMotion 控制器：运行时无从冻结"),
        "ambiguous-controller": ("W-FREEZE-UNPROVEN", "UNVERIFIED", "多场景页只有页级控制器：无法证明它冻结了哪个场景（请对每个 data-scene 元素各自 registerMotion）"),
        "pause-is-not-freeze": ("W-FREEZE-UNPROVEN", "UNVERIFIED", "控制器只有 pause：暂停当前帧不是指定终态"),
        "no-ack": ("W-FREEZE-UNPROVEN", "UNVERIFIED", "freeze / settle 没有回报所绘的 t：无法证明画面就是 freeze.t 帧"),
        "unstable-render": ("W-UNSTABLE-SCENE", "UNVERIFIED", "冻结之后画面仍在变化：渲染循环没有真正停止"),
        "freeze-cancelled": ("W-FREEZE-CANCELLED", "UNVERIFIED", "冻结任务被取消或被更新的任务取代：迟到的回报已被丢弃，此结果不能当作终态证明"),
        "webgl-buffer-unreadable": ("W-RENDER-UNVERIFIED", "UNVERIFIED", "WebGL drawing buffer 不可读（未设 preserveDrawingBuffer:true 或已被合成清空）：已收到完成确认，但渲染结果无法由页内探测验证"),
        "canvas-blank": ("W-RENDER-UNVERIFIED", "UNVERIFIED", "Canvas 完全透明/空白：无法证明已绘制 freeze.t 帧"),
        "canvas-unreadable": ("W-RENDER-UNVERIFIED", "UNVERIFIED", "Canvas 像素不可读（跨域污染或尺寸为 0）：稳定性与渲染结果不可探测"),
        # v42：Poster 降级取证（页内 probePoster + 整页截图区域比对）。poster 缺失 / 加载失败 = 降级后画面是空的（BLOCK）；其余缺证据 = UNVERIFIED
        "poster-missing": ("E-POSTER", "BLOCK", "场景已降级为 poster，但页面里没有对应的 <img data-scene-for>：降级后该区域是空的"),
        "poster-load-failed": ("E-POSTER", "BLOCK", "poster 图片未能加载 / 解码（路径错误、文件损坏或被资源锁拦截）：降级后该区域是空的"),
        "poster-hidden": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "poster 图片不可见（visibility / display / opacity / 尺寸为 0）"),
        "poster-size-mismatch": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "poster 显示尺寸小于场景盒（< 90%）或小于 64 px：降级后画面没有覆盖场景区域"),
        "poster-low-res": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "poster 原图分辨率不足显示盒的一半：会被明显放大发虚，请提供更高分辨率的 poster"),
        "poster-unstable": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "poster 在采样窗口内尺寸 / 位置 / 像素发生变化：画面不稳定"),
        "poster-blank": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "poster 像素为纯色：无法证明它承载了画面信息"),
        "poster-pixels-unreadable": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "页内无法读取 poster 像素（file:// 跨源污染）：需要整页截图区域比对作为渲染证据"),
        "poster-shot-missing": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "没有整页截图区域比对：无法证明 poster 真的出现在最终画面里"),
        "poster-shot-blank": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "整页截图中 poster 所在区域几乎是纯色：最终画面里没有可见内容"),
        "poster-shot-mismatch": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "整页截图中 poster 区域与 poster 原图差异过大：被其他元素遮盖、被叠加着色，或显示的不是声明的 poster"),
        "poster-shot-unstable": ("W-POSTER-UNVERIFIED", "UNVERIFIED", "整页截图未连续一致：poster 区域在截图期间仍在变化"),
    }

    def freeze_findings(self, st: Dict[str, Any], shot_stable: Optional[bool] = None, poster_shots: Optional[Dict[str, Dict[str, Any]]] = None) -> List[Finding]:
        """逐场景三态（ack / settled / render）→ Finding。shot_stable = export.py 的整页截图连续一致结果，只作为补充证据，不把 UNVERIFIED 升级为 PASS。"""
        sc, out = f"slide {st['index'] + 1}", []
        if st["images"]["failed"]:
            out.append(Finding("E-IMAGE", "BLOCK", f"图片未解码：{st['images']['failed']}", sc))
        if st["fonts"] == "timeout":
            out.append(Finding("E-FONT", "BLOCK", "字体加载超时（document.fonts.ready）", sc))
        fz = st.get("freeze") or {}
        scenes = fz.get("scenes") or []
        proven, posters = 0, 0
        shot = {True: "整页截图连续一致", False: "整页截图不一致", None: "未做整页截图比对"}[shot_stable]
        for r in scenes:
            where = f"{sc} · scene {r['id']}"
            ps = (poster_shots or {}).get(r["id"])
            ev = {"scene": {k: r.get(k) for k in ("id", "want", "source", "t", "promise", "via", "controller", "code", "status", "ack", "settled", "render", "task", "evidence", "mode", "fallback", "fallback_why", "poster", "budget")}, "shot_stable": shot_stable, "poster_shot": ps}
            bd = r.get("budget") or {}
            if bd.get("status") in ("degraded", "over", "poster", "warn"):
                # v43：预算记录如实进入报告。degraded = 有实测下降的降级步骤；over = 仍超限（保留记录，未被降级掩盖）；poster = 因超限降级为 poster；warn = 只报告。
                eff = [x for x in (bd.get("log") or []) if x.get("effective")]
                ineff = [x for x in (bd.get("log") or []) if not x.get("effective")]
                out.append(Finding("W-SCENE-OVERBUDGET" if bd["status"] != "degraded" else "W-SCENE-BUDGET-DEGRADED", "NOTE",
                                   f"场景 {r['id']} 资源预算 {bd['status']}：超限 {bd.get('over_budget') or '无（已降级到预算内）'}；有效降级 {len(eff)} 步，无效 / 被拒 {len(ineff)} 步；实测 {bd.get('usage')}", where, ev))
            if r.get("mode") == "poster":
                # v42：Poster 模式的 PASS 必须同时具备页内证据（已加载 / 尺寸 / 稳定 / 非纯色）与整页截图证据（区域非空白、与原图一致、连续截图一致）；缺任何一项 = UNVERIFIED
                posters += 1
                why_fb = r.get("fallback_why") or "未记录原因"
                out.append(Finding("W-SCENE-DEGRADED", "NOTE", f"场景 {r['id']} 已降级为 poster（{why_fb}）：画面是静态图片，不是 3D 渲染结果；3D 渲染本身没有被验证", where, ev))
                code = r.get("code")
                if code == "poster-pixels-unreadable" and r.get("settled") == "STABLE" and ps is not None:
                    code = None                                            # 页内不可读像素 → 由截图区域比对取证（独立测量，不是推断）
                if r.get("status") != "PASS" and code is None and r.get("ack") == "CONFIRMED" and r.get("settled") == "STABLE":
                    pass
                elif r.get("status") != "PASS":
                    code = r.get("code") or "unknown"
                    fcode, status, why = self.DIAG.get(code, ("W-POSTER-UNVERIFIED", "UNVERIFIED", code))
                    if r.get("status") == "BLOCK":
                        status = "BLOCK"
                    out.append(Finding(fcode, status, f"场景 {r['id']}：{why}；ack={r.get('ack')} settled={r.get('settled')} render={r.get('render')}", where, ev))
                    continue
                if ps is None:
                    fcode, status, why = self.DIAG["poster-shot-missing"]
                    out.append(Finding(fcode, status, f"场景 {r['id']}：{why}", where, ev)); continue
                if ps.get("code"):
                    fcode, status, why = self.DIAG[ps["code"]]
                    out.append(Finding(fcode, status, f"场景 {r['id']}：{why}（{ps.get('detail')}）", where, ev)); continue
                proven += 1
                out.append(Finding("FREEZE-PROVEN", "PASS", f"场景 {r['id']} poster 降级终态已证明：ack={r['ack']}（{r.get('via')} 回报 t={r.get('t')} = freeze.t={r.get('want')}）· settled=STABLE · render=VERIFIABLE（页内：{(r.get('poster') or {}).get('natural')} → {(r.get('poster') or {}).get('box')}；截图区域：std={ps.get('std')} diff={ps.get('diff')}，{ps.get('shots')} 张连续一致）；仅证明 poster 画面，不证明 3D 渲染", where, ev))
                continue
            if r.get("status") == "PASS":
                proven += 1
                out.append(Finding("FREEZE-PROVEN", "PASS", f"场景 {r['id']} 终态已证明：ack={r['ack']}（{r.get('via')} 回报 t={r.get('t')} = freeze.t={r.get('want')}，来源 {r.get('source')}）· settled={r['settled']} · render={r['render']} · {shot}；reduced={fz.get('reduced')}；任务 {r['task']['id']} {r['task']['duration_ms']} ms", where, ev))
                continue
            code = r.get("code") or "unknown"
            fcode, status, why = self.DIAG.get(code, ("W-FREEZE-UNPROVEN", "UNVERIFIED", code))
            if r.get("status") == "BLOCK":
                status = "BLOCK"
            detail = f"场景 {r['id']}：{why}" + (f"（{r['why']}）" if r.get("why") else "") + f"；ack={r.get('ack')} settled={r.get('settled')} render={r.get('render')} want={r.get('want')} 回报 t={r.get('t')} promise={r.get('promise')}；{shot}"
            if status == "UNVERIFIED":
                detail += "。此页的 HTML 截图 / PDF / 图像型 PPTX 只代表当前画面，不代表已证明的终态"
            out.append(Finding(fcode, status, detail, where, ev))
        if fz.get("needs") and scenes:
            n = len(scenes)
            stats = fz.get("stats") or {}
            if proven == n:
                out.append(Finding("FREEZE-PAGE", "PASS", f"整页冻结验证通过：{n}/{n} 个场景各自证明了终态（gen={fz.get('gen')}，{fz.get('duration_ms')} ms）" + (f"；其中 {posters} 个为 poster 降级（只证明静态画面）" if posters else ""), sc, {"freeze": {"count": n, "gen": fz.get("gen"), "stats": stats}}))
            else:
                out.append(Finding("FREEZE-PAGE", "NOTE", f"整页不宣称冻结验证通过：仅 {proven}/{n} 个场景证明了终态（任一场景无法证明 → 整页不通过）", sc, {"freeze": {"count": n, "proven": proven, "stats": stats}}))
            if stats.get("freezes", 0) > 1:
                out.append(Finding("E-FREEZE-DUP", "BLOCK", f"同一页被冻结 {stats['freezes']} 次（应恰好 1 次）：导航/冻结入口重复，registerMotion.freeze 会被重复调用", sc, {"stats": stats}))
            else:
                out.append(Finding("FREEZE-ONCE", "PASS", f"本页冻结 {stats.get('freezes', 0)} 次，复用 {stats.get('reused', 0)} 次，取消 {stats.get('cancelled', 0)} 次", sc, {"stats": stats}))
        idle = st.get("idle") or {}
        if idle.get("state") == "TIMEOUT":
            out.append(Finding("E-IDLE-TIMEOUT", "BLOCK", f"页面在限定时间内没有静止：{idle.get('remaining')}", sc, {"idle": idle}))
        elif idle.get("state") == "INDETERMINATE":
            out.append(Finding("W-LOOP-FROZEN", "UNVERIFIED", "存在无限循环场景：静止状态不可判定，终态画面只代表 freeze.t 帧", sc, {"idle": idle}))
        if any(not v["ok"] for v in st["videos"]):
            out.append(Finding("E-VIDEO", "BLOCK", "视频未能 seek 到指定帧", sc))
        bad = {k: v for k, v in st["motion"].items() if k in ("revealing", "pending")}
        if bad:
            out.append(Finding("E-MOTION-STATE", "BLOCK", f"终态仍有未稳定的动效元素：{bad}", sc))
        loops = st["animations"]["paused_infinite"] + ((st["gsap"] or {}).get("paused_loops", 0))
        if loops:
            out.append(Finding("W-LOOP-FROZEN", "UNVERIFIED", f"{loops} 个无限循环动画被定格在 t=0；终态画面代表 t=0，不代表其他时刻", sc))
        return out

    def poster_evidence(self, i: int, st: Dict[str, Any], png: Optional[bytes], stable: Optional[bool] = None) -> Dict[str, Dict[str, Any]]:
        """v42：对本页每个 poster 降级场景，在“最终整页截图”里量取 poster 区域（独立于页内探测的第二条证据）：
        ① 区域非纯色（std）② 与 poster 原图（按 object-fit:cover 裁切后缩到 16×9）的平均绝对差 ③ 整页截图连续一致。
        poster 原图优先用页内回报的 16×9 网格；页内不可读像素（file:// 污染）时由 Python 在资源锁 roots 内读取同一文件。返回 {scene_id: {...}}；无法取得 = 不返回该 id（调用方标 UNVERIFIED）。"""
        out: Dict[str, Dict[str, Any]] = {}
        scenes = [r for r in ((st.get("freeze") or {}).get("scenes") or []) if r.get("mode") == "poster"]
        if not scenes or not png:
            return out
        import io
        from PIL import Image
        try:
            im = Image.open(io.BytesIO(png)).convert("RGB")
        except Exception:
            return out
        k = im.width / CANVAS_W
        for r in scenes:
            try:
                box = self.page.evaluate("""([i, id]) => { const s = document.querySelectorAll('.slide')[i], sr = s.getBoundingClientRect(), sc = sr.width / 1280;
                  const img = [...s.querySelectorAll('img[data-scene-for]')].find((e) => e.getAttribute('data-scene-for') === id); if (!img) return null;
                  const r = img.getBoundingClientRect(); return [(r.left - sr.left) / sc, (r.top - sr.top) / sc, r.width / sc, r.height / sc]; }""", [i, r["id"]])
                if not box or box[2] < 2 or box[3] < 2:
                    continue
                x0, y0 = max(0, round(box[0] * k)), max(0, round(box[1] * k))
                x1, y1 = min(im.width, round((box[0] + box[2]) * k)), min(im.height, round((box[1] + box[3]) * k))
                if x1 - x0 < 2 or y1 - y0 < 2:
                    continue
                crop = im.crop((x0, y0, x1, y1))
                small = crop.resize((16, 9), Image.BOX)
                px = list(small.getdata())
                mean = [sum(p[c] for p in px) / len(px) for c in range(3)]
                std = (sum(sum((p[c] - mean[c]) ** 2 for c in range(3)) / 3 for p in px) / len(px)) ** 0.5
                p = r.get("poster") or {}
                exp = None
                if p.get("grid") and len(p["grid"]) == 16 * 9 * 3:
                    g = p["grid"]; exp = [(g[j], g[j + 1], g[j + 2]) for j in range(0, len(g), 3)]; src = "page-grid"
                else:
                    u = urllib.parse.urlparse(p.get("src") or "")
                    fp = Path(urllib.parse.unquote(u.path)).resolve() if u.scheme == "file" else None
                    if fp and fp.is_file() and any(fp == rt or rt in fp.parents for rt in self.roots):
                        with Image.open(fp) as src_im:
                            src_im = src_im.convert("RGB"); bw, bh = box[2], box[3]; kk = max(bw / src_im.width, bh / src_im.height); sw, sh = bw / kk, bh / kk
                            cx, cy = (src_im.width - sw) / 2, (src_im.height - sh) / 2
                            exp = list(src_im.crop((round(cx), round(cy), round(cx + sw), round(cy + sh))).resize((16, 9), Image.BOX).getdata()); src = "file"
                rec: Dict[str, Any] = {"box_css": [round(v, 1) for v in box], "std": round(std, 2), "diff": None, "reference": None, "shots": 3 if stable else 1, "stable": bool(stable)}
                if exp is not None:
                    rec["diff"] = round(sum(abs(a[c] - b[c]) for a, b in zip(px, exp) for c in range(3)) / (len(px) * 3), 2); rec["reference"] = src
                if std < 2.0:
                    rec["code"], rec["detail"] = "poster-shot-blank", f"区域颜色标准差 {rec['std']} < 2"
                elif rec["diff"] is None:
                    rec["code"], rec["detail"] = "poster-shot-missing", "无法取得 poster 原图像素用于比对"
                elif rec["diff"] > 40.0:
                    rec["code"], rec["detail"] = "poster-shot-mismatch", f"平均绝对差 {rec['diff']} > 40/255"
                elif not stable:
                    rec["code"], rec["detail"] = "poster-shot-unstable", "连续整页截图字节不一致"
                out[r["id"]] = rec
            except Exception as e:                       # 取证失败 = 不返回 = UNVERIFIED，绝不当作通过
                out[r["id"]] = {"code": "poster-shot-missing", "detail": f"{type(e).__name__}: {str(e)[:120]}"}
        return out

    def extract(self, i: int) -> Dict[str, Any]:
        return self.page.evaluate("(i) => DKExtract.run(i)", i)

    def _slide_clip(self, i: int) -> Dict[str, float]:
        r = self.page.evaluate("(i) => { const r = document.querySelectorAll('.slide')[i].getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }", i)
        return {"x": r[0], "y": r[1], "width": r[2], "height": r[3]}

    def screenshot(self, i: int) -> bytes:
        """第 i 页（须已 freeze）整页截图：精确 1280×720 CSS px × scale。"""
        return self.page.screenshot(clip=self._slide_clip(i), animations="disabled", caret="hide", omit_background=False)

    def stable_screenshot(self, i: int, need: int = 3, max_tries: int = 8):
        """连续 need 张截图字节一致才算稳定（返回那张图）；max_tries 内达不到 = 不稳定（调用方报 UNVERIFIED）。
        v32 只比较 2 张：实测（V33 案例）图表区域会出现偶发的单帧闪烁，以及 extract 后首张截图与后续相差 ±1 级，
        二连比较既会误报（首张差异），也会漏报（闪烁连续 2 帧）。"""
        run, last, self.last_attempts = 0, None, 0
        for n in range(max_tries):
            cur = self.screenshot(i); self.last_attempts = n + 1
            h = hashlib.sha256(cur).digest()
            run = run + 1 if h == last else 1
            last = h
            if run >= need:
                return cur, True
        return cur, False

    def raster_layers(self, i: int, doc: Dict[str, Any]) -> Dict[int, bytes]:
        """逐个栅格层隔离截图（own / deep / shadow）。透明背景 PNG。"""
        out: Dict[int, bytes] = {}
        sc = self._slide_clip(i)
        for n in doc["nodes"]:
            if n["kind"] != "raster":
                continue
            css = BASE_ISOLATE + RASTER_CSS[n["mode"]].format(id=n["layer_id"])
            h = self.page.add_style_tag(content=css)
            try:
                out[n["layer_id"]] = self.page.screenshot(
                    clip={"x": sc["x"] + n["x"], "y": sc["y"] + n["y"], "width": max(1, n["w"]), "height": max(1, n["h"])}, omit_background=True, animations="disabled")
            finally:
                h.evaluate("e => e.remove()")
        return out

    def pdf(self, timeout_ms: int = 8000) -> bytes:
        """Chromium 打印渲染：每个 .slide 一页，@page 1280×720 px（= 960×540 pt）。文字保持可搜索。
        v41：不再重新导航/冻结——复用 freeze() 缓存的每页终态；只有尚未冻结的页才会补冻一次（self.pdf_new_freezes 记录）。"""
        n = self.slide_count()
        missing = [i for i in range(n) if i not in self.frozen]
        for i in missing:
            self.freeze(i, timeout_ms)
        self.pdf_new_freezes = len(missing)
        self.page.emulate_media(media="print")
        try:
            return self.page.pdf(width=f"{CANVAS_W}px", height=f"{CANVAS_H}px", print_background=True, prefer_css_page_size=True,
                                 margin={"top": "0", "right": "0", "bottom": "0", "left": "0"})
        finally:
            self.page.emulate_media(media="screen")


def check_responsive(s: Session, html: Path, roots: List[Path]) -> List[Finding]:
    """Presentation Mode：窗口尺寸只改变舞台缩放；舞台始终 16:9，.slide 内部画布恒为 1280×720。"""
    out: List[Finding] = []
    bad: List[str] = []
    for vw, vh in [(1920, 1080), (1366, 768), (1000, 900), (390, 844)]:
        dp = s.open(html, roots, "presentation", (vw, vh))
        try:
            r = dp.page.evaluate("""() => { const st = document.querySelector('.dk-stage').getBoundingClientRect(); const sl = document.querySelector('.slide.is-active');
                return { w: st.width, h: st.height, sw: sl.offsetWidth, sh: sl.offsetHeight }; }""")
            if abs(r["w"] * 9 - r["h"] * 16) > max(2.0, r["w"] * 0.01) or (r["sw"], r["sh"]) != (CANVAS_W, CANVAS_H):
                bad.append(f"{vw}×{vh}: 舞台 {r['w']:.0f}×{r['h']:.0f}，画布 {r['sw']}×{r['sh']}")
        finally:
            dp.close()
    out.append(Finding("RESPONSIVE-16x9", "BLOCK" if bad else "PASS", "4 个窗口尺寸下舞台均为 16:9、内部画布恒为 1280×720" if not bad else "; ".join(bad), "html"))
    return out


CJK_SANS_PROBE = ["Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", "WenQuanYi Micro Hei", "Noto Sans SC", "Source Han Sans SC"]
CJK_SERIF_PROBE = ["Noto Serif CJK SC", "Source Han Serif SC", "Noto Serif SC", "Songti SC", "SimSun", "STSong"]


def cjk_installed(page) -> Dict[str, List[str]]:
    """渲染机上实际已安装的中文字体（canvas 度量：同一字体在两种回退下宽度一致 = 已安装）。v36 只探测无衬线，衬线缺失无从发现。"""
    return page.evaluate("""([sans, serif]) => { const c = document.createElement('canvas').getContext('2d'), t = 'mmmmmmmmmw汉字测试';
        const w = (f, base) => { c.font = `72px "${f}", ${base}`; return c.measureText(t).width; };
        const ok = (l) => l.filter(f => w(f, 'monospace') === w(f, 'serif'));
        return { sans: ok(sans), serif: ok(serif) }; }""", [CJK_SANS_PROBE, CJK_SERIF_PROBE])


def doctor() -> Dict[str, Any]:
    """环境诊断：浏览器能否启动、能否渲染中文、WebGL 是否可用。起不来 = UNVERIFIED（退出码 4）。"""
    info: Dict[str, Any] = {}
    try:
        with Session() as s:
            info["chromium"] = s.version
            ctx = s.browser.new_context(viewport={"width": 320, "height": 200}); pg = ctx.new_page(); pg.set_content("<canvas id=c></canvas>")
            info["webgl"] = pg.evaluate("!!document.getElementById('c').getContext('webgl')")
            found = cjk_installed(pg); info["cjk_fonts"] = found["sans"]; info["cjk_serif_fonts"] = found["serif"]
            ctx.close()
            if not found["sans"] and not found["serif"]:
                info["warnings"] = [{"code": "ENV_NO_CJK_FONT", "detail": "渲染机没有任何已安装的中文字体：可启动浏览器，但中文稿的截图/PDF/图像型 PPTX 不可信（PDF-TEXT 会 BLOCK）", "hint": "安装 Noto Sans/Serif CJK SC 或同类中文字体（references/ops.md 字体章节）后重跑 --doctor"}]
    except BrowserUnavailable as e:
        info["error"] = {"reason": e.reason, "detail": e.detail, "hint": e.hint}
    info["lock"] = lock_status(info.get("chromium"))
    info["package"] = package_status()
    return info


def lock_status(chromium: Optional[str] = None) -> Dict[str, Any]:
    """v40：把已安装的依赖、Playwright 与 Chromium 与 pyproject.toml 的锁定基准逐项比对（只报告，不修改环境）。
    pyproject.toml 是依赖版本的唯一来源；schemas/deck.schema.json 是发行版本/契约号的唯一来源。"""
    import json
    import re as _re
    from importlib import metadata
    root = Path(__file__).resolve().parent.parent
    out: Dict[str, Any] = {"source": "pyproject.toml", "mismatches": [], "checked": {}}
    try:
        text = (root / "pyproject.toml").read_text("utf-8")
    except OSError:
        out["mismatches"].append("pyproject.toml 不可读"); out["ok"] = False; return out
    for m in _re.finditer(r'"([A-Za-z0-9_.\-]+)==([^"]+)"', text):
        name, want = m.group(1), m.group(2)
        try:
            got = metadata.version(name)
        except metadata.PackageNotFoundError:
            got = None
        out["checked"][name] = {"want": want, "got": got}
        if got != want:
            out["mismatches"].append(f"{name}: 锁定 {want}，已安装 {got}")
    rt = _re.search(r'chromium\s*=\s*"([^"]+)"', text)
    if rt and chromium:
        out["checked"]["chromium"] = {"want": rt.group(1), "got": chromium}
        if chromium != rt.group(1):
            out["mismatches"].append(f"chromium: 锁定 {rt.group(1)}，实际 {chromium}")
    try:
        sch = json.loads((root / "schemas" / "deck.schema.json").read_text("utf-8"))
        sv, sc = sch["x-skill-version"], str(sch["x-contract-version"])
        out["checked"]["authority"] = {"skill": sv, "contract": sc}
        seen = {"pyproject.toml": _re.search(r'^version\s*=\s*"([^"]+)"', text, _re.M).group(1)}  # type: ignore[union-attr]
        for name, rx in (("SKILL.md", r"^version:\s*(\S+)"), ("README.md", r"^# PPT Visual Art Director · v(\S+)")):
            try:
                m = _re.search(rx, (root / name).read_text("utf-8"), _re.M)
                seen[name] = m.group(1) if m else None
            except OSError:
                seen[name] = None
        for name, got in seen.items():
            out["checked"][name] = {"want": sv, "got": got}
            if got != sv:
                out["mismatches"].append(f"版本漂移：schema x-skill-version={sv} ≠ {name} {got}")
        m = _re.search(r"const CONTRACT = '([^']+)'", (root / "web" / "deck.js").read_text("utf-8"))
        out["checked"]["web/deck.js CONTRACT"] = {"want": sc, "got": m.group(1) if m else None}
        if not m or m.group(1) != sc:
            out["mismatches"].append(f"契约漂移：schema x-contract-version={sc} ≠ web/deck.js CONTRACT={m.group(1) if m else None}")
    except Exception as e:  # noqa: BLE001
        out["mismatches"].append(f"版本权威比对失败：{e}")
    out["ok"] = not out["mismatches"]
    out["drift"] = [m for m in out["mismatches"] if m.startswith(("版本漂移", "契约漂移", "版本权威比对失败"))]   # 发行物自身的漂移（区别于本机依赖/浏览器与锁定值不同）
    return out


# ───────────── 发行门禁常量（集中在此；白名单每项必须带具体原因；已删除的文件或目录不得加入白名单）─────────────
PKG_IGNORE_DIRS = {"__pycache__", "node_modules", "dist", "build"}   # 本地产物目录：不参与文件树比对（.gitignore 同样忽略）
PKG_REF_ALLOW = {     # 反引号路径白名单：只允许明确「包外」的用户输入 / 输出 / 外部工作环境路径（以 / 结尾 = 前缀匹配）
    "deck.html": "包外：用户创作的输入稿件，不随 Skill 包分发",
    "inventory.json": "包外：读取既有 PPTX 时在用户本机生成的内容清单（输出文件）",
    ".git/": "包外：Git 元数据目录，仅在 export.py 的路径保护规则中点名，不属于发行内容",
    "fonts/": "包外：用户稿件目录下的字体子目录；字体是用户稿件资源，不是 Skill 包依赖",
}
PKG_PT_ALLOW = (      # 非 craft.md 文件中允许出现 pt 的片段（文件, 精确片段, 原因）；禁止整份文档豁免
    ("SKILL.md", "960×540 pt", "PDF 页面尺寸（MediaBox 单位 pt），不是排印参数"),
    ("README.md", "960×540 pt", "PDF 页面尺寸（MediaBox 单位 pt），不是排印参数"),
    ("references/ops.md", "960×540 pt", "PDF MediaBox 验收值（页面尺寸），不是排印参数"),
    ("schemas/deck.schema.json", "below_14pt", "导出报告 pages[].legibility 的字段名（below_14pt / table_below_14pt）是已发布的数据契约键名，与 pptx_engine 输出一致；改名会破坏契约，数值定义仍只在 craft.md 总表"),
)
PKG_REQUIRED = ("SKILL.md", "README.md", "LICENSE", "pyproject.toml", "schemas/deck.schema.json", "schemas/asset_types.json",
                "scripts/export.py", "scripts/browser.py", "scripts/pptx_engine.py",
                "web/deck.js", "web/deck.css", "web/chart.js", "web/extract.js", "web/scene.js", "web/template.html")
PKG_REF_EXT = (".md", ".json", ".py", ".js", ".css", ".html", ".toml", ".pptx", ".pdf", ".woff2", ".ttf", ".otf", ".txt", ".png", ".jpg", ".jpeg", ".svg")
PKG_REF_ROOTS = ("references", "schemas", "scripts", "web")
PKG_TREE_LINE = re.compile(r"^((?:│   |    )*)([├└])── (\S+)\s*$")


def package_status(root: Optional[Path] = None) -> Dict[str, Any]:
    """--doctor 的发行包自检（只读文件事实，不碰浏览器，不新增依赖）：
    ① Schema 版本与契约号一致；② web/*.js|css 头注释版本 = x-skill-version；③ README「发行文件结构」逐文件登记 = 真实发行文件（存在 .git 时同时核对 git ls-files）；
    ④ Python 源文件 = 3；⑤ SKILL / README / references / web/template.html / schemas 的反引号相对路径必须真实存在；⑥ 非 craft.md 文件不得出现 pt 字号数值；⑦ 必要运行时文件完整。
    返回 {ok, mismatches[], refs[], web_headers{}, tree{}, python_files[]}；任何不一致只是事实报告，由 export.py 决定退出码。"""
    import json
    import posixpath
    import subprocess
    root = root or Path(__file__).resolve().parent.parent
    out: Dict[str, Any] = {"mismatches": [], "refs": [], "web_headers": {}, "tree": {"listed_dirs": [], "missing": [], "unlisted": []}, "python_files": []}
    bad = out["mismatches"]

    def visible(p: Path) -> bool:
        return not (p.name.startswith(".") or p.name in PKG_IGNORE_DIRS or p.name.endswith(".egg-info"))

    def walk_files(d: Path):
        for p in sorted(d.iterdir()):
            if visible(p):
                yield from (walk_files(p) if p.is_dir() else [p])

    disk = {p.relative_to(root).as_posix() for p in walk_files(root)}

    # ① Schema 版本与契约号 / asset_types 契约号
    sv = None
    try:
        sch = json.loads((root / "schemas" / "deck.schema.json").read_text("utf-8"))
        sv, cv, cmin = sch["x-skill-version"], str(sch["x-contract-version"]), int(sch["x-contract-min"])
        if not _re.fullmatch(r"\d+\.\d+\.\d+", sv):
            bad.append(f"schemas/deck.schema.json x-skill-version 不是 x.y.z：{sv!r}")
        if not (cmin <= int(cv)):
            bad.append(f"schemas/deck.schema.json x-contract-min {cmin} 大于 x-contract-version {cv}")
        at = json.loads((root / "schemas" / "asset_types.json").read_text("utf-8")).get("contract_version")
        if at is not None and str(at) != cv:
            bad.append(f"schemas/asset_types.json contract_version {at!r} ≠ schemas/deck.schema.json x-contract-version {cv}")
    except Exception as e:  # noqa: BLE001
        bad.append(f"Schema 版本/契约号不可读：{e}")

    # ② web 头注释版本
    for f in sorted((root / "web").glob("*")):
        if f.suffix not in (".js", ".css"):
            continue
        m = _re.match(r"\s*/\*([^\n]*)", f.read_text("utf-8")[:600])
        v = _re.search(r"(?<![\w.])v?(\d+\.\d+\.\d+)(?![\w.])", m.group(1)) if m else None
        got = v.group(1) if v else None
        out["web_headers"][f"web/{f.name}"] = {"want": sv, "got": got}
        if sv and got != sv:
            bad.append(f"web/{f.name} 头注释版本 {got} ≠ x-skill-version {sv}")

    # ②b v43 契约漂移检查：Schema 是唯一权威，下面逐项核对「声明」与「实际行为」是否一致
    try:
        sch = json.loads((root / "schemas" / "deck.schema.json").read_text("utf-8"))
        cv_i, cmin_i = int(sch["x-contract-version"]), int(sch["x-contract-min"])
        # (a) schema_version 的 pattern 必须逐值接受 [x-contract-min, x-contract-version]，拒绝区间之外（v42 的 pattern 不接受 42）
        sp = sch["$defs"]["meta"]["properties"]["schema_version"]
        rx = _re.compile(sp["pattern"])
        for n in range(cmin_i, cv_i + 1):
            for form in (str(n), f"{n}.0", f"{n}.0.0"):
                if not rx.fullmatch(form):
                    bad.append(f"schema_version pattern 不接受兼容范围内的 {form!r}（范围 {cmin_i}–{cv_i}）：契约漂移")
        for n in (cmin_i - 1, cv_i + 1, 100):
            if rx.fullmatch(str(n)):
                bad.append(f"schema_version pattern 接受了范围之外的 {n}（范围 {cmin_i}–{cv_i}）")
        if f"{cmin_i}–{cv_i}" not in sp.get("description", ""):
            bad.append(f"schema_version 描述没有写明当前兼容区间 {cmin_i}–{cv_i}")
        # (b) 当前版本说明里不得出现与当前契约号不同的数字（旧版本说明只允许放在 x-history）
        stale_fields = {"deck.schema.json title": sch.get("title", ""), "deck.schema.json $comment": sch.get("$comment", ""),
                        "asset_types.json _note": json.loads((root / "schemas" / "asset_types.json").read_text("utf-8")).get("_note", "")}
        for fname, text in stale_fields.items():
            for mm in _re.finditer(r"(?:contract|契约|\bv)\s?(\d{2})(?!\d|\.)", text):
                if int(mm.group(1)) != cv_i:
                    bad.append(f"{fname} 含过时契约号 {mm.group(1)}（当前 {cv_i}）；历史写进 x-history")
        # (c) web/*.js 里的 version 字面量 = x-skill-version
        for f in sorted((root / "web").glob("*.js")):
            for mm in _re.finditer(r"version\s*:\s*'(\d+\.\d+\.\d+)'", f.read_text("utf-8")):
                if sv and mm.group(1) != sv:
                    bad.append(f"web/{f.name} 的 version 字面量 {mm.group(1)} ≠ x-skill-version {sv}")
        # (d) README 必须有当前版本的发行记录
        if sv and f"**v{sv}（契约 {cv_i}）**" not in (root / "README.md").read_text("utf-8"):
            bad.append(f"README 发行记录缺少当前版本 **v{sv}（契约 {cv_i}）**")
        # (e) 预算契约：Schema budget 字段 = scene.js 实际读取的字段
        sj = (root / "web" / "scene.js").read_text("utf-8")
        for k in sch["$defs"]["scene"]["properties"]["budget"]["properties"]:
            if not _re.search(r"\b" + k + r"\b", sj):
                bad.append(f"Schema budget.{k} 没有被 web/scene.js 读取：契约漂移（字段只有声明，没有实现）")
        for k in set(_re.findall(r"\bbudget\.(\w+)", sj)):
            if k not in sch["$defs"]["scene"]["properties"]["budget"]["properties"]:
                bad.append(f"web/scene.js 读取了 Schema 未声明的 budget.{k}")
        # (f) 冻结诊断码：Schema 枚举 = DeckPage.DIAG（Python 映射）
        enum = set(sch["$defs"]["freeze_diagnosis"]["enum"])
        diag = set(DeckPage.DIAG)
        for k in sorted(diag - enum):
            bad.append(f"诊断码 {k} 在 DeckPage.DIAG 中有映射，但不在 Schema freeze_diagnosis 枚举里")
        for k in sorted(enum - diag):
            bad.append(f"诊断码 {k} 在 Schema 枚举里，但 DeckPage.DIAG 没有映射")
        # (h) v44：extract 记录声明的页面字段必须被 web/extract.js 读取；composition_relation / 页面节奏枚举必须被 Python 校验使用（字段不得只声明不实现）
        ej = (root / "web" / "extract.js").read_text("utf-8")
        for k in ("role", "claim", "density", "weight", "motion", "fusion", "rhythm", "relations"):
            if k not in sch["$defs"]["extract"]["properties"]:
                bad.append(f"Schema extract 缺少页面字段 {k}")
            if f"S.dataset.{k}" not in ej:
                bad.append(f"web/extract.js 没有读取 data-{k}：字段只有声明，没有实现")
        if tuple(sch["$defs"]["composition_relation"]["enum"]) != RELATIONS or "data-rhythm" not in PAGE_ENUMS:
            bad.append("composition_relation / rhythm 枚举与 Python 校验使用的值不一致")
        # (g) 排印：chart.js 表格字号不得低于 craft.md 总表的信息性文字下限；行距数值只在 craft.md 总表出现一次
        craft = (root / "references" / "craft.md").read_text("utf-8")
        lo = _re.search(r"\|\s*信息性文字下限\s*\|\s*(\d+(?:\.\d+)?)\s*pt", craft)
        ft = _re.search(r"table\s*:\s*(\d+(?:\.\d+)?)", (root / "web" / "chart.js").read_text("utf-8"))
        if not (lo and ft):
            bad.append("无法读取 craft.md 信息性文字下限或 chart.js FS.table")
        elif float(ft.group(1)) * 0.75 + 1e-9 < float(lo.group(1)):
            bad.append(f"web/chart.js FS.table={ft.group(1)} px = {float(ft.group(1)) * 0.75:g} pt，低于 craft.md 信息性文字下限 {lo.group(1)} pt")
        lh = _re.compile(r"行距[^\n]{0,16}?(?:\d\.\d+\s*[–-]\s*\d\.\d+|[≥≤]\s*\d\.\d+)")
        for f in sorted(root.rglob("*.md")):
            if not visible(f.parent) and f.parent != root:
                continue
            for n, line in enumerate(f.read_text("utf-8").splitlines(), 1):
                if lh.search(line) and not (f.name == "craft.md" and line.startswith("|")):
                    bad.append(f"{f.relative_to(root).as_posix()}:{n} 重复写了行距数值：排印参数只能在 references/craft.md 总表出现一次")
    except Exception as e:  # noqa: BLE001
        bad.append(f"契约漂移检查失败：{e}")

    # ③ README 文件树 ↔ 真实发行文件（逐文件；禁止压缩写法、缩略名与省略号）
    listed_files: set = set()
    try:
        readme = (root / "README.md").read_text("utf-8")
        blk = _re.search(r"##\s*发行文件结构[^\n]*\n(?:.*?\n)*?```[^\n]*\n(.*?)```", readme, _re.S)
        if not blk:
            raise ValueError("README 缺少「发行文件结构」代码块")
        stack: List[str] = []
        listed_dirs: set = set()
        for line in blk.group(1).splitlines():
            if not line.strip() or line.rstrip().endswith("/") and "──" not in line:
                continue                                     # 根目录行
            m = PKG_TREE_LINE.match(line)
            if not m:
                bad.append(f"README 文件树行格式不合规（须逐文件一行、完整文件名，禁止压缩写法/省略号）：{line.strip()!r}"); continue
            depth, name = len(m.group(1)) // 4, m.group(3)
            if any(ch in name for ch in "·…") or name.endswith("..") or "（" in name:
                bad.append(f"README 文件树出现压缩/缩略写法：{name!r}"); continue
            del stack[depth:]
            stack.append(name.rstrip("/"))
            path = "/".join(stack)
            if name.endswith("/"):
                listed_dirs.add(path)
                if not (root / path).is_dir():
                    out["tree"]["missing"].append(path + "/"); bad.append(f"README 文件树列出的目录不存在：{path}/")
            else:
                if "." not in name and name != "LICENSE":
                    bad.append(f"README 文件树文件名缺少扩展名：{path}")
                if path in listed_files:
                    bad.append(f"README 文件树重复登记：{path}")
                listed_files.add(path)
        out["tree"]["listed_dirs"] = sorted(listed_dirs)
        for f in sorted(listed_files - disk):
            out["tree"]["missing"].append(f); bad.append(f"README 文件树列出但磁盘不存在：{f}")
        for f in sorted(disk - listed_files):
            out["tree"]["unlisted"].append(f); bad.append(f"磁盘有发行文件但 README 文件树未登记：{f}")
        if (root / ".git").exists():                          # 与 Git 实际跟踪的发行文件核对（没有 git 或不是仓库时跳过）
            try:
                r = subprocess.run(["git", "-C", str(root), "ls-files"], capture_output=True, text=True, timeout=15)
                if r.returncode == 0 and r.stdout.strip():
                    tracked = {t for t in r.stdout.splitlines() if t and not any(seg in PKG_IGNORE_DIRS for seg in t.split("/"))}
                    for f in sorted(tracked - listed_files):
                        bad.append(f"Git 跟踪文件未在 README 文件树登记：{f}")
                    for f in sorted(listed_files - tracked):
                        bad.append(f"README 文件树登记的文件未被 Git 跟踪：{f}")
            except Exception:  # noqa: BLE001
                pass
    except Exception as e:  # noqa: BLE001
        bad.append(f"README 文件树检查失败：{e}")

    # ④ Python 源文件总数
    out["python_files"] = sorted(f for f in disk if f.endswith(".py"))
    if len(out["python_files"]) != 3:
        bad.append(f"Python 源文件应为 3 个，实际 {len(out['python_files'])}：{out['python_files']}")

    # ⑦ 必要运行时文件完整性
    for f in PKG_REQUIRED:
        if f not in disk:
            bad.append(f"必要发行文件缺失：{f}")

    # ⑤ 反引号相对路径反向检查 + ⑥ 排印数值单一来源
    names = {}
    for f in disk:
        names.setdefault(posixpath.basename(f), []).append(f)
    scan = [f for f in sorted(disk) if f in ("SKILL.md", "README.md", "web/template.html") or (f.startswith("references/") and f.endswith(".md")) or (f.startswith("schemas/") and f.endswith(".json"))]

    def add_ref(src: str, ref: str, why: str) -> None:
        out["refs"].append({"source": src, "ref": ref, "reason": why})
        bad.append(f"{src}：反引号路径 `{ref}` {why}")

    for src in scan:
        text = (root / src).read_text("utf-8")
        for m in _re.finditer(r"`([^`\n]+)`", _re.sub(r"```.*?```", "", text, flags=_re.S)):
            tok = m.group(1).strip().split("#", 1)[0]          # Schema fragment 先剥离再解析
            if not tok or "://" in tok or tok.startswith(("-", "/")) or (tok.startswith(".") and not tok.endswith("/")):
                continue
            if not _re.fullmatch(r"[\w.\-/\u4e00-\u9fff]+", tok):
                continue                                         # CLI 参数、CSS、Schema 字段、公式、通配符等非路径标识符
            is_dir = tok.endswith("/")
            if not (tok.lower().endswith(PKG_REF_EXT) or is_dir or tok.split("/")[0] in PKG_REF_ROOTS):
                continue
            if tok in PKG_REF_ALLOW or any(k.endswith("/") and (tok == k or tok.startswith(k)) for k in PKG_REF_ALLOW):
                continue
            rel = posixpath.normpath(tok.rstrip("/"))
            if rel.startswith(".."):
                add_ref(src, tok, "指向发行包之外（归一化后越界）"); continue
            cands = [rel, posixpath.normpath(posixpath.join(posixpath.dirname(src), rel))]
            if "/" not in rel:
                cands += names.get(rel, [])
            if is_dir or tok.split("/")[0] in PKG_REF_ROOTS and "." not in posixpath.basename(rel):
                ok = any((root / c).is_dir() for c in cands)
            else:
                ok = any(c in disk for c in cands)
            if not ok:
                add_ref(src, tok, "不存在（拼写错误、旧路径或已删除的文件/目录）")
    for src in scan:
        if src == "references/craft.md":
            continue
        text = (root / src).read_text("utf-8")
        for f, frag, _why in PKG_PT_ALLOW:
            if f == src:
                text = text.replace(frag, "")
        for ln, line in enumerate(text.splitlines(), 1):
            mm = _re.search(r"\d+\s*pt", line)
            if mm:
                bad.append(f"{src}：排印数值只允许出现在 references/craft.md 总表，发现 `{mm.group(0)}`（约第 {ln} 行；应改为引用总表参数名）")
    out["ok"] = not bad
    return out


TERMINAL_MEAN_MAX = 2.0      # 播放终态 / Reduced Motion 终态 vs Export Mode 截图：平均绝对差上限（0–255）
TERMINAL_FRAC_MAX = 0.002    # 且差异超过 24 级的像素占比上限（小面积的 Canvas 物体位置错误只靠平均差看不见）
HIDE_CHROME = ".dk-progress,.dk-bar,.dk-toast,.dk-dl,.dk-panel,.dk-help,.dk-overview{visibility:hidden!important}"
SLIDE_PROBE_JS = """() => [...document.querySelectorAll('.slide')].map((s) => {
  let dur = 0, loop = false, needs = !!s.querySelector('canvas,video,iframe,[data-scene]');
  s.querySelectorAll('[data-scene]').forEach((e) => { try { const m = JSON.parse(e.getAttribute('data-scene')).motion || {}; dur = Math.max(dur, +m.duration_s || 0); loop = loop || !!m.loop; } catch (_) {} });
  const dm = s.querySelectorAll('[data-m],[data-step]').length;
  return { needs, dur, loop, dm, motion: s.dataset.motion || null };
})"""


def _diff(a: bytes, b: bytes) -> Dict[str, float]:
    import io
    from PIL import Image, ImageChops, ImageStat
    A, B = Image.open(io.BytesIO(a)).convert("RGB"), Image.open(io.BytesIO(b)).convert("RGB")
    if A.size != B.size:
        B = B.resize(A.size)
    d = ImageChops.difference(A, B)
    mean = sum(ImageStat.Stat(d).mean) / 3
    g = d.convert("L").point(lambda v: 255 if v > 24 else 0)
    frac = g.histogram()[255] / float(A.size[0] * A.size[1])
    return {"mean": round(mean, 4), "frac": round(frac, 6)}


def check_terminal_consistency(s: Session, html: Path, roots: List[Path], export_pngs: List[bytes]) -> List[Finding]:
    """v39：动态播放终态 ≡ Reduced Motion 终态 ≡ Export Mode 截图（真实浏览器、Presentation Mode、1280×720 舞台缩放 1:1）。
    只比较有动态内容的页（data-m / data-step / canvas / video / scene）。无法确定播放终点（loop 或无时长的场景）→ UNVERIFIED，不推断通过。"""
    out: List[Finding] = []
    dpn = dpr = None
    try:
        dpr = s.open(html, roots, "presentation", (CANVAS_W, CANVAS_H), rm=True)
        dpn = s.open(html, roots, "presentation", (CANVAS_W, CANVAS_H), rm=False)
        probe = dpn.page.evaluate(SLIDE_PROBE_JS)
        for dp in (dpr, dpn):
            dp.page.add_style_tag(content=HIDE_CHROME)
        for i, p in enumerate(probe):
            if not (p["needs"] or p["dm"]) or p["motion"] == "stillness" and not p["needs"]:
                continue
            sc, rec = f"slide {i + 1}", {"rm": None, "playback": None}
            # ① Reduced Motion：同一冻结路径，终态。等待的是事实（Deck.whenIdle：冻结 Promise / 转场 / 动画 / 字体 / 图片全部到终态），不是固定毫秒
            dpr.page.evaluate("(i) => Deck.go(i, { instant: true, final: true, force: true })", i)
            idle_r = dpr.page.evaluate("(i) => Deck.whenIdle(i, { timeout: 15000 })", i)
            rec["idle_rm"] = idle_r
            if idle_r["state"] == "TIMEOUT":
                out.append(Finding("W-TERMINAL-PLAYBACK", "UNVERIFIED", f"Reduced Motion 终态在 15 s 内没有静止：{idle_r['remaining']}", sc, rec))
                continue
            rec["rm"] = _diff(export_pngs[i], dpr.screenshot(i))
            # ② 自然播放：真实触发进入动效 + 真实翻到最后一个构建步骤，逐步等待“静止”事实
            if p["needs"] and (p["loop"] or p["dur"] <= 0 and not p["dm"]):
                out.append(Finding("W-TERMINAL-PLAYBACK", "UNVERIFIED", "场景无限循环或未声明 motion.duration_s：播放终点不确定，无法证明“播放终态 = 定格终态”", sc, rec))
                continue
            dpn.page.evaluate("(i) => Deck.go(i, { instant: true, force: true })", i)
            idle_n = None
            for _ in range(dpn.page.evaluate("(i) => Deck.maxStep[i] || 0", i)):
                idle_n = dpn.page.evaluate("(i) => Deck.whenIdle(i, { timeout: 15000 })", i)
                dpn.page.evaluate("Deck.next()")
            idle_n = dpn.page.evaluate("(i) => Deck.whenIdle(i, { timeout: 20000 })", i)
            rec["idle_playback"] = idle_n
            if idle_n["state"] != "IDLE":
                out.append(Finding("W-TERMINAL-PLAYBACK", "UNVERIFIED", f"自然播放没有到达可证明的静止终点：state={idle_n['state']} remaining={idle_n['remaining']}（INDETERMINATE = 无限循环；TIMEOUT = 超时）", sc, rec))
                continue
            rec["playback"] = _diff(export_pngs[i], dpn.screenshot(i))
            bad = {k: v for k, v in rec.items() if k in ("rm", "playback") and v and (v["mean"] > TERMINAL_MEAN_MAX or v["frac"] > TERMINAL_FRAC_MAX)}
            if bad:
                out.append(Finding("W-TERMINAL-DIFF", "UNVERIFIED", f"终态不一致：{ {k: v for k, v in bad.items()} }（与 Export 截图比较；mean ≤ {TERMINAL_MEAN_MAX}、差异像素 ≤ {TERMINAL_FRAC_MAX:.1%}）。生成式随机内容请固定种子", sc, rec))
            else:
                out.append(Finding("TERMINAL-CONSISTENT", "PASS", f"播放终态 = Reduced Motion 终态 = Export 截图（{rec}）", sc, rec))
    except InputError:
        raise
    except Exception as e:      # noqa: BLE001 —— 比较本身失败 = 无法证明，不是通过
        out.append(Finding("W-TERMINAL-PLAYBACK", "UNVERIFIED", f"终态一致性检查未能完成：{type(e).__name__}: {str(e)[:160]}", "html"))
    finally:
        for dp in (dpn, dpr):
            if dp is not None:
                dp.close()
    return out
