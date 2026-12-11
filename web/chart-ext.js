/* PPT Visual Art Director · chart-ext 45.0.0 —— 扩展图种：scatter（含气泡）｜slope｜dumbbell｜waterfall｜heatmap｜stacked-area
   纯函数 render(spec, theme) → { svg, resolved }；不读 DOM。文字宽度由 theme.measure(text, px) 注入（浏览器 = canvas measureText，Node 测试 = 固定度量）。
   与 PPTX 的关系：这六种在可编辑 PPTX 中一律「局部图像 + 数据旁路」（W-RASTER chart:<kind>；旁路数据 = data-chart 的 spec），不假装原生；bar/line/area/pie/donut/table 的原生映射仍在 chart.js。
   combo 不做：量级 + 比率请拆成两张分面图，或显式双轴（作者手绘 SVG + data-chart-spec）。
   数据标签：贪心避让，始终保留 首 / 末 / 极值 / 强调点；直标优先于图例。契约：schemas/deck.schema.json#/$defs/chart_spec。 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./color.js')); else root.DeckChartExt = factory(root.DeckColor); })(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const KINDS = ['scatter', 'slope', 'dumbbell', 'waterfall', 'heatmap', 'stacked-area'];
  const W = 640, FS = 20, MINUS = '−';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const r2 = (n) => Math.round(n * 100) / 100;
  const decOf = (x) => { const m = /(?:\.(\d+))?$/.exec(String(x)); return (m[1] || '').length; };
  function niceTicks(lo, hi, n) {                      // 1 / 2 / 2.5 / 5 × 10ⁿ，约 n 格
    if (hi === lo) { hi = lo + 1; }
    const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p, step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
    const a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step, t = [];
    for (let v = a; v <= b + step / 2; v += step) t.push(r2(v * 1e6) / 1e6);
    return { lo: a, hi: b, step, ticks: t };
  }
  function fmt(v, dec, o) {                             // 千分位、统一小数位、负号 −、可选 万 / 亿
    let s = v, suf = '';
    if (o.zh) { const a = Math.abs(v); if (a >= 1e8) { s = v / 1e8; suf = '亿'; } else if (a >= 1e4) { s = v / 1e4; suf = '万'; } }
    const t = Math.abs(s).toFixed(dec), [i, f] = t.split('.');
    return (s < 0 && +t !== 0 ? MINUS : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '') + suf + (o.unit || '');
  }
  function placeLabels(items, bounds, fs, measure, obstacles) {   // 贪心：优先级高者先放；must 项冲突时取重叠最少的位置，其余项冲突即舍
    const placed = obstacles.slice(), out = []; let dropped = 0;
    items.slice().sort((a, b) => b.prio - a.prio).forEach((it) => {
      const w = measure(it.text, fs), spots = it.spots || [[8, -6, 'start'], [-8, -6, 'end'], [0, -fs * .8, 'middle'], [0, fs * 1.1, 'middle'], [8, fs * .9, 'start'], [-8, fs * .9, 'end']];
      let best = null;
      for (const [dx, dy, an] of spots) {
        const x = it.x + dx, y = it.y + dy, x0 = an === 'start' ? x : an === 'end' ? x - w : x - w / 2, r = { x0, y0: y - fs * .8, x1: x0 + w, y1: y + fs * .25 };
        if (r.x0 < bounds.x0 || r.x1 > bounds.x1 || r.y0 < bounds.y0 || r.y1 > bounds.y1) continue;
        const hit = placed.filter((p) => !(r.x1 <= p.x0 || r.x0 >= p.x1 || r.y1 <= p.y0 || r.y0 >= p.y1)).length;
        if (!best || hit < best.hit) best = { x, y, an, r, hit };
        if (!hit) break;
      }
      if (!best || (best.hit && !it.must)) { dropped++; return; }
      placed.push(best.r); out.push({ ...it, ...best });
    });
    return { out, dropped };
  }

  function render(spec, theme) {
    const kind = spec.kind, d = spec.data || {}, H = theme.h || 360, S = theme.surface, ink = theme.ink, M = theme.measure;
    if (!KINDS.includes(kind)) throw new Error('chart-ext 不支持 ' + kind);
    const unit = spec.unit || '', zh = spec.magnitude === 'zh';
    const series = d.series || [];
    if (!series.length) throw new Error(kind + ' 需要 data.series');
    const ids = series.map((s) => s.id || s.name);
    if (new Set(ids).size !== ids.length) throw new Error('系列 id / 名称重名');
    const hl = new Set(spec.highlight || []), hasHl = hl.size > 0;
    const colors = {}, issues = [];
    ids.forEach((id, i) => { colors[id] = theme.color(id, i); });
    const isOn = (id) => !hasHl || hl.has(id);
    const mute = (c) => { for (const t of [.62, .54, .46, .38, .3]) { const m = C.mix(c, S, t); if (C.contrast(m, S) >= C.CHECK.muted) return m; } return C.mix(c, S, .3); };
    const fill = (id) => (isOn(id) ? colors[id] : mute(colors[id]));
    const bad = ids.filter((id) => C.contrast(colors[id], S) < C.CHECK.muted); if (bad.length) throw new Error(`series colour of ${bad.join(', ')} is below ${C.CHECK.muted}:1 on surface ${S}`);
    const allVals = [];
    const dec = spec.decimals ?? Math.min(2, Math.max(0, ...series.flatMap((s) => (s.values || (s.points || []).flatMap((p) => [p.x, p.y])).map((v) => (typeof v === 'number' ? decOf(v) : 0)))));
    const F = (v) => fmt(v, dec, { zh, unit: '' }), FU = (v) => fmt(v, dec, { zh, unit });
    const L = { x0: 56, x1: W - 16, y0: 30, y1: H - 44 };
    let g = '', pts = 0, labelsShown = 0, labelsTotal = 0, axisInfo = {}, truncated = false;
    const txt = (x, y, s, o = {}) => `<text x="${r2(x)}" y="${r2(y)}" font-size="${o.z || FS}" fill="${o.fill || ink}" text-anchor="${o.an || 'start'}"${o.b ? ' font-weight="600"' : ''}${o.op ? ` fill-opacity="${o.op}"` : ''} paint-order="stroke" stroke="${S}" stroke-width="${o.sw ?? 4}" stroke-linejoin="round">${esc(s)}</text>`;
    const grid = (ticks, P, horizontal) => ticks.map((t) => horizontal
      ? `<line x1="${L.x0}" x2="${L.x1}" y1="${r2(P(t))}" y2="${r2(P(t))}" stroke="${ink}" stroke-opacity=".12"/>${txt(L.x0 - 8, P(t) + 7, F(t), { an: 'end', sw: 0, op: .7 })}`
      : `<line y1="${L.y0}" y2="${L.y1}" x1="${r2(P(t))}" x2="${r2(P(t))}" stroke="${ink}" stroke-opacity=".12"/>${txt(P(t), L.y1 + 26, F(t), { an: 'middle', sw: 0, op: .7 })}`).join('');
    const axisFor = (vals, ax, needZero) => {       // nice ticks；needZero 且不从 0 起必须声明 truncated
      const a = ax || {}; let lo = a.min ?? Math.min(...vals), hi = a.max ?? Math.max(...vals);
      if (needZero && a.min === undefined) lo = Math.min(0, lo);
      if (needZero && lo > 0 && !a.truncated) throw new Error(`${kind} 数值轴不从 0 起（min=${lo}）：确需截轴请写 value_axis.truncated:true`);
      if (a.min !== undefined && needZero && lo > 0) truncated = true;
      if (vals.some((v) => v < lo || v > hi)) throw new Error('数据被轴范围裁切（min / max 之外有数据）');
      const t = niceTicks(lo, hi, 4); return a.min !== undefined || a.max !== undefined ? { ...t, lo: a.min ?? t.lo, hi: a.max ?? t.hi } : t;
    };
    const refs = (P, horizontal) => (spec.reference || []).map((r) => `<line ${horizontal ? `x1="${L.x0}" x2="${L.x1}" y1="${r2(P(r.value))}" y2="${r2(P(r.value))}"` : `y1="${L.y0}" y2="${L.y1}" x1="${r2(P(r.value))}" x2="${r2(P(r.value))}"`} stroke="${ink}" stroke-opacity=".6" stroke-dasharray="6 4"/>${r.label ? txt(L.x1, P(r.value) - 6, r.label, { an: 'end', z: 18 }) : ''}`).join('');
    const direct = (items, obstacles) => { labelsTotal += items.length; const { out, dropped } = placeLabels(items, { x0: 0, y0: 0, x1: W, y1: H }, FS, M, obstacles); labelsShown += out.length; return out.map((o) => txt(o.x, o.y, o.text, { an: o.an, b: o.b, fill: o.fill })).join('') + (dropped ? '' : ''); };

    if (kind === 'scatter') {
      const ptsAll = series.flatMap((s) => (s.points || []).map((p) => ({ s, p })));
      if (!ptsAll.length) throw new Error('scatter 需要 points');
      const xa = spec.x_axis || {}, ya = spec.y_axis || spec.value_axis || {}, scaleX = xa.scale || 'linear';
      const tv = (v) => (scaleX === 'time' && typeof v === 'string' ? Date.parse(v) : v);
      const X = ptsAll.map(({ p }) => tv(p.x)), Y = ptsAll.map(({ p }) => p.y);
      if (scaleX === 'log' && X.some((v) => v <= 0)) throw new Error('对数轴要求 x > 0');
      const xs = scaleX === 'log' ? X.map(Math.log10) : X;
      const ax = axisFor(xs, scaleX === 'log' ? {} : xa, false), ay = axisFor(Y, ya, false);
      const PX = (v) => L.x0 + ((scaleX === 'log' ? Math.log10(v) : v) - ax.lo) / (ax.hi - ax.lo) * (L.x1 - L.x0), PY = (v) => L.y1 - (v - ay.lo) / (ay.hi - ay.lo) * (L.y1 - L.y0);
      const rmax = Math.max(0, ...ptsAll.map(({ p }) => p.r || 0)), RR = (r) => (rmax ? 5 + 17 * Math.sqrt(r / rmax) : 6);      // 气泡面积 ∝ 数值
      g += grid(ay.ticks, PY, true);
      const xt = scaleX === 'log' ? ax.ticks.map((t) => ({ t, v: 10 ** t })) : ax.ticks.map((t) => ({ t, v: t }));
      g += xt.map(({ t, v }) => { const px = L.x0 + (t - ax.lo) / (ax.hi - ax.lo) * (L.x1 - L.x0); return `<line y1="${L.y0}" y2="${L.y1}" x1="${r2(px)}" x2="${r2(px)}" stroke="${ink}" stroke-opacity=".12"/>${txt(px, L.y1 + 26, scaleX === 'time' ? new Date(v).getUTCFullYear() + '' : (scaleX === 'log' ? F(v) : F(v)), { an: 'middle', sw: 0, op: .7 })}`; }).join('');
      if (scaleX === 'log') g += txt(L.x1, L.y1 + 26 + 0, '', {}) + txt(L.x0, L.y0 - 8, '对数轴', { z: 18, sw: 0, op: .7 });
      const items = [], obst = [];
      ptsAll.slice().sort((a, b) => (isOn(b.s.id || b.s.name) ? 1 : 0) - (isOn(a.s.id || a.s.name) ? 1 : 0)).forEach(({ s, p }) => {
        const id = s.id || s.name, x = PX(tv(p.x)), y = PY(p.y), rr = RR(p.r || 0);
        g += `<circle data-pt cx="${r2(x)}" cy="${r2(y)}" r="${r2(rr)}" fill="${fill(id)}" fill-opacity="${p.r ? .72 : 1}" stroke="${S}" stroke-width="1.5"><title>${esc((p.label || s.name) + ': ' + p.x + ', ' + p.y + (p.r ? ', ' + p.r : ''))}</title></circle>`; pts++;
        obst.push({ x0: x - rr, y0: y - rr, x1: x + rr, y1: y + rr });
        if (p.label) items.push({ x, y, text: p.label, prio: (isOn(id) ? 5 : 1) + (hl.has(p.label) ? 5 : 0), must: hl.has(id) || hl.has(p.label), b: isOn(id) && hasHl, spots: [[rr + 4, 6, 'start'], [-rr - 4, 6, 'end'], [0, -rr - 6, 'middle'], [0, rr + FS, 'middle']] });
      });
      if (series.length > 1) { const first = new Map(); ptsAll.forEach(({ s, p }) => { const id = s.id || s.name; if (!first.has(id)) first.set(id, { s, p }); }); first.forEach(({ s, p }, id) => items.push({ x: PX(tv(p.x)), y: PY(p.y), text: s.name, prio: 8, must: true, b: true, fill: isOn(id) ? colors[id] : ink, spots: [[10, -10, 'start'], [-10, -10, 'end'], [0, -24, 'middle']] })); }
      g += refs(PY, true) + direct(items, obst);
      axisInfo = { x: { min: ax.lo, max: ax.hi, scale: scaleX }, y: { min: ay.lo, max: ay.hi } };
    }

    if (kind === 'slope' || kind === 'dumbbell') {
      const cats = (d.categories || []).map(String); if (!cats.length) throw new Error(kind + ' 需要 categories');
      if (kind === 'slope' && cats.length !== 2) throw new Error('slope 恰好两个时间点（categories 长度 = 2）');
      if (kind === 'dumbbell' && series.length !== 2) throw new Error('dumbbell 恰好两个系列（起点、终点）');
      series.forEach((s) => { if ((s.values || []).length !== cats.length) throw new Error(`系列 ${s.name} 的 values 长度必须 = categories`); });
      const vals = series.flatMap((s) => s.values).filter((v) => v !== null); const ya = axisFor(vals, spec.value_axis, false);
      if (kind === 'slope') {
        const xa = L.x0 + 70, xb = L.x1 - 70, PY = (v) => L.y1 - (v - ya.lo) / (ya.hi - ya.lo) * (L.y1 - L.y0 - 10);
        g += `<line x1="${xa}" x2="${xa}" y1="${L.y0}" y2="${L.y1}" stroke="${ink}" stroke-opacity=".25"/><line x1="${xb}" x2="${xb}" y1="${L.y0}" y2="${L.y1}" stroke="${ink}" stroke-opacity=".25"/>` + txt(xa, L.y1 + 28, cats[0], { an: 'middle', sw: 0, b: true }) + txt(xb, L.y1 + 28, cats[1], { an: 'middle', sw: 0, b: true });
        const items = [], obst = [];
        series.forEach((s) => { const id = s.id || s.name, [a, b] = s.values; if (a === null || b === null) return; const on = isOn(id);
          g += `<line data-pt="2" x1="${xa}" y1="${r2(PY(a))}" x2="${xb}" y2="${r2(PY(b))}" stroke="${fill(id)}" stroke-width="${on ? 3.5 : 2}" stroke-linecap="round"/><circle cx="${xa}" cy="${r2(PY(a))}" r="${on ? 5 : 3.5}" fill="${fill(id)}"/><circle cx="${xb}" cy="${r2(PY(b))}" r="${on ? 5 : 3.5}" fill="${fill(id)}"/>`; pts += 2;
          items.push({ x: xa - 10, y: PY(a) + 6, text: `${s.name} ${FU(a)}`, prio: on ? 9 : 3, must: true, b: on && hasHl, spots: [[0, 0, 'end'], [0, -FS, 'end'], [0, FS, 'end']] }, { x: xb + 10, y: PY(b) + 6, text: FU(b), prio: on ? 9 : 3, must: true, b: on && hasHl, spots: [[0, 0, 'start'], [0, -FS, 'start'], [0, FS, 'start']] }); });
        g += direct(items, obst); axisInfo = { y: { min: ya.lo, max: ya.hi } };
      } else {
        const order = cats.map((c, i) => i).sort((i, j) => (series[1].values[j] - series[0].values[j]) - (series[1].values[i] - series[0].values[i]));   // 按差值排序
        const rowH = (L.y1 - L.y0) / cats.length, PX = (v) => L.x0 + 90 + (v - ya.lo) / (ya.hi - ya.lo) * (L.x1 - L.x0 - 170);
        g += ya.ticks.map((t) => `<line x1="${r2(PX(t))}" x2="${r2(PX(t))}" y1="${L.y0}" y2="${L.y1}" stroke="${ink}" stroke-opacity=".12"/>${txt(PX(t), L.y1 + 26, F(t), { an: 'middle', sw: 0, op: .7 })}`).join('');
        const items = [];
        order.forEach((ci, row) => { const y = L.y0 + rowH * (row + .5), a = series[0].values[ci], b = series[1].values[ci]; if (a === null || b === null) return;
          g += txt(L.x0 + 80, y + 7, cats[ci], { an: 'end', sw: 0 }) + `<line data-pt="2" x1="${r2(PX(a))}" x2="${r2(PX(b))}" y1="${r2(y)}" y2="${r2(y)}" stroke="${ink}" stroke-opacity=".35" stroke-width="3"/><circle cx="${r2(PX(a))}" cy="${r2(y)}" r="7" fill="${fill(ids[0])}"/><circle cx="${r2(PX(b))}" cy="${r2(y)}" r="7" fill="${fill(ids[1])}"/>`; pts += 2;
          const lo = Math.min(a, b) === a; items.push({ x: PX(a), y: y + 7, text: F(a), prio: 6, must: true, spots: [[lo ? -14 : 14, 0, lo ? 'end' : 'start']] }, { x: PX(b), y: y + 7, text: FU(b), prio: 6, must: true, spots: [[lo ? 14 : -14, 0, lo ? 'start' : 'end']] }); });
        g += direct(items, []) + txt(PX(ya.lo), L.y0 - 6, series[0].name, { fill: colors[ids[0]], b: true, sw: 0 }) + txt(L.x1, L.y0 - 6, series[1].name, { fill: colors[ids[1]], b: true, sw: 0, an: 'end' }); axisInfo = { x: { min: ya.lo, max: ya.hi } };
      }
    }

    if (kind === 'waterfall') {
      const cats = (d.categories || []).map(String), vals = series[0].values, tot = new Set(d.totals || []);
      if (cats.length !== vals.length) throw new Error('waterfall：values 长度必须 = categories');
      let run = 0; const bars = vals.map((v, i) => { const isT = tot.has(i), a = isT ? 0 : run, b = isT ? v : run + v; if (!isT) run = b; else run = v; return { a, b, v, isT, i }; });
      const ya = axisFor(bars.flatMap((x) => [x.a, x.b]).concat(0), spec.value_axis, true);
      const PY = (v) => L.y1 - (v - ya.lo) / (ya.hi - ya.lo) * (L.y1 - L.y0), bw = (L.x1 - L.x0) / cats.length, items = [];
      g += grid(ya.ticks, PY, true);
      bars.forEach((x) => { const cx = L.x0 + bw * (x.i + .5), up = x.v >= 0, col = x.isT ? ink : (up ? colors[ids[0]] : (theme.negative || mute(colors[ids[0]]))), y0 = Math.min(PY(x.a), PY(x.b)), h = Math.max(1, Math.abs(PY(x.a) - PY(x.b)));
        g += `<rect data-pt x="${r2(cx - bw * .32)}" y="${r2(y0)}" width="${r2(bw * .64)}" height="${r2(h)}" fill="${x.isT ? mute(ink) : col}"/>` + (x.i < bars.length - 1 ? `<line x1="${r2(cx + bw * .32)}" x2="${r2(cx + bw * .68)}" y1="${r2(PY(x.isT ? x.v : x.b))}" y2="${r2(PY(x.isT ? x.v : x.b))}" stroke="${ink}" stroke-opacity=".35"/>` : ''); pts++;
        g += txt(cx, L.y1 + 26, cats[x.i], { an: 'middle', sw: 0, z: 18 });
        items.push({ x: cx, y: y0 - 6, text: (x.isT ? '' : x.v > 0 ? '+' : '') + FU(x.v).replace('-', MINUS), prio: x.isT || x.i === 0 ? 9 : 5, must: true, an: 'middle', spots: [[0, 0, 'middle'], [0, -FS, 'middle']] }); });
      g += refs(PY, true) + direct(items, []); axisInfo = { y: { min: ya.lo, max: ya.hi } };
    }

    if (kind === 'heatmap') {
      const rows = d.rows || [], cols = (d.categories || []).map(String); if (!rows.length || !cols.length) throw new Error('heatmap 需要 categories（列）与 rows');
      const all = rows.flatMap((r) => { if (r.values.length !== cols.length) throw new Error(`行 ${r.name} 的 values 长度必须 = categories`); return r.values; }).filter((v) => v !== null);
      const lo = spec.value_axis?.min ?? Math.min(...all), hi = spec.value_axis?.max ?? Math.max(...all), base = colors[ids[0]] || colors[Object.keys(colors)[0]];
      const lw = Math.max(...rows.map((r) => M(r.name, FS))) + 12, cw = (L.x1 - L.x0 - lw + 40) / cols.length, rh = Math.min(48, (L.y1 - L.y0) / rows.length), x0 = L.x0 - 40 + lw;
      cols.forEach((c, j) => { g += txt(x0 + cw * (j + .5), L.y0 + 4 - 12 + 6, c, { an: 'middle', sw: 0, z: 18 }); });
      rows.forEach((r, i) => { const y = L.y0 + 14 + rh * i; g += txt(x0 - 8, y + rh / 2 + 7, r.name, { an: 'end', sw: 0 });
        r.values.forEach((v, j) => { if (v === null) { g += `<rect x="${r2(x0 + cw * j)}" y="${r2(y)}" width="${r2(cw - 2)}" height="${r2(rh - 2)}" fill="none" stroke="${ink}" stroke-opacity=".25" stroke-dasharray="3 3"/>`; return; }
          const t = hi === lo ? .5 : (v - lo) / (hi - lo), f = C.mix(S, base, .08 + .92 * t), tc = C.contrast(ink, f) >= C.contrast(S, f) ? ink : S; pts++;
          g += `<rect data-pt x="${r2(x0 + cw * j)}" y="${r2(y)}" width="${r2(cw - 2)}" height="${r2(rh - 2)}" fill="${f}"><title>${esc(r.name + ' / ' + cols[j] + ': ' + v)}</title></rect>`;
          labelsTotal++; if (M(F(v), 18) + 6 <= cw) { labelsShown++; g += txt(x0 + cw * (j + .5) - 1, y + rh / 2 + 6, F(v), { an: 'middle', fill: tc, sw: 0, z: 18 }); } }); });
      axisInfo = { color: { min: lo, max: hi } };
    }

    if (kind === 'stacked-area') {
      const cats = d.categories || [], n = cats.length; if (n < 2 || series.length < 2) throw new Error('stacked-area 需要 ≥ 2 个点与 ≥ 2 个系列');
      series.forEach((s) => { if (s.values.length !== n || s.values.some((v) => v === null || v < 0)) throw new Error(`stacked-area：系列 ${s.name} 不得有缺失或负值（堆叠面积的基线会漂移）`); });
      const tot = cats.map((_, i) => series.reduce((a, s) => a + s.values[i], 0)), ya = axisFor(tot.concat(0), spec.value_axis, true);
      const numeric = cats.every((c) => typeof c === 'number'), PXi = (i) => L.x0 + (numeric ? (cats[i] - cats[0]) / (cats[n - 1] - cats[0]) : i / (n - 1)) * (L.x1 - L.x0 - 90), PY = (v) => L.y1 - (v - ya.lo) / (ya.hi - ya.lo) * (L.y1 - L.y0);
      g += grid(ya.ticks, PY, true); let base = cats.map(() => 0); const items = [];
      series.forEach((s) => { const id = s.id || s.name, top = base.map((b, i) => b + s.values[i]);
        g += `<path data-pt="${n}" d="M${base.map((b, i) => r2(PXi(i)) + ',' + r2(PY(b))).join('L')}L${top.map((t, i) => [r2(PXi(i)), r2(PY(t))]).reverse().map((p) => p.join(',')).join('L')}Z" fill="${fill(id)}" fill-opacity=".92" stroke="${S}" stroke-width="1"/>`; pts += n;
        items.push({ x: PXi(n - 1) + 8, y: PY((base[n - 1] + top[n - 1]) / 2) + 6, text: s.name, prio: isOn(id) ? 9 : 4, must: true, spots: [[0, 0, 'start'], [0, -FS, 'start'], [0, FS, 'start']] }); base = top; });
      const step = Math.max(1, Math.ceil(n / 6)); cats.forEach((c, i) => { if (i % step === 0 || i === n - 1) g += txt(PXi(i), L.y1 + 26, String(c), { an: 'middle', sw: 0, op: .7 }); });
      g += direct(items, []); axisInfo = { y: { min: ya.lo, max: ya.hi } };
    }

    const title = spec.title || kind, svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(title)}" font-family="${esc(theme.font || 'sans-serif')}"><title>${esc(title)}</title>${g}</svg>`;
    return { svg, resolved: { kind, raster: true, sidecar_points: pts, native_diff: ['raster-chart'], items: ids, color_map: colors, fills: Object.fromEntries(ids.map((id) => [id, fill(id)])), issues, highlight: { mode: hasHl ? 'series' : 'none', names: [...hl] }, truncated, decimals: dec, unit, labels: { shown: labelsShown, total: labelsTotal }, axis: axisInfo, surface: S, ink } };
  }
  return { KINDS, render, niceTicks, fmt, placeLabels };
});
