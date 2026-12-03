/* >>> GENERATED DK_CONTRACT：由 `python -m ppt_vad contract` 从 schemas/limits.json 生成，禁止手改 */
window.DK_CONTRACT = {
 "dark_luminance": 0.18,
 "color": {
  "luma": [
   0.2126,
   0.7152,
   0.0722
  ],
  "srgb_linear_threshold": 0.03928
 },
 "page": {
  "default": {
   "width_px": 1280,
   "height_px": 720
  },
  "min_px": 320,
  "max_px": 4096,
  "px_per_in": 96,
  "bound_tolerance_in": 0.02
 },
 "contract": {
  "invisible_ratio": 1.5,
  "version": 1,
  "item_order": {
   "pie": "categories",
   "donut": "categories",
   "*": "series"
  },
  "data_labels_default": {
   "pie": true,
   "donut": true,
   "*": false
  },
  "legend_default": {
   "pie": false,
   "donut": false,
   "*": "multi_series"
  },
  "axis_zero_based_kinds": [
   "bar",
   "area",
   "line"
  ],
  "axis_negative_floor": {
   "kinds": [
    "bar",
    "line"
   ],
   "factor": 1.25,
   "steps": [
    1,
    1.5,
    2,
    2.5,
    3,
    4,
    5,
    6,
    8,
    10
   ]
  },
  "highlight": {
   "kind": "bar",
   "single_series_only": true,
   "dim_color": "chart.deemphasis"
  },
  "unit": "chart.unit，否则取各系列声明的同一个单位"
 },
 "deemphasis": {
  "light": "#AEB3B8",
  "dark": "#50565E"
 },
 "palette": [
  "#153259",
  "#C75C14",
  "#246B51",
  "#5D3779",
  "#E5A906",
  "#1BA4BF"
 ],
 "style": {
  "light": {
   "title": "#111827",
   "body": "#374151",
   "grid": "#E5E7EB",
   "rule": "#D1D5DB"
  },
  "dark": {
   "title": "#F3F4F6",
   "body": "#D1D5DB",
   "grid": "#333A45",
   "rule": "#4B5563"
  }
 },
 "font_pt": {
  "title": 15,
  "legend": 14,
  "axis": 14,
  "label": 14,
  "table": 18
 }
};
/* <<< GENERATED DK_CONTRACT */
/* data-chart → HTML 视图。与 PPTX 导出读取同一份 JSON，且缺省值只来自 本文件顶部的 DK_CONTRACT 块（limits.json 的派生副本，audit 比对）。
   window.DeckChart.resolve(chart, {meta, mode}) 是 HTML 的唯一“解析”入口：web_export.py 把它的结果显式写进 plan，
   PPTX 因此不再自行推导 legend / data_labels / palette / color_map / unit / 轴起点。
   支持 bar（竖/横、多系列）、line、pie、donut、table；area / scatter 同样由本文件绘制（宿主保留 data-chart，导出仍是原生图表）。
   数值轴：柱/面积/线数据全非负且未写 value_axis.min 时从 0 起（契约 axis_zero_based_kinds），不截轴。须在 deck.js 之前加载（契约块已内嵌于本文件顶部）。 */
