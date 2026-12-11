/* PPT Visual Art Director · Web Presentation runtime 44.1.0
   Contract: <section class="slide" data-role data-transition data-notes> … elements with data-m (motion) / data-step (build).
   Content is visible by default (no JS → slides stack as a readable page); motion is layered on by WAAPI, so a JS failure never hides content.
   State separation: EXPORT (?export) is URL-only and static; IMMERSIVE follows the real fullscreenchange. They never read each other. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const Q = new URLSearchParams(location.search);
/* 画幅契约（全项目唯一）：16:9，画布 1280×720。没有自定义页面、没有 4:3 兼容、没有自动适配。
   deck-meta.page 可省略；若写了且不是 1280×720，运行时拒绝加载（显示明确的拒绝页），不拉伸、不裁切、不加留白。
   窗口尺寸只改变舞台的等比缩放（--dk-s），不改变画布内部布局与导出画幅。 */
const PAGE = Object.freeze({ width_px: 1280, height_px: 720 });
const REJECT = (() => {
  let p; try { p = JSON.parse(document.getElementById('deck-meta')?.textContent || '{}').page; } catch (_) { return null; }
  if (p === undefined) return null;
  return p && p.width_px === PAGE.width_px && p.height_px === PAGE.height_px ? null : `deck-meta.page = ${JSON.stringify(p)}；本运行时只接受 16:9（1280×720）。请按 16:9 重新设计，不做拉伸、裁切或留白式兼容。`;
})();
{
  const rs = document.documentElement.style;
  rs.setProperty('--dk-w', PAGE.width_px + 'px'); rs.setProperty('--dk-h', PAGE.height_px + 'px'); rs.setProperty('--dk-ar', '16 / 9');
}
/* 三种模式：presentation（默认，完整动态演示）｜design（?design，整稿纵向铺开、网格参考线、动态随滚动触发）｜export（?export，确定性静态终态）。 */
const EXPORT = Q.has('export'), DESIGN = !EXPORT && Q.has('design');
const MODE = EXPORT ? 'export' : DESIGN ? 'design' : 'presentation';
const mqRM = matchMedia('(prefers-reduced-motion: reduce)'), STILL = Q.has('still') || EXPORT;
let RM = mqRM.matches || STILL;
mqRM.addEventListener?.('change', () => {
  RM = mqRM.matches || STILL;
  if (RM && slides[cur]) { trans.forEach(a => { try { a.finish(); } catch (_) {} }); settle(slides[cur]); }
  if (slides[cur]) lifeEnter(slides[cur], false);                      // v36：已注册的 Canvas/WebGL/GSAP 控制器真正进入静态终态（RM→freeze）或恢复播放（!RM→replay）
  if (slides[cur] && bar) ui();
  document.dispatchEvent(new CustomEvent('deck:motion', { detail: { reduced: RM, paused: mPaused, index: cur } }));
});
const CONTRACT = '44';   // 数据契约号：必须等于 schemas/deck.schema.json 的 x-contract-version（export.py --doctor 与 DeckPage 打开时核对）
const E = { out: 'cubic-bezier(.16,1,.3,1)', io: 'cubic-bezier(.76,0,.24,1)', soft: 'cubic-bezier(.33,1,.68,1)', lin: 'linear' };
const CLIP = { l: 'inset(0 100% 0 0)', r: 'inset(0 0 0 100%)', u: 'inset(100% 0 0 0)', d: 'inset(0 0 100% 0)' };
const PRESET = {
  fade:  () => [{ opacity: 0 }, { opacity: 1 }],
  rise:  () => [{ opacity: 0, transform: 'translateY(36px)' }, { opacity: 1, transform: 'none' }],
  sink:  () => [{ opacity: 0, transform: 'translateY(-36px)' }, { opacity: 1, transform: 'none' }],
  slide: (el) => [{ opacity: 0, transform: `translateX(${el.dataset.dir === 'r' ? 56 : -56}px)` }, { opacity: 1, transform: 'none' }],
  scale: () => [{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }],
  wipe:  (el) => [{ clipPath: CLIP[el.dataset.dir || 'l'] }, { clipPath: 'inset(0 0 0 0)' }],
  mask:  () => [{ clipPath: 'inset(0 0 100% 0)', transform: 'translateY(40%)' }, { clipPath: 'inset(0 0 -10% 0)', transform: 'none' }],
  grow:  () => [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }],
  growx: () => [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
};
let busyUntil = 0, slides = [], cur = -1, step = 0, maxStep = [], trans = [], digits = '', digitTimer = 0, errors = 0, startedAt = 0;
let stage, fit, bar, progress, overview, panel, help, dlp, black, live, dots, gotoIn, gotoTotal, vp0;

const num = (v, d) => (v === undefined || v === '' || isNaN(+v) ? d : +v);

/* 动效生命周期（Single Primary Writer）：一个元素的动态通道只由本函数创建的 WAAPI 动画写入；
   data-mstate = pending → revealing → settled；settle()/中断/减少动态一律落到 settled（最终稳定终态）。
   每次新动画给元素换一个令牌，旧动画的完成回调发现令牌已变就不得改写状态。stillness 页不创建任何动画。 */
