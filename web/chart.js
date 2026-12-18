/* PPT Visual Art Director · chart runtime 2.1.0
   [data-chart='{"kind":"bar|line|area|pie|donut|table", ...}'] → inline SVG（内部画布 640×360，16:9）。
   颜色解析只在这里发生（唯一实现）：chart.color_map ＞ deck-meta.brief.system.color_system.data（按稳定 id）＞ palette 位置色。
   解析结果写入 host.dataset.dkResolved；可编辑 PPTX 导出读取该结果生成原生图表，Python 不再复算一份颜色规则。
   失败写 host.dataset.chartError，导出为 BLOCK，不静默输出错误图表。须在 deck.js 之前或之后加载均可。 */
(() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg', W = 640, H = 360, MIN_CONTRAST = 1.5;
  const PALETTE = ['#E0592A', '#2F6F8F', '#C9A227', '#5B8C5A', '#7A5C9E', '#B5475B'];
  const FS = { legend: 20, axis: 20, label: 20, table: 19 };   // SVG 标签：640 画布按约 0.96 缩放，20 → 约 19 px；HTML 表格不缩放，直接用 px：19 px = 14.25 pt ≥ craft.md 总表·信息性文字下限（14 pt = 18.67 px）。曾为 14 px = 10.5 pt，与自身规范冲突；--doctor 核对 table × 0.75 ≥ 14
  let META = {}; try { META = JSON.parse(document.getElementById('deck-meta')?.textContent || '{}'); } catch (_) { /* 无 meta：用默认色 */ }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const fmt = (v, u) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }) + (u || '');
  const rgb = (css) => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); c.clearRect(0, 0, 1, 1); c.fillStyle = css; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const hex = (css) => { const d = rgb(css); return d[3] < .5 ? null : '#' + d.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); };
  const lin = (v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
  const lum = (h) => { const n = parseInt(h.slice(1), 16); return .2126 * lin(n >> 16 & 255) + .7152 * lin(n >> 8 & 255) + .0722 * lin(n & 255); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const surface = (host) => { for (let e = host; e; e = e.parentElement) { const h = hex(getComputedStyle(e).backgroundColor); if (h) return h; } return '#FFFFFF'; };

  function resolve(c, host) {
    const d = c.data || {}, kind = c.kind, byCat = kind === 'pie' || kind === 'donut';
    const items = byCat ? (d.categories || []).map(String) : (d.series || []).map((s) => String(s.name));
    const custom = c.palette?.length ? c.palette : META.palette?.length ? META.palette : null;   // 作者自定义 palette；null = 内置 PALETTE
    const palette = (custom || PALETTE).map((x) => String(x).toUpperCase());
    let defaultUsed = false;       // 真正取用了内置 PALETTE 的位置色（color_map / color_system.data / 自定义 palette 都不算）
    const cs = META.brief?.system?.color_system?.data;
    const idMap = cs ? (byCat ? cs.category_map : cs.series_map) || {} : {};
    const ids = byCat ? d.category_ids || [] : (d.series || []).map((s) => s.id);
    const explicit = c.color_map || {}, color_map = {}, issues = [];
    const known = new Set([...items, ...ids.filter((x) => x != null && x !== '')]);   // color_map 的键 = 系列名/类别名，或稳定 id；其余键视为作者笔误，不得静默回退到默认色板
    Object.keys(explicit).forEach((k) => { if (!known.has(k)) issues.push(`color_map 键「${k}」不匹配任何${byCat ? '类别名 / category_id' : '系列名 / series.id'}（可用：${[...known].join('、')}）`); });
    items.forEach((n, i) => {
      const ex = explicit[n] ?? explicit[ids[i]];
      if (ex) color_map[n] = String(ex).toUpperCase();
      else if (Object.keys(idMap).length) {
        const id = ids[i];
        if (id == null || id === '') issues.push(`${n}: 色彩系统按身份取色，缺 ${byCat ? 'category_ids' : 'series.id'}`);
        else if (!idMap[id]) issues.push(`${n}(${id}): color_system.data 中没有该 id`);
        else color_map[n] = String(idMap[id]).toUpperCase();
      } else { color_map[n] = palette[i % palette.length]; if (!custom) defaultUsed = true; }
    });
    const multi = (d.series || []).length > 1;
    const units = [...new Set((d.series || []).map((s) => s.unit).filter(Boolean))];
    const vals = (d.series || []).flatMap((s) => s.values || []).filter(Number.isFinite);
    const va = c.value_axis || {};
    const axis_min = va.min ?? (['bar', 'line', 'area'].includes(kind) && vals.length && Math.min(...vals) >= 0 ? 0 : null);
    return { kind, items, color_map, issues, legend: c.legend ?? (byCat || multi), data_labels: c.data_labels ?? (byCat || (kind === 'bar' && !multi)),
      unit: c.unit || (units.length === 1 ? units[0] : ''), axis_min, axis_max: va.max ?? null, horizontal: !!c.horizontal, surface: surface(host), default_palette_used: defaultUsed };
  }
  const svg = (host, inner, title) => { host.innerHTML = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="100%" height="100%" role="img" aria-label="${esc(title || '图表')}" style="font-family:inherit">${inner}</svg>`; };
  const legend = (R, x, y0, ink) => R.items.map((n, i) => `<rect x="${x}" y="${y0 + i * 28}" width="14" height="14" fill="${R.color_map[n]}"/><text x="${x + 22}" y="${y0 + 12 + i * 28}" font-size="${FS.legend}" fill="${ink}">${esc(n)}</text>`).join('');

  function pie(host, c, R, ink) {
    const cats = c.data.categories || [], v = c.data.series?.[0]?.values || [];
    if (!cats.length || v.length !== cats.length || v.some((x) => !Number.isFinite(x) || x < 0)) throw new Error('bad series');
    const cx = 180, cy = 190, r = 140, ri = c.kind === 'donut' ? r * .58 : 0, tot = v.reduce((a, b) => a + b, 0) || 1;
    let a0 = -Math.PI / 2, g = '', lab = '';
    const P = (a, q) => `${cx + q * Math.cos(a)},${cy + q * Math.sin(a)}`;
    v.forEach((x, i) => {
      const a1 = a0 + x / tot * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0;
      const d = v.length === 1 ? `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`
        : ri ? `M${P(a0, r)}A${r},${r} 0 ${big} 1 ${P(a1, r)}L${P(a1, ri)}A${ri},${ri} 0 ${big} 0 ${P(a0, ri)}Z` : `M${cx},${cy}L${P(a0, r)}A${r},${r} 0 ${big} 1 ${P(a1, r)}Z`;
      g += `<path d="${d}" fill="${R.color_map[cats[i]]}"/>`;
      if (R.data_labels && x > 0) { const am = (a0 + a1) / 2, rr = ri ? (r + ri) / 2 : r + 26; lab += `<text x="${cx + rr * Math.cos(am)}" y="${cy + rr * Math.sin(am) + 5}" text-anchor="middle" font-size="${FS.label}" fill="${ink}">${fmt(x, R.unit)}</text>`; }
      a0 = a1;
    });
    svg(host, g + lab + (R.legend ? legend(R, 400, 70, ink) : ''), c.title);
  }
  function cartesian(host, c, R, ink) {
    const cats = c.data.categories || [], ser = c.data.series || [];
    if (!cats.length || !ser.length || ser.some((s) => (s.values || []).length !== cats.length || s.values.some((v) => !Number.isFinite(v)))) throw new Error('bad series');
    const L = R.horizontal ? 110 : 56, T = 28, B = 40, Rt = R.legend ? 150 : 24, pw = W - L - Rt, ph = H - T - B, n = cats.length, k = ser.length;
    const all = ser.flatMap((s) => s.values);
    let lo = R.axis_min ?? Math.min(0, ...all), hi = R.axis_max ?? Math.max(...all);
    if (hi === lo) hi = lo + 1;
    R.axis_min = lo; R.axis_max = hi;     // 把 HTML 实际使用的轴范围写进解析结果：PPTX 原生图表用同一范围
    const sc = (v) => (v - lo) / (hi - lo);
    let g = '';
    for (let i = 0; i <= 4; i++) {
      const f = i / 4, val = lo + (hi - lo) * f;
      if (R.horizontal) { const x = L + pw * f; g += `<line x1="${x}" x2="${x}" y1="${T}" y2="${T + ph}" stroke="${ink}" stroke-opacity=".15"/><text x="${x}" y="${H - 14}" text-anchor="middle" font-size="${FS.axis}" fill="${ink}">${fmt(val)}</text>`; }
      else { const y = T + ph * (1 - f); g += `<line x1="${L}" x2="${L + pw}" y1="${y}" y2="${y}" stroke="${ink}" stroke-opacity=".15"/><text x="${L - 8}" y="${y + 5}" text-anchor="end" font-size="${FS.axis}" fill="${ink}">${fmt(val)}</text>`; }
    }
    const slot = (R.horizontal ? ph : pw) / n;
    cats.forEach((t, i) => { const m = (i + .5) * slot; g += R.horizontal ? `<text x="${L - 8}" y="${T + m + 5}" text-anchor="end" font-size="${FS.axis}" fill="${ink}">${esc(t)}</text>` : `<text x="${L + m}" y="${H - 14}" text-anchor="middle" font-size="${FS.axis}" fill="${ink}">${esc(t)}</text>`; });
    ser.forEach((s, j) => {
      const col = R.color_map[s.name];
      if (c.kind === 'bar') {
        const bw = slot * .7 / k;
        s.values.forEach((v, i) => {
          const off = i * slot + slot * .15 + j * bw;
          if (R.horizontal) { const x0 = L + pw * sc(Math.max(lo, Math.min(0, hi))), x1 = L + pw * sc(v); g += `<rect x="${Math.min(x0, x1)}" y="${T + off}" width="${Math.abs(x1 - x0)}" height="${bw}" fill="${col}"/>`; if (R.data_labels) g += `<text x="${Math.max(x0, x1) + 6}" y="${T + off + bw / 2 + 5}" font-size="${FS.label}" fill="${ink}">${fmt(v, R.unit)}</text>`; }
          else { const y0 = T + ph * (1 - sc(Math.max(lo, Math.min(0, hi)))), y1 = T + ph * (1 - sc(v)); g += `<rect x="${L + off}" y="${Math.min(y0, y1)}" width="${bw}" height="${Math.abs(y1 - y0)}" fill="${col}"/>`; if (R.data_labels) g += `<text x="${L + off + bw / 2}" y="${Math.min(y0, y1) - 6}" text-anchor="middle" font-size="${FS.label}" fill="${ink}">${fmt(v, R.unit)}</text>`; }
        });
      } else {
        const pts = s.values.map((v, i) => [L + (i + .5) * slot, T + ph * (1 - sc(v)), v]);
        if (c.kind === 'area') g += `<path d="M${pts[0][0]},${T + ph}L${pts.map((p) => p[0] + ',' + p[1]).join('L')}L${pts.at(-1)[0]},${T + ph}Z" fill="${col}" fill-opacity=".35"/>`;
        g += `<polyline points="${pts.map((p) => p[0] + ',' + p[1]).join(' ')}" fill="none" stroke="${col}" stroke-width="3"/>` + pts.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="${col}"/>${R.data_labels ? `<text x="${p[0]}" y="${p[1] - 10}" text-anchor="middle" font-size="${FS.label}" fill="${ink}">${fmt(p[2], R.unit)}</text>` : ''}`).join('');
      }
    });
    svg(host, g + (R.legend ? legend(R, W - 140, 60, ink) : ''), c.title);
  }
  function table(host, d, ink) {
    const cell = (t, tag) => `<${tag} style="text-align:left;padding:3px 10px;${tag === 'th' ? `border-bottom:2px solid ${ink}` : `border-bottom:1px solid ${ink}33`}">${esc(t)}</${tag}>`;
    host.innerHTML = `<table style="width:100%;border-collapse:collapse;font:inherit;font-size:${FS.table}px;color:inherit"><thead><tr>${(d.headers || []).map((h) => cell(h, 'th')).join('')}</tr></thead><tbody>${(d.rows || []).map((r) => `<tr>${r.map((t) => cell(t, 'td')).join('')}</tr>`).join('')}</tbody></table>`;
  }
  function draw(host) {
    try {
      const c = JSON.parse(host.dataset.chart);
      const ink = host.dataset.ink || getComputedStyle(host).color;
      if (c.kind === 'table') { table(host, c.data || {}, ink); host.dataset.dkResolved = JSON.stringify({ kind: 'table' }); return; }
      if (!['bar', 'line', 'area', 'pie', 'donut'].includes(c.kind)) throw new Error('unsupported kind ' + c.kind + '（支持 bar line area pie donut table；其他图表请作者绘制为 SVG，导出为披露的局部图像）');
      const R = resolve(c, host);
      if (R.issues.length) throw new Error('color-identity: ' + R.issues.join('; '));
      const bad = R.items.filter((n) => R.color_map[n] && contrast(R.color_map[n], R.surface) < MIN_CONTRAST);
      if (bad.length) throw new Error(`series colour of ${bad.join(', ')} is below ${MIN_CONTRAST}:1 on surface ${R.surface}`);
      const inkHex = hex(ink) || '#000000';
      (c.kind === 'pie' || c.kind === 'donut' ? pie : cartesian)(host, c, R, inkHex);
      host.dataset.dkResolved = JSON.stringify({ ...R, ink: inkHex });
      delete host.dataset.chartError;
    } catch (e) { host.dataset.chartError = e.message; console.error('[chart] ' + e.message); }
  }
  const run = () => document.querySelectorAll('[data-chart]').forEach(draw);
  window.DeckChart = { redraw: run };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
