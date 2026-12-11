/* PPT Visual Art Director · chart-core 46.0.0 —— chart.js 与 chart-ext.js 共享的纯函数（无 DOM）：格式、刻度、退让色、取色、排序。
   浏览器 window.DeckChartCore，Node module.exports。须在 color.js 之后、chart.js / chart-ext.js 之前加载。
   颜色键语义（唯一）：稳定 id；name 仅在缺 id 时兜底。color_map / color_system.data.{series_map,category_map} 同此。 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./color.js')); else root.DeckChartCore = factory(root.DeckColor); })(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';
  const MINUS = '−';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const r2 = (n) => Math.round(n * 100) / 100;
  const group = (i) => i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const decOf = (x) => { const m = /(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(x)); return Math.max(0, (m[1] || '').length - Number(m[2] || 0)); };
  const num = (v, dec) => { const s = Math.abs(v).toFixed(dec), [i, f] = s.split('.'); return (v < 0 && +s !== 0 ? MINUS : '') + group(i) + (f ? '.' + f : ''); };
  function fmt(v, dec, o) {                             // 千分位、统一小数位、负号 −、可选 万 / 亿；单位只放轴端或末位标签，不进每个刻度
    o = o || {}; let s = v, suf = '';
    if (o.zh) { const a = Math.abs(v); if (a >= 1e8) { s = v / 1e8; suf = '亿'; } else if (a >= 1e4) { s = v / 1e4; suf = '万'; } }
    return num(s, dec) + suf + (o.unit || '');
  }

  /* 刻度：nice step ∈ {1, 2, 2.5, 5}×10ⁿ；自动范围向外取整到刻度；作者固定的端点不动，刻度从起点起算（PPTX major_unit 与之一致） */
  function scale(lo, hi, fixLo, fixHi, userStep) {
    const span = hi - lo, clean = (x) => +x.toFixed(10), cands = [];
    for (let e = Math.floor(Math.log10(span / 8)) - 1; e <= Math.ceil(Math.log10(span)) + 1; e++) for (const m of [1, 2, 2.5, 5]) cands.push(clean(m * 10 ** e));
    let step = userStep;
    if (!step && fixLo && fixHi) {
      const ok = cands.filter((s) => { const n = span / s; return Math.abs(n - Math.round(n)) < 1e-9 && n >= 3 && n <= 8; });
      step = ok.length ? ok.reduce((a, b) => (Math.abs(span / b - 5) < Math.abs(span / a - 5) ? b : a)) : clean(span / 4);
    } else if (!step) step = cands.find((s) => s >= span / 4 - 1e-12) || span / 4;
    const n = Math.ceil(span / step - 1e-9);
    if (!fixLo && !fixHi) { lo = clean(Math.floor(lo / step + 1e-9) * step); hi = clean(lo + Math.ceil((hi - lo) / step - 1e-9) * step); }
    else if (!fixLo) lo = clean(hi - n * step);
    else if (!fixHi) hi = clean(lo + n * step);
    return { lo, hi, step };
  }
  function niceTicks(lo, hi) {                          // 约 4 格；scale() 的刻度列表形式（chart-ext 用）
    const s = scale(lo, hi === lo ? lo + 1 : hi, false, false), t = [];
    for (let i = 0, m = Math.round((s.hi - s.lo) / s.step); i <= m; i++) t.push(+(s.lo + i * s.step).toFixed(10));
    return { lo: s.lo, hi: s.hi, step: s.step, ticks: t };
  }

  /* 非强调数据退到结构层：向底面混合，仍 ≥ muted 对比；退让系列必须直标（audit / W-CHART） */
  function mute(c, s) { for (const t of [.62, .54, .46, .38, .3]) { const m = C.mix(c, s, t); if (C.contrast(m, s) >= C.CHECK.muted) return m; } return C.mix(c, s, .3); }

  /* 深浅孪生映射 → 当前底面对应的一侧（底面亮度 < .3 取 dark）。只给一侧时用该侧（之后由 ensureContrast 兜底）。 */
  function pickTwin(map, surface) {
    if (!map) return {}; const dark = C.lum(surface) < .3;
    return (dark ? map.dark || map.light : map.light || map.dark) || {};
  }

  /* 取色（唯一实现）：entries = [{id, name}]；优先级 color_map ＞ color_system.data 孪生映射 ＞ palette 位置色。
     键 = id，缺 id 时用 name。主系列对底面不足 3:1 自动加深 / 提亮（fixed 列出）。返回 { colors:{key:hex}, keys, issues, defaultUsed, fixed } */
  function resolveColors(o) {
    const { entries, explicit = {}, map = null, surface, palette = null, fallback = [] } = o, colors = {}, keys = [], issues = [], fixed = [], useMap = !!(map && Object.keys(map).length);
    let defaultUsed = false;
    entries.forEach((e, i) => {
      const key = e.id != null && e.id !== '' ? String(e.id) : String(e.name); keys.push(key);
      let c = explicit[key] ?? explicit[String(e.name)];
      if (!c && useMap) { c = map[key] ?? map[String(e.name)]; if (!c) issues.push(`${e.name}${key !== String(e.name) ? '(' + key + ')' : ''}: color_system.data 中没有该 id${e.id == null ? '（且缺 id，name 兜底也未命中）' : ''}`); }
      if (!c && !useMap) { const pal = palette && palette.length ? palette : (defaultUsed = true, fallback); c = pal[i % pal.length]; }
      if (!c) return;
      c = String(c).toUpperCase();
      const f = C.ensureContrast(c, surface, C.CHECK.graphic).toUpperCase(); if (f !== c) { fixed.push({ key, from: c, to: f }); c = f; }
      colors[key] = c;
    });
    return { colors, keys, issues, defaultUsed, fixed };
  }

  /* 排序：sort = auto | desc | asc | none。auto：bar 且类别不是时间序列 → 降序；其余保持原序（时间序列、折线、面积、饼环）。
     多系列按首系列（堆叠按合计）排；null 排末尾。返回新下标序（恒等序 = 不动）。 */
  const TIME = /^(\d{4}([-/.年]\d{1,2}.*)?|(FY|CY)?\d{2,4}\s?[QH][1-4]|[QH][1-4]|\d{1,2}月|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|周.|星期.|[MWD]\d{1,3}\b|第\d+)/i;
  const isTimeLike = (cats) => cats.length > 1 && cats.every((c) => TIME.test(String(c).trim()));
  function sortOrder(c, cats, series) {
    const idx = cats.map((_, i) => i); let mode = c.sort || 'auto';
    if (mode === 'auto') mode = c.kind === 'bar' && !isTimeLike(cats) && c.x_axis?.scale !== 'time' ? 'desc' : 'none';
    if (mode === 'none') return { order: idx, mode };
    const key = (i) => (c.stacked ? series.reduce((a, s) => a + (s.values[i] || 0), 0) : series[0].values[i]);
    idx.sort((a, b) => { const x = key(a), y = key(b); if (x === null || y === null) return x === y ? a - b : x === null ? 1 : -1; return (mode === 'desc' ? y - x : x - y) || a - b; });
    return { order: idx, mode };
  }
  return { MINUS, esc, r2, group, decOf, num, fmt, scale, niceTicks, mute, pickTwin, resolveColors, sortOrder, isTimeLike };
});