function animEl(el, slideEl, auto) {
  if (slideEl && slideEl.dataset.motion === 'stillness') { if (el.dataset.m) el.dataset.mstate = 'settled'; return null; }
  const tok = (el._mtok = (el._mtok || 0) + 1), a = animRaw(el, slideEl, auto);
  if (!a) { if (el.dataset.m) el.dataset.mstate = 'settled'; return a; }
  el.dataset.mstate = 'revealing';
  a.finished.then(() => { if (el._mtok === tok && el.dataset.mstate === 'revealing') el.dataset.mstate = 'settled'; }, () => {});
  return a;
}
function animRaw(el, slideEl, auto) {
  const m = el.dataset.m;
  if (!m || RM) return null;
  const delay = num(el.dataset.at, auto) * 1000, dur = num(el.dataset.dur, m === 'count' ? 1.1 : .72) * 1000;
  const easing = E[el.dataset.ease] || (m === 'count' || m === 'draw' ? E.soft : E.out);
  const opt = { duration: dur, delay, easing, fill: 'both' };
  try {
    if (m === 'count') return count1(el, opt);
    if (m === 'draw') {
      const L = el.getTotalLength ? el.getTotalLength() : 0;
      el.style.strokeDasharray = L;
      return el.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }], opt);
    }
    if (m === 'drift') {
      const [tx, ty, sc] = (el.dataset.drift || '-24,0,1.05').split(',').map(Number);
      return el.animate([{ transform: 'none' }, { transform: `translate(${tx}px,${ty}px) scale(${sc || 1})` }],
        { duration: num(el.dataset.dur, 16) * 1000, delay, easing: E.lin, fill: 'forwards' });
    }
    if (m === 'grow' || m === 'growx') el.style.transformOrigin = el.dataset.origin || (m === 'grow' ? 'bottom' : 'left');
    return el.animate(PRESET[m](el), opt);
  } catch (e) { fail(e); return null; }
}
function count1(el, opt) {
  const final = el.dataset.final || (el.dataset.final = el.textContent);
  const rx = /-?\d[\d,]*\.?\d*/, mm = final.match(rx);
  if (!mm) return null;
  const to = parseFloat(mm[0].replace(/,/g, '')), dec = (mm[0].split('.')[1] || '').length;
  const a = el.animate([{ opacity: 1 }, { opacity: 1 }], opt);  // timing carrier
  // 数字由载体动画的 currentTime 驱动：暂停 / 恢复 / 重播与其余动效是同一个控制接口；cancel（settle）→ 终值
  const tick = () => {
    if (a.playState === 'idle') { el.textContent = final; return; }
    const p = Math.min(1, Math.max(0, ((a.currentTime || 0) - opt.delay) / opt.duration)), k = 1 - Math.pow(1 - p, 3);
    el.textContent = p >= 1 ? final : final.replace(rx, (to * k).toFixed(dec));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  a.onfinish = () => { el.textContent = final; };
  return a;
}
function settle(s) {
  $$('[data-m]', s).forEach(e => { e._mtok = (e._mtok || 0) + 1; e.dataset.mstate = 'settled'; });
  $$('[data-step]', s).forEach(e => e.classList.remove('dk-pending'));
  s.getAnimations({ subtree: true }).forEach(a => { try { a.cancel(); } catch (_) {} });
  $$('[data-m=count]', s).forEach(e => { if (e.dataset.final) e.textContent = e.dataset.final; });
}
function enterMotion(s) {
  const els = $$('[data-m]:not([data-step])', s);
  const stag = {};
  els.forEach((el, i) => {
    const grp = el.closest('[data-stagger]');
    let auto = .25 + i * .09;
    if (grp) { const g = grp.dataset.stagger; stag[g] = (stag[g] ?? -1) + 1; auto = num(grp.dataset.start, .3) + stag[g] * num(grp.dataset.stagger, .08); }
    animEl(el, s, num(el.dataset.at, auto));
  });
}
function reveal(s, n, anim = true) {
  $$(`[data-step="${n}"]`, s).forEach((el, i) => {
    el.classList.remove('dk-pending');
    if (anim) { if (!el.dataset.m) el.dataset.m = 'rise'; animEl(el, s, num(el.dataset.at, i * .08)); }
  });
}
function hideStep(s, n) {
  $$(`[data-step="${n}"]`, s).forEach(el => { el.getAnimations().forEach(a => a.cancel()); el.classList.add('dk-pending'); el._mtok = (el._mtok || 0) + 1; if (el.dataset.m || el.dataset.step) el.dataset.mstate = 'pending'; });
}
function prepSteps(s, upTo) {
  $$('[data-step]', s).forEach(el => el.classList.toggle('dk-pending', +el.dataset.step > upTo));
}

/* ---------- 动效控制（唯一接口）----------
   只有“真实可控”才出现按钮：① 本页有运行时 data-m 动画（WAAPI，可暂停/恢复/重播）；② 作者通过 Deck.registerMotion 注册了 {pause, play, replay} 三个函数
   （GSAP: tl.pause()/tl.play()/tl.restart()；Canvas/Three.js: 自己的循环开关）。两者都没有、或处于 reduced-motion / stillness → 不显示。 */
const MC = new Map(); let mPaused = false;   // v40：slide → Map(sceneId|'*' → 控制器)
function MCall(s, k) { const out = [], m = MC.get(s); if (m) for (const [id, c] of m) { try { out.push(c[k](s, { sceneId: id === '*' ? null : id })); } catch (e) { fail(e); } } return out; }
const own = (s) => s.getAnimations({ subtree: true }).filter(a => a.effect && a.effect.target !== s);   // 转场动画挂在 slide 自身，不属于页内动效
const NATIVE = {
  pause: (s) => own(s).forEach(a => { try { a.pause(); } catch (_) {} }),
  play: (s) => own(s).forEach(a => { try { a.play(); } catch (_) {} }),
  replay: (s) => { settle(s); prepSteps(s, step); enterMotion(s); },
};
function ctlOf(s) {
  if (!s || RM) return null;
  const reg = MC.has(s), nat = s.dataset.motion !== 'stillness' && !!$('[data-m]', s);
  if (!reg && !nat) return null;
  const call = (k) => { if (nat) NATIVE[k](s); if (reg) MCall(s, k); };
  return { pause: () => call('pause'), play: () => call('play'), replay: () => call('replay') };
}
/* v36 场景生命周期：registerMotion 注册后由运行时统一接管——离开页 → pause（停止 rAF/时间轴）｜进入页 → reduced-motion 或最终态走 freeze（缺省退回 pause），否则 replay｜标签页隐藏 → pause，恢复 → play（用户手动暂停与 reduced-motion 除外）。作者不要再自行监听 deck:slide 启停同一场景。 */
function lifeLeave(s) { if (s) { cancelFreeze(s, 'left-slide'); const fr = FZ.get(s); if (fr) fr.left = true; MCall(s, 'pause'); } }
/* ---------- v41 统一冻结 / 收敛契约（deck.js 是唯一实现；schemas/deck.schema.json#/$defs/freeze_record 是唯一数据契约）----------
   v40 → v41 修复的根因：
   ① 重复冻结：go() 内的 lifeEnter、导出器的 show(i)、settleSlide() 内部再 show(i)，同一页同一场景被 registerMotion.freeze 调用 2–3 次，且第一次发生在字体/图片就绪之前。
      v41：Deck.settle(i) 是唯一入口（settleSlide 为别名）：导航（defer，不冻结）→ 等字体/图片 → 恰好一次 freezeScene → 等待终态 → 探测。同一页未离开时再次 settle 复用既有记录（stats.reused++）。
   ② 固定延迟：140ms / 700ms 之类的“假定完成”改为可 await 的事实：freeze Promise、帧级采样窗口（按帧数而非毫秒）、Deck.whenIdle(i)（转场/WAAPI/replay Promise/声明时长/字体/图片全部到终态）。
   ③ Canvas 稳定性 null 仍 PASS：v41 把“动画已收到完成确认(ack)”“终态已稳定(settled)”“渲染结果可被验证(render)”拆成三个独立状态，任何一个不是 CONFIRMED/STABLE/VERIFIABLE（或 NOT_APPLICABLE）都不是 PASS。
   ④ 旧任务覆盖新任务：每次冻结领取全局单调的 gen 与 AbortController（ctx.signal）；离页 / 被更新的冻结取代 / 超时 → abort，迟到的回报被丢弃（记为 cancelled，不翻案）。
   规则（沿用 v40）：每个 [data-scene] 有唯一 id；freeze.t 优先级 data-scene.freeze.t ＞ data-freeze-t；registerMotion(sceneElement|slide, ctl[, {scene:id}])；回报才算证明（freeze / DKExport.settle 必须返回所绘的 t）。
   诊断码见 schemas/deck.schema.json#/$defs/freeze_diagnosis。 */
const FZ = new WeakMap(), FST = new WeakMap(), SETTLING = new WeakMap(), PLAY = new WeakMap();
let GEN = 0;
const EPS = 1e-6, numOrNull = (v) => v != null && v !== '' && isFinite(+v) ? +v : null;
const ackOf = (v) => typeof v === 'number' ? v : v && typeof v === 'object' && typeof v.t === 'number' ? v.t : null;
const isoNow = () => new Date(performance.timeOrigin + performance.now()).toISOString();
const frames = (n = 1) => new Promise((res) => { const k = () => (--n <= 0 ? res() : requestAnimationFrame(k)); requestAnimationFrame(k); });
const stat = (s) => { let o = FST.get(s); if (!o) FST.set(s, o = { freezes: 0, reused: 0, cancelled: 0, settles: 0, settle_reused: 0 }); return o; };
function withTimeout(p, ms) { let to; return Promise.race([Promise.resolve(p), new Promise((_, rej) => { to = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(to)); }
/* Canvas 上下文登记：只用于判断 WebGL 的 drawing buffer 是否可读（preserveDrawingBuffer）。deck.js 须早于作者脚本加载；之前创建的上下文类型未知，按采样结果判定。 */
const CTXT = new WeakMap();
if (!HTMLCanvasElement.prototype.__dkPatched) {
  const g0 = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) { const c = g0.call(this, type, ...a); if (c && !CTXT.has(this)) CTXT.set(this, { type: String(type), pdb: !!(a[0] && a[0].preserveDrawingBuffer === true) }); return c; };
  HTMLCanvasElement.prototype.__dkPatched = true;
}
function cancelFreeze(s, why) {
  const fr = FZ.get(s); if (!fr || fr.done || fr.dead) return;
  fr.dead = why; stat(s).cancelled++;
  fr.scenes.forEach((r) => { if (!r.finished) { r.cancelled = why; try { r.ac.abort(); } catch (_) {} } });
}
function sceneList(s) {
  const idx = slides.indexOf(s), seen = new Map(), out = [];
  $$('[data-scene]', s).forEach((el, k) => {
    let sc = null, bad = null; try { sc = JSON.parse(el.getAttribute('data-scene')); } catch (e) { bad = e.message; }
    const id = String((sc && sc.id) || el.dataset.sceneId || el.id || `scene-${idx + 1}-${k + 1}`);
    out.push({ id, el, scene: sc, bad, fj: typeof sc?.freeze?.t === 'number' ? sc.freeze.t : null, fa: numOrNull(el.dataset.freezeT), implicit: false });
    seen.set(id, (seen.get(id) || 0) + 1);
  });
  out.forEach((o) => { o.dup = seen.get(o.id) > 1; });
  return out;
}
const slideFallbackT = (s) => numOrNull(s.dataset.freezeT ?? $('[data-freeze-t]:not([data-scene])', s)?.dataset.freezeT);
function ctlFor(s, o, n) {
  const m = MC.get(s); if (!m) return { c: null };
  if (m.has(o.id)) return { c: m.get(o.id) };
  if (m.has('*')) return n <= 1 ? { c: m.get('*') } : { c: null, ambiguous: true };
  return { c: null };
}
function freezeOne(s, o, n, reason, idx, fr) {
  const { c, ambiguous } = ctlFor(s, o, n);
  const ac = new AbortController();
  const rec = { id: o.id, implicit: o.implicit, want: null, source: null, t: null, acked: false, verified: false, conflict: false, code: null, why: null, via: 'none', hook: null, promise: 'none', settled: 'UNVERIFIED', render: 'UNVERIFIED', probe_reason: null, status: 'UNVERIFIED',
    reason, pending: null, finished: false, cancelled: null, timed_out: false, ac, task_id: `freeze:s${idx + 1}:${o.id}:g${fr.gen}`, gen: fr.gen, started_at: isoNow(), ended_at: null, duration_ms: null, timeout_ms: null, evidence: [],
    controller: c ? 'registered' : ambiguous ? 'ambiguous' : 'none', mode: 'live', fallback: null, fallback_why: null, poster: null, poster_ack: null, budget: null, _el: o.el, _t0: performance.now() };
  const bad = (code, why, conflict = false) => { rec.code = code; rec.why = why; rec.conflict = conflict; rec.acked = false; rec.verified = false; };
  const done = () => { rec.finished = true; };
  if (o.bad) { bad('scene-json-invalid', 'data-scene 不是合法 JSON：' + o.bad, true); done(); return rec; }
  if (o.dup) { bad('duplicate-scene-id', `场景 id ${o.id} 在本页重复：冻结状态无法按 id 独立管理`, true); done(); return rec; }
  if (o.fj != null && o.fa != null && Math.abs(o.fj - o.fa) > EPS) { bad('freeze-t-declaration-conflict', `freeze.t=${o.fj} 与 data-freeze-t=${o.fa} 同时声明且不一致`, true); rec.want = o.fj; rec.source = 'freeze.t'; done(); return rec; }
  if (o.fj != null) { rec.want = o.fj; rec.source = 'freeze.t'; }
  else if (o.fa != null) { rec.want = o.fa; rec.source = 'data-freeze-t(scene)'; }
  else if (n <= 1 && slideFallbackT(s) != null) { rec.want = slideFallbackT(s); rec.source = 'data-freeze-t(slide)'; }
  const ctx = { t: rec.want, reason, mode: MODE, reduced: RM, slide: s, scene: o.scene, sceneId: o.id, sceneEl: o.el, signal: ac.signal, gen: fr.gen, taskId: rec.task_id };
  const judge = (v, isHook) => {
    if (rec.promise === 'timeout' || rec.cancelled || fr.dead) return;      // 超时 / 取消 / 被取代之后的迟到回报不再翻案
    const a = ackOf(v); if (!isHook || a != null) rec.t = a;
    if (v && typeof v === 'object' && v.fallback) { rec.fallback = String(v.fallback); rec.fallback_why = v.why || null; rec.poster_ack = v.poster || null; }
    if (v && typeof v === 'object' && v.budget && typeof v.budget === 'object') rec.budget = v.budget;   // v43：场景资源预算回报（usage / over_budget / 逐步降级记录），原样进入导出报告   // 场景自报降级（如 poster）：ACK 只证明“已落到约定终态”，渲染证据另行取证
    if (isHook) rec.hook = 'settled';
    if (rec.want == null) { if (!rec.code) bad('freeze-t-undeclared', 'freeze.t 未声明：终态没有确定的时刻'); return; }
    if (a == null) { if (!isHook && !rec.code) bad('no-ack', 'freeze 没有回报所绘的 t：无法证明画面就是 freeze.t 帧'); return; }
    if (Math.abs(a - rec.want) > EPS) { bad(isHook ? 'hook-ack-mismatch' : 'ack-mismatch', `声明 freeze.t=${rec.want}，场景回报实际绘制 t=${a}`, true); return; }
    if (!rec.conflict) { if (isHook && (rec.via === 'none' || rec.via === 'pause')) rec.via = 'DKExport.settle'; rec.acked = true; rec.code = null; rec.why = null; rec.evidence.push('ack:' + rec.via); }
  };
  const list = [];
  if (c && typeof c.freeze === 'function') { rec.via = 'registerMotion.freeze'; list.push({ call: () => c.freeze(s, ctx), ok: (v) => judge(v, false), err: (e) => { if (rec.cancelled || fr.dead) return; rec.promise = 'rejected'; bad('freeze-threw', 'freeze 抛出异常：' + (e && e.message), true); fail(e); } }); }
  else if (c) { try { c.pause(s, ctx); } catch (e) { fail(e); } rec.via = 'pause'; bad('pause-is-not-freeze', '控制器只有 pause：暂停当前帧不是指定终态'); }
  else if (ambiguous) bad('ambiguous-controller', '多场景页只有页级控制器：无法指明它冻结的是哪个场景，不能证明任何一个');
  else bad('no-controller', '该场景没有 registerMotion 控制器：运行时无从冻结');
  const H = window.DKExport && window.DKExport.settle;
  if (typeof H === 'function') list.push({ call: () => H.call(window.DKExport, idx, s, { ...ctx, freeze: { id: rec.id, want: rec.want, t: rec.t } }), ok: (v) => judge(v, true), err: (e) => { if (rec.cancelled || fr.dead) return; rec.hook = 'error: ' + (e && e.message); bad('hook-error', 'DKExport.settle 失败：' + (e && e.message), true); } });
  const run = (k = 0) => {
    for (; k < list.length; k++) {
      const it = list[k]; let v; try { v = it.call(); } catch (e) { it.err(e); continue; }
      if (v && typeof v.then === 'function') { rec.promise = 'pending'; return v.then((r) => { if (rec.promise === 'pending') rec.promise = 'resolved'; it.ok(r); }, it.err).then(() => run(k + 1)); }
      if (rec.promise === 'none') rec.promise = 'sync'; it.ok(v);
    }
  };
  const p = run(); if (p && typeof p.then === 'function') rec.pending = p; else done();
  if (rec.pending) rec.pending.then(done, done);
  return rec;
}
function freezeScene(s, reason, o = {}) {
  const old = FZ.get(s);
  if (old && !old.dead && !old.left && !o.force && old.mode === MODE && old.rm === RM) { stat(s).reused++; return old; }   // 幂等：同一页、同一模式、未离开 = 不重复冻结
  if (old) cancelFreeze(s, 'superseded');
  const idx = slides.indexOf(s); let list = sceneList(s);
  const needs = !!(MC.has(s) || list.length || $('canvas,video,iframe', s));
  const fr = { needs, reason, gen: ++GEN, ac: null, mode: MODE, rm: RM, started_at: isoNow(), ended_at: null, duration_ms: null, timeout_ms: o.timeout || null, scenes: [], dead: null, left: false, done: false, assets: null, t0: performance.now() };
  FZ.set(s, fr); stat(s).freezes++;
  if (!needs) { fr.done = true; fr.ended_at = isoNow(); fr.duration_ms = 0; return fr; }
  if (!list.length) list = [{ id: `slide-${idx + 1}`, el: null, scene: null, bad: null, fj: null, fa: null, implicit: true, dup: false }];
  fr.scenes = list.map((o2) => freezeOne(s, o2, list.length, reason, idx, fr));
  return fr;
}
/* 帧级采样窗口（按帧数，不是毫秒）：连续 3 个间隔 2 帧的采样；WebGL drawing buffer 不可读 / 空白 / 跨域污染 → 不是“稳定”，是 UNVERIFIED。 */
async function probeScene(el) {
  const cvs = !el ? [] : el.matches('canvas') ? [el] : [...el.querySelectorAll('canvas')];
  if (!cvs.length) return { settled: 'NOT_APPLICABLE', render: 'NOT_APPLICABLE', reason: null, evidence: ['probe:no-canvas'] };
  const sample = (cv) => {
    try {
      const c = document.createElement('canvas'); c.width = 32; c.height = 18; const g = c.getContext('2d'); g.drawImage(cv, 0, 0, 32, 18);
      const d = g.getImageData(0, 0, 32, 18).data; let h = 2166136261, a = 0;
      for (let k = 0; k < d.length; k++) { h ^= d[k]; h = Math.imul(h, 16777619); if (k % 4 === 3) a += d[k]; }
      return { h: h >>> 0, blank: a === 0 };
    } catch (_) { return null; }
  };
  const snap = () => cvs.map(sample);
  const shots = [snap()]; for (let k = 0; k < 2; k++) { await frames(2); shots.push(snap()); }
  const info = cvs.map((cv) => CTXT.get(cv) || null), webgl = info.some((x) => x && /webgl/.test(x.type)), pdb = info.filter((x) => x && /webgl/.test(x.type)).every((x) => x.pdb);
  const ev = ['probe:canvas-frames(3x2)'];
  if (shots.some((r) => r.some((x) => x == null))) return { settled: 'UNVERIFIED', render: 'UNVERIFIED', reason: 'canvas-unreadable', evidence: ev };
  const blank = shots[0].some((x) => x.blank);
  if (blank) return { settled: 'UNVERIFIED', render: 'UNVERIFIED', reason: webgl && !pdb ? 'webgl-buffer-unreadable' : 'canvas-blank', evidence: ev };
  const same = shots.every((r) => r.every((x, k) => x.h === shots[0][k].h));
  return { settled: same ? 'STABLE' : 'UNSTABLE', render: 'VERIFIABLE', reason: same ? null : 'unstable-render', evidence: ev };
}
/* v42 Poster 取证：WebGL 降级为 poster 后，canvas 被隐藏且为空——不能再把“空白 canvas”当证据，也不能把“poster 已声明”当通过。
   页内逐项核对 <img data-scene-for=id>：① 已加载并 decode（naturalWidth > 0）② 可见且尺寸与场景盒一致 ③ 原图分辨率不低于显示盒的一半 ④ 帧间连续 3 次采样（尺寸 / 位置 / 像素哈希）一致 ⑤ 像素非纯色。
   16×9 的 cover 裁切均色网格随记录回报，Python 侧用真实整页截图的同一区域与之比对（RENDER 证据）；没有截图比对 = UNVERIFIED。 */
async function probePoster(s, o) {
  const ev = ['probe:poster-img(3x2)'], id = o.id, sel = (window.CSS && CSS.escape) ? CSS.escape(id) : id;
  const img = s.querySelector(`img[data-scene-for="${sel}"]`) || (o._el && o._el.querySelector ? o._el.querySelector('img.dk-scene-poster') : null);
  const out = (reason, poster, settled = 'UNVERIFIED', render = 'UNVERIFIED') => ({ settled, render, reason, evidence: ev, mode: 'poster', poster });
  if (!img) return out('poster-missing', null);
  try { await withTimeout(img.decode(), 4000); } catch (_) {}
  const src = img.currentSrc || img.src, nat = [img.naturalWidth, img.naturalHeight];
  if (!(img.complete && nat[0] > 0 && nat[1] > 0)) return out('poster-load-failed', { src, natural: nat });
  const cv = o._el ? (o._el.matches('canvas') ? o._el : o._el.querySelector('canvas')) : null;
  const box = () => ({ w: img.offsetWidth, h: img.offsetHeight }), want = cv ? { w: cv.clientWidth, h: cv.clientHeight } : null;
  const grid = () => {
    try {
      const b = box(), c = document.createElement('canvas'); c.width = 16; c.height = 9; const g = c.getContext('2d');
      const k = Math.max(b.w / nat[0], b.h / nat[1]), sw = b.w / k, sh = b.h / k;           // object-fit:cover 的源区域
      g.drawImage(img, (nat[0] - sw) / 2, (nat[1] - sh) / 2, sw, sh, 0, 0, 16, 9);
      const d = g.getImageData(0, 0, 16, 9).data, a = []; let h = 2166136261, mn = 255, mx = 0;
      for (let q = 0; q < d.length; q += 4) { a.push(d[q], d[q + 1], d[q + 2]); for (let z = 0; z < 3; z++) { h ^= d[q + z]; h = Math.imul(h, 16777619); mn = Math.min(mn, d[q + z]); mx = Math.max(mx, d[q + z]); } }
      return { h: h >>> 0, a, flat: mx - mn <= 2 };
    } catch (_) { return null; }
  };
  const snap = () => { const b = box(), r = img.getBoundingClientRect(), cs = getComputedStyle(img), g = grid(); return { w: b.w, h: b.h, x: Math.round(r.x), y: Math.round(r.y), vis: cs.visibility === 'visible' && cs.display !== 'none' && +cs.opacity > .01 && r.width > 0 && r.height > 0, src: img.currentSrc || img.src, g }; };
  const shots = [snap()]; for (let k = 0; k < 2; k++) { await frames(2); shots.push(snap()); }
  const f = shots[0], same = shots.every((x) => x.w === f.w && x.h === f.h && x.x === f.x && x.y === f.y && x.src === f.src && (x.g ? x.g.h : null) === (f.g ? f.g.h : null));
  const scale = Math.min(nat[0] / Math.max(f.w, 1), nat[1] / Math.max(f.h, 1)), ar = nat[0] / nat[1], br = f.w / Math.max(f.h, 1), crop = 1 - Math.min(ar / br, br / ar);
  const poster = { src, natural: nat, box: [f.w, f.h], scene_box: want ? [want.w, want.h] : null, scale: +scale.toFixed(2), crop: +crop.toFixed(3), hash: f.g ? f.g.h : null, grid: f.g ? f.g.a : null };
  ev.push(`poster:${nat[0]}x${nat[1]}→${f.w}x${f.h}(scale ${poster.scale}, crop ${Math.round(crop * 100)}%)`);
  if (!f.vis) return out('poster-hidden', poster);
  if (f.w < 64 || f.h < 64 || (want && want.w > 0 && (f.w < want.w * .9 || f.h < want.h * .9))) return out('poster-size-mismatch', poster);
  if (scale < .5) return out('poster-low-res', poster);
  if (!same) return out('poster-unstable', poster, 'UNSTABLE', 'VERIFIABLE');
  if (!f.g) { ev.push('poster:pixels-unreadable'); return out('poster-pixels-unreadable', poster, 'STABLE', 'UNVERIFIED'); }
  if (f.g.flat) return out('poster-blank', poster, 'STABLE', 'UNVERIFIED');
  return { settled: 'STABLE', render: 'VERIFIABLE', reason: null, evidence: ev, mode: 'poster', poster };
}
function finalizeScene(r) {
  r.ended_at = isoNow(); r.duration_ms = Math.round(performance.now() - r._t0);
  if (r.cancelled) { r.status = 'UNVERIFIED'; r.code = r.code || 'freeze-cancelled'; r.why = r.why || `冻结任务被取消（${r.cancelled}）：迟到回报已丢弃`; r.verified = false; return; }
  if (r.conflict || r.timed_out) r.status = 'BLOCK';
  else if (!r.acked) r.status = 'UNVERIFIED';
  else if (r.settled === 'UNSTABLE') { r.status = 'UNVERIFIED'; r.code = r.mode === 'poster' ? 'poster-unstable' : 'unstable-render'; r.why = r.mode === 'poster' ? 'poster 图片在采样窗口内尺寸 / 位置 / 像素发生变化' : '冻结之后画面仍在变化（帧间采样不一致）：场景没有真正停下'; }
  else if (r.settled === 'UNVERIFIED' || r.render === 'UNVERIFIED') { r.status = 'UNVERIFIED'; r.code = r.probe_reason || 'canvas-unreadable'; r.why = null; }
  else { r.status = 'PASS'; r.code = null; r.why = null; }
  r.verified = r.status === 'PASS';
}
async function assetsReady(s, ms) {
  const out = { fonts: null, images: { total: 0, failed: [] }, waited_ms: 0 }, t0 = performance.now();
  try { await withTimeout(document.fonts.ready, ms); out.fonts = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '')); } catch (_) { out.fonts = 'timeout'; }
  const imgs = [...s.querySelectorAll('img')]; out.images.total = imgs.length;
  await Promise.all(imgs.map(async (im) => { try { await withTimeout(im.decode(), ms); } catch (_) { if (!(im.complete && im.naturalWidth)) out.images.failed.push((im.currentSrc || im.src || '').slice(-80)); } }));
  out.waited_ms = Math.round(performance.now() - t0); return out;
}
async function awaitFreeze(s, fr, ms) {
  fr.timeout_ms = ms;
  await Promise.all(fr.scenes.map(async (r) => {
    r.timeout_ms = ms; if (!r.pending || r.finished) return;
    try { await withTimeout(r.pending, ms); }
    catch (e) { if (!r.cancelled) { r.promise = 'timeout'; r.timed_out = true; r.acked = false; r.code = 'freeze-timeout'; r.why = `freeze Promise 未在 ${ms} ms 内完成（该场景终态不可信）`; try { r.ac.abort(); } catch (_) {} } }
  }));
  if (!fr.dead) await frames(2);
  await Promise.all(fr.scenes.map(async (r) => {
    if (fr.dead || r.cancelled) return;
    if (r.acked) {
      const isPoster = r.fallback === 'poster' || (r._el && r._el.getAttribute('data-scene-state') === 'poster');
      const p = isPoster ? await probePoster(s, { id: r.id, _el: r._el }) : await probeScene(r._el);
      if (isPoster) { r.mode = 'poster'; r.poster = p.poster; if (r.poster_ack && r.poster) r.poster.ack = r.poster_ack; if (r.poster_ack && r.poster_ack.loaded === false && !p.reason) { p.reason = 'poster-load-failed'; p.settled = p.render = 'UNVERIFIED'; } }
      r.settled = p.settled; r.render = p.render; r.probe_reason = p.reason; r.evidence.push(...p.evidence);
    }
    else { r.settled = 'UNVERIFIED'; r.render = 'UNVERIFIED'; }
  }));
  fr.scenes.forEach(finalizeScene);
  if (!fr.done) { fr.done = true; fr.ended_at = isoNow(); fr.duration_ms = Math.round(performance.now() - fr.t0); }
}
function freezeSnapshot(s, frIn) {
  const fr = frIn || FZ.get(s); if (!fr) return null;       // frIn：任务只描述自己的那一代记录，不被后来的任务覆盖

  const sc = fr.scenes.map((r) => ({ id: r.id, implicit: r.implicit, want: r.want, source: r.source, t: r.t, verified: r.verified, status: r.status, conflict: r.conflict, code: r.code, why: r.why, via: r.via, hook: r.hook, promise: r.promise, controller: r.controller,
    ack: r.cancelled ? 'CANCELLED' : r.timed_out ? 'TIMEOUT' : r.acked ? 'CONFIRMED' : /ack-mismatch/.test(r.code || '') ? 'MISMATCH' : 'MISSING', settled: r.settled, render: r.render, stable: r.settled === 'STABLE' ? true : r.settled === 'UNSTABLE' ? false : null,
    mode: r.mode, fallback: r.fallback, fallback_why: r.fallback_why, poster: r.poster, budget: r.budget, task: { id: r.task_id, gen: r.gen, started_at: r.started_at, ended_at: r.ended_at, duration_ms: r.duration_ms, timeout_ms: r.timeout_ms, cancelled: !!r.cancelled, cancel_reason: r.cancelled || null, timed_out: r.timed_out }, evidence: r.evidence.slice() }));
  const bad = sc.filter((x) => x.status !== 'PASS'), one = sc.length === 1 ? sc[0] : null;
  const status = !fr.needs ? 'NOT_APPLICABLE' : !sc.length ? 'UNVERIFIED' : sc.some((x) => x.status === 'BLOCK') ? 'BLOCK' : bad.length ? 'UNVERIFIED' : 'PASS';
  return { needs: fr.needs, reason: fr.reason, reduced: RM, mode: MODE, gen: fr.gen, done: fr.done, cancelled: fr.dead, started_at: fr.started_at, ended_at: fr.ended_at, duration_ms: fr.duration_ms, timeout_ms: fr.timeout_ms, count: sc.length, scenes: sc, status,
    verified: !fr.needs ? null : status === 'PASS', conflict: sc.some((x) => x.conflict), codes: [...new Set(bad.map((x) => x.code).filter(Boolean))], why: bad[0]?.why ?? null, assets: fr.assets, stats: { ...stat(s) },
    owned: sc.some((x) => x.via === 'registerMotion.freeze' || x.via === 'DKExport.settle'), via: sc.length > 1 ? 'multi-scene' : sc[0]?.via ?? 'none', want: one?.want ?? null, t: one?.t ?? null, hook: sc.find((x) => x.hook)?.hook ?? null };
}
/* 唯一终态入口。o = { timeout, force }。返回 freezeSnapshot（带 assets / stats / 逐场景 task）。 */
function settleSlide(i, o = {}) {
  const s = slides[i]; if (!s) return Promise.resolve(null);
  const st = stat(s); st.settles++;
  const running = SETTLING.get(s);
  if (running && !o.force) { st.settle_reused++; return running; }
  if (running && o.force) cancelFreeze(s, 'superseded-by-settle');
  const ms = o.timeout || 8000, token = ++GEN;
  const p = (async () => {
    const cached = FZ.get(s), valid = cached && !cached.dead && !cached.left && cached.mode === MODE && cached.rm === RM && cached.done && (DESIGN || cur === i);
    if (valid && !o.force) { st.reused++; return freezeSnapshot(s); }
    if (DESIGN) slides[i].scrollIntoView({ block: 'center' }); else navigate(i, { defer: true });
    const assets = await assetsReady(s, ms);
    if (SETTLING.get(s) !== p) { return { ...(freezeSnapshot(s) || {}), superseded: true, status: 'UNVERIFIED', cancelled: 'superseded-by-settle', assets }; }
    const fr = freezeScene(s, DESIGN ? 'design' : 'settle', { force: true, timeout: ms }); fr.assets = assets; fr.token = token;
    await awaitFreeze(s, fr, ms);
    return freezeSnapshot(s, fr);
  })().finally(() => { if (SETTLING.get(s) === p) SETTLING.delete(s); });
  SETTLING.set(s, p); return p;
}
/* 可 await 的“页面已静止”：转场 / WAAPI / replay Promise / 声明时长 / 字体 / 图片 / 未决冻结全部到终态。无限循环 → INDETERMINATE（不是 IDLE）。 */
async function whenIdle(i, o = {}) {
  const s = slides[i]; const ms = o.timeout || 15000, t0 = performance.now(), res = { index: i, state: 'IDLE', waited_ms: 0, remaining: [], evidence: [] };
  if (!s) { res.state = 'NOT_APPLICABLE'; return res; }
  let calm = 0; const ev = new Set();
  while (calm < 2) {
    const rem = [];
    if (performance.now() < busyUntil) rem.push('transition');
    if (s.getAnimations({ subtree: true }).some((a) => { try { return a.playState === 'running' && a.effect.getComputedTiming().iterations !== Infinity; } catch (_) { return false; } })) rem.push('animation');
    const pl = PLAY.get(s);
    if (pl) { if (pl.loop) ev.add('loop-scene'); if (pl.promises.some((x) => !x.done)) rem.push('replay-promise'); if (pl.until && performance.now() < pl.until) { rem.push('declared-duration'); ev.add('declared-duration'); } }
    const fr = FZ.get(s); if (fr && !fr.done && !fr.dead && fr.scenes.some((r) => r.pending && !r.finished)) rem.push('freeze-pending');
    if (document.fonts && document.fonts.status === 'loading') rem.push('fonts');
    if ([...s.querySelectorAll('img')].some((im) => !im.complete)) rem.push('images');
    if ($$('[data-m]', s).some((e) => e.dataset.mstate === 'revealing')) rem.push('revealing');
    if (!rem.length) calm++; else calm = 0;
    res.remaining = rem;
    if (performance.now() - t0 > ms) { res.state = 'TIMEOUT'; break; }
    await frames(1);
  }
  res.waited_ms = Math.round(performance.now() - t0); res.evidence = [...ev];
  const pl = PLAY.get(s); if (res.state === 'IDLE' && pl && pl.loop) res.state = 'INDETERMINATE';
  if (res.state === 'IDLE') res.remaining = [];
  return res;
}
function lifeEnter(s, final, defer) {
  if (!s) return;
  if (defer) { cancelFreeze(s, 're-enter'); FZ.delete(s); PLAY.delete(s); return; }       // 由 Deck.settle 负责恰好一次的冻结（资源就绪之后）
  if (RM || final) { try { freezeScene(s, RM ? 'reduced-motion' : 'final'); } catch (e) { fail(e); } return; }
  cancelFreeze(s, 'replay'); FZ.delete(s);
  const pl = { until: 0, loop: false, promises: [] };
  sceneList(s).forEach((o) => { const m = (o.scene && o.scene.motion) || {}; if (m.loop) pl.loop = true; if (+m.duration_s > 0) pl.until = Math.max(pl.until, performance.now() + m.duration_s * 1000); });
  PLAY.set(s, pl);
  MCall(s, 'replay').forEach((v) => { if (v && typeof v.then === 'function') { const x = { done: false }; pl.promises.push(x); v.then(() => { x.done = true; }, () => { x.done = true; }); } });
}
function motionCmd(k) {
  const c = ctlOf(slides[cur]); if (!c) return false;
  if (k === 'toggle') k = mPaused ? 'play' : 'pause';
  c[k](); mPaused = k === 'pause'; ui(); return true;
}
function registerMotion(target, ctl, opts = {}) {
  const el = typeof target === 'number' ? null : target;
  const s = typeof target === 'number' ? slides[target] : el && el.closest ? el.closest('.slide') : null;
  if (!s || !ctl || !['pause', 'play', 'replay'].every(k => typeof ctl[k] === 'function') || (ctl.freeze != null && typeof ctl.freeze !== 'function')) throw new TypeError('registerMotion(sceneElement|slide|index, {pause, play, replay[, freeze]}[, {scene:id}])：pause/play/replay 缺一不可，freeze 可选但强烈建议：freeze(slide, {t, sceneId}) 必须绘制 freeze.t 帧并返回所绘的 t（没有 freeze = 终态无法证明，导出报告 UNVERIFIED）');
  let key = '*';
  const sl = sceneList(s), sceneEl = opts.scene ? null : el && el.closest ? el.closest('[data-scene]') : null;
  if (opts.scene != null) { const hit = sl.find((o) => o.id === String(opts.scene)); if (!hit) throw new TypeError(`registerMotion：本页没有场景 id=${opts.scene}（已有：${sl.map((o) => o.id).join(', ') || '无'}）`); key = hit.id; }
  else if (sceneEl) { const hit = sl.find((o) => o.el === sceneEl); if (hit) key = hit.id; }
  const m = MC.get(s) || new Map(); MC.set(s, m); m.set(key, ctl);
  if (slides[cur] === s) { if (!EXPORT) lifeEnter(s, false); ui(); }   // v41：Export Mode 的冻结只由 Deck.settle 发起
  return () => { const mm = MC.get(s); if (mm) { mm.delete(key); if (!mm.size) MC.delete(s); } if (slides[cur] === s) ui(); };
}

function transition(from, to, dir, kind, instant) {
  // 中断上一次转场：cancel（不是 finish——finish 会让 fill:both 的终态永久挂在元素上，快速翻页后成为残留，v33 实测）
  trans.forEach(a => { try { a.cancel(); } catch (_) {} }); trans = []; busyUntil = 0;
  slides.forEach(s => { if (s !== from) s.classList.remove('is-active', 'is-leaving'); });   // 含“正在离场、又被翻回来”的页
  to.classList.add('is-active');
  if (!from || from === to) return;
  if (instant || RM || kind === 'cut') { from.classList.remove('is-active', 'is-leaving'); return; }
  from.classList.remove('is-active'); from.classList.add('is-leaving');
  const D = 760, s = dir >= 0 ? 1 : -1, A = [];
  const a = (el, kf) => A.push(el.animate(kf, { duration: D, easing: E.io, fill: 'both' }));
  if (kind === 'fade') a(to, [{ opacity: 0 }, { opacity: 1 }]);
  else if (kind === 'wipe') a(to, [{ clipPath: s > 0 ? CLIP.r : CLIP.l }, { clipPath: 'inset(0 0 0 0)' }]);
  else if (kind === 'zoom') { a(to, [{ opacity: 0, transform: 'scale(1.08)' }, { opacity: 1, transform: 'none' }]); a(from, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }]); }
  else if (kind === 'lift') { a(to, [{ opacity: 0, transform: `translateY(${s * 7}%)` }, { opacity: 1, transform: 'none' }]); a(from, [{ opacity: 1 }, { opacity: 0 }]); }
  else { a(to, [{ transform: `translateX(${s * 100}%)` }, { transform: 'none' }]); a(from, [{ transform: 'none', opacity: 1 }, { transform: `translateX(${-s * 26}%)`, opacity: .35 }]); }
  trans = A; busyUntil = performance.now() + D;
  Promise.allSettled(A.map(x => x.finished)).then(() => {
    if (trans === A) { busyUntil = 0; A.forEach(x => { try { x.cancel(); } catch (_) {} }); from.classList.remove('is-leaving'); trans = []; }
  });
}