(() => {
  const CT = window.DK_CONTRACT;
  /* 相对亮度：系数与阈值来自生成块（limits.json color）；web_audit 通过 window.DeckColor 复用，不再各写一份。 */
  const lin8 = (v) => { v /= 255; return v <= CT.color.srgb_linear_threshold ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
  const lumRGB = (r, g, b) => CT.color.luma[0] * lin8(r) + CT.color.luma[1] * lin8(g) + CT.color.luma[2] * lin8(b);
  window.DeckColor = { lum: lumRGB };
  const PX = Object.fromEntries(Object.entries(CT.font_pt).map(([k, v]) => [k, +(v * 4 / 3).toFixed(2)]));   // pt → px，与 PPTX 原生图表同源
  let META = {}; try { META = JSON.parse(document.getElementById('deck-meta')?.textContent || '{}'); } catch (e) { /* 无 meta 用契约默认色 */ }
  const NS = 'http://www.w3.org/2000/svg';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const fail = (host, why) => { host.dataset.chartError = why; };
  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return lumRGB(n >> 16 & 255, n >> 8 & 255, n & 255); };
  const hexOf = (css) => { const m = /rgba?\(([^)]+)\)/.exec(css || ''); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); if ((p[3] ?? 1) < .5) return null; return '#' + p.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase(); };
  const surfaceMode = (host) => { for (let e = host; e; e = e.parentElement) { const h = hexOf(getComputedStyle(e).backgroundColor); if (h) return lum(h) < CT.dark_luminance ? 'dark' : 'light'; } return 'light'; };
  const surfaceHex = (host) => { for (let e = host; e; e = e.parentElement) { const h = hexOf(getComputedStyle(e).backgroundColor); if (h) return h; } return null; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const pick = (table, kind) => (kind in table ? table[kind] : table['*']);
  const nums = (c) => ((c.data || {}).series || []).flatMap((s) => s.values || []).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const niceFloor = (v) => { const m = Math.abs(v), e = 10 ** Math.floor(Math.log10(m)); for (const k of CT.contract.axis_negative_floor.steps) if (k * e >= m) return -k * e; return -10 * e; };

  /* 解析：契约 + 图自带声明 → 显式值。字段与 plan.schema.json 的 chart 完全同名。 */
  function resolve(c, o = {}) {
    const meta = o.meta || META, kind = c.kind, d = c.data || {};
    if (kind === 'table') return { kind, legend: false, data_labels: false, items: [], palette: [], color_map: {}, unit: '' };
    const order = pick(CT.contract.item_order, kind);
    const items = order === 'categories' ? (d.categories || []).map(String) : (d.series || []).map((s) => String(s.name));
    const palette = ((c.palette && c.palette.length ? c.palette : meta.palette && meta.palette.length ? meta.palette : CT.palette)).map((x) => String(x).toUpperCase());
    const explicit = Object.fromEntries(Object.entries(c.color_map || {}).map(([k, v]) => [String(k), String(v).toUpperCase()]));
    /* v29 色彩身份绑定：颜色按「数据实体 id」取，不按数组位置。算法与 Python color.resolve_chart_colors 相同，audit 逐图比对。
       优先级：chart.color_map（按名称显式覆盖）＞ brief.system.color_system.data（按 id）＞ 位置色序（仅当整稿未声明 data 映射）。 */
    const cs = (meta.brief && meta.brief.system && meta.brief.system.color_system) || null;
    const byCat = order === 'categories', idMap = Object.fromEntries(Object.entries(((cs && cs.data) || {})[byCat ? 'category_map' : 'series_map'] || {}).map(([k, v]) => [k, String(v).toUpperCase()]));
    const rawIds = byCat ? (d.category_ids || []) : (d.series || []).map((s) => s.id);
    const item_ids = items.map((n, i) => (rawIds[i] != null && rawIds[i] !== '' ? String(rawIds[i]) : null));
    const color_map = {}, color_source = {}, color_issues = [];
    items.forEach((n, i) => {
      const id = item_ids[i];
      if (explicit[n]) { color_map[n] = explicit[n]; color_source[n] = 'color_map'; }
      else if (cs && Object.keys(idMap).length) {
        if (id == null) { color_issues.push(`${n}: 缺 ${byCat ? 'category_ids' : 'series.id'}，色彩系统按身份取色而不是按位置`); color_source[n] = 'unresolved'; }
        else if (!idMap[id]) { color_issues.push(`${n}(${id}): color_system.data.${byCat ? 'category_map' : 'series_map'} 没有该 id`); color_source[n] = 'unresolved'; }
        else { color_map[n] = idMap[id]; color_source[n] = 'color_system'; }
      } else { color_map[n] = palette[i % palette.length]; color_source[n] = 'palette'; }
    });
    const nSeries = (d.series || []).length, legRule = pick(CT.contract.legend_default, kind);
    const legend = c.legend != null ? !!c.legend : legRule === 'multi_series' ? nSeries > 1 : !!legRule;
    const data_labels = c.data_labels != null ? !!c.data_labels : !!pick(CT.contract.data_labels_default, kind);
    const units = [...new Set((d.series || []).map((s) => s.unit && String(s.unit).trim()).filter(Boolean))];
    const unit = String(c.unit || '').trim() || (units.length === 1 ? units[0] : '');
    const vals = nums(c), va = c.value_axis || {};
    let axis_min = va.min != null ? va.min : null;
    if (axis_min == null && vals.length && CT.contract.axis_zero_based_kinds.includes(kind) && Math.min(...vals) >= 0) axis_min = 0;
    const hl = CT.contract.highlight;
    const highlight = c.highlight_category != null && kind === hl.kind && nSeries === 1 ? c.highlight_category : null;
    const mode = o.mode || 'light';
    return { kind, legend, data_labels, items, item_ids, color_source, color_issues, palette, color_map, unit, axis_min, axis_max: va.max != null ? va.max : null, highlight, dim_color: CT.deemphasis[mode], mode };
  }

  const num = (v, u) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }) + (u || '');
  function table(host, d, ink) {
    host.innerHTML = `<table style="width:100%;border-collapse:collapse;font:inherit;font-size:${PX.table}px;color:inherit"><thead><tr>${d.headers.map((h) => `<th style="text-align:left;padding:6px 10px;border-bottom:2px solid ${ink}">${esc(h)}</th>`).join('')}</tr></thead><tbody>${d.rows.map((r) => `<tr>${r.map((v) => `<td style="padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.4)">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  function pie(host, c, R, ink) {
    const cats = c.data.categories || [], vals = (c.data.series || [])[0]?.values || [];
    if (!cats.length || vals.length !== cats.length || vals.some((v) => !Number.isFinite(v) || v < 0)) return fail(host, 'bad series');
    const W = 640, H = 360, cx = 180, cy = 190, r = 140, ri = c.kind === 'donut' ? r * .58 : 0, tot = vals.reduce((a, b) => a + b, 0) || 1;
    let a0 = -Math.PI / 2, g = '';
    vals.forEach((v, i) => {
      const a1 = a0 + (v / tot) * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0, p = (a, rr) => `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
      const dpath = vals.length === 1 ? `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0` : ri ? `M${p(a0, r)}A${r},${r} 0 ${big} 1 ${p(a1, r)}L${p(a1, ri)}A${ri},${ri} 0 ${big} 0 ${p(a0, ri)}Z` : `M${cx},${cy}L${p(a0, r)}A${r},${r} 0 ${big} 1 ${p(a1, r)}Z`;
      g += `<path d="${dpath}" fill="${R.color_map[R.items[i]]}"/>`; a0 = a1;
    });
    // 与 PPTX 同口径：饼 = 扇区外标“类别 读数”，环 = 环带内只标读数；图例（色块 + 类别名）只在 legend 为真时出现
    const read = (i) => (c.stacked === 'percent' ? vals[i] + '%' : num(vals[i], R.unit));
    let lab = '', acc = -Math.PI / 2;
    vals.forEach((v, i) => { const am = acc + (v / tot) * Math.PI, rr = ri ? (r + ri) / 2 : r + 26;
      if (R.data_labels && v > 0) lab += `<text x="${cx + rr * Math.cos(am)}" y="${cy + rr * Math.sin(am) + 5}" text-anchor="${ri || Math.abs(Math.cos(am)) < .3 ? 'middle' : Math.cos(am) > 0 ? 'start' : 'end'}" font-size="${PX.label}" fill="${ri ? '#fff' : ink}">${ri ? '' : esc(cats[i]) + ' '}${read(i)}</text>`;
      acc += (v / tot) * Math.PI * 2; });
    const leg = R.legend ? cats.map((t, i) => `<rect x="440" y="${70 + i * 34}" width="14" height="14" fill="${R.color_map[R.items[i]]}"/><text x="462" y="${82 + i * 34}" font-size="${PX.legend}" fill="${ink}">${esc(t)}</text>`).join('') : '';
    host.innerHTML = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="100%" height="100%" role="img" aria-label="${esc(c.title || '图表')}" style="font-family:inherit">${g}${lab}${leg}</svg>`;
  }
  function draw(host) {
    let c; try { c = JSON.parse(host.dataset.chart); } catch (e) { return fail(host, 'invalid JSON'); }
    if (!CT) return fail(host, 'contract.js missing');
    const ink = host.dataset.ink || 'currentColor', R = resolve(c, { mode: surfaceMode(host) }), d = c.data || {};
    if (R.color_issues && R.color_issues.length) return fail(host, 'color-identity: ' + R.color_issues.join('; '));
    if (c.kind !== 'table') { const sh = surfaceHex(host); const bad = sh ? R.items.map((n) => [n, R.color_map[n]]).filter(([, col]) => col && ratio(col, sh) < CT.contract.invisible_ratio) : []; if (bad.length) return fail(host, `E-CHART series colour ${bad.map(([n, col]) => `「${n}」${col}`).join(', ')} is below ${CT.contract.invisible_ratio}:1 on surface ${sh}: export would BLOCK; set chart.palette / color_map or change the surface`); }
    if (c.kind === 'table') return table(host, d, ink);
    if (c.kind === 'pie' || c.kind === 'donut') return pie(host, c, R, ink);
    if (c.kind === 'scatter') return scatter(host, c, R, ink);
    if (c.combo_line_series || (c.kind === 'line' && c.horizontal) || c.stacked) return fail(host, 'unsupported variant (combo / stacked / horizontal line): author must draw it, or drop the variant');
    if (!['bar', 'line', 'area'].includes(c.kind)) return fail(host, 'unsupported kind ' + c.kind);
    const cats = d.categories || [], ser = d.series || [];
    if (!cats.length || !ser.length || ser.some((s) => s.values.length !== cats.length || s.values.some((v) => !Number.isFinite(v)))) return fail(host, 'bad series');
    const W = 640, H = 360, L = c.horizontal ? 110 : 48, B = 40, T = 28, Rr = c.kind === "bar" ? 16 : 36, pw = W - L - Rr, ph = H - T - B, n = cats.length, k = ser.length, u = R.unit, labels = R.data_labels;
    const all = nums(c), mn = all.length ? Math.min(...all) : 0, lo = R.axis_min != null ? R.axis_min : (mn < 0 && CT.contract.axis_negative_floor.kinds.includes(c.kind) ? niceFloor(mn * CT.contract.axis_negative_floor.factor) : 0);
    const hi = R.axis_max != null ? R.axis_max : (Math.max(...all, 0) * 1.1 || 1), span = hi - lo || 1;
    const base = Math.min(Math.max(0, lo), hi);          // 柱的基线：0（若在轴内）
    const vy = (v) => T + ph - ((v - lo) / span) * ph, vx = (v) => L + ((v - lo) / span) * pw;
    const col = (j, i) => R.highlight != null && R.highlight !== i ? R.dim_color : R.color_map[R.items[j]];
    let g = '';
    if (c.kind === 'line' || c.kind === 'area') {
      const x = (i) => L + (n === 1 ? pw / 2 : (pw * i) / (n - 1));
      g += `<line x1="${L}" y1="${vy(base)}" x2="${L + pw}" y2="${vy(base)}" stroke="${ink}" stroke-opacity=".5"/>`;
      ser.forEach((s, j) => { const cl = R.color_map[R.items[j]]; if (c.kind === 'area') g += `<polygon fill="${cl}" fill-opacity=".35" points="${x(0)},${vy(base)} ${s.values.map((v, k2) => `${x(k2)},${vy(v)}`).join(' ')} ${x(n - 1)},${vy(base)}"/>`; g += `<polyline fill="none" stroke="${cl}" stroke-width="3" points="${s.values.map((v, i) => `${x(i)},${vy(v)}`).join(' ')}"/>` + s.values.map((v, i) => `<circle cx="${x(i)}" cy="${vy(v)}" r="4" fill="${cl}"/>${labels ? `<text x="${x(i)}" y="${vy(v) - 10}" text-anchor="middle" font-size="${PX.label}" fill="${ink}">${num(v, u)}</text>` : ''}`).join(''); });
      cats.forEach((t, i) => { g += `<text x="${x(i)}" y="${H - 14}" text-anchor="middle" font-size="${PX.axis}" fill="${ink}">${esc(t)}</text>`; });
    } else if (c.horizontal) {
      const bh = ph / n, w = (bh * 0.7) / k;
      g += `<line x1="${vx(base)}" y1="${T}" x2="${vx(base)}" y2="${T + ph}" stroke="${ink}" stroke-opacity=".5"/>`;
      cats.forEach((t, i) => { g += `<text x="${L - 8}" y="${T + bh * i + bh / 2 + 4}" text-anchor="end" font-size="${PX.axis}" fill="${ink}">${esc(t)}</text>`; ser.forEach((s, j) => { const v = s.values[i], x0 = Math.min(vx(v), vx(base)), len = Math.abs(vx(v) - vx(base)), yy = T + bh * i + bh * 0.15 + w * j; g += `<rect x="${x0}" y="${yy}" width="${len}" height="${w}" fill="${col(j, i)}"/>${labels ? `<text x="${x0 + len + 6}" y="${yy + w / 2 + 4}" font-size="${PX.axis}" fill="${ink}">${num(v, u)}</text>` : ''}`; }); });
    } else {
      const bw = pw / n, w = (bw * 0.7) / k;
      g += `<line x1="${L}" y1="${vy(base)}" x2="${L + pw}" y2="${vy(base)}" stroke="${ink}" stroke-opacity=".5"/>`;
      cats.forEach((t, i) => { g += `<text x="${L + bw * i + bw / 2}" y="${H - 14}" text-anchor="middle" font-size="${PX.axis}" fill="${ink}">${esc(t)}</text>`; ser.forEach((s, j) => { const v = s.values[i], y0 = Math.min(vy(v), vy(base)), h = Math.abs(vy(v) - vy(base)), xx = L + bw * i + bw * 0.15 + w * j; g += `<rect x="${xx}" y="${y0}" width="${w}" height="${h}" fill="${col(j, i)}"/>${labels ? `<text x="${xx + w / 2}" y="${y0 - 6}" text-anchor="middle" font-size="${PX.axis}" fill="${ink}">${num(v, u)}</text>` : ''}`; }); });
    }
    const legend = R.legend ? `<g font-size="${PX.legend}" fill="${ink}">${ser.map((s, j) => `<rect x="${L + j * 130}" y="4" width="12" height="12" fill="${R.color_map[R.items[j]]}"/><text x="${L + j * 130 + 18}" y="15">${esc(s.name)}</text>`).join('')}</g>` : '';
    host.innerHTML = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="100%" height="100%" role="img" aria-label="${esc(c.title || '图表')}" style="font-family:inherit">${legend}${g}</svg>`;
  }
  /* 散点：数据 {series:[{name,points:[[x,y]…]}]}，轴从 0 起（契约 axis_zero_based_kinds 不含 scatter 时按数据范围取整）。 */
  function scatter(host, c, R, ink) {
    const ser = (c.data || {}).series || [], pts = ser.flatMap((s) => s.points || []);
    if (!ser.length || !pts.length || pts.some((p) => p.length !== 2 || !p.every(Number.isFinite))) return fail(host, 'bad points');
    const W = 640, H = 360, L = 56, B = 40, T = 28, Rr = 24, pw = W - L - Rr, ph = H - T - B, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const ax = (a, lo0, hi0) => { const lo = lo0 != null ? lo0 : Math.min(0, ...a), hi = hi0 != null ? hi0 : Math.max(...a) * 1.1 || 1; return [lo, hi - lo || 1]; };
    const [x0, xs_] = ax(xs), [y0, ys_] = ax(ys, R.axis_min, R.axis_max), X = (v) => L + ((v - x0) / xs_) * pw, Y = (v) => T + ph - ((v - y0) / ys_) * ph;
    let g = `<line x1="${L}" y1="${Y(Math.max(0, y0))}" x2="${L + pw}" y2="${Y(Math.max(0, y0))}" stroke="${ink}" stroke-opacity=".5"/><line x1="${X(Math.max(0, x0))}" y1="${T}" x2="${X(Math.max(0, x0))}" y2="${T + ph}" stroke="${ink}" stroke-opacity=".5"/>`;
    [0, .5, 1].forEach((t) => { g += `<text x="${L + pw * t}" y="${H - 14}" text-anchor="middle" font-size="${PX.axis}" fill="${ink}">${num(x0 + xs_ * t)}</text><text x="${L - 8}" y="${T + ph * (1 - t) + 5}" text-anchor="end" font-size="${PX.axis}" fill="${ink}">${num(y0 + ys_ * t)}</text>`; });
    ser.forEach((s, j) => { const cl = R.color_map[R.items[j]]; g += s.points.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="6" fill="${cl}"/>`).join(''); });
    const legend = R.legend ? `<g font-size="${PX.legend}" fill="${ink}">${ser.map((s, j) => `<rect x="${L + j * 130}" y="4" width="12" height="12" fill="${R.color_map[R.items[j]]}"/><text x="${L + j * 130 + 18}" y="15">${esc(s.name)}</text>`).join('')}</g>` : '';
    host.innerHTML = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="100%" height="100%" role="img" aria-label="${esc(c.title || '图表')}" style="font-family:inherit">${legend}${g}</svg>`;
  }
  window.DeckChart = { resolve, draw, mode: surfaceMode, contract: CT };
  const run = () => document.querySelectorAll('[data-chart]').forEach(draw);
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', run) : run();
})();
