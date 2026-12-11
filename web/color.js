/* PPT Visual Art Director · color 46.0.0 —— OKLCH 推导 + 色彩自检（纯函数，无 DOM；浏览器 window.DeckColor，Node module.exports）
   输入：品牌硬值 | 图像取样（scripts/probe.py）| 材料名 → 输出：世界 / 结构 / 事件 三层 + 分类 / 顺序 / 发散 三类数据色板，深浅场孪生。
   阈值 CHECK 与 references/craft.md「Design Tokens」同值（改数值先改总表）。 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.DeckColor = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const CHECK = { text: 4.5, large: 3, graphic: 3, muted: 1.5, deltaE: 8, cvdDeltaE: 5, darkDL: 40 };   // deltaE：OKLab 欧氏距离 ×100
  const MATERIAL = { stone: [75, .02], concrete: [250, .01], metal: [250, .02], steel: [240, .03], glass: [215, .03], wood: [60, .06], paper: [85, .015], ceramic: [75, .02], plant: [145, .07], ink: [265, .02], sand: [80, .05], water: [225, .06] };
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const toLin = (v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const fromLin = (v) => (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055);
  const parse = (h) => { const n = parseInt(String(h).replace('#', ''), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const hex = (rgb) => '#' + rgb.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('').toUpperCase();
  function toOklab(h) {
    const [r, g, b] = parse(h).map((v) => toLin(v / 255));
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s];
  }
  function fromOklabLin([L, a, b]) {
    const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
  }
  const toOklch = (h) => { const [L, a, b] = toOklab(h); return [L, Math.hypot(a, b), (Math.atan2(b, a) * 180 / Math.PI + 360) % 360]; };
  const inGamut = (lin) => lin.every((v) => v >= -.0005 && v <= 1.0005);
  function fromOklch(L, C, h) {          // 超出色域时降低彩度（保持明度与色相）
    for (let c = C; c >= 0; c -= .002) { const lin = fromOklabLin([L, c * Math.cos(h * Math.PI / 180), c * Math.sin(h * Math.PI / 180)]); if (inGamut(lin)) return hex(lin.map((v) => fromLin(clamp(v)) * 255)); }
    return hex([L, L, L].map((v) => fromLin(clamp(v)) * 255));
  }
  const lum = (h) => { const [r, g, b] = parse(h).map((v) => toLin(v / 255)); return .2126 * r + .7152 * g + .0722 * b; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const deltaE = (a, b) => { const p = toOklab(a), q = toOklab(b); return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  const dL = (a, b) => Math.abs(toLabL(a) - toLabL(b));
  const toLabL = (h) => { const y = lum(h); const f = y > 216 / 24389 ? Math.cbrt(y) : (24389 / 27 * y + 16) / 116; return 116 * f - 16; };   // CIE L*：ΔL* ≥ 40 的度量
  const mix = (a, b, t) => { const p = parse(a), q = parse(b); return hex(p.map((v, i) => v * (1 - t) + q[i] * t)); };
  const CVD = { protan: [[.152286, 1.052583, -.204868], [.114503, .786281, .099216], [-.003882, -.048116, 1.051998]], deutan: [[.367322, .860646, -.227968], [.280085, .672501, .047413], [-.01182, .04294, .968881]], tritan: [[1.255528, -.076749, -.178779], [-.078411, .930809, .147602], [.004733, .691367, .3039]] };   // Machado 2009，严重度 1.0
  const cvd = (h, type) => { const lin = parse(h).map((v) => toLin(v / 255)), M = CVD[type]; return hex(M.map((row) => fromLin(clamp(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])) * 255)); };
  const warm = (h) => h < 110 || h >= 330;

  /* 输入归一：brand（#hex）| samples（#hex[]，scripts/probe.py 产出，取彩度加权主色）| material（名称）→ { h, C, from, hard? } */
  function seedOf(inp) {
    if (inp.brand) { const [, C, h] = toOklch(inp.brand); return { h, C, from: 'brand', hard: inp.brand.toUpperCase() }; }
    if (inp.samples && inp.samples.length) {
      let x = 0, y = 0, w = 0; inp.samples.forEach((s) => { const [, C, h] = toOklch(s); x += Math.cos(h * Math.PI / 180) * C; y += Math.sin(h * Math.PI / 180) * C; w += C; });
      return { h: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360, C: w / inp.samples.length, from: 'samples' };
    }
    const m = MATERIAL[String(inp.material || '').toLowerCase()]; return m ? { h: m[0], C: m[1], from: 'material' } : null;
  }

  /* 把颜色沿明度推到与 bg 对比 ≥ need（保持色相与彩度，超色域自动降彩）；已达标原样返回 */
  function ensureContrast(c, bg, need) {
    if (contrast(c, bg) >= need) return c;
    const [L0, C, h] = toOklch(c), up = lum(bg) < .3; let L = L0, out = c;
    for (let i = 0; i < 60 && contrast(out, bg) < need; i++) { L = clamp(L + (up ? .015 : -.015), .04, .98); out = fromOklch(L, C, h); }
    return out;
  }

  /* 分类色板：明度 ±.06 交错；色相取 30° 网格，按「正常 + 三类色觉缺陷下两两 ΔE 的最小值」搜索最优顺序（槽 0 = 事件色相）。
     生成后仍不达 cvdDeltaE 的色对写入 needs_direct_label：这些系列必须直标或加线型。 */
  function categorical(bg, dark, evH) {
    const base = dark ? .72 : .54, hues = Array.from({ length: 12 }, (_, k) => (evH + 30 * k) % 360);
    const col = (k, lv) => ensureContrast(fromOklch(base + (lv ? .06 : -.06), .12, hues[k]), bg, CHECK.graphic);
    const cs = hues.map((_, k) => [col(k, 1), col(k, 0)]), views = (h) => [h, cvd(h, 'protan'), cvd(h, 'deutan'), cvd(h, 'tritan')];
    const vw = cs.map((p) => p.map(views)), pd = (a, la, b, lb) => Math.min(...[0, 1, 2, 3].map((v) => deltaE(vw[a][la][v], vw[b][lb][v])));
    let best = { s: -1, o: [0, 1, 2, 3, 4, 5] };
    (function dfs(o, used, s) {
      if (s <= best.s) return;
      if (o.length === 6) { best = { s, o: o.slice() }; return; }
      for (let k = 1; k < 12; k++) if (!used[k]) {
        let m = s; for (let i = 0; i < o.length && m > best.s; i++) m = Math.min(m, pd(o[i], i % 2 ? 0 : 1, k, o.length % 2 ? 0 : 1));
        used[k] = 1; o.push(k); dfs(o, used, m); o.pop(); used[k] = 0;
      }
    })([0], { 0: 1 }, 99);
    const colors = best.o.map((k, i) => cs[k][i % 2 ? 1 : 0]), needs = [];
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) if (Math.min(...['protan', 'deutan', 'tritan'].map((t) => deltaE(cvd(colors[i], t), cvd(colors[j], t)))) < CHECK.cvdDeltaE) needs.push([i, j]);
    return { colors, needs_direct_label: needs };
  }

  /* derive(input) → 世界 / 结构 / 事件 三层 + 三类数据色板 + 深浅孪生。无输入返回 null（调用方回落默认色板并报 W-CHART-DEFAULT-PALETTE）。
     冷暖只出现在「世界层 vs 事件层」：事件层 = 品牌硬值（无硬值时取种子的相反色温）；世界层 = 相反色温的低彩中性（暖种子 → 冷灰蓝 250°，冷种子 → 暖沙 60°）。 */
  function derive(inp) {
    const seed = seedOf(inp || {}); if (!seed) return null;
    const evH = seed.hard ? seed.h : (warm(seed.h) ? 235 : 45), evWarm = warm(evH), wH = evWarm ? 250 : 60, wC = .016;
    const twin = (mode) => {
      const dark = mode === 'dark', bg = fromOklch(dark ? .17 : .965, wC, wH);
      const ink = fromOklch(dark ? .95 : .2, .01, wH), ink2 = fromOklch(dark ? .76 : .42, .015, wH);
      const structure = { line: mix(bg, ink, .16), mute: mix(bg, ink, .42), panel: mix(bg, ink, .06) };
      const accent = ensureContrast(seed.hard || fromOklch(dark ? .74 : .52, .17, evH), bg, CHECK.graphic);
      const cat = categorical(bg, dark, evH);
      const sequential = [0, 1, 2, 3, 4, 5, 6].map((i) => { const t = i / 6; return fromOklch(dark ? .28 + .6 * t : .95 - .62 * t, .02 + .13 * Math.sin(Math.PI * (.15 + .7 * t)), evH); });
      const hB = (evH + 180) % 360, diverging = [0, 1, 2, 3, 4, 5, 6].map((i) => { const t = Math.abs(i - 3) / 3; return i === 3 ? fromOklch(dark ? .3 : .93, .01, wH) : fromOklch(dark ? .3 + .45 * t : .93 - .42 * t, .02 + .13 * t, i < 3 ? evH : hB); });
      return { world: { bg, ink, ink2 }, structure, event: { accent, hard: !!seed.hard && accent === seed.hard }, data: { categorical: cat.colors, needs_direct_label: cat.needs_direct_label, sequential, diverging } };
    };
    return { source: seed.from, hue: Math.round(seed.h), dark: twin('dark'), light: twin('light') };
  }

  /* 把 derive 结果写成 deck-meta 可直接粘贴的深浅孪生映射：ids 按序取分类色。 */
  function seriesMap(r, ids) { const o = { dark: {}, light: {} }; ids.forEach((id, i) => { o.dark[id] = r.dark.data.categorical[i % 6]; o.light[id] = r.light.data.categorical[i % 6]; }); return o; }

  /* audit：返回问题列表（空 = 通过）。主系列 ≥ graphic(3:1)，退让系列 ≥ muted 且必须直标；CVD 不足且未直标 → 须直标 / 线型兜底。
     resolve()（web/chart.js）与 drawExt 经 web/chart-core.js 调用：主系列不足 3:1 自动 ensureContrast。 */
  function audit(series, bg, opts) {
    const o = opts || {}, issues = [];
    series.forEach((s, i) => {
      const c = contrast(s.color, bg), need = s.muted ? CHECK.muted : CHECK.graphic;
      if (c < need) issues.push({ code: 'CONTRAST', series: s.id || i, detail: `${c.toFixed(2)}:1 < ${need}:1` });
      if (s.muted && !(s.direct_label || o.direct_labels)) issues.push({ code: 'MUTED-NEEDS-LABEL', series: s.id || i, detail: '退让系列必须直标' });
    });
    for (let i = 1; i < series.length; i++) {
      const a = series[i - 1], b = series[i], de = deltaE(a.color, b.color);
      if (de < CHECK.deltaE && !(a.muted || b.muted)) issues.push({ code: 'DELTA-E', series: `${a.id || i - 1}/${b.id || i}`, detail: `ΔE ${de.toFixed(1)} < ${CHECK.deltaE}` });
    }
    for (const t of Object.keys(CVD)) for (let i = 0; i < series.length; i++) for (let j = i + 1; j < series.length; j++) {
      const de = deltaE(cvd(series[i].color, t), cvd(series[j].color, t));
      if (de < CHECK.cvdDeltaE && !(o.direct_labels || (series[i].direct_label && series[j].direct_label))) issues.push({ code: 'CVD-' + t.toUpperCase(), series: `${series[i].id || i}/${series[j].id || j}`, detail: `ΔE ${de.toFixed(1)} < ${CHECK.cvdDeltaE}；须直标或线型兜底` });
    }
    return issues;
  }
  return { CHECK, toOklch, fromOklch, contrast, deltaE, dL, mix, cvd, derive, seriesMap, ensureContrast, audit, lum, warm };
});