function go(i, o = {}) {
  i = Math.max(0, Math.min(slides.length - 1, i | 0));
  if (i === cur && !o.force) return;
  const from = slides[cur], to = slides[i], dir = o.dir ?? (i >= cur ? 1 : -1);
  if (from && from !== to) lifeLeave(from);
  if (from) settle(from);
  settle(to);
  const back = dir < 0 && !o.instant && cur >= 0;
  step = back || o.final ? maxStep[i] : 0;
  prepSteps(to, step);
  const first = cur < 0;
  cur = i;
  transition(first ? null : from, to, dir, to.dataset.transition || document.documentElement.dataset.transition || 'push', o.instant || first && true);
  slides.forEach((s, k) => { s.inert = k !== i; s.setAttribute('aria-hidden', k !== i); });
  if (!o.final && !back) enterMotion(to);
  lifeEnter(to, !!(o.final || back), !!o.defer);   // 回翻 / Deck.show 给终态 = freeze；o.defer = 由 Deck.settle 在资源就绪后统一冻结（v41：恰好一次）
  mPaused = false; ui();
  if (!EXPORT) try {   // 历史：用户翻页 = pushState（前进/后退可恢复）；首次/Deck.show = replaceState；来自 popstate 的恢复 = 不写历史（不会循环）
    const h = '#' + (i + 1), how = o.hist || (first || o.instant ? 'replace' : 'push');
    if (how === 'push' && location.hash !== h) history.pushState(null, '', h); else if (how === 'replace') history.replaceState(null, '', h);
    localStorage.setItem('dk:' + location.pathname, i);
  } catch (_) {}
  document.dispatchEvent(new CustomEvent('deck:slide', { detail: { index: i, step } }));
}
/* 导航到第 i 页的终态（instant + final）；defer = 不在此处冻结。Deck.show / Deck.settle 共用。 */
function navigate(i, o = {}) { go(i, { instant: true, final: true, force: true, hist: 'replace', defer: !!o.defer }); slides.forEach((s, k) => { if (k !== i) s.classList.remove('is-active', 'is-leaving'); }); settle(slides[i]); return i; }
function next() {
  if (step < maxStep[cur]) { step++; reveal(slides[cur], step); ui(); }
  else if (cur < slides.length - 1) go(cur + 1, { dir: 1 });
}
function prev() {
  if (step > 0) { hideStep(slides[cur], step); step--; ui(); }
  else if (cur > 0) go(cur - 1, { dir: -1 });
}

