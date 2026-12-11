/* PPT Visual Art Director · DOM extractor 45.0.0（Chromium 内运行的测量脚本，不是第二套服务端运行时）
   把「当前已定格的那一页」读成与 schemas/deck.schema.json $defs.extract 同构的节点表，坐标统一在 1280×720 画布内。
   原则：能原生就原生（文字 / 形状 / 线性渐变 / 图片 / 表格 / 图表）；不能原生的才局部栅格，并写明 reason（导出报告披露）。
   栅格层不由本脚本截图：这里只给元素打 data-dkx 标记，由 browser.py 按 layer_id 隔离截图（own / deep / shadow 三种模式）。 */
(() => {
  'use strict';
  const PG = window.Deck && window.Deck.page;            // v37：画幅只在 deck.js 定义（Python 另有 CANVAS_W/H，由 browser.check_contract 实测对齐）；不再在此第三处硬编码
  if (!PG) throw new Error('E-RUNTIME extract.js 需要先加载 deck.js（window.Deck.page 是画幅的唯一 JS 来源）');
  const CW = PG.width_px, CH = PG.height_px;
  const ctx2d = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
  const r2 = (v) => Math.round(v * 100) / 100;

  function color(css) {            // → {hex:'RRGGBB', a:0..1}；rgb()/rgba() 直接解析，其余语法（oklch、color()…）经 canvas 转 sRGB
    if (!css || css === 'transparent') return { hex: '000000', a: 0 };
    const m = /^rgba?\(([^)]+)\)$/.exec(css);
    let p;
    if (m && !m[1].includes('from')) { p = m[1].split(/[ ,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) * 2.55 : parseFloat(x))); if (p.length > 3 && m[1].includes('%')) p[3] = p[3] > 1 ? p[3] : p[3]; }
    else { ctx2d.clearRect(0, 0, 1, 1); ctx2d.fillStyle = '#000'; ctx2d.fillStyle = css; ctx2d.fillRect(0, 0, 1, 1); const d = ctx2d.getImageData(0, 0, 1, 1).data; p = [d[0], d[1], d[2], d[3] / 255]; }
    const a = p.length > 3 ? p[3] : 1;
    return { hex: p.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase(), a: r2(a) };
  }

  let S, SR, SC, nodes, problems, disclosures, seq, counters;
  const rel = (r) => ({ x: r2((r.left - SR.left) / SC), y: r2((r.top - SR.top) / SC), w: r2(r.width / SC), h: r2(r.height / SC) });
  const flag = (code, status, detail) => problems.push({ code, status, detail });
  const disclose = (code, detail) => { if (!disclosures.some((d) => d.code === code && d.detail === detail)) disclosures.push({ code, detail }); };

  function effOpacity(el) { let o = 1; for (let e = el; e; e = e.parentElement) { o *= num(getComputedStyle(e).opacity, 1); if (e === S) break; } return o; }
  function clipOf(el, r) {         // 与祖先 overflow 裁剪求交（含 slide 自身）
    let L = r.left, T = r.top, R = r.right, B = r.bottom;
    for (let e = el.parentElement; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (e === S || [cs.overflowX, cs.overflowY].some((o) => o !== 'visible')) { const a = e.getBoundingClientRect(); L = Math.max(L, a.left); T = Math.max(T, a.top); R = Math.min(R, a.right); B = Math.min(B, a.bottom); }
      if (e === S) break;
    }
    return { left: L, top: T, right: R, bottom: B, width: R - L, height: B - T };
  }
  function layer(el, mode, reason, rect, pad = 0) {
    const id = ++seq.layer; el.setAttribute('data-dkx', `${id}:${mode}`);
    const q = { left: rect.left - pad, top: rect.top - pad, width: rect.width + 2 * pad, height: rect.height + 2 * pad };
    q.right = q.left + q.width; q.bottom = q.top + q.height;
    const c = pad ? { left: Math.max(q.left, SR.left), top: Math.max(q.top, SR.top), right: Math.min(q.right, SR.right), bottom: Math.min(q.bottom, SR.bottom) } : q;
    c.width = c.right - c.left; c.height = c.bottom - c.top;
    if (c.width < 1 || c.height < 1) return;
    nodes.push({ kind: 'raster', layer_id: id, mode, reason, ...rel(c) });
    counters.raster++;
    // v33：每个局部图像层都必须披露（v32 只有 ::before/::after 与 box-shadow 披露，其余 raster 原因在报告里缺失）
    disclose('W-RASTER', `${reason}：<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}> 以局部图像进入可编辑 PPTX（${mode}）`);
  }
  function shadowPad(cs) {
    if (cs.boxShadow === 'none') return 0;
    let pad = 0;
    cs.boxShadow.split(/,(?![^(]*\))/).forEach((s) => { if (/inset/.test(s)) return; const n = (s.replace(/rgba?\([^)]*\)|oklch\([^)]*\)|color\([^)]*\)/g, '').match(/-?[\d.]+px/g) || []).map(parseFloat); pad = Math.max(pad, Math.abs(n[0] || 0) + Math.abs(n[1] || 0) + (n[2] || 0) + (n[3] || 0)); });
    return Math.ceil(pad);
  }
  function parseGradient(bg, el, w, h) {   // 只接受单个 linear-gradient；成功 → 原生渐变，否则 null（调用方栅格）
    const m = /^linear-gradient\((.*)\)$/s.exec(bg.trim());
    if (!m) return null;
    const parts = []; let depth = 0, cur = '';
    for (const ch of m[1]) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur.trim()); cur = ''; } else cur += ch; }
    parts.push(cur.trim());
    let angle = 180; const first = parts[0];
    if (/^-?[\d.]+deg$/.test(first)) { angle = parseFloat(first); parts.shift(); }
    else if (/^to /.test(first)) {
      const k = first.slice(3).trim().split(/\s+/).sort().join(' ');
      const map = { top: 0, right: 90, bottom: 180, left: 270, 'right top': 45, 'bottom right': 135, 'bottom left': 225, 'left top': 315 };
      if (!(k in map)) return null; angle = map[k]; parts.shift();
    } else if (/^-?[\d.]+(turn|rad|grad)$/.test(first)) return null;
    const stops = parts.map((p) => { const mm = /^(.*?)(?:\s+(-?[\d.]+)(%|px))?$/.exec(p); if (!mm) return null; const c = color(mm[1].trim()); let pos = mm[2] == null ? null : mm[3] === '%' ? parseFloat(mm[2]) / 100 : parseFloat(mm[2]) / (angle % 180 === 90 ? w : h); return { color: c.hex, alpha: c.a, pos }; });
    if (stops.some((s) => !s) || stops.length < 2) return null;
    stops[0].pos ??= 0; stops[stops.length - 1].pos ??= 1;
    for (let i = 1; i < stops.length - 1; i++) if (stops[i].pos == null) { let j = i; while (stops[j].pos == null) j++; const a = stops[i - 1].pos, b = stops[j].pos; for (let k = i; k < j; k++) stops[k].pos = a + (b - a) * (k - i + 1) / (j - i + 1); }
    stops.forEach((s) => { s.pos = r2(Math.max(0, Math.min(1, s.pos))); });
    return { type: 'linear', angle, stops };
  }
  const radiusPx = (cs, w, h) => { const v = cs.borderTopLeftRadius.split(' ')[0]; if (!v || v === '0px') return 0; return Math.min(v.endsWith('%') ? parseFloat(v) * Math.min(w, h) / 100 : parseFloat(v), Math.min(w, h) / 2); };
  const sides = ['Top', 'Right', 'Bottom', 'Left'];
  function borders(cs) { return sides.map((s) => { const w = num(cs['border' + s + 'Width']), st = cs['border' + s + 'Style']; if (!w || st === 'none' || st === 'hidden') return null; const c = color(cs['border' + s + 'Color']); return c.a ? { width: w, color: c.hex, alpha: c.a, dash: st === 'dashed' ? 'dash' : st === 'dotted' ? 'dot' : 'solid' } : null; }); }

  function fontOf(cs) { return cs.fontFamily.split(',').map((f) => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean); }
  function runStyle(el, cs, op) {
    const c = color(cs.color), td = cs.textDecorationLine || '';
    if (cs.textShadow !== 'none') disclose('W-FX', 'text-shadow 未导出到可编辑 PPTX（原生文本无该效果）');
    return { fonts: fontOf(cs), size_px: num(cs.fontSize, 16), bold: num(cs.fontWeight, 400) >= 600, italic: cs.fontStyle === 'italic', underline: td.includes('underline'), strike: td.includes('line-through'), color: c.hex, alpha: r2(c.a * op), spacing_px: cs.letterSpacing === 'normal' ? 0 : num(cs.letterSpacing) };
  }
  const isBlockLike = (cs) => !/^inline/.test(cs.display) || cs.position === 'absolute' || cs.position === 'fixed' || cs.float !== 'none';
  const hasVisualBox = (cs) => color(cs.backgroundColor).a > 0 || cs.backgroundImage !== 'none' || borders(cs).some(Boolean);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE']);
  const RASTER_TAGS = new Set(['CANVAS', 'VIDEO', 'IFRAME', 'OBJECT', 'EMBED']);

  /* ---------- 文字 ---------- */
  function emitSegment(owner, items, op, extra = {}) {
    const real = items.filter((i) => i.br || (i.node && i.node.data.trim().length));
    if (!real.length) return;
    const ocs = getComputedStyle(owner), pre = /^pre/.test(ocs.whiteSpace), runs = [];
    let L = Infinity, T = Infinity, R = -Infinity, B = -Infinity; const tops = new Set();
    items.forEach((it) => {
      if (it.br) { runs.push({ br: true }); return; }
      const cs = getComputedStyle(it.el);
      if (cs.visibility === 'hidden') return;
      let t = it.node.data; if (!pre) t = t.replace(/[ \t\r\n\f]+/g, ' ');
      if (cs.textTransform === 'uppercase') t = t.toUpperCase(); else if (cs.textTransform === 'lowercase') t = t.toLowerCase();
      if (!t.length) return;
      const rg = document.createRange(); rg.selectNodeContents(it.node);
      for (const q of rg.getClientRects()) { if (q.width < .5 || q.height < .5) continue; L = Math.min(L, q.left); T = Math.min(T, q.top); R = Math.max(R, q.right); B = Math.max(B, q.bottom); tops.add(Math.round(q.top / 3)); }
      runs.push({ t, ...runStyle(it.el, cs, op) });
    });
    if (!Number.isFinite(L)) return;
    const first = runs.find((r) => r.t != null); if (first) first.t = first.t.replace(/^ +/, ''); const last = [...runs].reverse().find((r) => r.t != null); if (last) last.t = last.t.replace(/ +$/, '');
    const clean = runs.filter((r) => r.br || r.t.length);
    if (!clean.length) return;
    const lh = ocs.lineHeight === 'normal' ? null : num(ocs.lineHeight);
    const lines = Math.max(1, tops.size), align = ({ center: 'center', right: 'right', end: ocs.direction === 'rtl' ? 'left' : 'right', justify: 'left' })[ocs.textAlign] || 'left';
    const ov = extra.override;
    if (!ov && lines > 1) {   // v38 W-ORPHAN：末行只剩 1 个字（孤字）。逐字取矩形、按行顶聚类；只报告事实，处理方式是改文案/主动断行（craft.md 二）
      const tops = [], chs = []; items.forEach((it) => { if (it.br || !it.node || getComputedStyle(it.el).visibility === 'hidden') return; const d = it.node.data; for (let i = 0; i < d.length && tops.length < 400; i++) { if (!d[i].trim()) continue; const rg = document.createRange(); rg.setStart(it.node, i); rg.setEnd(it.node, i + 1); const q = rg.getClientRects()[0]; if (q && q.width > .5) { tops.push(q.top); chs.push(d[i]); } } });
      const sample = () => clean.map((r) => r.t || '').join('').slice(0, 24);
      if (tops.length > 3) { const lastTop = Math.max(...tops); if (tops.filter((t) => lastTop - t < 3).length === 1) flag('W-ORPHAN', 'NOTE', `末行只有 1 个字（孤字）：${sample()}`); }
      /* v44.1 W-PUNCT：避头尾。行首出现闭合标点 / 行末出现开启标点（按字符行顶聚类，只报告事实；处理 = 手动断行或改文案，craft.md 二·中文细则） */
      let bad = 0; for (let i = 1; i < tops.length; i++) if (tops[i] - tops[i - 1] > 3) { if (/[，。、；：！？）」』】》〉”’％%]/.test(chs[i])) bad++; if (/[（「『【《〈“‘]/.test(chs[i - 1])) bad++; }
      if (bad) flag('W-PUNCT', 'NOTE', `${bad} 处标点违反避头尾（行首闭合标点 / 行末开启标点）：${sample()}`);
    }
    const box = ov ? rel(ov.rect) : rel({ left: L, top: T, width: R - L, height: B - T });
    if (!ov && (box.x < -2 || box.y < -2 || box.x + box.w > CW + 2 || box.y + box.h > CH + 2)) flag('E-OVERFLOW', 'BLOCK', `文字越出 1280×720 画布（信息会在 HTML 与导出中丢失）：${clean.map((r) => r.t || '').join('').slice(0, 24)}`);
    if (extra.marker && first) { const sz = first.size_px; clean.unshift({ ...first, t: extra.marker + ' ' }); box.x = r2(box.x - sz * 1.1); box.w = r2(box.w + sz * 1.1); }
    nodes.push({ kind: 'text', ...box, rot: ov ? ov.rot : 0, wrap: ov ? !/nowrap|^pre$/.test(ocs.whiteSpace) : lines > 1 && !/nowrap|^pre$/.test(ocs.whiteSpace), lines: ov ? 1 : lines, align, lh_px: ov ? null : lh, glyph_h_px: ov ? box.h : r2(box.h / lines), paragraphs: [{ align, runs: clean }] });
    counters.native++;
  }
  function walkInline(owner, op, extra) {   // 块容器内：连续行内内容 → 一个文本节点；块级子元素按近似绘制顺序（z-index / 定位）递归
    let seg = []; const blocks = [];
    const flush = () => {
      if (!seg.length) return;
      const its = []; seg.forEach((n) => { if (n.nodeType === 3) its.push({ node: n, el: owner }); else if (n.tagName === 'BR') its.push({ br: true }); else collectInto(n, its); });
      emitSegment(owner, its, op, extra || {}); extra = undefined; seg = [];
    };
    [...owner.childNodes].forEach((n, i) => {
      if (n.nodeType === 3) { seg.push(n); return; }
      if (n.nodeType !== 1 || SKIP.has(n.tagName)) return;
      if (n.tagName === 'BR') { seg.push(n); return; }
      const cs = getComputedStyle(n);
      if (cs.display === 'none') return;
      if (isBlockLike(cs) || RASTER_TAGS.has(n.tagName) || n.matches('img,svg,table,[data-chart]')) { flush(); blocks.push([n, i, zKey(n)]); }
      else { inlineBox(n, op); seg.push(n); }
    });
    flush();
    blocks.sort((a, b) => a[2] - b[2] || a[1] - b[1]).forEach((b) => visit(b[0]));
  }
  function inlineBox(n, op) { const cs = getComputedStyle(n); if (hasVisualBox(cs) && cs.display !== 'none') shapeFor(n, cs, n.getBoundingClientRect()); }
  function collectInto(el, out) {      // 行内元素 → items（保持各自样式）
    for (const n of el.childNodes) {
      if (n.nodeType === 3) out.push({ node: n, el });
      else if (n.nodeType === 1 && !SKIP.has(n.tagName)) { if (n.tagName === 'BR') out.push({ br: true }); else if (getComputedStyle(n).display !== 'none') { inlineBox(n, 1); collectInto(n, out); } }
    }
  }

  /* ---------- 形状 / 图片 / 表格 / 图表 ---------- */
  function shapeFor(el, cs, rect, rot = 0) {
    const op = effOpacity(el), bg = color(cs.backgroundColor), bd = borders(cs);
    const c = clipOf(el, rect); if (c.width < 1 || c.height < 1) return;
    const box = rel(c);
    if (cs.boxShadow !== 'none') {
      const pad = shadowPad(cs);
      if (pad) { layer(el, 'shadow', 'box-shadow', rect, pad); disclose('W-FX', 'box-shadow 以局部图像披露（形状本体仍为原生）'); }
      if (/inset/.test(cs.boxShadow)) disclose('W-FX', 'inset box-shadow 未导出');
    }
    if (cs.backdropFilter && cs.backdropFilter !== 'none') disclose('W-FX', 'backdrop-filter 未导出（保留半透明底色）');
    let fill = null;
    if (cs.backgroundImage !== 'none') {
      const g = parseGradient(cs.backgroundImage, el, box.w, box.h);
      if (g && (bg.a === 0 || g.stops.every((s) => s.alpha === 1))) fill = { ...g, stops: g.stops.map((s) => ({ ...s, alpha: r2(s.alpha * op) })) };
      else { layer(el, 'own', /url\(/.test(cs.backgroundImage) ? 'background-image' : 'complex-gradient', rect); return; }
    } else if (bg.a > 0) fill = { type: 'solid', color: bg.hex, alpha: r2(bg.a * op) };
    const uniform = bd.every((b) => b && JSON.stringify(b) === JSON.stringify(bd[0]));
    const rad = radiusPx(cs, box.w, box.h);
    if (!fill && !bd.some(Boolean)) return;
    const shape = rad >= Math.min(box.w, box.h) / 2 - .5 && Math.abs(box.w - box.h) < 1 ? 'ellipse' : rad > 0 ? 'roundRect' : 'rect';
    const line = uniform ? { color: bd[0].color, alpha: r2(bd[0].alpha * op), width_px: bd[0].width, dash: bd[0].dash } : null;
    nodes.push({ kind: 'shape', ...box, rot, shape, radius_px: r2(rad), fill, line });
    counters.native++;
    if (!uniform) bd.forEach((b, i) => { if (!b) return; const t = b.width; const q = i === 0 ? { x: box.x, y: box.y, w: box.w, h: t } : i === 2 ? { x: box.x, y: box.y + box.h - t, w: box.w, h: t } : i === 1 ? { x: box.x + box.w - t, y: box.y, w: t, h: box.h } : { x: box.x, y: box.y, w: t, h: box.h }; nodes.push({ kind: 'shape', ...q, rot: 0, shape: 'rect', radius_px: 0, fill: { type: 'solid', color: b.color, alpha: r2(b.alpha * op) }, line: null }); counters.native++; });
  }
  /* v40 object-position 完整解析：computed style 可能是 "100% 50%"、"calc(100% - 10px) 20px"、"right 10px bottom 20px"（未归一的关键字写法）、"left"（单值）。
     算法 = CSS Images 3：偏移 = 百分比 × (容器 − 绘制尺寸) + 长度；只含 px / % / calc(± 项)；无法解析 → W-OBJPOS-UNPARSED（披露，按 50% 50% 回退，不静默）。 */
  function splitTop(v) { const o = []; let d = 0, cur = ''; for (const ch of String(v).trim()) { if (ch === '(') d++; if (ch === ')') d--; if (/\s/.test(ch) && d === 0) { if (cur) o.push(cur); cur = ''; } else cur += ch; } if (cur) o.push(cur); return o; }
  function lenExpr(t, avail) {      // 返回 px 偏移；null = 无法解析。avail 已是 (容器 − 绘制尺寸)
    t = t.trim().replace(/^calc\((.*)\)$/, '$1').replace(/\s+/g, ' ');
    const terms = t.match(/[+-]?\s*\d*\.?\d+(?:e[+-]?\d+)?(?:px|%)?/gi); if (!terms || terms.join('').replace(/\s/g, '') !== t.replace(/\s/g, '')) return null;
    let sum = 0; for (const x of terms) { const m = x.replace(/\s/g, '').match(/^([+-]?[\d.]+(?:e[+-]?\d+)?)(px|%)?$/i); if (!m) return null; const n = parseFloat(m[1]); if (m[2] === '%') sum += avail * n / 100; else if (m[2] === 'px') sum += n; else if (n === 0) sum += 0; else return null; }
    return sum;
  }
  function objPos(raw, availW, availH) {
    const tk = splitTop(raw || '50% 50%'), isX = (t) => t === 'left' || t === 'right', isY = (t) => t === 'top' || t === 'bottom', isK = (t) => isX(t) || isY(t) || t === 'center';
    let X = null, Y = null;
    try {
      if (!tk.some(isK)) { X = { lit: tk[0] }; Y = { lit: tk[1] ?? '50%' }; }
      else if (tk.length <= 2) { let [a, b] = tk; if (b === undefined) b = 'center'; if (isY(a) || isX(b)) [a, b] = [b, a]; X = isK(a) ? { kw: a } : { lit: a }; Y = isK(b) ? { kw: b } : { lit: b }; }
      else { for (let i = 0; i < tk.length;) { const kw = tk[i++]; if (!isK(kw)) throw new Error('bad'); let off = null; if (i < tk.length && !isK(tk[i])) off = tk[i++]; if (isX(kw)) X = { kw, off }; else if (isY(kw)) Y = { kw, off }; else if (!X) X = { kw }; else Y = { kw }; } }
    } catch (_) { X = Y = null; }
    const ev = (g, avail) => {
      if (!g) return avail / 2; if (g.lit !== undefined) return lenExpr(g.lit, avail);
      const base = avail * ({ left: 0, top: 0, center: 50, right: 100, bottom: 100 }[g.kw]) / 100; if (g.off == null) return base;
      const o = lenExpr(g.off, avail); return o == null ? null : (g.kw === 'right' || g.kw === 'bottom' ? base - o : base + o);
    };
    const x = X || Y ? ev(X || { kw: 'center' }, availW) : null, y = X || Y ? ev(Y || { kw: 'center' }, availH) : null;
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) { flag('W-OBJPOS-UNPARSED', 'UNVERIFIED', `object-position 无法解析：${String(raw).slice(0, 80)}；已按 50% 50% 回退，PPTX 裁切可能与 HTML 不一致`); return { x: availW * 0.5, y: availH * 0.5, ok: false }; }
    return { x, y, ok: true };
  }
  function imageFor(el, cs, op) {
    const src = el.currentSrc || el.src;
    if (!el.complete || !el.naturalWidth) { flag('E-IMAGE', 'BLOCK', `图片未加载或损坏：${(src || '').slice(0, 80)}`); return; }
    const full = el.getBoundingClientRect();
    if (/\.svg([?#]|$)/i.test(src) || /^data:image\/svg/.test(src)) { layer(el, 'deep', 'svg-image', full); return; }
    const pl = num(cs.paddingLeft) + num(cs.borderLeftWidth), pt = num(cs.paddingTop) + num(cs.borderTopWidth), pr = num(cs.paddingRight) + num(cs.borderRightWidth), pb = num(cs.paddingBottom) + num(cs.borderBottomWidth);
    const bx = full.left + pl, by = full.top + pt, bw = full.width - pl - pr, bh = full.height - pt - pb, nw = el.naturalWidth, nh = el.naturalHeight;
    const fit = cs.objectFit;
    let s = fit === 'fill' ? null : fit === 'cover' ? Math.max(bw / nw, bh / nh) : fit === 'none' ? 1 : fit === 'scale-down' ? Math.min(1, bw / nw, bh / nh) : Math.min(bw / nw, bh / nh);
    const dw = s == null ? bw : nw * s, dh = s == null ? bh : nh * s;
    const op2 = objPos(cs.objectPosition, bw - dw, bh - dh), dx = bx + op2.x, dy = by + op2.y;   // v40：关键字 / % / px / calc 全部解析（含 3–4 值写法）
    const clip = clipOf(el, { left: Math.max(dx, bx), top: Math.max(dy, by), right: Math.min(dx + dw, bx + bw), bottom: Math.min(dy + dh, by + bh), width: 0, height: 0 });
    const vis = { l: Math.max(dx, bx, clip.left), t: Math.max(dy, by, clip.top), r: Math.min(dx + dw, bx + bw, clip.right), b: Math.min(dy + dh, by + bh, clip.bottom) };
    if (vis.r - vis.l < 1 || vis.b - vis.t < 1) return;
    const r5 = (v) => Math.round(Math.max(0, v) * 1e5) / 1e5, crop = { l: r5((vis.l - dx) / dw), t: r5((vis.t - dy) / dh), r: r5((dx + dw - vis.r) / dw), b: r5((dy + dh - vis.b) / dh) };   // v40：5 位小数（v39 为 2 位 = 最大 0.5% 裁切漂移）
    const rad = radiusPx(cs, full.width, full.height);
    if (cs.filter !== 'none' || cs.mixBlendMode !== 'normal') { layer(el, 'deep', 'image-filter', full); return; }
    nodes.push({ kind: 'image', ...rel({ left: vis.l, top: vis.t, width: vis.r - vis.l, height: vis.b - vis.t }), src, crop, radius_px: r2(rad), ellipse: rad >= Math.min(full.width, full.height) / 2 - .5 && Math.abs(full.width - full.height) < 1, alpha: r2(op), alt: el.alt || '', natural: [nw, nh], asset: assetOf(el) });
    counters.native++;
  }
  function assetOf(el) {
    const h = el.closest('[data-asset]'); let asset = null;
    if (h) { try { asset = JSON.parse(h.dataset.asset); } catch (_) { flag('E-ASSET', 'BLOCK', 'data-asset 不是合法 JSON'); } }
    return { data: asset, rights: el.closest('[data-rights]')?.dataset.rights || null, duty: el.closest('[data-duty]')?.dataset.duty || null, role: el.closest('[data-x-role]')?.dataset.xRole || null };
  }
  function tableFor(el, op) {
    const cells = [...el.querySelectorAll('th,td')]; if (!cells.length) return;
    const rects = cells.map((c) => c.getBoundingClientRect());
    const uniq = (a) => { const o = []; a.sort((p, q) => p - q).forEach((v) => { if (!o.length || v - o.at(-1) > 1) o.push(v); }); return o; };
    const xs = uniq(rects.flatMap((r) => [r.left, r.right])), ys = uniq(rects.flatMap((r) => [r.top, r.bottom]));
    const idx = (arr, v) => arr.findIndex((a) => Math.abs(a - v) <= 1);
    const out = cells.map((c, i) => {
      const r = rects[i], cs = getComputedStyle(c), ps = [];
      const saved = nodes.length; walkInline(c, op); const made = nodes.splice(saved).filter((n) => n.kind === 'text');
      made.forEach((n) => ps.push(...n.paragraphs));
      const bg = color(cs.backgroundColor), bd = borders(cs);
      return { r: idx(ys, r.top), c: idx(xs, r.left), rs: Math.max(1, idx(ys, r.bottom) - idx(ys, r.top)), cs: Math.max(1, idx(xs, r.right) - idx(xs, r.left)),
        fill: bg.a ? { color: bg.hex, alpha: r2(bg.a * op) } : null, paragraphs: ps, valign: cs.verticalAlign === 'middle' ? 'middle' : cs.verticalAlign === 'bottom' ? 'bottom' : 'top',
        pad: [num(cs.paddingLeft), num(cs.paddingTop), num(cs.paddingRight), num(cs.paddingBottom)], borders: bd.map((b) => (b ? { width: b.width, color: b.color, alpha: b.alpha } : null)) };
    });
    const tr = el.getBoundingClientRect();
    const px = (a) => a.map((v) => r2((v - (a === xs ? SR.left : SR.top)) / SC));
    nodes.push({ kind: 'table', ...rel(tr), xs: px(xs), ys: px(ys), cells: out });
    counters.native++;
  }
  function chartFor(el, op) {
    const err = el.dataset.chartError; let chart = null, resolved = null;
    try { chart = JSON.parse(el.dataset.chart); resolved = JSON.parse(el.dataset.dkResolved || 'null'); } catch (_) { /* 下面统一报错 */ }
    if (err || !chart || !resolved) { flag('E-CHART', 'BLOCK', `图表无法解析：${err || '缺少 data-dk-resolved（须加载 web/chart.js）'}`); return; }
    nodes.push({ kind: 'chart', ...rel(clipOf(el, el.getBoundingClientRect())), chart, resolved, alpha: r2(op) });
    counters.native++;
  }

  /* ---------- 遍历 ---------- */
  function transformKind(cs) {
    if (cs.transform === 'none') return 'none';
    const m = /^matrix\(([^)]+)\)$/.exec(cs.transform); if (!m) return 'complex';
    const [a, b, c, d] = m[1].split(',').map(Number);
    if (Math.abs(a - 1) < 1e-4 && Math.abs(b) < 1e-4 && Math.abs(c) < 1e-4 && Math.abs(d - 1) < 1e-4) return 'none';
    return Math.abs(a - d) < 1e-3 && Math.abs(b + c) < 1e-3 && Math.abs(a * a + b * b - 1) < 1e-3 ? 'rotate' : 'complex';
  }
  const zKey = (e) => { const cs = getComputedStyle(e); const z = cs.zIndex === 'auto' ? null : +cs.zIndex; if (cs.position === 'static' && cs.display !== 'flex' && cs.display !== 'grid') return 0; return z == null ? (cs.position === 'static' ? 0 : 1) : z < 0 ? -1 : 1 + z; };
  function visit(el) {
    if (el.nodeType !== 1 || SKIP.has(el.tagName)) return;
    if (el.matches('aside.notes,[data-export="skip"],.dk-guides')) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const op = effOpacity(el); if (op < .01) return;
    const rect = el.getBoundingClientRect();
    if ((rect.width < 1 || rect.height < 1) && !el.children.length && !el.textContent.trim()) return;
    if (el.dataset.export === 'raster') { layer(el, 'deep', 'author-declared', rect); return; }
    if (cs.backgroundClip === 'text' || cs.webkitBackgroundClip === 'text') { layer(el, 'deep', 'gradient-text', rect); return; }
    if (cs.filter !== 'none' || cs.mixBlendMode !== 'normal' || cs.clipPath !== 'none' || (cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none')) { layer(el, 'deep', 'css-effect', clipOf(el, rect)); disclose('W-RASTER', `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''}：filter / blend / clip-path / mask 以局部图像披露`); return; }
    const tk = transformKind(cs);
    if (tk === 'complex' || (tk === 'rotate' && el.children.length)) { layer(el, 'deep', 'transform', rect); return; }
    if (el.dataset.chart !== undefined) {
      let k = null; try { k = JSON.parse(el.dataset.dkResolved || 'null')?.kind; } catch (_) { /* chartFor 统一报错 */ }
      let rz = null; try { rz = JSON.parse(el.dataset.dkResolved || 'null'); } catch (_) { /* chartFor 统一报错 */ }
      if (rz && rz.raster) {            // 扩展图种：局部图像 + 数据旁路；读回 = SVG 标记数与 spec 数据点数一致
        const marks = [...el.querySelectorAll('[data-pt]')].reduce((a, m) => a + (+m.getAttribute('data-pt') || 1), 0);
        if (el.dataset.chartError || marks !== rz.sidecar_points) flag('E-CHART', 'BLOCK', `栅格图表与旁路数据不一致（${rz.kind}：SVG 标记 ${marks} ≠ spec ${rz.sidecar_points}）`);
        else { layer(el, 'deep', 'chart:' + rz.kind, clipOf(el, rect)); disclose('W-RASTER', `chart:${rz.kind} 以局部图像进入可编辑 PPTX；数据旁路 = data-chart（${marks} 个标记已读回）`); }
        return;
      }
      if (k !== 'table') { shapeFor(el, cs, rect); chartFor(el, op); return; }
    }
    if (el.tagName === 'svg' && el.hasAttribute('data-chart-spec')) {      // 作者手绘图表 SVG：必须带旁路数据（可解析 JSON，含 data.series）
      let sp = null; try { sp = JSON.parse(el.getAttribute('data-chart-spec')); } catch (_) { /* 下面报错 */ }
      if (!sp || !sp.data || !(sp.data.series || sp.data.rows)) flag('E-CHART', 'BLOCK', '手绘图表 SVG 的 data-chart-spec 无法解析或缺 data.series');
      else disclose('W-RASTER', `手绘图表 SVG（${sp.kind || '?'}）以局部图像进入；数据旁路 data-chart-spec 已登记`);
    }
    if (RASTER_TAGS.has(el.tagName) || el.tagName === 'svg' || el instanceof SVGElement) {
      const kind = el.tagName.toLowerCase(); layer(el, 'deep', kind, clipOf(el, rect));
      if (['canvas', 'video', 'iframe'].includes(kind)) counters.dynamic.push({ kind, freeze: el.dataset.freeze || sceneOf(el)?.freeze?.strategy || null, id: el.id || null });
      return;
    }
    if (el.tagName === 'IMG') { imageFor(el, cs, op); return; }
    if (el.tagName === 'TABLE') { shapeFor(el, cs, rect); tableFor(el, op); return; }
    if (hasPseudo(el)) { layer(el, 'own', 'pseudo-element', clipOf(el, rect)) }
    else if (tk === 'rotate') {          // 叶子元素的纯旋转：用未旋转的版面尺寸 + 旋转角，原生输出（文字与形状都带 rot）
      const w = el.offsetWidth * SC, h = el.offsetHeight * SC, cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2, ang = angleOf(cs);
      const un = { left: cx - w / 2, top: cy - h / 2, width: w, height: h, right: cx + w / 2, bottom: cy + h / 2 };
      if (hasVisualBox(cs)) shapeFor(el, cs, un, ang);
      if (el.textContent.trim()) emitSegment(el, [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => ({ node: n, el })), op, { override: { rect: un, rot: ang } });
      return;
    }
    else if (hasVisualBox(cs) || cs.boxShadow !== 'none') shapeFor(el, cs, rect, 0);
    let marker = null;
    if (cs.display === 'list-item' && cs.listStyleType !== 'none') { const sib = [...el.parentElement.children].filter((c) => getComputedStyle(c).display === 'list-item'); marker = el.parentElement.tagName === 'OL' ? sib.indexOf(el) + 1 + '.' : '•'; }
    walkInline(el, op, marker ? { marker } : undefined);
  }
  const angleOf = (cs) => { const m = /^matrix\(([^)]+)\)$/.exec(cs.transform); const [a, b] = m[1].split(',').map(Number); return r2(Math.atan2(b, a) * 180 / Math.PI); };
  function hasPseudo(el) { return ['::before', '::after'].some((p) => { const c = getComputedStyle(el, p); if (!c.content || c.content === 'none' || c.content === 'normal') return false; return c.display !== 'none' && (c.content !== '""' || color(c.backgroundColor).a > 0 || c.backgroundImage !== 'none' || borders(c).some(Boolean)); }); }

  /* 三维/空间场景契约（schemas/deck.schema.json#/$defs/scene）：作者把 data-scene='{json}' 写在 canvas 或其容器上；这里只解析与定位，校验在 Python 侧（同一份 Schema）。 */
  function sceneOf(el) { const h = el.closest('[data-scene]'); if (!h) return null; try { return JSON.parse(h.getAttribute('data-scene')); } catch (_) { return null; } }
  function scenes() {
    return [...S.querySelectorAll('[data-scene]')].map((el) => {
      let sc; try { sc = JSON.parse(el.getAttribute('data-scene')); } catch (e) { problems.push({ code: 'E-SCENE', status: 'BLOCK', detail: 'data-scene 不是合法 JSON：' + e.message }); return null; }
      const po = sc && typeof sc.poster === 'string' && sc.poster ? new URL(sc.poster, document.baseURI).href : null;
      return { scene: sc, element: el.tagName.toLowerCase() + (el.id ? '#' + el.id : ''), poster_url: po, freeze_attr: el.dataset.freeze || null };
    }).filter(Boolean);
  }

  function resources() {
    return [...S.querySelectorAll('img,video,source,[style*="url("]')].map((e) => e.currentSrc || e.src || (/url\(["']?([^"')]+)/.exec(e.getAttribute('style') || '') || [])[1]).filter(Boolean);
  }

  window.DKExtract = {
    clear() { document.querySelectorAll('[data-dkx]').forEach((e) => e.removeAttribute('data-dkx')); },
    run(index) {
      const slides = [...document.querySelectorAll('.slide')]; S = slides[index];
      if (!S) throw new Error('no slide ' + index);
      this.clear();
      SR = S.getBoundingClientRect(); SC = SR.width / CW;
      nodes = []; problems = []; disclosures = []; seq = { layer: 0 }; counters = { native: 0, raster: 0, dynamic: [] };
      const size = { w: S.offsetWidth, h: S.offsetHeight, scale: r2(SC) };
      visit(S);
      const t = S.querySelector('h1,h2,[data-title]');
      const note = S.querySelector('aside.notes');
      return {
        index, size, role: S.dataset.role || null, claim: S.dataset.claim || null, density: S.dataset.density || null, weight: S.dataset.weight || null, motion: S.dataset.motion || null, fusion: S.dataset.fusion || null, rhythm: S.dataset.rhythm || null, relations: (S.dataset.relations || '').split(/\s+/).filter(Boolean), scenes: scenes(), title: t ? t.textContent.trim().replace(/\s+/g, ' ') : '', notes: (note ? note.textContent : S.dataset.notes || '').trim(),
        nodes, problems, disclosures, counters, resources: resources(),
        fonts: [...new Set(nodes.flatMap((n) => (n.kind === 'text' ? n.paragraphs.flatMap((p) => p.runs.filter((r) => r.fonts).map((r) => r.fonts[0])) : [])))],
      };
    },
  };
})();
