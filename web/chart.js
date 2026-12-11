/* PPT Visual Art Director · chart runtime 46.0.0
   [data-chart='{"kind":"bar|line|area|pie|donut|table|scatter|slope|dumbbell|waterfall|heatmap|stacked-area", ...}'] → 内联 SVG（内部画布宽 640，高按容器宽高比取 160–640；容器 16:9 时即 640×360）。
   契约权威：schemas/deck.schema.json#/$defs/chart_spec（输入）与 #/$defs/chart_resolved（写入 host.dataset.dkResolved 的解析结果）。
   颜色解析只在这里发生（唯一实现）：chart.color_map ＞ deck-meta.brief.system.color_system.data（按稳定 id）＞ palette 位置色。
   坐标轴范围与刻度（nice ticks）、数字精度、强调色（highlight）同样只在这里决定；可编辑 PPTX 导出读取解析结果生成原生图表，Python 不复算。
   原生图表无法等价的表达（直标、参考线 / 区间、标签抽稀 / 子集、截轴标记、堆叠合计）写入 resolved.native_diff，导出报告披露 W-CHART-NATIVE-DIFF。
   失败写 host.dataset.chartError，导出为 BLOCK（E-CHART），不静默输出错误图表。须在 deck.js 之前或之后加载均可。 */
(() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg', W = 640;
  const { MINUS, esc, r2, decOf, num, scale, mute: muteCore } = DeckChartCore, { contrast, mix, lum } = DeckColor, mute = muteCore;
  const PALETTE = ['#E0592A', '#2F6F8F', '#C9A227', '#5B8C5A', '#7A5C9E', '#B5475B'];
  const FS = { legend: 20, axis: 20, label: 20, table: 19 };   // SVG 标签：640 画布按容器宽/640 缩放，20 → 容器 640 px 宽时约 19 px 起；HTML 表格不缩放，19 px = 14.25 pt ≥ craft.md 总表·信息性文字下限（14 pt）；--doctor 核对 table × 0.75 ≥ 14
  const KINDS = ['bar', 'line', 'area', 'pie', 'donut'];
  let H = 360;                                                  // 当前图表的画布高（每次 draw 由容器宽高比决定）
  let META = {}; try { META = JSON.parse(document.getElementById('deck-meta')?.textContent || '{}'); } catch (_) { /* 无 meta：用默认色 */ }

  /* ---------- 基础工具 ---------- */
  const rgb = (css) => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); c.clearRect(0, 0, 1, 1); c.fillStyle = css; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const hex = (css) => { const d = rgb(css); return d[3] < .5 ? null : '#' + d.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); };
  const surface = (host) => { for (let e = host; e; e = e.parentElement) { const h = hex(getComputedStyle(e).backgroundColor); if (h) return h; } return '#FFFFFF'; };
  const inkOn = (fill, ink, s) => (contrast(ink, fill) >= contrast(s, fill) ? ink : s);

  /* 文字宽度估算（SVG 内不能依赖 DOM 测量：隐藏页、未加载字体）：汉字 1 em，数字 .58，大写 .66，窄字符 .32，其余 .56 */
  const twEst = (s, z) => [...String(s)].reduce((a, ch) => a + z * (ch.codePointAt(0) > 0x2E7F ? 1 : /[0-9]/.test(ch) ? .58 : /[MW]/.test(ch) ? .85 : /[A-Z]/.test(ch) ? .66 : /[ .,:;'|!il%]/.test(ch) ? .32 : .56), 0);
  let FAM = 'sans-serif'; const MC = (() => { try { return document.createElement('canvas').getContext('2d'); } catch (_) { return null; } })();
  const tw = (s, z) => { if (!MC) return twEst(s, z); MC.font = `${z}px ${FAM}`; return MC.measureText(String(s)).width || twEst(s, z); };   // 实测（canvas measureText），失败才用启发式
  const wrap = (s, maxW, z, maxLines) => {
    const out = []; let cur = '';
    for (const ch of [...String(s)]) { if (cur && tw(cur + ch, z) > maxW) { out.push(cur); cur = ch; } else cur += ch; }
    if (cur) out.push(cur);
    if (out.length <= maxLines) return out;
    const keep = out.slice(0, maxLines); let last = keep[maxLines - 1];
    while (last && tw(last + '…', z) > maxW) last = last.slice(0, -1);
    keep[maxLines - 1] = last + '…'; return keep;
  };
  const fit = (s, maxW, z) => wrap(s, maxW, z, 1)[0] || '';

  /* 数字格式：千分位、统一精度、负号用 −；PPTX 数字格式取同一 decimals（pptx_engine.number_format） */
  const lab = (v, R) => num(v, R.decimals) + R.unit;

  /* ---------- 解析：数据校验、取色、轴、强调、诊断 ---------- */
  function derivedPalette(host) {      // color_system.seed（品牌硬值 / 图像取样 / 材料）→ OKLCH 推导的分类色板；无 seed 才回落内置 PALETTE（W-CHART-DEFAULT-PALETTE）
    const seed = META.brief?.system?.color_system?.seed; if (!seed || !window.DeckColor) return null;
    const r = DeckColor.derive(typeof seed === 'string' ? (seed[0] === '#' ? { brand: seed } : { material: seed }) : Array.isArray(seed) ? { samples: seed } : seed); if (!r) return null;
    return (DeckColor.lum(surface(host)) < .3 ? r.dark : r.light).data.categorical;
  }
  function resolve(c, host) {
    const d = c.data || {}, kind = c.kind, byCat = kind === 'pie' || kind === 'donut';
    const cats = (d.categories || []).map(String), ser = d.series || [], k = ser.length;
    if (!cats.length || !k) throw new Error('data.categories / data.series 不能为空');
    if (new Set(cats).size !== cats.length) throw new Error('data.categories 有重名：取色与强调按名称 / id 映射，重名会串色');
    const names = ser.map((s) => String(s.name));
    if (new Set(names).size !== k) throw new Error('data.series 有重名：取色按名称映射，重名会串色');
    const nullOk = !byCat && !c.stacked;   // null = 缺失值（≠ 0）：折线断开、柱不画、标签不出；饼 / 环 / 堆叠柱不允许（缺失会改变构成与合计）
    ser.forEach((s) => {
      if (!Array.isArray(s.values) || s.values.length !== cats.length || s.values.some((v) => !((nullOk && v === null) || (typeof v === 'number' && Number.isFinite(v))))) throw new Error(`series「${s.name}」：values 必须是与 categories 等长的有限数字${nullOk ? '（缺失值写 null，不要写 0）' : '（本图类型不允许 null）'}`);
      if (s.values.every((v) => v === null)) throw new Error(`series「${s.name}」：全部缺失，没有可绘制的数据`);
    });
    const items = byCat ? cats : names;
    const custom = c.palette?.length ? c.palette : META.palette?.length ? META.palette : derivedPalette(host);   // 作者自定义 palette；null = 内置 PALETTE
    const S = surface(host), cs = META.brief?.system?.color_system?.data;
    const idMap = cs ? DeckChartCore.pickTwin(byCat ? cs.category_map : cs.series_map, S) : {};   // 深浅孪生：按底面明度取一侧
    const ids = byCat ? d.category_ids || [] : ser.map((s) => s.id);
    const RC = DeckChartCore.resolveColors({ entries: items.map((n, i) => ({ id: ids[i], name: n })), explicit: c.color_map, map: idMap, surface: S, palette: custom, fallback: PALETTE });
    const color_map = {}, issues = RC.issues, defaultUsed = RC.defaultUsed;     // color_map：name → 色（渲染用）；输出的 color_map 以 id 为键
    items.forEach((n, i) => { color_map[n] = RC.colors[RC.keys[i]]; });

    const va = c.value_axis || {}, warnings = [], diff = new Set();
    RC.fixed.forEach((f) => warnings.push({ code: 'W-CHART', detail: `${f.key}: ${f.from} 对底面不足 3:1，自动调为 ${f.to}` }));
    const horizontal = !!c.horizontal, stacked = !!c.stacked;
    if (horizontal && kind !== 'bar') throw new Error('horizontal 只用于 bar');
    if (stacked && kind !== 'bar') throw new Error('stacked 只用于 bar（部分—整体的构成；折线与面积不堆叠，避免基线漂移误读）');
    const vals = ser.flatMap((s) => s.values).filter((v) => v !== null);
    const miss = ser.reduce((a, s) => a + s.values.filter((v) => v === null).length, 0);
    if (miss) warnings.push({ code: 'W-CHART', detail: `${miss} 个缺失值（null）：折线断开、柱不画、不出标签；图注须说明缺失原因` });
    if (miss && kind === 'area') diff.add('missing-as-zero');
    if (byCat && (vals.some((v) => v < 0) || !vals.some((v) => v > 0))) throw new Error('饼 / 环形图的值必须非负且合计 > 0');
    if (stacked && vals.some((v) => v < 0)) throw new Error('堆叠柱不允许负值');

    /* 图例：true | false | 'direct'（直标；原生 PPTX 回退为图例） */
    const legend_mode = c.legend === 'direct' ? 'direct' : (c.legend ?? (byCat || k > 1)) ? 'legend' : 'none';
    if (legend_mode === 'direct') { if (kind === 'bar') throw new Error("legend:'direct' 只用于 line / area / pie / donut"); diff.add('direct-labels'); }
    const dl = c.data_labels ?? (byCat || (kind === 'bar' && (k === 1 || stacked)));
    if (dl !== true && dl !== false && dl !== 'highlight') throw new Error("data_labels 只能是 true | false | 'highlight'");

    /* 轴与数字精度 */
    let axis = { min: null, max: null, step: null }, truncated = false, decimals = 0, pct = false;
    const refs = (c.reference || []).map((x) => ({ value: x.value, label: x.label == null ? '' : String(x.label) }));
    const bands = (c.band || []).map((x) => ({ from: x.from, to: x.to, label: x.label == null ? '' : String(x.label) }));
    if (byCat) {
      if (cats.length > 5) warnings.push({ code: 'W-CHART', detail: `${cats.length} 类（craft.md 信息设计：饼 / 环只给 ≤ 5 个互斥部分，更多改条形图）` });
      if (refs.length || bands.length) throw new Error('reference / band 只用于 bar / line / area');
      pct = c.label_mode === 'percent';
      const tot = ser[0].values.reduce((a, b) => a + b, 0), ps = ser[0].values.map((v) => v / tot * 100);
      decimals = c.decimals ?? (pct ? (ps.reduce((a, b) => a + Math.round(b), 0) === 100 ? 0 : 1) : Math.min(2, Math.max(...ser[0].values.map(decOf))));
    } else {
      if (c.label_mode) throw new Error('label_mode 只用于 pie / donut');
      const ext = stacked ? cats.map((_, i) => ser.reduce((a, s) => a + s.values[i], 0)) : vals;
      const refv = refs.map((x) => x.value).concat(bands.flatMap((x) => [x.from, x.to]));
      if (refv.some((v) => typeof v !== 'number' || !Number.isFinite(v))) throw new Error('reference.value / band.from / band.to 必须是有限数字');
      bands.forEach((b) => { if (!(b.from < b.to)) throw new Error('band 必须 from < to'); });
      const fixLo = va.min != null, fixHi = va.max != null;
      let lo = va.min ?? Math.min(0, ...ext, ...refv), hi = va.max ?? Math.max(0, ...ext, ...refv);
      if (hi <= lo) { if (fixLo && fixHi) throw new Error('value_axis.min 必须小于 max'); hi = lo + 1; }
      const sc = scale(lo, hi, fixLo, fixHi, va.step);
      lo = sc.lo; hi = sc.hi;
      const eps = (hi - lo) * 1e-9;
      if (ext.some((v) => v < lo - eps || v > hi + eps)) throw new Error(`数据超出坐标轴 [${lo}, ${hi}]：图形会被裁切，数据不得被轴范围吞掉`);
      if (refv.some((v) => v < lo - eps || v > hi + eps)) throw new Error(`reference / band 超出坐标轴 [${lo}, ${hi}]`);
      if (['bar', 'area'].includes(kind) && lo > 0) {
        if (!va.truncated) throw new Error(`${kind} 的数值轴不从 0 起（min=${lo}）：长度 / 面积编码数量，截轴会夸大差异；确需截轴请写 value_axis.truncated:true 并在图注说明`);
        truncated = true; warnings.push({ code: 'W-CHART', detail: `${kind} 截轴，起点 ${lo}（已在图上标注「截轴」）` }); diff.add('truncation-mark');
      } else if (va.truncated && lo <= 0) throw new Error('value_axis.truncated 与轴起点矛盾：轴包含 0，不是截轴');
      axis = { min: lo, max: hi, step: sc.step };
      decimals = c.decimals ?? Math.min(2, Math.max(...vals.map(decOf)));
      if (stacked) diff.add('stack-total');
      if (refs.length) diff.add('reference-lines');
      if (bands.length) diff.add('bands');
    }
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 4) throw new Error('decimals 必须是 0–4 的整数');
    if (dl === 'highlight') diff.add('label-subset');

    /* 强调（highlight）：单系列 / 饼环按「类别」强调，多系列按「系列」强调；匹配名称或 id；其余退到结构层（向底面混合） */
    const hlRaw = c.highlight == null ? [] : [].concat(c.highlight).map(String);
    const hlMode = byCat || k === 1 ? 'category' : 'series';
    const hlKeys = hlMode === 'category' ? cats.map((n, i) => [n, String((d.category_ids || [])[i] ?? '')]) : ser.map((s, i) => [names[i], String(s.id ?? '')]);
    const hl = new Set();
    hlRaw.forEach((sel) => { const i = hlKeys.findIndex((p) => p.includes(sel)); if (i < 0) throw new Error(`highlight「${sel}」找不到对应的${hlMode === 'category' ? '类别' : '系列'}`); hl.add(i); });
    if (dl === 'highlight' && !hl.size) throw new Error("data_labels:'highlight' 需要 highlight");
    if (hl.size && !byCat && k > 1 && legend_mode === 'legend') warnings.push({ code: 'W-CHART', detail: '退让系列必须直标：改 legend:"direct"（craft §chart）' });
    const catAt = (v, what) => { const i = cats.findIndex((n, q) => n === String(v) || String((d.category_ids || [])[q] ?? '') === String(v)); if (i < 0) throw new Error(`annotation.${what}「${v}」找不到类别`); return i; };
    const callouts = [], ranges = [];
    (c.annotation || []).forEach((a) => {
      if (byCat) throw new Error('annotation 只用于 bar / line / area');
      if (!a.text) throw new Error('annotation.text 不能为空：用一句话结论取代图例阅读');
      if (a.range) { if (c.horizontal) throw new Error('annotation.range 只用于竖向图'); ranges.push({ i0: catAt(a.range[0], 'range'), i1: catAt(a.range[1], 'range'), text: String(a.text) }); return; }
      const j = a.series == null ? 0 : ser.findIndex((s, q) => names[q] === String(a.series) || String(s.id ?? '') === String(a.series)); if (j < 0) throw new Error(`annotation.series「${a.series}」找不到系列`);
      callouts.push({ i: catAt(a.at, 'at'), j, text: String(a.text), side: a.side === 'down' ? 'down' : 'up' });
    });
    if (callouts.length + ranges.length) diff.add('annotation');
    const fills = {};
    ser.forEach((s, j) => {
      fills[names[j]] = cats.map((n, i) => {
        const col = byCat ? color_map[n] : color_map[names[j]];
        if (!col || !hl.size) return col;
        if (hlMode === 'category') return kind === 'bar' || byCat ? (hl.has(i) ? col : mute(col, S)) : col;   // 折线 / 面积的类别强调落在点与标签上，线本身不变
        return hl.has(j) ? col : mute(col, S);
      });
    });

    const units = [...new Set(ser.map((s) => s.unit).filter(Boolean))];
    return { kind, items, color_map: Object.fromEntries(items.map((n, i) => [RC.keys[i], color_map[n]])), by_name: color_map, sort: c.__sort || 'none', issues, fills, highlight: { mode: hlMode, indices: [...hl].sort((a, b) => a - b), names: [...hl].map((i) => hlKeys[i][0]) },
      legend: legend_mode !== 'none', legend_mode, data_labels: !!dl, label_scope: dl === 'highlight' ? 'highlight' : 'all', label_mode: pct ? 'percent' : 'value', decimals,
      unit: c.unit || (units.length === 1 ? units[0] : ''), axis_min: axis.min, axis_max: axis.max, axis_step: axis.step, truncated,
      horizontal, stacked, surface: S, default_palette_used: defaultUsed, warnings, native_diff: [...diff],
      annotations: { reference: refs, band: bands, callout: callouts, range: ranges }, canvas: { w: W, h: H } };
  }

  /* ---------- SVG 共用 ---------- */
  const svg = (host, inner, c, R) => {
    const id = 'dkc' + Math.random().toString(36).slice(2, 8), title = c.title || '图表';
    const desc = (c.data.series || []).map((s) => `${s.name}：${(c.data.categories || []).map((t, i) => `${t} ${s.values[i] ?? '缺失'}`).join('，')}`).join('；').slice(0, 700);
    host.innerHTML = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-labelledby="${id}t ${id}d" style="font-family:inherit;font-variant-numeric:tabular-nums lining-nums;text-rendering:geometricPrecision"><title id="${id}t">${esc(title)}</title><desc id="${id}d">${esc(`${c.kind}${R.unit ? '，单位 ' + R.unit : ''}。${desc}`)}</desc>${inner}</svg>`;
  };
  const text = (x, y, s, o) => `<text x="${r2(x)}" y="${r2(y)}"${o.a ? ` text-anchor="${o.a}"` : ''} font-size="${o.z || FS.label}"${o.w ? ` font-weight="${o.w}"` : ''} fill="${o.fill}"${o.op ? ` fill-opacity="${o.op}"` : ''}${o.halo ? ` stroke="${o.halo}" stroke-width="4" stroke-linejoin="round" style="paint-order:stroke"` : ''}>${esc(s)}</text>`;
  function spread(a, gap, lo, hi) {            // 一维标签避让：按 y 排序，向下推开，越界再整体回推
    a.sort((p, q) => p.y - q.y);
    for (let i = 1; i < a.length; i++) if (a[i].y - a[i - 1].y < gap) a[i].y = a[i - 1].y + gap;
    for (let i = a.length - 1; i >= 0; i--) { const mx = hi - (a.length - 1 - i) * gap; if (a[i].y > mx) a[i].y = mx; }
    for (let i = 0; i < a.length; i++) { const mn = lo + i * gap; if (a[i].y < mn) a[i].y = mn; }
    return a;
  }
  const isPie = (R) => R.kind === 'pie' || R.kind === 'donut';
  const swatch = (R, c, n, i) => { const f = R.fills[isPie(R) ? String(c.data.series[0].name) : n]; return f ? f[isPie(R) ? i : 0] : R.by_name[n]; };
  const legend = (R, c, x, y0, ink) => R.items.map((n, i) => `<rect x="${r2(x)}" y="${r2(y0 + i * 28)}" width="14" height="14" fill="${swatch(R, c, n, i)}"/>${text(x + 22, y0 + 12 + i * 28, fit(n, W - x - 26, FS.legend), { fill: ink, w: R.highlight.names.includes(n) ? 600 : 0 })}`).join('');

  /* ---------- 饼 / 环 ---------- */
  function pie(host, c, R, ink) {
    const cats = c.data.categories.map(String), s0 = c.data.series[0], v = s0.values, S = R.surface, donut = c.kind === 'donut';
    const tot = v.reduce((a, b) => a + b, 0), direct = R.legend_mode === 'direct', pctMode = R.label_mode === 'percent';
    const r = Math.min(direct ? 118 : 132, (H - 76) / 2), ri = donut ? r * .6 : 0, cy = H / 2;
    const cx = R.legend_mode === 'legend' ? Math.round(r + 52) : W / 2;
    if (r < 40) throw new Error('容器过矮，饼 / 环无法容纳');
    const P = (a, q) => `${r2(cx + q * Math.cos(a))},${r2(cy + q * Math.sin(a))}`;
    const ltxt = (x) => (pctMode ? num(x / tot * 100, R.decimals) + '%' : num(x, R.decimals) + R.unit);
    let a0 = -Math.PI / 2, g = '', labs = '', lead = '';
    const outs = [];
    v.forEach((x, i) => {
      if (!(x > 0)) return;
      const a1 = a0 + x / tot * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0, fill = R.fills[s0.name][i], full = x / tot > .9999;
      const d = full ? `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z${ri ? `M${cx - ri},${cy}a${ri},${ri} 0 1,1 ${2 * ri},0a${ri},${ri} 0 1,1 ${-2 * ri},0Z` : ''}`
        : ri ? `M${P(a0, r)}A${r},${r} 0 ${big} 1 ${P(a1, r)}L${P(a1, ri)}A${ri},${ri} 0 ${big} 0 ${P(a0, ri)}Z` : `M${cx},${cy}L${P(a0, r)}A${r},${r} 0 ${big} 1 ${P(a1, r)}Z`;
      g += `<path d="${d}" fill="${fill}" fill-rule="evenodd" stroke="${S}" stroke-width="2" stroke-linejoin="round"/>`;
      const emph = R.highlight.indices.includes(i), show = (R.data_labels && (R.label_scope === 'all' || emph)) || direct;
      if (show) {
        const am = (a0 + a1) / 2, t = ltxt(x), rr = ri ? (r + ri) / 2 : r * .66, arc = (a1 - a0) * rr, w = tw(t, FS.label);
        if (!direct && (full || (arc >= w + 12 && (!ri || r - ri >= 30)))) labs += text(cx + (full && !ri ? 0 : rr * Math.cos(am)), cy + (full && !ri ? 0 : rr * Math.sin(am)) + 7, t, { a: 'middle', fill: inkOn(fill, ink, S), w: emph ? 600 : 0 });
        else outs.push({ i, am, t, emph, y: cy + Math.sin(am) * (r + 16) + 6, right: Math.cos(am) >= 0 });
      }
      a0 = a1;
    });
    [true, false].forEach((side) => spread(outs.filter((o) => o.right === side), 24, 18, H - 8).forEach((o) => {
      const ex = cx + (side ? 1 : -1) * (r + 16), tx = ex + (side ? 6 : -6), avail = side ? W - 4 - tx : tx - 4;
      const label = direct ? fit(cats[o.i], Math.max(40, avail - tw(' ' + o.t, FS.label)), FS.label) + ' ' + o.t : o.t;
      lead += `<polyline points="${P(o.am, r + 3)} ${r2(ex)},${r2(o.y - 6)}" fill="none" stroke="${ink}" stroke-opacity=".5" stroke-width="1.2"/>`;
      labs += text(tx, o.y, label, { a: side ? 'start' : 'end', fill: ink, w: o.emph ? 600 : 0, halo: S });
    }));
    svg(host, g + lead + labs + (R.legend_mode === 'legend' ? legend(R, c, cx + r + 40, Math.max(16, H / 2 - cats.length * 14), ink) : ''), c, R);
  }

  /* ---------- 柱 / 条 / 折线 / 面积 ---------- */
  function cartesian(host, c, R, ink) {
    const cats = c.data.categories.map(String), ser = c.data.series, n = cats.length, k = ser.length, S = R.surface;
    const lo = R.axis_min, hi = R.axis_max, step = R.axis_step, hor = R.horizontal, stk = R.stacked, kind = c.kind, mode = R.legend_mode, hl = R.highlight;
    const ticks = []; for (let i = 0, m = Math.round((hi - lo) / step); i <= m; i++) ticks.push(+(lo + i * step).toFixed(10));
    const tdec = Math.min(4, decOf(step)), tickTxt = ticks.map((t) => num(t, tdec));
    const caption = [R.unit ? `单位：${R.unit}` : '', R.truncated ? '截轴' : ''].filter(Boolean).join(' · ');
    const T = caption ? 38 : 24, nameW = Math.max(0, ...R.items.map((s) => tw(s, FS.legend)));
    const Rt = mode === 'legend' ? Math.min(200, Math.ceil(nameW) + 46) : mode === 'direct' ? Math.min(176, Math.ceil(nameW) + 40 + (R.data_labels ? 22 : 0)) : hor ? Math.max(26, Math.ceil(tw(tickTxt.at(-1), FS.axis) / 2) + 6) : 26;
    const catLines = hor ? cats.map((t) => wrap(t, 176, FS.axis, 2)) : null;
    const L = hor ? Math.min(190, Math.ceil(Math.max(...catLines.flat().map((l) => tw(l, FS.axis)))) + 16) : Math.max(44, Math.ceil(Math.max(...tickTxt.map((t) => tw(t, FS.axis)))) + 16);
    const pw = W - L - Rt, slot0 = pw / n;
    const every = hor ? 1 : Math.max(1, Math.ceil(46 / slot0), Math.ceil((Math.min(60, ...[Math.max(...cats.map((t) => tw(t, FS.axis)))]) + 8) / slot0));   // 类别过密：隔 every 个标一个，标签可用宽度 = 步幅宽（不再按单槽宽折行成 “1/月/…”）
    const vLines = hor ? null : cats.map((t, i) => (i % every ? [] : wrap(t, slot0 * every - 6, FS.axis, 2)));
    const B = hor ? 42 : 18 + 22 * Math.max(...vLines.map((l) => l.length));
    const ph = H - T - B;
    if (ph < 70 || pw < 140) throw new Error('容器过小，图表无法容纳（至少约 640×260；16:9 最稳妥）');
    const slot = (hor ? ph : pw) / n, sc = (v) => (v - lo) / (hi - lo), X = (v) => L + pw * sc(v), Y = (v) => T + ph * (1 - sc(v)), base0 = Math.max(lo, Math.min(0, hi));
    let g = '', labs = '', thinned = false;
    const gap = k > 1 && !stk ? 3 : 0;
    const bsz = stk || k === 1 ? Math.min(slot * .62, 88) : Math.min(slot * .76 / k, 64), gsz = stk ? bsz : k * bsz + (k - 1) * gap, o0 = (slot - gsz) / 2;
    const emph = (i, j) => (hl.mode === 'category' ? hl.indices.includes(i) : hl.indices.includes(j));
    const wantLabel = (i, j) => R.data_labels && (R.label_scope === 'all' || emph(i, j));
    const bolder = (i, j) => (hl.indices.length && emph(i, j) ? 600 : 0);

    /* 区间 → 网格 → 基线 → 轴标签 */
    R.annotations.band.forEach((b) => {
      g += hor ? `<rect x="${r2(X(b.from))}" y="${T}" width="${r2(X(b.to) - X(b.from))}" height="${ph}" fill="${ink}" fill-opacity=".07"/>` : `<rect x="${L}" y="${r2(Y(b.to))}" width="${pw}" height="${r2(Y(b.from) - Y(b.to))}" fill="${ink}" fill-opacity=".07"/>`;
      if (b.label) g += hor ? text(X(b.from) + 6, T + 20, fit(b.label, X(b.to) - X(b.from) - 8, FS.label), { fill: ink, op: .85 }) : text(L + 6, Y(b.to) + 20, fit(b.label, pw - 12, FS.label), { fill: ink, op: .85 });
    });
    ticks.forEach((t, i) => {
      const isBase = Math.abs(t - base0) < 1e-9, so = isBase ? .6 : .12, sw = isBase ? 1.5 : 1;
      g += hor ? `<line x1="${r2(X(t))}" x2="${r2(X(t))}" y1="${T}" y2="${T + ph}" stroke="${ink}" stroke-opacity="${so}" stroke-width="${sw}"/>${text(X(t), H - 14, tickTxt[i], { a: 'middle', z: FS.axis, fill: ink, op: .8 })}`
        : `<line x1="${L}" x2="${L + pw}" y1="${r2(Y(t))}" y2="${r2(Y(t))}" stroke="${ink}" stroke-opacity="${so}" stroke-width="${sw}"/>${text(L - 8, Y(t) + 6, tickTxt[i], { a: 'end', z: FS.axis, fill: ink, op: .8 })}`;
    });
    if (caption) g += text(hor ? L : 2, 22, caption, { fill: ink, op: .8, z: 18 });
    if (R.truncated) g += `<path d="M${L - 10},${r2(Y(lo) - 12)}l8,-5l8,10l8,-5" fill="none" stroke="${ink}" stroke-width="1.5"/>`;
    cats.forEach((t, i) => {
      const bold = hl.mode === 'category' && hl.indices.includes(i) ? 600 : 0;
      if (hor) { const ls = catLines[i], y0 = T + (i + .5) * slot - (ls.length - 1) * 11 + 6; ls.forEach((l, q) => { g += text(L - 8, y0 + q * 22, l, { a: 'end', fill: ink, w: bold }); }); }
      else if (i % every === 0) vLines[i].forEach((l, q) => { g += text(L + (i + .5) * slot, T + ph + 24 + q * 22, l, { a: 'middle', fill: ink, w: bold }); });
    });

    /* 系列：强调系列最后绘制（压在上层） */
    const order = ser.map((_, j) => j).sort((a, b) => (hl.mode === 'series' && hl.indices.includes(a) ? 1 : 0) - (hl.mode === 'series' && hl.indices.includes(b) ? 1 : 0));
    const pts = {};
    order.forEach((j) => {
      const s = ser[j], fl = R.fills[s.name];
      if (kind === 'bar') {
        s.values.forEach((v, i) => {
          if (v === null) return;
          const fill = fl[i], off = i * slot + o0 + (stk ? 0 : j * (bsz + gap));
          const a = stk ? ser.slice(0, j).reduce((q, z) => q + z.values[i], 0) : base0, b = stk ? a + v : v;
          if (hor) {
            const x0 = X(a), x1 = X(b), len = Math.abs(x1 - x0);
            g += `<rect x="${r2(Math.min(x0, x1))}" y="${r2(T + off)}" width="${r2(len)}" height="${r2(bsz)}" fill="${fill}"/>`;
            if (!wantLabel(i, j)) return;
            const s1 = lab(v, R), w = tw(s1, FS.label), cy = T + off + bsz / 2 + 7;
            if (stk) { if (len >= w + 10) labs += text(Math.min(x0, x1) + len / 2, cy, s1, { a: 'middle', fill: inkOn(fill, ink, S), w: bolder(i, j) }); else thinned = true; }
            else if (v < 0 && X(base0) + 7 + w <= W - 2) labs += text(X(base0) + 7, cy, s1, { fill: ink, w: bolder(i, j), halo: S });   // 负值标签放在零线另一侧：不压类别标签
            else if (v >= 0 && x1 + 7 + w <= W - 2) labs += text(x1 + 7, cy, s1, { fill: ink, w: bolder(i, j), halo: S });
            else if (len >= w + 14) labs += text(v >= 0 ? x1 - 7 : x1 + 7, cy, s1, { a: v >= 0 ? 'end' : 'start', fill: inkOn(fill, ink, S), w: bolder(i, j) });
            else thinned = true;
          } else {
            const y0 = Y(a), y1 = Y(b), len = Math.abs(y1 - y0);
            g += `<rect x="${r2(L + off)}" y="${r2(Math.min(y0, y1))}" width="${r2(bsz)}" height="${r2(len)}" fill="${fill}"/>`;
            if (!wantLabel(i, j)) return;
            const s1 = lab(v, R), w = tw(s1, FS.label), cx = L + off + bsz / 2, room = k === 1 || stk ? slot - 4 : bsz + gap + 4;
            if (stk) { if (len >= 26 && w <= bsz + 6) labs += text(cx, (y0 + y1) / 2 + 7, s1, { a: 'middle', fill: inkOn(fill, ink, S), w: bolder(i, j) }); else thinned = true; }
            else if (w > room && !emph(i, j)) thinned = true;
            else if (v >= 0 ? y1 - 7 >= 16 : y1 + 24 <= T + ph + 2) labs += text(cx, v >= 0 ? y1 - 7 : y1 + 24, s1, { a: 'middle', fill: ink, w: bolder(i, j), halo: S });
            else if (len >= 30) labs += text(cx, v >= 0 ? y1 + 24 : y1 - 10, s1, { a: 'middle', fill: inkOn(fill, ink, S), w: bolder(i, j) });
            else thinned = true;
          }
        });
      } else {
        const col = R.by_name[s.name], isHl = hl.mode === 'series' && hl.indices.length ? hl.indices.includes(j) : true, line = fl[0];
        const p = s.values.map((v, i) => [L + (i + .5) * slot, v === null ? null : Y(v), v]); pts[j] = p;
        const segs = []; let cur = []; p.forEach((q) => { if (q[1] === null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(q); }); if (cur.length) segs.push(cur);   // null 把线切成独立片段
        segs.forEach((sg) => {
          if (kind === 'area') g += `<path d="M${r2(sg[0][0])},${r2(Y(base0))}L${sg.map((q) => r2(q[0]) + ',' + r2(q[1])).join('L')}L${r2(sg.at(-1)[0])},${r2(Y(base0))}Z" fill="${line}" fill-opacity="${isHl ? (k === 1 ? .22 : .16) : .1}"/>`;
          if (sg.length > 1) g += `<polyline points="${sg.map((q) => r2(q[0]) + ',' + r2(q[1])).join(' ')}" fill="none" stroke="${line}" stroke-width="${isHl ? 3 : 2}" stroke-linejoin="round" stroke-linecap="round"/>`;
        });
        p.forEach((q, i) => { if (q[1] === null) return; const e = hl.mode === 'category' && hl.indices.includes(i); g += `<circle cx="${r2(q[0])}" cy="${r2(q[1])}" r="${e ? 6.5 : isHl ? 4 : 3}" fill="${e ? col : line}" stroke="${S}" stroke-width="${e ? 2.5 : 1.5}"/>`; });
      }
    });
    if (kind === 'bar' && stk && R.data_labels && R.label_scope === 'all') cats.forEach((t, i) => {   // 堆叠合计：构成与总量同时可读
      const tot = ser.reduce((q, z) => q + z.values[i], 0), s1 = lab(tot, R);
      labs += hor ? text(X(tot) + 7, T + i * slot + o0 + bsz / 2 + 7, s1, { fill: ink, w: 600, halo: S }) : text(L + i * slot + o0 + bsz / 2, Y(tot) - 7, s1, { a: 'middle', fill: ink, w: 600, halo: S });
    });

    /* 折线 / 面积的数据标签：同一类别内纵向避让；横向放不下则抽稀（保留首、末、极值与强调点） */
    if (kind !== 'bar' && R.data_labels) {
      const wmax = Math.max(0, ...Object.values(pts).flat().filter((q) => q[2] !== null).map((q) => tw(lab(q[2], R), FS.label))), tight = wmax + 8 > slot;
      const keep = (i, j) => { const vs = ser[j].values.filter((x) => x !== null), v = ser[j].values[i]; return emph(i, j) || i === 0 || i === n - 1 || v === Math.max(...vs) || v === Math.min(...vs); };
      for (let i = 0; i < n; i++) {
        const want = order.filter((j) => wantLabel(i, j) && ser[j].values[i] !== null), use = want.filter((j) => !tight || keep(i, j));
        if (use.length < want.length) thinned = true;
        const col = use.map((j) => ({ j, y: pts[j][i][1], v: ser[j].values[i], x: pts[j][i][0] })).sort((p, q) => p.y - q.y);
        col.forEach((o, q) => { o.y = q === 0 ? o.y - 12 : o.y + 26; });
        spread(col, 24, T + 12, T + ph - 2).forEach((o) => { labs += text(o.x, o.y, lab(o.v, R), { a: 'middle', fill: ink, w: bolder(i, o.j), halo: S }); });
      }
    }
    if (thinned) R.native_diff = [...new Set([...R.native_diff, 'label-thinning'])];

    /* 注释：区间底纹 + 点 callout（引线离图形 ≥ 6px，文字压图用底面色描边）——一句话结论取代图例阅读 */
    R.annotations.range.forEach((a) => {
      const x0 = L + slot * a.i0, x1 = L + slot * (a.i1 + 1);
      g += `<rect x="${r2(x0)}" y="${T}" width="${r2(x1 - x0)}" height="${ph}" fill="${ink}" fill-opacity=".07"/>`;
      wrap(a.text, Math.max(80, x1 - x0 - 12), FS.label, 2).forEach((ln, q) => { labs += text(x0 + 6, T + 20 + q * 22, ln, { fill: ink, halo: S }); });
    });
    R.annotations.callout.forEach((a) => {
      const v = ser[a.j].values[a.i]; if (v === null) return;
      const c0 = (hor ? T : L) + slot * (a.i + .5), p0 = hor ? [X(v), c0] : [c0, Y(v)], right = (hor ? p0[1] - T : p0[0] - L) < (hor ? ph : pw) / 2;
      const lines = wrap(a.text, 190, FS.label, 3), wmax = Math.max(...lines.map((s) => tw(s, FS.label))), s = a.side === 'down' ? 1 : -1;
      const ax = p0[0] + (hor ? 6 : 0), ay = p0[1] + (hor ? 0 : 6 * s), ex = Math.max(L + 2, Math.min(W - 6 - wmax, ax + (right ? 28 : -28 - wmax))) , ey = ay + 30 * s;
      g += `<polyline points="${r2(ax)},${r2(ay)} ${r2(ax + (right ? 14 : -14))},${r2(ey)} ${r2(right ? ex : ex + wmax)},${r2(ey)}" fill="none" stroke="${ink}" stroke-opacity=".8" stroke-width="1.5"/>`;
      lines.forEach((ln, q) => { labs += text(ex, ey + (s < 0 ? -8 - (lines.length - 1 - q) * 22 : 20 + q * 22), ln, { fill: ink, w: 600, halo: S }); });
    });

    /* 参考线 */
    R.annotations.reference.forEach((a) => {
      if (hor) {
        const x = X(a.value); g += `<line x1="${r2(x)}" x2="${r2(x)}" y1="${T}" y2="${T + ph}" stroke="${ink}" stroke-opacity=".75" stroke-width="1.5" stroke-dasharray="6 4"/>`;
        if (a.label) { const right = x + 6 + tw(a.label, FS.label) <= W - 2; labs += text(right ? x + 6 : x - 6, T + 18, a.label, { a: right ? 'start' : 'end', fill: ink, halo: S }); }
      } else {
        const y = Y(a.value); g += `<line x1="${L}" x2="${L + pw}" y1="${r2(y)}" y2="${r2(y)}" stroke="${ink}" stroke-opacity=".75" stroke-width="1.5" stroke-dasharray="6 4"/>`;
        if (a.label) {                                  // 标签放在离数据更远的一端（首 / 末类别）
          const near = (i) => Math.min(...Object.values(pts).filter((p) => p[i][1] !== null).map((p) => Math.abs(p[i][1] - y)), ...(kind === 'bar' ? ser.filter((z) => z.values[i] !== null).map((z) => Math.abs(Y(z.values[i]) - y)) : []), Infinity);
          const left = near(0) > near(n - 1), w = Math.min(pw - 8, tw(a.label, FS.label));
          labs += text(left ? L + 4 : L + pw - 4, y - 7, fit(a.label, pw - 8, FS.label), { a: left ? 'start' : 'end', fill: ink, halo: S });
        }
      }
    });

    /* 直标 / 图例 */
    let side = '';
    if (mode === 'direct') {
      const lastOf = (j) => pts[j].findLast((q) => q[1] !== null), x0 = L + (n - .5) * slot + 12 + (R.data_labels ? Math.min(34, Math.max(0, ...ser.map((_, j) => tw(lab(lastOf(j)[2], R), FS.label))) * .6 + 2) : 0), ends = ser.map((_, j) => ({ j, y: lastOf(j)[1] + 7 }));
      side = spread(ends, 24, T + 10, T + ph).map((o) => `<rect x="${r2(x0)}" y="${r2(o.y - 11)}" width="12" height="4" fill="${R.fills[ser[o.j].name][0]}"/>${text(x0 + 18, o.y, fit(ser[o.j].name, W - x0 - 22, FS.legend), { fill: ink, w: hl.mode === 'series' && hl.indices.includes(o.j) ? 600 : 0 })}`).join('');
    } else if (mode === 'legend') side = legend(R, c, W - Rt + 20, T + 4, ink);
    svg(host, g + labs + side, c, R);
  }

  /* ---------- 表格：数字列右对齐 + 等宽数字；> 6 行才用斑马纹（craft.md 总表） ---------- */
  function table(host, d, ink) {
    const heads = d.headers || [], rows = d.rows || [], S = surface(host), inkHex = hex(ink) || '#000000';
    if (rows.some((r) => r.length !== heads.length)) throw new Error('table：每行单元格数必须等于表头列数');
    const numRe = /^[−\-+]?[¥$€]?[\d,]+(\.\d+)?\s?(%|[A-Za-z万亿元×]{0,3})?$/, isNum = heads.map((_, j) => rows.length > 0 && rows.every((r) => numRe.test(String(r[j] ?? '').trim())));
    const zebra = rows.length > 6, bg = mix(S, inkHex, .05), hair = mix(S, inkHex, .2);
    const cell = (t, tag, j, i) => `<${tag} style="text-align:${isNum[j] ? 'right' : 'left'};padding:6px 12px;font-variant-numeric:tabular-nums lining-nums;${tag === 'th' ? `font-weight:600;border-bottom:2px solid ${ink}` : `border-bottom:1px solid ${hair};${zebra && i % 2 ? `background:${bg}` : ''}`}">${esc(t)}</${tag}>`;
    host.innerHTML = `<table style="width:100%;border-collapse:collapse;font:inherit;font-size:${FS.table}px;color:inherit"><thead><tr>${heads.map((h, j) => cell(h, 'th', j, 0)).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr>${r.map((t, j) => cell(t, 'td', j, i)).join('')}</tr>`).join('')}</tbody></table>`;
  }

  function drawExt(host, c, ink) {     // 扩展图种：纯函数 render(spec, theme) → SVG；可编辑 PPTX 中为局部图像 + 数据旁路（data-chart）
    const w = host.offsetWidth || parseFloat(host.style.width) || 0, h = host.offsetHeight || parseFloat(host.style.height) || 0;
    H = w && h ? Math.max(160, Math.min(640, Math.round(W * h / w))) : 360;
    const S = surface(host), cs = META.brief?.system?.color_system?.data, ser = c.data?.series || [];
    const RC = DeckChartCore.resolveColors({ entries: ser.map((s) => ({ id: s.id, name: s.name })), explicit: c.color_map, map: cs ? DeckChartCore.pickTwin(cs.series_map, S) : null, surface: S, palette: c.palette?.length ? c.palette : META.palette?.length ? META.palette : derivedPalette(host), fallback: PALETTE });
    if (RC.issues.length) throw new Error('color-identity: ' + RC.issues.join('; '));
    const def = RC.defaultUsed, color = (id) => RC.colors[String(id)];
    const out = DeckChartExt.render(c, { surface: S, ink: hex(ink) || '#000000', color, measure: tw, h: H, font: FAM });
    host.innerHTML = out.svg; host.dataset.dkResolved = JSON.stringify({ ...out.resolved, default_palette_used: def, contrast_fixed: RC.fixed }); delete host.dataset.chartError;
  }
  function groupAxis(c) {     // scale_group：同组图表取数值并集 → nice 轴，写入 value_axis（作者已写 min 与 max 则不动）
    const va = c.value_axis || {}; if (!c.scale_group || (va.min != null && va.max != null)) return c;
    let vals = [0]; document.querySelectorAll('[data-chart]').forEach((h) => { try { const o = JSON.parse(h.dataset.chart); if (o.scale_group === c.scale_group) (o.data?.series || []).forEach((s) => (s.values || []).forEach((v) => { if (typeof v === 'number') vals.push(v); })); } catch (_) { /* 坏 spec 由各自 draw 报错 */ } });
    const sc = scale(Math.min(...vals), Math.max(...vals) || 1, false, false);
    return { ...c, value_axis: { ...va, min: va.min ?? sc.lo, max: va.max ?? sc.hi, step: va.step ?? sc.step } };
  }
  function sortSpec(c) {      // sort：bar 默认降序（时间序列除外）；类别、category_ids、各系列 values 同序重排（唯一实现：chart-core.sortOrder）
    const d = c.data || {}, ser = d.series;
    if (!Array.isArray(d.categories) || !Array.isArray(ser) || !ser.length || !Array.isArray(ser[0].values) || c.kind === 'table' || (window.DeckChartExt && DeckChartExt.KINDS.includes(c.kind))) return c;
    const { order, mode } = DeckChartCore.sortOrder(c, d.categories.map(String), ser), o = { ...c, __sort: mode };
    if (order.every((v, i) => v === i)) return o;
    const pick = (a) => (Array.isArray(a) && a.length === order.length ? order.map((i) => a[i]) : a);
    const hlKeep = c.highlight; o.data = { ...d, categories: pick(d.categories), category_ids: pick(d.category_ids), series: ser.map((s) => ({ ...s, values: pick(s.values) })) }; o.highlight = hlKeep;
    if (!d.category_ids) delete o.data.category_ids;
    return o;
  }
  function draw(host) {
    try {
      const c = groupAxis(sortSpec(JSON.parse(host.dataset.chart)));
      const ink = host.dataset.ink || getComputedStyle(host).color;
      FAM = getComputedStyle(host).fontFamily || FAM;
      if (window.DeckChartExt && DeckChartExt.KINDS.includes(c.kind)) { drawExt(host, c, ink); return; }
      if (c.kind === 'table') { table(host, c.data || {}, ink); host.dataset.dkResolved = JSON.stringify({ kind: 'table' }); delete host.dataset.chartError; return; }
      if (!KINDS.includes(c.kind)) throw new Error('unsupported kind ' + c.kind + '（支持 bar line area pie donut table；scatter slope dumbbell waterfall heatmap stacked-area 须加载 web/chart-ext.js；其他图表请作者绘制 SVG 并带 data-chart-spec）');
      const w = host.offsetWidth || parseFloat(host.style.width) || 0, h = host.offsetHeight || parseFloat(host.style.height) || 0;
      H = w && h ? Math.max(160, Math.min(640, Math.round(W * h / w))) : 360;       // 画布高随容器宽高比：不留黑边，与 PPTX 原生图表占满同一个框一致
      const R = resolve(c, host);
      if (R.issues.length) throw new Error('color-identity: ' + R.issues.join('; '));
            const inkHex = hex(ink) || '#000000';
      (c.kind === 'pie' || c.kind === 'donut' ? pie : cartesian)(host, c, R, inkHex);
      host.dataset.dkResolved = JSON.stringify({ ...R, ink: inkHex });
      delete host.dataset.chartError;
    } catch (e) { host.dataset.chartError = e.message; console.error('[chart] ' + e.message); }
  }
  const run = () => document.querySelectorAll('[data-chart]').forEach(draw);
  window.DeckChart = { redraw: run };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);          // 字体就绪后按实测宽度重排
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