function ui() {
  const n = slides.length;
  progress.firstElementChild.style.width = ((cur + 1) / n * 100) + '%';
  if (document.activeElement !== gotoIn) gotoIn.value = cur + 1;
  gotoTotal.textContent = '/ ' + n; progress.setAttribute('aria-valuenow', cur + 1); progress.setAttribute('aria-valuemax', n);
  const mc = !!ctlOf(slides[cur]), mo = $('[data-a=mo]', bar);
  $$('[data-a=mo],[data-a=re]', bar).forEach(b => { b.hidden = !mc; });
  mo.textContent = mPaused ? '▶' : '⏸'; mo.setAttribute('aria-label', mPaused ? '播放动效' : '暂停动效'); mo.setAttribute('aria-pressed', String(mPaused));
  $$('button', dots).forEach((b, k) => b.setAttribute('aria-current', k === cur));
  const s = slides[cur], t = $('h1,h2,[data-title]', s);
  live.textContent = `${cur + 1} / ${n}${t ? ' · ' + t.textContent.trim().replace(/\s+/g, ' ') : ''}`;
  if (panel.classList.contains('is-open')) panelUpdate();
}
function notesOf(s) { const a = $('aside.notes', s); return (a ? a.textContent : s.dataset.notes || '').trim(); }
function titleOf(s) { const t = $('h1,h2,[data-title]', s); return t ? t.textContent.trim().replace(/\s+/g, ' ') : ''; }
function panelUpdate() {
  $('.dk-notes', panel).textContent = notesOf(slides[cur]) || '（本页无备注）';
  const nx = slides[cur + 1];
  $('.dk-next', panel).textContent = nx ? titleOf(nx) : '— 结束 —';
  $('.dk-step', panel).textContent = maxStep[cur] ? `构建 ${step} / ${maxStep[cur]}` : '无构建步骤';
}
function clock() {
  if (!panel.classList.contains('is-open')) return;
  const t = Math.floor((Date.now() - startedAt) / 1000);
  $('.dk-timer', panel).textContent = String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}
function togglePanel() { toggle(panel); startedAt = startedAt || Date.now(); panelUpdate(); }
function toggle(el, force) { el.classList.toggle('is-open', force); return el.classList.contains('is-open'); }
let ovBack = null, ovIO = null;
function lockBackdrop(on) { [vp0, bar, progress, panel].forEach(e => { if (e) e.inert = on; }); }
function scaleThumbs() { const f = $('.dk-thumb span', overview); if (!f) return; const k = f.clientWidth / PAGE.width_px; $$('.dk-clone', overview).forEach(c => c.style.transform = `scale(${k})`); }
/* 缩略图 = 原作品 DOM 的克隆（同样式、同素材）。克隆去 id（避免重复 id；SVG <use>/url(#x) 仍解析到原节点）、去脚本、不重放动画（CSS 见 .dk-clone）；
   canvas 用冻结帧（toDataURL；WebGL 若未保留绘图缓冲则为空——作者可在 canvas 上写 data-poster 指向静态图）；video 不自动播放。不创建任何第二个运行实例。 */
function thumbClone(s, w) {
  const c = s.cloneNode(true);
  c.className = 'slide dk-clone'; c.removeAttribute('id'); c.setAttribute('aria-hidden', 'true'); c.inert = true;
  $$('[id]', c).forEach(e => e.removeAttribute('id')); $$('script', c).forEach(e => e.remove());
  $$('.dk-pending', c).forEach(e => e.classList.remove('dk-pending'));
  $$('[data-m=count]', c).forEach(e => { if (e.dataset.final) e.textContent = e.dataset.final; });
  const cs = $$('canvas', s), cc = $$('canvas', c);
  cc.forEach((t, k) => {
    const src = cs[k]; if (!src) return;
    let url = t.dataset.poster || '';
    if (!url) { try { url = src.toDataURL('image/png'); } catch (_) {} }
    if (!url) return;
    const im = document.createElement('img'); im.src = url; im.alt = ''; im.className = t.className; im.dataset.dkFrozen = '1';
    im.style.cssText = t.style.cssText; im.style.width = src.offsetWidth + 'px'; im.style.height = src.offsetHeight + 'px';
    t.replaceWith(im);
  });
  $$('video', c).forEach(v => { v.removeAttribute('autoplay'); v.removeAttribute('loop'); v.preload = 'metadata'; v.muted = true; });
  w.append(c);
}
function openOverview(force) {
  const was = isOpen(overview), open = force === undefined ? !was : !!force;
  if (open === was) return;
  if (!open) {
    toggle(overview, false); lockBackdrop(false); if (ovIO) ovIO.disconnect(); ovIO = null; overview.textContent = '';
    const back = ovBack && ovBack.isConnected && ovBack !== document.body ? ovBack : stage; ovBack = null;
    back.focus({ preventScroll: true }); return;
  }
  ovBack = document.activeElement; toggle(overview, true); lockBackdrop(true); overview.textContent = '';
  const x = document.createElement('button'); x.className = 'dk-ov-x'; x.setAttribute('aria-label', '关闭总览（Esc）'); x.textContent = '×'; x.onclick = () => openOverview(false); overview.append(x);
  ovIO = new IntersectionObserver((es) => es.forEach((en) => {   // 大量页面：只在进入视口（含 600px 预取）时才克隆
    if (!en.isIntersecting) return; ovIO.unobserve(en.target); thumbClone(slides[+en.target.dataset.k], en.target.firstElementChild); scaleThumbs();
  }), { root: overview, rootMargin: '600px' });
  slides.forEach((s, k) => {
    const b = document.createElement('button'); b.className = 'dk-thumb'; b.dataset.k = k; b.setAttribute('aria-label', `第 ${k + 1} 页 ${titleOf(s)}`);
    b.setAttribute('aria-current', k === cur);
    b.append(document.createElement('span'));
    const em = document.createElement('em'); em.textContent = `${k + 1}  ${titleOf(s)}`; b.append(em);
    b.onclick = () => { const d = k >= cur ? 1 : -1; openOverview(false); go(k, { dir: d }); };
    overview.append(b); ovIO.observe(b);
  });
  scaleThumbs();
  const c = $('.dk-thumb[aria-current=true]', overview); c?.focus({ preventScroll: true }); c?.scrollIntoView({ block: 'center' });
}
function ovKey(e) {
  const k = e.key, ts = $$('.dk-thumb', overview), a = document.activeElement, i = ts.indexOf(a);
  if (k === 'Escape' || k === 'o' || k === 'O') { e.preventDefault(); return openOverview(false); }
  if (k === 'Tab') {
    const f = $$('button', overview);
    if (e.shiftKey && a === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && a === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    return;
  }
  let j = null;   // Enter / Space 交给按钮原生激活（v33 在此处误触发“下一页”）
  if (k === 'ArrowRight') j = i + 1; else if (k === 'ArrowLeft') j = i - 1; else if (k === 'Home') j = 0; else if (k === 'End') j = ts.length - 1;
  else if (k === 'ArrowDown' || k === 'ArrowUp') { const cols = ts.filter(t => t.offsetTop === ts[0].offsetTop).length || 1; j = i + (k === 'ArrowDown' ? cols : -cols); }
  if (j !== null) { e.preventDefault(); ts[Math.max(0, Math.min(ts.length - 1, j))]?.focus(); }
}
function resize() {
  document.documentElement.style.setProperty('--dk-bar', '0px');   // 工具栏是覆盖浮层，从不占用 1280×720 画布所在的空间
  if (EXPORT) { document.documentElement.style.setProperty('--dk-s', 1); return; }
  const vp = $('.dk-viewport'), w = vp.clientWidth || innerWidth, h = vp.clientHeight || innerHeight;
  document.documentElement.style.setProperty('--dk-s', Math.max(.1, Math.min(w / PAGE.width_px, h / PAGE.height_px)));
}
function fail(e) {
  errors++; console.warn('[deck] motion error, falling back to final state', e);
  document.documentElement.classList.add('dk-safe');
  if (slides[cur]) settle(slides[cur]);
}
/* ---------- immersive (fullscreen) · chrome overlay ---------- */
const root = document.documentElement;
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
function isImmersive() { return !EXPORT && !!fsEl(); }
const isOpen = (el) => !!el && el.classList.contains('is-open');
let idleT = 0, hotZone = false, pointerDown = false, lastX = -1, lastY = -1, toastEl, toastT = 0, wheel = { acc: 0, last: 0, dir: 0, lastAbs: 0, until: 0 };
const HOT_PX = 72, IDLE_MS = 2000, INTERACTIVE = 'a,button,input,textarea,select,summary,[contenteditable],[data-wheel=native],.dk-bar,.dk-panel,.dk-help,.dk-dl,.dk-overview';
function toast(msg) { toastEl.textContent = msg; toastEl.classList.add('is-open'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('is-open'), 2800); live.textContent = msg; }
async function fullscreen() {
  if (EXPORT) return;
  const de = document.documentElement;
  try {
    if (fsEl()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else { const rq = de.requestFullscreen || de.webkitRequestFullscreen; if (!rq) return toast('此浏览器不支持全屏'); await rq.call(de, { navigationUI: 'hide' }); }
  } catch (e) { toast('全屏被浏览器拒绝：' + ((e && e.message) || '需要一次用户操作')); }
}
function chromeHeld() {   // 任何一项成立都不得隐藏：面板打开、悬停/键盘焦点在工具栏、按下中、指针在唤出区
  return isOpen(overview) || isOpen(panel) || isOpen(help) || isOpen(dlp) || bar.matches(':hover') || !!bar.querySelector(':focus-visible') || pointerDown || hotZone;
}
function showChrome() { for (const [el, c] of [[bar, 'is-idle'], [progress, 'is-idle'], [root, 'dk-idle']]) if (el.classList.contains(c)) el.classList.remove(c); }
function hideChrome(force) {
  if (EXPORT || (!force && chromeHeld())) return;
  if (force && (isOpen(overview) || isOpen(panel) || isOpen(help) || isOpen(dlp))) return;
  bar.classList.add('is-idle'); progress.classList.add('is-idle'); root.classList.add('dk-idle');
}
function wake() {
  showChrome(); clearTimeout(idleT);
  idleT = setTimeout(function tick() { if (chromeHeld()) { idleT = setTimeout(tick, 400); return; } hideChrome(); }, IDLE_MS);   // 所有模式：空闲淡出，移动/触摸/键盘唤出
}
function onFullscreenChange() {
  const imm = isImmersive();
  root.classList.toggle('dk-fs', imm);
  clearTimeout(idleT); hotZone = false; pointerDown = false;
  if (imm) { if (bar.contains(document.activeElement)) document.activeElement.blur(); hideChrome(true); }   // 进入全屏：默认隐藏，不等空闲
  else { showChrome(); wake(); }                                                                             // Esc / 退出：立即恢复工具栏与指针
  const fb = $('[data-a=fs]', bar); fb.setAttribute('aria-pressed', String(imm)); fb.setAttribute('aria-label', imm ? '退出全屏（F）' : '全屏（F）');   // 工具栏与浏览器真实全屏状态同步
  resize(); requestAnimationFrame(resize);
  document.dispatchEvent(new CustomEvent('deck:fullscreen', { detail: { immersive: imm } }));
}
function onPointerMove(e) {
  if (EXPORT) return;
  if (Math.hypot(e.clientX - lastX, e.clientY - lastY) < 2 && lastX >= 0) return;   // 合成/抖动事件不唤出
  lastX = e.clientX; lastY = e.clientY;
  hotZone = e.clientY > innerHeight - HOT_PX; wake();
}


/* ---------- 下载面板（v35）：三种静态终态交付，真实来源 = `python scripts/export.py serve`（本页由它提供时才可用）----------
   不假装有导出能力：file:// 或普通静态服务器打开时只显示启动命令；服务停止后下一次操作明确提示；BLOCK 的产物没有下载入口；UNVERIFIED 显示风险。
   面板在画布之外（body 子节点，不在 .dk-viewport / .dk-stage 内）：点击、双击、滚轮、触摸都不会翻页或全屏。 */
const DL = { sess: null, had: false, down: '', busy: '', msg: '' };
const DLCMD = 'python scripts/export.py serve <deck.html> --out dist';
const dlFmt = (id) => DL.sess && DL.sess.formats.find((f) => f.id === id);
const sz = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
async function dlSession() {
  if (location.protocol === 'file:') { DL.sess = null; DL.down = 'file'; return; }
  try {
    const r = await fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' });
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (!j || !Array.isArray(j.formats)) throw new Error('not-export-service');
    DL.sess = j; DL.had = true; DL.down = '';
  } catch (e) { DL.sess = null; DL.down = DL.had ? 'stopped' : 'static'; }
}
function dlRender() {
  const box = $('.dk-dl-body', dlp); if (!box) return; box.textContent = '';
  const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt !== undefined) n.textContent = txt; return n; };
  if (!DL.sess) {
    const why = { file: '此页面以 file:// 打开：浏览器不能直接运行本机 Python，因此没有下载能力。', static: '此页面不是由导出服务提供的（找不到 /api/session），没有下载能力。', stopped: '本地导出服务已停止或不可达：无法生成或下载文件。请重新启动服务后刷新页面。' }[DL.down] || '正在连接本地导出服务…';
    box.append(el('p', 'dk-dl-warn', why));
    if (DL.down) {
      box.append(el('p', null, '在 deck 所在目录启动本地服务（只绑定 127.0.0.1），再用它给出的地址打开本页：'));
      const c = el('code', null, DLCMD), b = el('button', 'dk-dl-act', '复制命令'); b.type = 'button';
      b.onclick = async () => { try { await navigator.clipboard.writeText(DLCMD); toast('已复制启动命令'); } catch (_) { toast('请手动复制：' + DLCMD); } };
      box.append(c, b);
    }
    return;
  }
  for (const f of DL.sess.formats) {
    const run = DL.busy === f.id || f.status === 'running';
    const card = el('div', 'dk-dl-card'); card.dataset.fmt = f.id; card.dataset.status = run ? 'running' : f.status;
    const head = el('div', 'dk-dl-head'); head.append(el('strong', null, f.label));
    const v = run ? 'running' : f.status === 'done' ? f.verdict : f.status === 'failed' ? 'BLOCK' : 'idle';
    const badge = el('span', 'dk-dl-badge', run ? '导出中…' : f.status === 'done' ? f.verdict : f.status === 'failed' ? (f.verdict === 'BLOCK' ? 'BLOCK' : '失败') : '未导出');
    badge.dataset.v = v; head.append(badge); card.append(head);
    card.append(el('span', 'dk-dl-hint', f.hint + ' · ' + f.filename));
    if (f.status === 'done' && f.file) card.append(el('span', 'dk-dl-meta', `${sz(f.file.bytes)} · ${f.slides || '?'} 页 · SHA-256 ${f.file.sha256.slice(0, 12)}… · ${f.elapsed_s}s`));
    if (f.status === 'done' && f.verdict === 'UNVERIFIED') { const u = el('ul', 'dk-dl-risk'); (f.risks.length ? f.risks : [{ code: 'UNVERIFIED', detail: '存在未经验证的项（见导出报告）' }]).slice(0, 4).forEach((r) => u.append(el('li', null, `${r.code}：${r.detail}`))); card.append(u); }
    if (f.status === 'failed') { card.append(el('span', 'dk-dl-err', f.error || '导出失败')); (f.blocks || []).slice(0, 3).forEach((r) => card.append(el('span', 'dk-dl-err', `${r.code} [${r.scope}] ${r.detail}`))); }
    const row = el('div', 'dk-dl-row');
    const go1 = el('button', 'dk-dl-act', run ? '导出中…' : f.status === 'done' ? '重新导出' : '导出并下载'); go1.type = 'button'; go1.disabled = !!DL.busy; go1.dataset.act = 'export';
    go1.onclick = () => dlExport(f.id); row.append(go1);
    if (f.status === 'done' && f.file && f.verdict !== 'BLOCK') {
      const a = el('a', 'dk-dl-act', '下载文件'); a.href = `/download/${f.id}?t=${encodeURIComponent(DL.sess.token)}`; a.download = f.file.name; a.dataset.act = 'download'; a.rel = 'noopener'; row.append(a);
    }
    card.append(row); box.append(card);
  }
  box.append(el('p', 'dk-dl-foot', '三者都是静态终态；动画只存在于本 HTML。未经 Microsoft PowerPoint 实机验证，PPTX 一律为 UNVERIFIED。'));
  if (DL.msg) box.append(el('p', 'dk-dl-warn', DL.msg));
}
async function dlExport(id) {
  if (DL.busy || !DL.sess) return;
  DL.busy = id; DL.msg = ''; dlRender(); live.textContent = '正在导出 ' + dlFmt(id).label;
  try {
    const r = await fetch('/api/export/' + id, { method: 'POST', headers: { 'X-DK-Token': DL.sess.token }, cache: 'no-store', credentials: 'same-origin' });
    const j = await r.json().catch(() => null);
    if (!j) throw new Error('服务返回了非 JSON 响应（HTTP ' + r.status + '）');
    await dlSession(); DL.busy = '';
    if (!DL.sess) { dlRender(); return; }
    const f = dlFmt(id);
    if (j.ok && f && f.status === 'done') {
      toast(`${f.label}：${f.verdict}，开始下载 ${f.file.name}`); dlRender();
      const a = $(`.dk-dl-card[data-fmt="${id}"] a[data-act=download]`, dlp); if (a) a.click();   // 标准浏览器下载（Content-Disposition: attachment）
    } else { DL.msg = j.error ? `${f ? f.label : id}：${j.error}` : ''; toast('导出失败：' + (j.error || '未知错误')); dlRender(); }
  } catch (e) {
    DL.busy = ''; await dlSession();
    if (DL.sess) DL.msg = '导出请求失败：' + ((e && e.message) || e); else DL.down = 'stopped';
    toast('导出失败：' + (DL.down === 'stopped' ? '本地导出服务已停止或不可达' : DL.msg)); dlRender();
  }
}
async function toggleDl(force) {
  const open = toggle(dlp, force); $('[data-a=dl]', bar)?.setAttribute('aria-expanded', String(open));
  if (open) { dlRender(); await dlSession(); dlRender(); $('button,a', dlp)?.focus?.({ preventScroll: true }); }
  else if (document.activeElement && dlp.contains(document.activeElement)) { stage.focus({ preventScroll: true }); }
}

/* ---------- unified navigation: keyboard / buttons / wheel / touch all land here ---------- */
function nav(dir, src = 'api') {
  if (EXPORT || !slides.length) return false;
  const gesture = src === 'wheel' || src === 'touch';
  if (gesture && (performance.now() < busyUntil || isOpen(overview) || isOpen(black))) return false;   // 转场中手势不叠加
  const before = cur * 1e4 + step;
  dir > 0 ? next() : prev();
  return cur * 1e4 + step !== before;
}
function scrollable(el, dx, dy) {
  for (let e = el; e && e !== document.body && e !== root; e = e.parentElement) {
    const c = getComputedStyle(e);
    if (dy && /(auto|scroll)/.test(c.overflowY) && e.scrollHeight > e.clientHeight + 1 && (dy > 0 ? e.scrollTop + e.clientHeight < e.scrollHeight - 1 : e.scrollTop > 0)) return true;
    if (dx && /(auto|scroll)/.test(c.overflowX) && e.scrollWidth > e.clientWidth + 1 && (dx > 0 ? e.scrollLeft + e.clientWidth < e.scrollWidth - 1 : e.scrollLeft > 0)) return true;
  }
  return false;
}
/* 滚轮：一次手势只翻一页。方向取主轴；累计达阈值触发；触发后上锁，直到“静默间隙”或“明显的新手势”（反向，或增速）才解锁；
   鼠标滚轮单格（|Δ|≥100）立即触发；触控板惯性（持续衰减的小 Δ）不会再触发。 */
const WHEEL = { threshold: 80, gap: 160, cooldown: 520, strong: 40, notch: 50, mouseCooldown: 380 };
/* 滚轮所有权（不是全局无条件拦截）：监听器只挂在 .dk-viewport（演示画布区）上——指针进入画布区 = 获得所有权，离开 = 释放；
   工具栏、演讲者面板、总览、帮助、下载面板在画布区之外，原生滚动不受影响。画布区内仍不拦截：缩放手势、可编辑控件及其焦点、data-wheel=native、内部可滚元素、总览/黑屏期间。 */
function ownsWheel(e) {
  if (EXPORT || e.ctrlKey || e.metaKey || e.altKey) return false;           // 缩放（含触控板捏合）不是翻页
  const t = e.target; if (!t.closest || t.closest('input,textarea,select,[contenteditable],[data-wheel=native]')) return false;
  const a = document.activeElement; if (a && a.matches && a.matches('input,textarea,select,[contenteditable]')) return false;
  return !isOpen(overview) && !isOpen(black);
}
function onWheel(e) {
  if (!ownsWheel(e)) return;
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1, dx = e.deltaX * k, dy = e.deltaY * k;
  const d = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
  if (!d) return;
  if (scrollable(e.target, dx, dy)) return;                                  // 内部可滚控件先消费
  e.preventDefault();
  const t = e.timeStamp || performance.now(), dir = Math.sign(d), a = Math.abs(d), W = wheel;
  const gapMs = t - W.last, quiet = gapMs > WHEEL.gap; W.last = t;
  /* 设备策略：鼠标滚轮 = 孤立的整格事件（deltaMode≠0，或单个 |Δ|≥50 且与上一事件间隔 >40 ms）→ 一格一页、短冷却；
     触控板 = 高频小 Δ 连续流 → 累计阈值 + 方向锁 + 惯性静默。触控板手势的第一个大事件也可能满足“孤立整格”，但其后的高频尾部走触控板分支，被锁住。 */
  const notch = (e.deltaMode !== 0 || (a >= WHEEL.notch && gapMs > 40)) && t >= W.until && (!W.locked || quiet);
  if (notch) { const moved = nav(dir, 'wheel'); W.acc = 0; W.dir = dir; W.locked = true; W.lastAbs = a; W.until = t + (moved ? (e.deltaMode !== 0 || gapMs > 300 ? WHEEL.mouseCooldown : WHEEL.cooldown) : 120); return; }
  if (quiet) { W.acc = 0; W.locked = false; W.lastAbs = 0; }
  if (W.locked || t < W.until) {
    const fresh = t >= W.until && (dir !== W.dir ? a >= WHEEL.strong : a > W.lastAbs * 1.8 && a >= WHEEL.strong);   // 冷却结束后的反向/增速 = 新手势
    W.lastAbs = a;
    if (!fresh) return;
    W.locked = false; W.acc = 0;
  }
  if (dir !== W.dir) { W.acc = 0; W.dir = dir; }
  W.acc += d; W.lastAbs = a;
  if (Math.abs(W.acc) >= WHEEL.threshold) {
    const moved = nav(dir, 'wheel');
    W.acc = 0; W.locked = true; W.until = t + (moved ? WHEEL.cooldown : 120);     // 到边界不翻页，也要上锁，避免惯性反复尝试
  }
}
/* 触控：只认单指、水平为主的快速滑动；起点在控件上、多指、取消都放弃。鼠标拖动不翻页。 */
function bindTouch() {
  let tp = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !e.isPrimary || e.target.closest(INTERACTIVE) || scrollable(e.target, 1, 0)) { tp = null; return; }
    tp = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
  });
  stage.addEventListener('pointerup', (e) => {
    if (!tp || e.pointerId !== tp.id) return;
    const dx = e.clientX - tp.x, dy = e.clientY - tp.y, dt = e.timeStamp - tp.t; tp = null;
    if (dt < 900 && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) nav(dx < 0 ? 1 : -1, 'touch');
  });
  ['pointercancel', 'lostpointercapture'].forEach((ev) => stage.addEventListener(ev, () => { tp = null; }));
}

function key(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;                                        // 浏览器/系统快捷键归浏览器
  const t = e.target, k = e.key;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;        // 输入控件内不触发演示快捷键
  if (isOpen(black)) { e.preventDefault(); toggle(black, false); return; }
  if (isOpen(overview)) return ovKey(e);
  if ((k === ' ' || k === 'Enter') && t.closest && t.closest('button,a,summary,[role=button]')) return;   // 焦点在控件上：Space/Enter 属于控件（v33 会抢走）
  if (/^[0-9]$/.test(k)) { digits = (digits + k).slice(0, 4); clearTimeout(digitTimer); digitTimer = setTimeout(() => { digits = ''; }, 3000); toast(`跳转到第 ${digits} 页 · Enter 确认 · Esc 取消`); return; }
  if (digits) {   // 数字 + Enter 才跳转；不再靠超时自动跳（v33 慢速输入会误跳）
    if (k === 'Enter') { e.preventDefault(); clearTimeout(digitTimer); const n = +digits; digits = ''; toastEl.classList.remove('is-open'); if (n >= 1 && n <= slides.length) go(n - 1); else toast(`页码范围 1–${slides.length}`); return; }
    if (k === 'Backspace') { e.preventDefault(); digits = digits.slice(0, -1); digits ? toast(`跳转到第 ${digits} 页 · Enter 确认`) : toastEl.classList.remove('is-open'); return; }
    if (k === 'Escape') { digits = ''; toastEl.classList.remove('is-open'); return; }
  }
  const N = () => nav(1, 'key'), P = () => nav(-1, 'key');
  const NAVKEYS = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'ArrowLeft', 'ArrowUp', 'PageUp'];
  if (e.repeat && NAVKEYS.includes(k)) { e.preventDefault(); return; }                   // 按住不放不连续翻页
  const m = { ArrowRight: N, ArrowDown: N, PageDown: N, ' ': e.shiftKey ? P : N, ArrowLeft: P, ArrowUp: P, PageUp: P,
    Home: () => go(0, { dir: -1 }), End: () => go(slides.length - 1, { dir: 1 }),
    d: () => toggleDl(), D: () => toggleDl(), f: fullscreen, F: fullscreen, o: () => openOverview(), O: () => openOverview(), p: togglePanel, P: togglePanel,
    t: () => { startedAt = Date.now(); }, b: () => toggle(black), B: () => toggle(black), '?': () => toggle(help), h: () => toggle(help),
    Escape: () => { if (isOpen(dlp)) toggleDl(false); else if (isOpen(help)) toggle(help, false); else if (isOpen(panel)) toggle(panel, false); } }[k];   // 全屏的 Esc 由浏览器自己处理，不绕过
  if (m) { e.preventDefault(); m(); }
}

/* ---------- 点击与双击：只在“安全区域”生效 ----------
   安全点击翻页：舞台左/右各 10% 宽的边带，且点击目标不是文字承载元素、控件、链接、视频、iframe、图表、可聚焦元素，画布内没有选中文本，本页未声明 data-click="off"（作者的可交互 canvas/img 加 data-interactive）。
   双击全屏：只在舞台中间 80% 的非交互区域，且不在图片、Canvas、SVG 上；边带双击 = 翻两页，所以边带不参与。 */
const EDGE = .1, NOCLICK = INTERACTIVE + ',video,audio,iframe,label,[data-chart],[tabindex]:not([tabindex="-1"]),[data-interactive],[data-click=off]';
const ownText = (el) => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
function zoneOf(e, dbl) {
  if (e.button !== 0 || e.defaultPrevented || !e.target.closest || e.target.closest(NOCLICK) || ownText(e.target)) return null;
  const sl = e.target.closest('.slide'); if (sl && sl.dataset.click === 'off') return null;
  const sel = getSelection(); if (!dbl && sel && !sel.isCollapsed && stage.contains(sel.anchorNode)) return null;   // 只在画布内有选区时让位（输入框里的选区不算）
  const r = stage.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
  if (x < 0 || x > 1) return null;
  return x < EDGE ? 'prev' : x > 1 - EDGE ? 'next' : e.target.closest('img,canvas,svg') ? null : 'mid';   // 满版图/Canvas 背景仍可边带翻页；双击全屏则避开图片、Canvas、SVG（可能有自己的双击行为）
}
function bindClicks() {
  stage.addEventListener('click', (e) => {
    const z = zoneOf(e);
    if (z === 'prev' || z === 'next') nav(z === 'next' ? 1 : -1, 'click'); else if (!e.target.closest(NOCLICK)) stage.focus({ preventScroll: true });
  });
  stage.addEventListener('dblclick', (e) => { if (zoneOf(e, true) === 'mid') { getSelection()?.removeAllRanges(); fullscreen(); } });   // 双击本身会让浏览器选词，所以不以选区为由让位，并在触发后清除
}
function fromHash() {   // 浏览器前进/后退/手改 #n：只恢复位置，不写历史
  const n = parseInt(location.hash.slice(1), 10);
  if (n >= 1 && n <= slides.length && n - 1 !== cur) go(n - 1, { hist: 'none' });
}

function reject() {
  const r = document.documentElement; r.dataset.dkReject = REJECT; r.dataset.dkReady = 'reject';
  console.error('[deck] REJECTED: ' + REJECT);
  document.body.innerHTML = '';
  const d = document.createElement('div'); d.setAttribute('role', 'alert');
  d.style.cssText = 'font:16px/1.7 system-ui,sans-serif;color:#f3f0e8;background:#0b0c0e;min-height:100vh;padding:48px;white-space:pre-wrap';
  d.textContent = 'PPT Visual Art Director · 画幅被拒绝（E-CANVAS）\n\n' + REJECT;
  document.body.append(d);
}
/* Design Mode：整稿纵向铺开，每页 1280×720 等比缩放到窗口宽度；G 切换网格与 96px 安全边距参考线；动效随滚动进入视口触发（不改变版式）。 */
function designMode() {
  const r = document.documentElement; r.classList.add('dk-design');
  const mkGuides = (s) => { const g = document.createElement('div'); g.className = 'dk-guides'; g.setAttribute('aria-hidden', 'true'); s.append(g); };
  slides.forEach((s, i) => { s.dataset.dkIndex = i + 1; mkGuides(s); });
  document.addEventListener('keydown', (e) => { if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return; if (e.key === 'g' || e.key === 'G') r.classList.toggle('dk-show-guides'); });   // v38：输入控件与浏览器快捷键不被参考线开关抢占
  let vis = -1;
  /* v36：Design Mode 也提供 window.Deck 的最小公共面（mode / count / index / errors / reducedMotion / registerMotion / show）并派发 deck:ready，
     作者脚本（Deck.registerMotion 的 Canvas/WebGL/GSAP 场景）因此在三种模式下行为一致：进入视口 → replay（reduced-motion 则 freeze），离开视口 → pause。 */
  const io = new IntersectionObserver((ents) => ents.forEach((en) => {
    const s = en.target;
    if (en.isIntersecting) { settle(s); enterMotion(s); vis = slides.indexOf(s); lifeEnter(s, false); } else lifeLeave(s);
  }), { threshold: .55 });
  slides.forEach((s) => io.observe(s));
  window.Deck = { get count() { return slides.length; }, get page() { return { ...PAGE }; }, get index() { return vis; }, get errors() { return errors; }, get reducedMotion() { return RM; }, get mode() { return MODE; }, get contract() { return CONTRACT; },
    motion: { available: false }, registerMotion, show(i) { slides[i]?.scrollIntoView({ block: 'center' }); },
    freezeState: (i) => slides[i] ? freezeSnapshot(slides[i]) : null, freezeStats: (i) => slides[i] ? { ...stat(slides[i]) } : null,
    settle: (i, o) => settleSlide(i, o), settleSlide: (i, o) => settleSlide(i, o), whenIdle: (i, o) => whenIdle(i ?? Math.max(vis, 0), o) };
  r.dataset.dkReady = '1';
  document.dispatchEvent(new CustomEvent('deck:ready'));
}
function build() {
  const root0 = $('.deck') || document.body;
  slides = $$('.slide', root0);
  if (!slides.length) return;
  document.documentElement.dataset.dkMode = MODE;
  if (REJECT) return reject();
  if (DESIGN) return designMode();
  document.documentElement.classList.add('dk-js'); if (EXPORT) document.documentElement.classList.add('dk-export');
  const mk = (tag, cls, parent = document.body, html = '') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; parent.append(e); return e; };
  const vp = vp0 = mk('div', 'dk-viewport'); fit = mk('div', 'dk-fit', vp); stage = mk('div', 'dk-stage', fit); stage.tabIndex = -1;   // 画布焦点：点击舞台获得，键盘仍是全局契约
  stage.setAttribute('role', 'region'); stage.setAttribute('aria-roledescription', 'presentation'); stage.setAttribute('aria-label', document.title);
  slides.forEach((s, i) => { stage.append(s); s.setAttribute('role', 'group'); s.setAttribute('aria-roledescription', 'slide'); s.setAttribute('aria-label', `${i + 1} / ${slides.length}`); maxStep[i] = Math.max(0, ...$$('[data-step]', s).map(e => +e.dataset.step || 0)); });
  if (root0 !== document.body) root0.remove();
  progress = mk('div', 'dk-progress', document.body, '<i></i>');
  progress.setAttribute('role', 'progressbar'); progress.setAttribute('aria-label', '演示进度（点击定位）'); progress.setAttribute('aria-valuemin', 1);
  progress.addEventListener('click', (e) => { const r = progress.getBoundingClientRect(); go(Math.min(slides.length - 1, Math.max(0, Math.floor((e.clientX - r.left) / r.width * slides.length)))); });
  bar = mk('div', 'dk-bar', document.body, `<button data-a="prev" aria-label="上一步（←）">◀</button><div class="dk-dots" role="tablist" aria-label="页面导航"></div><label class="dk-count"><input class="dk-goto" inputmode="numeric" autocomplete="off" aria-label="跳转到页码（输入后 Enter）"><span class="dk-total"></span></label><button data-a="next" aria-label="下一步（→）">▶</button><button data-a="mo" aria-label="暂停动效" aria-pressed="false" hidden>⏸</button><button data-a="re" aria-label="重播动效" hidden>↻</button><button data-a="ov" aria-label="总览（O）">▦</button><button data-a="pn" aria-label="演讲者面板（P）">✎</button><button data-a="dl" aria-label="下载可编辑 PPTX / 不可编辑 PPTX / PDF（D）" aria-haspopup="dialog" aria-expanded="false">⇩</button><button data-a="fs" aria-label="全屏（F）" aria-pressed="false">⛶</button><button data-a="help" aria-label="快捷键（?）">?</button>`);
  dots = $('.dk-dots', bar); gotoIn = $('.dk-goto', bar); gotoTotal = $('.dk-total', bar);
  gotoIn.addEventListener('focus', () => gotoIn.select());
  gotoIn.addEventListener('input', () => { gotoIn.value = gotoIn.value.replace(/\D/g, '').slice(0, 4); });
  gotoIn.addEventListener('keydown', (e) => {   // 页码输入：Enter 跳转，Esc 放弃；不触发演示快捷键（key() 忽略 INPUT）
    if (e.key === 'Enter') { e.preventDefault(); const v = parseInt(gotoIn.value, 10); gotoIn.blur(); if (v >= 1 && v <= slides.length) go(v - 1); else toast(`页码范围 1–${slides.length}`); ui(); stage.focus({ preventScroll: true }); }
    else if (e.key === 'Escape') { e.preventDefault(); gotoIn.blur(); ui(); stage.focus({ preventScroll: true }); }
  });
  slides.forEach((s, k) => { const b = document.createElement('button'); b.setAttribute('aria-label', `跳到第 ${k + 1} 页：${titleOf(s)}`); b.onclick = () => go(k, { dir: k >= cur ? 1 : -1 }); dots.append(b); });
  overview = mk('div', 'dk-overview'); overview.setAttribute('role', 'dialog'); overview.setAttribute('aria-label', '页面总览');
  panel = mk('aside', 'dk-panel', document.body, '<h2>演讲者面板</h2><div class="dk-timer">00:00</div><h2>备注</h2><div class="dk-notes"></div><h2>下一页</h2><div class="dk-next"></div><div class="dk-step" style="opacity:.7"></div>');
  help = mk('div', 'dk-help', document.body, '<kbd>→</kbd> <kbd>空格</kbd> 下一步 · <kbd>←</kbd> 上一步 · 滚轮 / 触控板 / 滑动同样翻页<br><kbd>数字+Enter</kbd> 跳页 · <kbd>Home</kbd>/<kbd>End</kbd> · 双击空白处全屏<br><kbd>O</kbd> 总览 · <kbd>D</kbd> 下载 · <kbd>P</kbd> 演讲者 · <kbd>T</kbd> 计时清零<br><kbd>F</kbd> 全屏（鼠标移动或移到底部唤出工具栏）· <kbd>B</kbd> 黑屏 · <kbd>Esc</kbd> 关闭');
  dlp = mk('div', 'dk-dl', document.body, '<h2>下载 · 静态终态交付</h2><div class="dk-dl-body"></div>');
  dlp.setAttribute('role', 'dialog'); dlp.setAttribute('aria-label', '下载可编辑 PPTX、不可编辑 PPTX 与 PDF');
  dlp.addEventListener('click', (e) => e.stopPropagation()); dlp.addEventListener('dblclick', (e) => e.stopPropagation());
  toastEl = mk('div', 'dk-toast'); toastEl.setAttribute('role', 'status');
  black = mk('div', 'dk-black'); live = mk('div', 'dk-live'); live.setAttribute('aria-live', 'polite');
  bar.onclick = (e) => { const a = e.target.closest('button')?.dataset.a; ({ prev: () => nav(-1, 'button'), next: () => nav(1, 'button'), mo: () => motionCmd('toggle'), re: () => motionCmd('replay'), ov: () => openOverview(), pn: togglePanel, fs: fullscreen, help: () => toggle(help), dl: () => toggleDl() })[a]?.(); };
  document.addEventListener('keydown', key);
  if (!EXPORT) {
    new ResizeObserver(resize).observe(vp);                    // 视口真实尺寸变化（含进入/退出全屏、旋转、地址栏）→ 缩放，不依赖事件先后
    addEventListener('resize', resize); addEventListener('orientationchange', () => { resize(); setTimeout(resize, 250); });
    document.addEventListener('fullscreenchange', onFullscreenChange); document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    document.addEventListener('fullscreenerror', () => toast('全屏被浏览器拒绝'));
    vp.addEventListener('wheel', onWheel, { passive: false });
    vp.addEventListener('pointerenter', () => { if (self !== top) { try { window.focus(); } catch (_) {} } });   // 嵌入 iframe：指针进入画布即获得键盘焦点（父页不会先截获按键）
    bindTouch(); bindClicks();
    addEventListener('popstate', fromHash); addEventListener('hashchange', fromHash);
    addEventListener('pointermove', onPointerMove, { passive: true });
    addEventListener('pointerdown', (e) => { pointerDown = true; hotZone = e.clientY > innerHeight - HOT_PX; wake(); }, { passive: true });
    ['pointerup', 'pointercancel'].forEach((ev) => addEventListener(ev, () => { pointerDown = false; wake(); }, { passive: true }));
    document.addEventListener('pointerleave', () => { hotZone = false; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Tab') wake(); });          // 键盘进入工具栏：显示
    document.addEventListener('focusin', (e) => { if (bar.contains(e.target) && e.target.matches(':focus-visible')) wake(); });
    addEventListener('blur', () => { clearTimeout(idleT); pointerDown = false; hotZone = false; });             // 失焦：不计时、不卡住按下状态
    addEventListener('focus', () => { resize(); wake(); });
    const mo = new MutationObserver(() => { if (isOpen(overview) || isOpen(panel) || isOpen(help) || isOpen(dlp)) wake(); });   // 只观察面板自身：wake() 改的是工具栏/根节点，不会自触发
    [overview, panel, help, dlp].forEach((el) => mo.observe(el, { attributes: true, attributeFilter: ['class'] }));
  }
  addEventListener('error', fail);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(idleT); wheel.acc = 0; lifeLeave(slides[cur]); return; }                      // 隐藏标签页：停止渲染循环
    if (MC.has(slides[cur]) && !RM && !mPaused) MCall(slides[cur], 'play');
    resize(); trans.forEach(a => { try { a.finish(); } catch (_) {} }); wake();              // 标签页切回：恢复布局，转场收尾，工具栏短暂出现后再淡出
  });
  setInterval(clock, 1000);
  resize();
  const h = parseInt(location.hash.slice(1), 10), saved = +((() => { try { return EXPORT ? 0 : localStorage.getItem('dk:' + location.pathname); } catch (_) { return 0; } })() || 0);
  const start = EXPORT ? 0 : (h ? h - 1 : saved);
  (document.fonts?.ready || Promise.resolve()).then(() => { resize(); go(start, { instant: true, force: true, hist: 'replace', defer: EXPORT }); document.documentElement.dataset.dkReady = '1'; if (!EXPORT) wake(); });
  window.Deck = {
    get count() { return slides.length; }, get page() { return { ...PAGE }; }, get index() { return cur; }, get errors() { return errors; }, get maxStep() { return maxStep.slice(); }, get immersive() { return isImmersive(); },
    get chromeHidden() { return bar.classList.contains('is-idle'); }, get busy() { return performance.now() < busyUntil; }, get step() { return step; },
    /* 当前页动效状态计数（审计与无障碍读取）：hidden 不计，pending = 等待下一次点击揭示 */
    get motionStates() { const o = {}; $$('[data-m]', slides[cur] || document).forEach(e => { const k = e.dataset.mstate || 'visible'; o[k] = (o[k] || 0) + 1; }); return o; },
    get overviewOpen() { return isOpen(overview); }, get paused() { return mPaused; }, get reducedMotion() { return RM; }, get mode() { return MODE; }, get contract() { return CONTRACT; },
    /* 动效控制：available 仅在本页确有可控动效时为 true；registerMotion 为作者自写 GSAP/Canvas/Three.js 的真实控制接口 */
    motion: { get available() { return !!ctlOf(slides[cur]); }, pause: () => motionCmd('pause'), play: () => motionCmd('play'), replay: () => motionCmd('replay') }, registerMotion,
    download: { open: () => toggleDl(true), close: () => toggleDl(false), export: (id) => dlExport(id), get state() { return DL.sess ? DL.sess.formats.map((f) => ({ id: f.id, status: f.status, verdict: f.verdict || null })) : null; } },
    go, next: () => nav(1, 'api'), prev: () => nav(-1, 'api'), nav, fullscreen,
    /* export/QA: show slide i instantly in its final state (all builds visible, no motion) */
    show(i, o = {}) { return navigate(i, o); },
    /* v41：唯一的终态入口 settle(i, {timeout, force}) —— 导航(defer) → 字体/图片就绪 → 恰好一次 freezeScene → 等待终态 → 帧级探测 → 返回冻结记录（schemas freeze_record）。settleSlide = 别名。 */
    settle: (i, o) => settleSlide(i, o), settleSlide: (i, o) => settleSlide(i, o), whenIdle: (i, o) => whenIdle(i ?? cur, o),
    freezeState: (i) => slides[i] ? freezeSnapshot(slides[i]) : null, freezeStats: (i) => slides[i] ? { ...stat(slides[i]) } : null,
  };
  document.dispatchEvent(new CustomEvent('deck:ready'));   // 作者脚本早于 build 运行时：在此事件里调用 Deck.registerMotion
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
