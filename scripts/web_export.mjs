#!/usr/bin/env node
/* Web Presentation → audit / shots / PDF / PPTX.   node scripts/web_export.mjs <audit|shots|pdf|pptx-image|pptx|plan> deck.html [out] [--assets DIR] [--shots DIR] [--from-shots DIR] [--dpr 2|3]
   Deterministic: DOM (final state, motion off) → per-element strategy (native text/shape/image/chart | raster | skip) → plan.json → compile.py.
   Never screenshots a whole slide into a PPTX. Everything downgraded is written to the report, not hidden. */
import { launchBrowser } from './launch.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2), [cmd, deckArg] = argv, rest = argv.slice(2);
const FORCE = argv.includes('--force');   // 唯一覆盖开关：只由用户显式给出，绝不由脚本自行追加（compile.py 同口径）
const outArg = rest[0] && !rest[0].startsWith('--') ? rest[0] : undefined;
const opt = (k, d) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : d; };
if (!cmd || !deckArg) { console.error('usage: web_export.mjs <audit|shots|pdf|pptx-image|pptx|plan> deck.html [out] [--assets DIR] [--shots DIR] [--from-shots DIR] [--dpr 2|3] [--force]'); process.exit(2); }
const deckPath = path.resolve(deckArg), deckUrl = pathToFileURL(deckPath).href;
const J = (o) => JSON.stringify(o, null, 2);
/* 设计意图的 HTML 写法（data-*）→ plan 字段。契约单一出处：dev/tests/contract_parity.mjs 核对它与 plan.schema.json、limits.json、web.md 一致。 */
const DESIGN_ATTRS = {'focus-el': 'focus_element', 'temperament': 'temperament', 'negative': 'negative_space', 'hero-ratio': 'hero_ratio', 'reading-path': 'reading_path', 'exception': 'exception', 'motif': 'brief.motif'};
const TEMPERAMENTS = ['open', 'immersive', 'editorial', 'architectural', 'museum', 'dense', 'dramatic'];
const NEG_ROLES = ['focus', 'group', 'pause', 'direction', 'image_text'];
/* 阈值单一事实来源：scripts/limits.json。审计的最小字号 = 正文下限 pt × 4/3（容差 0.01px）（与 compile.py 的 W-PT 同源） */
const LIM = JSON.parse(fs.readFileSync(path.join(HERE, 'limits.json'), 'utf8')), MIN_PX = +(LIM.type.min_pt.text * 4 / 3 - 0.01).toFixed(2);
const die = (errs) => { console.error(J({ status: 'ERROR', errors: errs })); process.exit(2); };

/* ---- 路径守卫 + 原子写入：与 scripts/model.py 的 guard_paths / place_atomic 同口径 ----
   输出不得是符号链接 / 目录 / 硬链接 / 输入文件；扩展名必须匹配；已存在默认不覆盖（--force 才替换）；
   先写同目录临时文件，再 link（目标已存在则原子失败）或 rename（--force）放入；失败不留半成品。 */
function guardOut(label, p, suffix, inputs = []) {
  const errs = [], target = path.resolve(p);
  let lst = null; try { lst = fs.lstatSync(target); } catch { /* absent */ }
  if (lst?.isSymbolicLink()) errs.push(`${label} 是符号链接，拒绝经链接写出: ${target}`);
  if (suffix && path.extname(target).toLowerCase() !== suffix) errs.push(`${label} 只能是 ${suffix} 文件: ${path.basename(target)}`);
  for (const i of inputs) { if (i && path.resolve(i) === target) errs.push(`${label} 与输入是同一个文件，会覆盖它: ${target}`); }
  let st = null; try { st = fs.statSync(target); } catch { /* absent */ }
  if (st?.isDirectory()) errs.push(`${label} 路径是目录: ${target}`);
  else if (!fs.existsSync(path.dirname(target))) errs.push(`${label} 所在目录不存在，先建目录: ${path.dirname(target)}`);
  else if (st && st.nlink > 1) errs.push(`${label} 是硬链接（链接数 ${st.nlink}），拒绝覆盖: ${target}`);
  else if (st && !FORCE) errs.push(`${label} 已存在，未写入；确认要替换就加 --force: ${target}`);
  return errs;
}
const tmpBeside = (dest, ext = '.part') => path.join(path.dirname(dest), `.${path.basename(dest)}.${crypto.randomBytes(6).toString('hex')}${ext}`);
function placeAtomic(tmp, dest) {
  try { if (FORCE) fs.renameSync(tmp, dest); else { fs.linkSync(tmp, dest); fs.unlinkSync(tmp); } }   // linkSync 在目标已存在时抛 EEXIST
  finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}
function writeAtomic(dest, data) { const t = tmpBeside(dest); fs.writeFileSync(t, data, { flag: 'wx' }); placeAtomic(t, dest); }
function copyAtomic(src, dest) { const t = tmpBeside(dest); fs.copyFileSync(src, t, fs.constants.COPYFILE_EXCL); placeAtomic(t, dest); }
const inside = (root, p) => { const r = path.relative(fs.realpathSync(root), fs.realpathSync(p)); return r !== '' && !r.startsWith('..') && !path.isAbsolute(r); };
const SUPPORTED_IMG = ['png', 'jpg', 'jpeg', 'webp'];   // 原生图片：compile.py / python-pptx 能无损嵌入的格式；其余走元素级栅格并记降级

/* 默认安全、可复现的资源策略：只放行 file: / data: / blob: / about:；任何 http(s) 请求一律中止并记入 logs（audit 判 BLOCK）。
   远程字体、图片、CSS 会让渲染随网络与版本漂移，必须先落到 deck 目录内（assets/）再引用。 */
async function lockNetwork(ctx, logs) {
  await ctx.route(/^(?!file:|data:|blob:|about:)/i, (route) => { logs.push('external-request-blocked: ' + route.request().url()); return route.abort(); });
}
async function open(browser, { w = 1280, h = 720, dpr = 2, q = 'export', mobile = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: mobile, reducedMotion: q ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage(); const logs = []; await lockNetwork(ctx, logs);
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  page.on('requestfailed', r => logs.push('requestfailed: ' + r.url()));
  await page.goto(deckUrl + (q ? `?${q}` : ''), { waitUntil: 'load' });
  await page.waitForSelector('html[data-dk-ready="1"]', { state: 'attached', timeout: 8000 });
  return { ctx, page, logs };
}

/* ---------------- in-page extraction (runs in the browser) ---------------- */
function extractSlide(idx, cfg) {
  const S = document.querySelectorAll('.dk-stage > .slide')[idx];
  const SR = S.getBoundingClientRect(), items = [], flags = [];
  let n = 0;
  const PX = 1 / 96;
  const rgba = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const hex = (c) => '#' + [c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
  const rel = (r) => ({ x: r.left - SR.left, y: r.top - SR.top, w: r.width, h: r.height });
  const inch = (b) => ({ x: +(b.x * PX).toFixed(4), y: +(b.y * PX).toFixed(4), w: +(b.w * PX).toFixed(4), h: +(b.h * PX).toFixed(4) });
  const flag = (id, code, msg) => flags.push({ id, code, msg });
  const effOpacity = (el) => { let o = 1; for (let e = el; e && e !== S.parentElement; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
  const natural = (f) => /noto|source ?han|思源/i.test(f) ? 1.448 : /yahei|微软/i.test(f) ? 1.32 : /simsun|simhei|宋体|黑体/i.test(f) ? 1.15 : 1.2;
  const fam = (cs) => cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
  const INLINE = new Set(['SPAN', 'B', 'STRONG', 'EM', 'I', 'BR', 'A', 'SMALL', 'SUB', 'SUP', 'MARK', 'U', 'S', 'CODE']);
  const hasBox = (cs) => (rgba(cs.backgroundColor)?.a > 0) || cs.backgroundImage !== 'none' || ['Top', 'Right', 'Bottom', 'Left'].some(s => parseFloat(cs['border' + s + 'Width']) > 0 && cs['border' + s + 'Style'] !== 'none');
  /* 2D 变换：把 transform + 独立属性 translate/rotate/scale 合成一个矩阵，按线性部分分类。
     只有“纯旋转”能原生表达（PPTX xfrm rot）；缩放、错切、镜像、组合、3D 一律触发局部栅格并写明原因。 */
  const xform = (cs) => {
    const none = { rot: 0, why: '' };
    const tr = cs.translate, ro = cs.rotate, sc = cs.scale, tf = cs.transform;
    if ((!tf || tf === 'none') && (!tr || tr === 'none') && (!ro || ro === 'none') && (!sc || sc === 'none')) return none;
    let m = new DOMMatrix();
    try {
      if (tr && tr !== 'none') { const p = tr.split(/\s+/).map(parseFloat); m = m.translate(p[0] || 0, p[1] || 0, p[2] || 0); }
      if (ro && ro !== 'none') { const t = ro.split(/\s+/); if (t.length > 1) return { rot: 0, why: 'transform-3d (rotate axis)' }; m = m.rotate(parseFloat(ro)); }
      if (sc && sc !== 'none') { const p = sc.split(/\s+/).map(parseFloat); m = m.scale(p[0], p[1] ?? p[0], p[2] ?? 1); }
      if (tf && tf !== 'none') m = m.multiply(new DOMMatrix(tf));
    } catch (e) { return { rot: 0, why: 'transform-unparsable' }; }
    if (!m.is2D) return { rot: 0, why: 'transform-3d' };
    const { a, b, c, d } = m, sx = Math.hypot(a, b), sy = Math.hypot(c, d), det = a * d - b * c, E = .01, parts = [];
    const rot = Math.atan2(b, a) * 180 / Math.PI;
    const skewed = sx * sy > 0 && Math.abs(a * c + b * d) / (sx * sy) > E;
    if (det < 0) parts.push('flip');
    if (skewed) { parts.push('skew'); if (Math.abs(Math.sqrt(Math.abs(det)) - 1) > E) parts.push('scale'); }
    else if (Math.abs(sx - 1) > E || Math.abs(sy - 1) > E) parts.push(Math.abs(sx - sy) > E ? 'scale-nonuniform' : 'scale');
    if (parts.length) { if (!skewed && Math.abs(rot) > .05) parts.push('rotate'); return { rot: 0, why: 'transform-' + parts.join('+') }; }
    return { rot: Math.round(rot * 10) / 10, why: '' };
  };
  const needsRaster = (el, cs) => {
    if (el.dataset.x === 'raster') return 'data-x=raster';
    if (['SVG', 'CANVAS', 'VIDEO'].includes(el.tagName.toUpperCase())) return el.tagName.toLowerCase() + ' → raster';
    if (cs.filter !== 'none') return 'filter'; if ((cs.backdropFilter || 'none') !== 'none') return 'backdrop-filter';
    if (cs.mixBlendMode !== 'normal') return 'mix-blend-mode'; if (cs.clipPath !== 'none') return 'clip-path';
    if ((cs.maskImage || 'none') !== 'none') return 'mask'; if ((cs.webkitBackgroundClip || cs.backgroundClip) === 'text') return 'background-clip:text';
    if ((cs.writingMode || 'horizontal-tb') !== 'horizontal-tb') return 'writing-mode:' + cs.writingMode;
    if (cs.columnCount !== 'auto' && cs.columnCount !== '1') return 'multi-column text';
    if ((cs.perspective || 'none') !== 'none' || cs.transformStyle === 'preserve-3d') return 'perspective / preserve-3d';
    const x = xform(cs); if (x.why) return x.why;
    if (x.rot) {
      const kids = [...el.children].some((k) => !INLINE.has(k.tagName));
      if (kids) return 'rotated container (children cannot inherit rotation natively)';
      if (el.tagName === 'IMG' || /^url\(/.test(cs.backgroundImage)) return 'rotated image/background';
    }
    return '';
  };
  const rotation = (cs) => xform(cs).rot;
  const layoutBox = (el, cs) => { // un-rotated layout box, centred on the visual centre
    const r = el.getBoundingClientRect(), rot = rotation(cs);
    if (!rot) return rel(r);
    const w = el.offsetWidth, h = el.offsetHeight, cx = r.left + r.width / 2 - SR.left, cy = r.top + r.height / 2 - SR.top;
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  };
  /* 版权：只继承真实来源。元素/祖先/子孙上的 data-rights 全为 cleared 才是 cleared，任一 blocked 即 blocked，其余（含无声明）一律 pending；栅格化本身不构成授权。 */
  const rightsOf = (el) => {
    const v = new Set(); const up = el.closest('[data-rights]'); if (up) v.add(up.dataset.rights);
    el.querySelectorAll('[data-rights]').forEach((k) => v.add(k.dataset.rights));
    const imgs = [el, ...el.querySelectorAll('*')].filter((k) => k.tagName === 'IMG' || /^url\(/.test(getComputedStyle(k).backgroundImage));
    if (imgs.some((k) => !(k.dataset.rights || k.closest('[data-rights]')))) v.add('pending');
    if (v.has('blocked')) return 'blocked'; if (!v.size || [...v].some((x) => x !== 'cleared')) return 'pending'; return 'cleared';
  };
  /* 素材来源：data-asset='{"source","reference","generation":{tool,prompt,brief?},"used_as_evidence"}' 放在 img / 背景元素 / 其祖先上；
     rights 仍由 data-rights 继承。这里只收集事实（自身、祖先、子孙），栅格化与否都不改写它们；sha256 一律在 Node 侧由真实字节算出。 */
  const provOf = (el) => {
    const metas = [], seen = new Set(), take = (k) => { if (!k || seen.has(k)) return; seen.add(k); try { const m = JSON.parse(k.dataset.asset); if (m && typeof m === 'object') metas.push(m); } catch (_) { metas.push({ _invalid: k.dataset.asset.slice(0, 60) }); } };
    take(el.closest('[data-asset]')); el.querySelectorAll('[data-asset]').forEach(take);
    return { rights: rightsOf(el), metas };
  };
  const marks = {};
  const mark = (el) => { const id = 'r' + idx + '_' + (++n); el.setAttribute('data-dk-eid', id); marks[id] = el.tagName.toLowerCase() + (el.id ? '#' + el.id : ''); return id; };   // marks: 源元素选择器，写进 manifest 便于逐元素追溯
  const gradient = (bg, id) => {
    const m = /linear-gradient\((.*)\)$/.exec(bg); if (!m) return null;
    const parts = m[1].match(/(?:[^,(]|\([^)]*\))+/g).map(s => s.trim());
    let ang = 180; const first = parts[0];
    if (/deg$/.test(first)) { ang = parseFloat(first); parts.shift(); }
    else if (/^to /.test(first)) { ang = { 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top': 0 }[first] ?? 180; parts.shift(); }
    const stops = parts.map(p => rgba(/rgba?\([^)]*\)/.exec(p)?.[0])).filter(Boolean);
    if (stops.length < 2) return null;
    if (stops.length > 2) flag(id, 'W-GRADIENT', `${stops.length} stops simplified to first/last`);
    const a = stops[0], b = stops[stops.length - 1], plan = ((ang - 90 + 540) % 360) - 180;
    const g = { from: hex(a), to: hex(b), angle: plan }; if (a.a < 1) g.from_alpha = Math.max(.01, +a.a.toFixed(3)); if (b.a < 1) g.to_alpha = Math.max(.01, +b.a.toFixed(3));
    return g;
  };
  const textFrom = (root) => { // → runs [{t,style}] with CSS whitespace collapsed
    const out = [];
    const walk = (node, cs, o = 1) => {
      if (node.nodeType === 3) { let t = node.textContent; const ws = cs.whiteSpace; if (!/^pre/.test(ws)) t = t.replace(/\s+/g, ' ');
        const tt = cs.textTransform; if (tt === 'uppercase') t = t.toUpperCase(); else if (tt === 'lowercase') t = t.toLowerCase(); if (t) out.push({ t, cs, o }); }
      else if (node.nodeType === 1) { if (node.tagName === 'BR') { out.push({ t: '\n', cs, o }); return; } const c = getComputedStyle(node); if (c.display === 'none') return; node.childNodes.forEach(k => walk(k, c, o * +c.opacity)); }
    };
    root.childNodes.forEach(k => walk(k, getComputedStyle(root)));
    return out;
  };
  const emitText = (el, cs, rectOverride) => {
    const runs = textFrom(el); let all = runs.map(r => r.t).join('');
    if (!all.replace(/[\s\n]/g, '')) return;
    // trim edges of first/last runs
    runs[0].t = runs[0].t.replace(/^\s+/, ''); runs[runs.length - 1].t = runs[runs.length - 1].t.replace(/\s+$/, '');
    all = runs.map(r => r.t).join('').replace(/ *\n */g, '\n');
    const op = effOpacity(el), bgc = (() => { for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c && c.a > .5) return c; } return { r: 255, g: 255, b: 255 }; })();
    const colorOf = (c) => { const k = rgba(c.color); return hex(k); };   // 墨色本身；透明度走原生 alpha（元素 opacity × 颜色 alpha），不再与背景色预混合
    const alphaOf = (c, o = 1) => { const k = rgba(c.color); const a = +(k.a * op * o).toFixed(3); return a < 1 ? Math.max(.01, a) : 1; };
    const italicOf = (c) => c.fontStyle === 'italic' || c.fontStyle.startsWith('oblique');
    const px2pt = (v) => +(parseFloat(v) * .75).toFixed(2);
    const base = { fs: px2pt(cs.fontSize), col: colorOf(cs), alpha: alphaOf(cs), italic: italicOf(cs), bold: +cs.fontWeight >= 600, font: fam(cs), ls: cs.letterSpacing === 'normal' ? 0 : +(parseFloat(cs.letterSpacing) * .75).toFixed(2) };
    const rr = runs.filter(r => r.t).map(r => { const c = r.cs; const o = { text: r.t.replace(/ *\n */g, '\n') };
      const f = px2pt(c.fontSize), col = colorOf(c), b = +c.fontWeight >= 600, fm = fam(c), al = alphaOf(c, r.o), it = italicOf(c), ls2 = c.letterSpacing === 'normal' ? 0 : +(parseFloat(c.letterSpacing) * .75).toFixed(2);
      if (f !== base.fs) o.font_size = f; if (col !== base.col) o.color = col; if (b !== base.bold) o.bold = b; if (fm !== base.font) o.font = fm;
      if (it !== base.italic) o.italic = it; if (al !== base.alpha) o.alpha = al; if (ls2 !== base.ls) o.letter_spacing_pt = Math.max(-40, Math.min(40, ls2)); return o; });
    const merged = []; rr.forEach(r => { const p = merged[merged.length - 1]; if (p && JSON.stringify({ ...p, text: 0 }) === JSON.stringify({ ...r, text: 0 })) p.text += r.text; else merged.push({ ...r }); });
    const rng = document.createRange(); rng.selectNodeContents(el);
    const rects = [...rng.getClientRects()].filter(r => r.width > 0 && r.height > 0);
    if (!rects.length) return;
    const ur = rects.reduce((a, r) => ({ l: Math.min(a.l, r.left), t: Math.min(a.t, r.top), r: Math.max(a.r, r.right), b: Math.max(a.b, r.bottom) }), { l: 1e9, t: 1e9, r: -1e9, b: -1e9 });
    const er = el.getBoundingClientRect(), pl = parseFloat(cs.paddingLeft) || 0, pr = parseFloat(cs.paddingRight) || 0;
    let bx = rectOverride ? rel(rectOverride) : { x: er.left - SR.left + pl, y: ur.t - SR.top, w: er.width - pl - pr, h: ur.b - ur.t };
    if (!rectOverride && cs.display.startsWith('inline')) bx = { x: ur.l - SR.left, y: ur.t - SR.top, w: ur.r - ur.l, h: ur.b - ur.t };
    const lhpx = cs.lineHeight === 'normal' ? parseFloat(cs.fontSize) * natural(base.font) : parseFloat(cs.lineHeight);
    const lines = Math.max(1, Math.round(bx.h / lhpx)), grow = lines === 1 ? .08 : .02;
    const rtl = cs.direction === 'rtl', align = ({ start: rtl ? 'right' : 'left', left: 'left', center: 'center', right: 'right', end: rtl ? 'left' : 'right', justify: 'justify', 'justify-all': 'justify', 'match-parent': 'left' })[cs.textAlign] || 'left';
    const dw = bx.w * grow; if (align === 'left' || align === 'justify') bx.w += dw; else if (align === 'right') { bx.x -= dw; bx.w += dw; } else { bx.x -= dw / 2; bx.w += dw; }
    const tag = el.tagName, type = el.dataset.xType || (/^H[12]$/.test(tag) ? 'title' : 'text');
    const id = el.id || el.dataset.id || 'e' + (++n);
    const ls = lhpx / (parseFloat(cs.fontSize) * natural(base.font));
    const it = { id: 't' + idx + '_' + id.replace(/[^\w-]/g, ''), type, ...inch(bx), content: all, font_size: base.fs, font: base.font, color: base.col, bold: base.bold, align, pad_in: 0,
      line_spacing: +Math.min(3, Math.max(.8, ls)).toFixed(3), valign: 'top' };
    if (base.ls) it.letter_spacing_pt = Math.max(-40, Math.min(40, base.ls));
    if (base.italic) it.italic = true;
    if (base.alpha < 1) it.alpha = base.alpha;
    if (merged.length > 1 || merged.some(m => Object.keys(m).length > 1)) it.runs = merged;
    const rot = rotation(cs); if (rot) it.rotation = rot;
    /* 文字转换覆盖面：能原生表达的写进 plan（italic / justify / alpha / 字体 / 字重 / 字距 / 行距 / 对齐），表达不了的显式告警，不静默丢失 */
    const wts = new Set(runs.map((r) => +r.cs.fontWeight)); wts.add(+cs.fontWeight);
    const oddW = [...wts].filter((w) => ![400, 700].includes(w));
    if (oddW.length) flag(it.id, 'W-WEIGHT', `font-weight ${oddW.join('/')} has no native equivalent: ≥600 → bold, else regular`);
    const fams = new Set([base.font, ...runs.map((r) => fam(r.cs))]);
    [...fams].filter((f) => /^(sans-serif|serif|monospace|system-ui|ui-[\w-]+|cursive|fantasy|-apple-system|emoji|math)$/i.test(f)).forEach((f) => flag(it.id, 'W-FONT-GENERIC', `first font-family "${f}" is generic: PowerPoint substitutes by machine`));
    if (cs.textTransform === 'capitalize' || cs.textTransform === 'full-width') flag(it.id, 'W-TEXT-TRANSFORM', `text-transform:${cs.textTransform} not applied to PPTX text`);
    if (parseFloat(cs.textIndent) !== 0) flag(it.id, 'W-TEXT-INDENT', 'text-indent not converted');
    if (cs.fontVariantCaps !== 'normal') flag(it.id, 'W-FONT-VARIANT', `font-variant-caps:${cs.fontVariantCaps} not converted`);
    if (parseFloat(cs.webkitTextStrokeWidth) > 0) flag(it.id, 'W-TEXT-STROKE', '-webkit-text-stroke dropped');
    if (cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none')) flag(it.id, 'W-TEXT-CLAMP', 'ellipsis / line-clamp truncation not reproduced: full text kept in PPTX');
    if (rtl) flag(it.id, 'W-RTL', 'direction:rtl: start/end alignment mirrored; bidi layout not verified');
    if (cs.textShadow !== 'none') flag(it.id, 'W-SHADOW', 'text-shadow dropped (no native equivalent)');
    if (cs.textDecorationLine !== 'none') flag(it.id, 'W-DECOR', 'text-decoration dropped');
    items.push({ item: it, strategy: 'native-text', src: el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : '') });
  };
  const emitBox = (el, cs, op, isSlide) => {
    const b = layoutBox(el, cs); if (b.w < .5 || b.h < .5) return;
    const id = el.id || el.dataset.id || 'b' + (++n), pid = 's' + idx + '_' + id.replace(/[^\w-]/g, '');
    const bg = isSlide ? null : rgba(cs.backgroundColor), bgImg = cs.backgroundImage;
    const rad = isSlide ? 0 : parseFloat(cs.borderTopLeftRadius) || 0, mn = Math.min(b.w, b.h);
    const shape = (rad >= mn * .48 && Math.abs(b.w - b.h) < mn * .15) || cs.borderTopLeftRadius.includes('%') && parseFloat(cs.borderTopLeftRadius) >= 50 ? 'oval' : rad > 1 ? 'round_rect' : 'rect';
    const base = { type: 'shape', shape_kind: shape, ...inch(b), overlap_allowed: true };
    if (shape === 'round_rect') base.corner_in = +Math.min(rad, mn / 2) * PX;
    const rot = rotation(cs); if (rot) base.rotation = rot;
    let emitted = false;
    if (/^url\(/.test(bgImg)) {
      const url = /url\(["']?([^"')]+)["']?\)/.exec(bgImg)[1];
      items.push({ item: { id: pid + '_bg', type: 'image', ...inch(b), overlap_allowed: true, image_role: el.dataset.xRole || 'background', info_duty: el.dataset.duty, alpha: op < 1 ? +op.toFixed(3) : undefined, _src: url, _prov: provOf(el), _eid: mark(el), _emode: 'self', _pos: cs.backgroundPosition, alt: el.dataset.alt, asset_reason: el.dataset.reason || 'CSS background image' }, strategy: 'native-image', src: 'css-background' });
      emitted = true;
    } else if (bgImg !== 'none') {
      const g = gradient(bgImg, pid);
      if (g) { items.push({ item: { ...base, id: pid, gradient: g }, strategy: 'native-shape(gradient)', src: 'css-gradient' }); emitted = true; }
      else { const rid = mark(el); flag(pid, 'W-RASTER', 'complex background-image rasterized (self only)'); items.push({ item: { id: pid, type: 'image', ...inch(b), overlap_allowed: true, image_role: 'texture', info_duty: 'atmosphere', _raster: rid, _prov: provOf(el), _mode: 'self', alt: '' }, strategy: 'raster', src: 'complex-bg' }); emitted = true; }
    }
    if (!emitted && bg && bg.a > 0) {
      const a = +(bg.a * op).toFixed(3);
      const it = { ...base, id: pid, color: hex(bg) }; if (a < 1) it.fill_alpha = a;
      items.push({ item: it, strategy: 'native-shape', src: 'css-box' }); emitted = true;
    }
    const sides = isSlide ? [] : ['Top', 'Right', 'Bottom', 'Left'].map(s => ({ s, w: parseFloat(cs['border' + s + 'Width']) || 0, c: rgba(cs['border' + s + 'Color']), st: cs['border' + s + 'Style'] })).filter(x => x.w > 0 && x.st !== 'none' && x.c && x.c.a > 0) ;
    if (sides.length === 4 && sides.every(x => x.w === sides[0].w && hex(x.c) === hex(sides[0].c))) {
      const last = items[items.length - 1]; const st = { color: hex(sides[0].c), width_pt: +(sides[0].w * .75).toFixed(2) };
      if (emitted && last.item.id === pid) last.item.stroke = st; else items.push({ item: { ...base, id: pid + '_bd', stroke: st }, strategy: 'native-shape(stroke)', src: 'css-border' });
    } else sides.forEach(x => { // single-side rules → thin rects
      const t = { Top: [0, 0, b.w, x.w], Bottom: [0, b.h - x.w, b.w, x.w], Left: [0, 0, x.w, b.h], Right: [b.w - x.w, 0, x.w, b.h] }[x.s];
      items.push({ item: { type: 'shape', shape_kind: 'rect', overlap_allowed: true, id: pid + '_' + x.s[0], ...inch({ x: b.x + t[0], y: b.y + t[1], w: t[2], h: t[3] }), color: hex(x.c) }, strategy: 'native-shape(rule)', src: 'css-border-' + x.s.toLowerCase() });
    });
    if (cs.boxShadow !== 'none') flag(pid, 'W-SHADOW', 'box-shadow dropped (HTML/PDF only)');
  };
  const walk = (el, top) => {
    if (el.nodeType !== 1 || el.closest('aside.notes') || el.classList.contains('notes')) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || el.dataset.x === 'skip') { if (el.dataset.x === 'skip') { const sid = el.id || String(el.className || '').split(' ')[0] || el.tagName.toLowerCase(); flag(sid, 'I-SKIP', 'data-x=skip → HTML/PDF only'); items.push({ skipped: 'skipped', id: 'k' + idx + '_' + (++n) + '_' + sid.replace(/[^\w-]/g, ''), type: 'skip', strategy: 'skip', src: 'data-x=skip', reason: 'author-declared HTML/PDF-only element' }); } return; }
    const op = effOpacity(el); if (op < .01) return;
    if (el.dataset.chart) {
      let chart; try { chart = JSON.parse(el.dataset.chart); } catch (e) { flag(el.id, 'E-CHART', 'invalid data-chart JSON'); items.push({ skipped: 'dropped', id: 'c' + idx + '_' + (el.id || ++n), type: 'chart', strategy: 'native-chart', src: 'data-chart', reason: 'invalid data-chart JSON: ' + String(e.message).slice(0, 80) }); return; }
      const id = 'c' + idx + '_' + (el.id || ++n);
      // 图表契约只在 HTML 侧解析一次（web/chart.js → contract.js ← limits.json）：缺省值显式写进 plan，PPTX 侧不再另行推导
      const DC = window.DeckChart, R = DC && DC.resolve(chart, { mode: DC.mode(el) });
      if (!R) flag(el.id, 'W-CHART-CONTRACT', 'chart.js/contract.js not loaded: plan carries raw chart (PPTX falls back to model.py defaults)');
      else if (chart.kind !== 'table') chart = { ...chart, legend: R.legend, data_labels: R.data_labels, palette: R.palette, color_map: R.color_map, ...(R.unit && !chart.unit ? { unit: R.unit } : {}), ...(R.axis_min != null ? { value_axis: { ...(chart.value_axis || {}), min: R.axis_min } } : {}) };
      items.push({ item: { id, type: 'chart', ...inch(rel(el.getBoundingClientRect())), chart, alt: el.dataset.alt || chart.title || 'chart', overlap_allowed: true }, strategy: 'native-chart', src: 'data-chart' }); return;
    }
    const why = top ? '' : needsRaster(el, cs);
    if (why) {
      const rid = mark(el), b = rel(el.getBoundingClientRect());
      flag(rid, 'W-RASTER', `${el.tagName.toLowerCase()}#${el.id || ''} rasterized (${why}); not editable`);
      items.push({ item: { id: 'x' + rid, type: 'image', ...inch(b), overlap_allowed: true, image_role: el.dataset.xRole || 'illustration', info_duty: el.dataset.duty || 'structure', alt: el.dataset.alt || el.getAttribute('aria-label') || '', asset_reason: `rasterized ${why}`, _raster: rid, _prov: provOf(el), _mode: 'tree' }, strategy: 'raster', src: why }); return;
    }
    if (el.tagName === 'IMG') {
      const b = layoutBox(el, cs), fit = cs.objectFit, ar = el.naturalWidth / el.naturalHeight, br = b.w / b.h, rad = parseFloat(cs.borderTopLeftRadius) || 0;
      if (rad > 0 || (fit !== 'cover' && Math.abs(ar - br) > .02)) { const rid = mark(el); flag(rid, 'W-RASTER', `img rasterized (${rad > 0 ? 'border-radius' : 'object-fit:' + fit + ' ≠ cover'})`); items.push({ item: { id: 'x' + rid, type: 'image', ...inch(b), overlap_allowed: true, image_role: el.dataset.xRole || 'illustration', info_duty: el.dataset.duty, alt: el.alt, asset_reason: 'rasterized img', _raster: rid, _prov: provOf(el), _mode: 'tree' }, strategy: 'raster', src: 'img' }); return; }
      items.push({ item: { id: 'i' + idx + '_' + (el.id || ++n), type: 'image', ...inch(b), overlap_allowed: true, image_role: el.dataset.xRole || 'illustration', info_duty: el.dataset.duty, alpha: op < 1 ? +op.toFixed(3) : undefined, _src: el.currentSrc || el.src, _prov: provOf(el), _eid: mark(el), _emode: 'tree', _pos: cs.objectPosition, alt: el.alt || undefined, asset_reason: el.dataset.reason || el.alt || 'image' }, strategy: 'native-image', src: 'img' }); return;
    }
    if (hasBox(cs) && (!top || cs.backgroundImage !== 'none')) emitBox(el, cs, op, top);
    const kids = [...el.childNodes], textual = kids.some(k => k.nodeType === 3 && k.textContent.trim());
    const plain = kids.every(k => k.nodeType === 3 || k.nodeType === 8 || (k.nodeType === 1 && INLINE.has(k.tagName) && !hasBox(getComputedStyle(k)) && !needsRaster(k, getComputedStyle(k)) && !k.dataset.chart && k.dataset.x !== 'skip'));
    if (textual && plain) { emitText(el, cs); return; }
    kids.forEach(k => {
      if (k.nodeType === 1) walk(k, false);
      else if (k.nodeType === 3 && k.textContent.trim()) { const w = document.createElement('span'); k.replaceWith(w); w.append(k); walk(w, false); } /* stray text among blocks */
    });
  };
  const scs = getComputedStyle(S), bgc = rgba(scs.backgroundColor);
  walk(S, true);
  return { items, flags, marks, bg: bgc && bgc.a > 0 ? hex(bgc) : '#FFFFFF', role: S.dataset.role || 'build', focus: S.dataset.focus || '', rationale: S.dataset.rationale || '', concept: S.dataset.concept || '', claim: S.dataset.claim || '', design: { focusEl: S.dataset.focusEl || '', temperament: S.dataset.temperament || '', negative: S.dataset.negative || '', heroRatio: S.dataset.heroRatio || '', readingPath: S.dataset.readingPath || '', exception: S.dataset.exception || '', motif: S.dataset.motif || '' }, notes: (S.querySelector('aside.notes')?.textContent || S.dataset.notes || '').trim(), title: (S.querySelector('h1,h2')?.textContent || '').trim().replace(/\s+/g, ' '), id: S.id || 'p' + (idx + 1) };
}

/* ---------------- commands ---------------- */
/* data-focus-el / data-temperament / data-negative / data-hero-ratio / data-reading-path / data-exception → plan.composition。
   写错的值不静默吞掉：记 W-DESIGN 并丢弃该字段，由 --production 的 E-PENDING / W-FOCUS 兜底。 */
function designComposition(ex, els, report, i) {
  const d = ex.design || {}, comp = { strategy: 'free', source: 'author' }, bad = (m) => report.flags.push({ page: i + 1, id: ex.id, code: 'W-DESIGN', msg: m });
  const planId = (hid) => (els.find((e) => e.id === hid || e.id.endsWith('_' + hid)) || {}).id;
  if (d.focusEl) { const pid = planId(d.focusEl); if (pid) { comp.focus_mode = 'single'; ex._focusElement = pid; } else bad(`data-focus-el="${d.focusEl}" 没有对应的已导出元素（须是文字 / 图 / 图表的 id）`); }
  if (d.temperament) { if (TEMPERAMENTS.includes(d.temperament)) comp.temperament = d.temperament; else bad(`data-temperament="${d.temperament}" 不在 ${TEMPERAMENTS.join('|')}`); }
  if (d.negative) { const [role, ...w] = d.negative.split(':'); if (NEG_ROLES.includes(role.trim())) comp.negative_space = { role: role.trim(), ...(w.join(':').trim() ? { where: w.join(':').trim() } : {}) }; else bad(`data-negative 的角色 "${role}" 不在 ${NEG_ROLES.join('|')}（写法 role 或 role:位置）`); }
  if (d.heroRatio) { const n = Number(d.heroRatio); if (Number.isFinite(n) && n >= 1) comp.hero_ratio = n; else bad(`data-hero-ratio="${d.heroRatio}" 须为 ≥ 1 的数（主角:次要的量级比）`); }
  if (d.readingPath) { const ids = d.readingPath.split(/[,→>]+/).map((x) => x.trim()).filter(Boolean), miss = ids.filter((x) => !planId(x)); if (miss.length) bad(`data-reading-path 引用了不存在的元素: ${miss.join(',')}`); else comp.reading_path = ids.map(planId); }
  if (d.exception) comp.exception = d.exception.trim();
  return comp;
}

async function buildPlan(browser, assetsDir) {
  const { page, logs } = await open(browser, { dpr: 2, q: 'export' });
  const meta = await page.evaluate(() => JSON.parse(document.getElementById('deck-meta')?.textContent || '{}'));
  const count = await page.evaluate(() => window.Deck.count);
  fs.mkdirSync(assetsDir, { recursive: true });
  await page.addStyleTag({ content: `html.dk-iso,html.dk-iso body,html.dk-iso .dk-stage,html.dk-iso .dk-viewport,html.dk-iso .dk-fit{background:transparent!important}html.dk-iso .slide{background:transparent!important}html.dk-iso .slide *{visibility:hidden!important}html.dk-iso .slide [data-dk-iso],html.dk-iso .slide [data-dk-iso] *{visibility:visible!important}html.dk-iso .slide [data-dk-iso=self] *{visibility:hidden!important}` });
  const assets = {}, pages = [], manifest = [], pageInfo = [], report = { flags: [], logs };
  let aid = 0; const motifs = [];
  for (let i = 0; i < count; i++) {
    await page.evaluate((k) => window.Deck.show(k), i);
    await page.waitForTimeout(60);
    const ex = await page.evaluate(extractSlide, i);
    motifs.push(...(ex.design?.motif || '').split(/[,，]/).map((y) => y.trim()).filter(Boolean));
    const els = [];
    for (const e of ex.items) {
      if (e.skipped) { manifest.push({ page: i + 1, page_id: ex.id, id: e.id, type: e.type, strategy: e.strategy, result: e.skipped, src: e.src, reason: e.reason }); continue; }
      const it = e.item; let result = e.strategy.startsWith('native') ? 'native' : 'raster', reason;
      // 原生图片：读取失败 / 格式不支持 / 越出 deck 目录 → 不跳过，该元素退为元素级栅格（所见即所得）并写入降级清单
      if (it._src && !it._raster) {
        const fb = (why) => { it._raster = it._eid; it._mode = it._emode; e.strategy = 'raster'; result = 'raster'; reason = why; report.flags.push({ page: i + 1, id: it.id, code: 'W-RASTER', msg: `native image downgraded to element raster: ${why}` }); };
        let buf, ext, why = '';
        try {
          if (it._src.startsWith('data:')) { const m = /^data:image\/([\w.+-]+)[^,]*?(;base64)?,(.*)$/s.exec(it._src); if (!m) throw new Error('malformed data URI'); ext = m[1].toLowerCase().replace('jpeg', 'jpg').replace(/\+.*$/, ''); buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3])); }
          else if (/^https?:/i.test(it._src)) throw new Error('remote URL is never fetched');
          else { const p = it._src.startsWith('file:') ? fileURLToPath(it._src) : path.resolve(path.dirname(deckPath), decodeURIComponent(it._src.split(/[?#]/)[0])); if (!inside(path.dirname(deckPath), p)) throw new Error('outside the deck directory'); ext = path.extname(p).slice(1).toLowerCase(); buf = fs.readFileSync(p); }
          if (!SUPPORTED_IMG.includes(ext)) why = `unsupported native image format .${ext || '?'}`;
        } catch (err) { why = String(err.message || err).slice(0, 100); }
        if (why) fb(why);
        else {
          const id = 'img' + (++aid); ext = ext === 'jpeg' ? 'jpg' : ext;
          fs.writeFileSync(path.join(assetsDir, `${id}.${ext}`), buf);
          assets[id] = nativeAsset(it, id, buf); it.image_id = id;
          const pos = (it._pos || '50% 50%').split(' ').map(v => v.endsWith('%') ? parseFloat(v) / 100 : v === 'left' || v === 'top' ? 0 : v === 'right' || v === 'bottom' ? 1 : .5);
          it.crop_focus = { x: pos[0] ?? .5, y: pos[1] ?? .5 };
        }
      }
      if (it._raster) { // isolated element screenshot with transparent background
        await page.evaluate(([id, mode]) => { document.documentElement.classList.add('dk-iso'); document.querySelector(`[data-dk-eid="${id}"]`).setAttribute('data-dk-iso', mode); }, [it._raster, it._mode]);
        const file = `${it._raster}.png`, clip = { x: Math.max(0, it.x * 96), y: Math.max(0, it.y * 96), width: Math.min(1280, (it.x + it.w) * 96) - Math.max(0, it.x * 96), height: Math.min(720, (it.y + it.h) * 96) - Math.max(0, it.y * 96) };
        await page.screenshot({ path: path.join(assetsDir, file), clip, omitBackground: true });
        const rf = ex.flags.find(f => f.id === it._raster);
        it._rinfo = { dpr: 2, px_w: Math.round(clip.width * 2), px_h: Math.round(clip.height * 2), scope: it._mode === 'tree' ? 'element + descendants' : 'element only', why: rf ? rf.msg : undefined };
        await page.evaluate(() => { document.documentElement.classList.remove('dk-iso'); document.querySelectorAll('[data-dk-iso]').forEach(e => e.removeAttribute('data-dk-iso')); });
        const id = it.id; assets[id] = rasterAsset(it); it.image_id = id;
        it.x = +(clip.x / 96).toFixed(4); it.y = +(clip.y / 96).toFixed(4); it.w = +(clip.width / 96).toFixed(4); it.h = +(clip.height / 96).toFixed(4);
        fs.renameSync(path.join(assetsDir, file), path.join(assetsDir, id + '.png'));
      }
      const rinfo = it._rinfo, sel = ex.marks[it._raster || it._eid];
      const textLen = typeof it.content === 'string' ? it.content.replace(/\s+/g, '').length : 0;
      for (const k of Object.keys(it)) if (k.startsWith('_') || it[k] === undefined) delete it[k];
      els.push(it); manifest.push({ page: i + 1, page_id: ex.id, id: it.id, type: it.type, strategy: e.strategy, result, src: e.src, ...(sel ? { sel } : {}), ...(reason || rinfo?.why ? { reason: reason || rinfo.why } : {}), ...(rinfo ? { raster: { dpr: rinfo.dpr, px_w: rinfo.px_w, px_h: rinfo.px_h, scope: rinfo.scope } } : {}), ...(textLen ? { text_len: textLen, text: it.content } : {}), ...(it.type === 'chart' ? { chart: chartSummary(it.chart) } : {}), x: it.x, y: it.y, w: it.w, h: it.h });
    }
    // 保留了原生对象但丢了属性（阴影/装饰/渐变降级）的元素：结果记为 downgraded，进入验收的降级清单
    ex.flags.filter(f => /^W-(SHADOW|DECOR|GRADIENT|WEIGHT|TEXT-|FONT-|RTL)/.test(f.code)).forEach(f => { const m = manifest.find(x => x.page === i + 1 && x.id === f.id && x.result === 'native'); if (m) { m.result = 'downgraded'; m.reason = f.code + ' ' + f.msg; } });
    ex.flags.forEach(f => report.flags.push({ page: i + 1, ...f }));
    pageInfo.push({ page: i + 1, page_id: ex.id, title: ex.title, notes_declared: !!ex.notes, notes_len: ex.notes.length });
    pages.push({ id: ex.id, role: ex.role, focus: ex.focus || `【待判断】${ex.title}`, composition_rationale: ex.rationale || undefined, claim: ex.claim || undefined, concept: ex.concept || undefined, background: ex.bg, speaker_notes: ex.notes || undefined, design_state: ex.focus ? 'judged' : 'draft', composition: designComposition(ex, els, report, i), ...(ex._focusElement ? { focus_element: ex._focusElement } : {}), elements: els });
  }
  const plan = { schema_version: 2, deck_id: meta.deck_id || path.basename(deckPath, '.html'), title: meta.title || 'Untitled', audience: meta.audience || '未声明', goal: meta.goal || '未声明', core_claim: meta.core_claim || '未声明',
    brief: (() => { const b = meta.brief || { insight: '未声明', concept: '未声明', veto: ['未声明'] }, mo = [...new Set([...(b.motif || []), ...motifs])]; return mo.length ? { ...b, motif: mo } : b; })(), page_numbers: { hide: pages.map(p => p.id) }, fonts: meta.fonts, palette: meta.palette, assets, pages };
  Object.keys(plan).forEach(k => plan[k] === undefined && delete plan[k]);
  await page.context().close();
  return { plan, manifest, report, pageInfo };
}

function chartSummary(c) {   // 逐图核验用：HTML 声明经契约解析后的数据、颜色、标签、图例、单位、轴起点
  const d = c.data || {};
  return { kind: c.kind, horizontal: c.horizontal, stacked: c.stacked, categories: d.categories, series: (d.series || []).map(x => ({ name: x.name, values: x.values, points: x.points })), headers: d.headers, rows: d.rows ? d.rows.length : undefined, cells: d.rows ? d.rows.map(r => r.map(String)) : undefined, column_align: c.column_align,
    legend: c.legend, data_labels: c.data_labels, palette: c.palette, color_map: c.color_map, unit: c.unit, axis_min: c.value_axis?.min, highlight: c.highlight_category };
}

/* 固定环境的静态终态渲染：同一 Chromium、1280×720 视口、固定 DPR、reduced-motion、字体与图片就绪、动画终态。
   pdf（pixel）与 shots（基准）共用这一个函数，所以两者的差异只可能来自 PDF 封装/光栅化本身。 */
async function renderStatic(browser, dpr, onPage) {
  const { ctx, page, logs } = await open(browser, { dpr, q: 'export' });
  try {
    await page.addStyleTag({ content: '*{caret-color:transparent!important}' });
    const count = await page.evaluate(() => window.Deck.count);
    const env = await page.evaluate(() => ({ ua: navigator.userAgent, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, fonts: [...new Set([...document.querySelectorAll('.slide *')].map(e => getComputedStyle(e).fontFamily.split(',')[0].replace(/["']/g, '').trim()))] }));
    for (let i = 0; i < count; i++) {
      await page.evaluate((k) => window.Deck.show(k), i);
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(im => im.decode().catch(() => 0))); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
      const png = await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide', scale: 'device', clip: { x: 0, y: 0, width: 1280, height: 720 } });
      await onPage(i, png);
    }
    return { count, env: { ...env, browser: browser.version() }, logs };
  } finally { await ctx.close(); }
}
async function deckTitle() { try { return JSON.parse(/<script[^>]*id="deck-meta"[^>]*>([\s\S]*?)<\/script>/.exec(fs.readFileSync(deckPath, 'utf8'))?.[1] || '{}').title; } catch { return ''; } }
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/* DOM → plan 的素材来源映射：唯一一处。原生图与元素级栅格走同一份事实（来源、权利、生成、证据），栅格化不改写、不洗白。
   sha256 只由真实字节计算；作者在 data-asset 里声明的 sha256 与字节不符时记 mismatch（由 checks.py 以 E-ASSET 阻断）。 */
function nativeAsset(it, id, buf) {
  const m = (it._prov?.metas || [])[0] || {}, g = m.generation, hash = sha(buf);
  const a = { source: m.source || `web deck asset ${path.basename(String(it._src).slice(0, 80))}`, rights: it._prov?.rights || 'pending', reference: m.reference || String(it._src).slice(0, 60), sha256: hash };
  if (m.notes) a.notes = String(m.notes);
  if (g) a.generation = { status: 'generated', ...g, file: id, sha256: g.sha256 && String(g.sha256).toLowerCase() !== hash ? String(g.sha256) : hash };
  a.generated = !!g;
  if (m.used_as_evidence === true || it.info_duty === 'evidence') a.used_as_evidence = true;
  return a;
}
function rasterAsset(it) {
  const ms = it._prov?.metas || [], gen = ms.some((m) => m.generation), ev = ms.some((m) => m.used_as_evidence === true) || it.info_duty === 'evidence';
  const a = { source: ms.length ? `rasterized from web deck: ${[...new Set(ms.map((m) => m.source).filter(Boolean))].join(' | ') || 'element-level'}` : 'rasterized from web deck (element-level)', rights: it._prov?.rights || 'pending', reference: ms.find((m) => m.reference)?.reference || it._raster };
  if (gen) a.derived_from_generated = true;
  if (ev) a.used_as_evidence = true;
  return a;
}
const DPR = Number(opt('--dpr', '2'));
if (![1, 2, 3].includes(DPR)) die(['--dpr 只能是 1|2|3']);
if (rest.includes('--mode')) die(['--mode 已移除：PDF 只有像素一致模式（与展示版 PPTX 同一批 PNG）；不再提供独立打印排版的矢量 PDF']);

/* 同一批 PNG：shots 写出基准图（含逐页 SHA-256），pdf 与 pptx-image 用 --from-shots 直接装配这批字节，绝不重新排版/缩放/重绘 */
function loadShots(dir) {
  const bj = path.join(path.resolve(dir), 'baseline.json');
  if (!fs.existsSync(bj)) die([`--from-shots 目录没有 baseline.json: ${dir}`]);
  const meta = JSON.parse(fs.readFileSync(bj, 'utf8')), pages = [];
  for (const p of meta.pages) {
    const f = path.join(path.resolve(dir), p.file); if (!fs.existsSync(f)) die([`缺少基准图 ${p.file}`]);
    const buf = fs.readFileSync(f); if (sha(buf) !== p.sha256) die([`基准图被改动（SHA-256 不符）: ${p.file}`]);
    pages.push({ name: p.file, buf, sha256: p.sha256 });
  }
  return { dpr: meta.dpr, pages, env: { ua: meta.ua, dpr: meta.dpr, vw: meta.vw, vh: meta.vh, fonts: meta.fonts, browser: meta.browser } };
}
async function pagePngs(browser, dpr) {   // → { dpr, pages:[{name,buf,sha256}], env, logs }
  const from = opt('--from-shots'); if (from) return { ...loadShots(from), logs: [] };
  const pages = [], r = await renderStatic(browser, dpr, async (i, png) => { pages.push({ name: `slide-${String(i + 1).padStart(2, '0')}.png`, buf: png, sha256: sha(png) }); });
  return { dpr, pages, env: r.env, logs: r.logs };
}

const browser = await launchBrowser();
try {
  if (cmd === 'shots') {   // HTML 基准图：与 pdf pixel 同一渲染函数，另起一个干净的浏览器上下文
    const dir = path.resolve(opt('--shots', 'html-baseline'));
    fs.mkdirSync(dir, { recursive: true });
    const exist = fs.readdirSync(dir).filter(f => /^(slide-\d+\.png|baseline\.json)$/.test(f));
    if (exist.length && !FORCE) die([`${dir} 已有基准产物（${exist.slice(0, 3).join(', ')}），未授权覆盖；换目录或显式加 --force`]);
    const pages = [];
    const r = await renderStatic(browser, DPR, async (i, png) => { const name = `slide-${String(i + 1).padStart(2, '0')}.png`; const t = tmpBeside(path.join(dir, name), '.png'); fs.writeFileSync(t, png, { flag: 'wx' }); placeAtomic(t, path.join(dir, name)); pages.push({ page: i + 1, file: name, sha256: sha(png) }); });
    for (const f of exist) if (/^slide-(\d+)\.png$/.test(f) && +/(\d+)/.exec(f)[1] > r.count) fs.rmSync(path.join(dir, f), { force: true });   // --force 重渲染后清掉多出来的旧页
    writeAtomic(path.join(dir, 'baseline.json'), J({ dpr: DPR, ...r.env, canvas: { w: 1280, h: 720 }, pages }));
    console.log(J({ status: 'DONE', shots: dir, pages: r.count, dpr: DPR, console: r.logs }));
  } else if (cmd === 'pdf' || cmd === 'pptx-image') {
    const isPdf = cmd === 'pdf', suffix = isPdf ? '.pdf' : '.pptx';
    if (!outArg) die([`${cmd} 需要输出路径: web_export.mjs ${cmd} deck.html out${suffix} [--from-shots DIR] [--dpr 2|3]`]);
    const reportPath = path.resolve(outArg).replace(/\.(pdf|pptx)$/i, isPdf ? '.pdf-report.json' : '.image-pptx-report.json');
    const errs = [...guardOut(isPdf ? 'PDF' : 'Image PPTX', outArg, suffix, [deckPath]), ...guardOut('report', reportPath, '.json', [deckPath])]; if (errs.length) die(errs);
    const dest = path.resolve(outArg), tmp = tmpBeside(dest, suffix), tmpRep = tmpBeside(reportPath), work = fs.mkdtempSync(path.join(path.dirname(dest), '.img-'));
    try {
      const shotsSet = await pagePngs(browser, DPR);
      const names = shotsSet.pages.map((p) => { fs.writeFileSync(path.join(work, p.name), p.buf); return p.name; });
      const pages = shotsSet.pages.map((p, i) => ({ page: i + 1, png_sha256: p.sha256, px_w: 1280 * shotsSet.dpr, px_h: 720 * shotsSet.dpr }));
      let report;
      if (isPdf) {
        /* 像素一致 PDF：这批 PNG 原样装进 16:9 图像页。文字不可选中、不可矢量编辑。 */
        fs.writeFileSync(path.join(work, 'index.html'), `<!doctype html><meta charset=utf-8><style>@page{size:1280px 720px;margin:0}html,body{margin:0;background:#fff}img{display:block;width:1280px;height:720px;break-after:page;image-rendering:pixelated}img:last-child{break-after:auto}</style>${names.map(n => `<img src="${n}">`).join('')}`);
        const ctx = await browser.newContext(); await lockNetwork(ctx, []); const pg = await ctx.newPage();
        await pg.goto(pathToFileURL(path.join(work, 'index.html')).href, { waitUntil: 'load' });
        await pg.evaluate(() => Promise.all([...document.images].map(im => im.decode())));
        await pg.pdf({ path: tmp, width: '1280px', height: '720px', printBackground: true, preferCSSPageSize: true }); await ctx.close();
        if (fs.readFileSync(tmp).subarray(0, 5).toString() !== '%PDF-') throw new Error('生成物不是有效 PDF');
        report = { mode: 'pixel', dpr: shotsSet.dpr, claim: 'raster-identical image pages (lossless PNG at DPR×) for the same render environment; text is NOT selectable and NOT vector-editable', pages, ...shotsSet.env, console: shotsSet.logs };
      } else {
        /* 展示版 PPTX：每页一张整页 PNG（同一批字节），不可编辑，不伪装为可编辑文件。python-pptx 只做打包，不重采样。 */
        const r = spawnSync(process.env.PYTHON || 'python3', [path.join(HERE, 'image_pptx.py'), work, tmp, '--title', (await deckTitle()) || 'Deck'], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error('image_pptx.py 失败: ' + (r.stderr || r.stdout).slice(-600));
        report = { mode: 'image', dpr: shotsSet.dpr, claim: 'one full-slide lossless PNG per slide (same bytes as the PDF pages); NOT editable', pages, ...shotsSet.env, console: shotsSet.logs };
      }
      report.file_sha256 = sha(fs.readFileSync(tmp)); report.pdf_sha256 = isPdf ? report.file_sha256 : undefined; report.file_bytes = fs.statSync(tmp).size;
      fs.writeFileSync(tmpRep, J(report));
      placeAtomic(tmp, dest); placeAtomic(tmpRep, reportPath);
      console.log(J({ status: 'DONE', file: outArg, report: reportPath, mode: report.mode, dpr: shotsSet.dpr, sha256: report.file_sha256 }));
    } finally { for (const f of [tmp, tmpRep]) if (fs.existsSync(f)) fs.unlinkSync(f); fs.rmSync(work, { recursive: true, force: true }); }
  } else if (cmd === 'plan' || cmd === 'pptx') {
    if (!outArg) die([`${cmd} 需要输出路径`]);
    const out = path.resolve(outArg), outDir = path.dirname(out), assetsDir = path.resolve(opt('--assets', path.join(outDir, 'assets')));
    const planPath = cmd === 'plan' ? out : out.replace(/\.pptx$/i, '.plan.json'), manPath = planPath.replace(/\.json$/, '.manifest.json');
    const errs = [...(cmd === 'pptx' ? guardOut('PPTX', out, '.pptx', [deckPath]) : []), ...guardOut('plan.json', planPath, '.json', [deckPath]), ...guardOut('manifest', manPath, '.json', [deckPath])];
    if (assetsDir === path.dirname(deckPath)) errs.push(`--assets 不能是 deck 所在目录（那是输入目录，不是产物目录）: ${assetsDir}`);
    if (fs.existsSync(assetsDir) && !fs.statSync(assetsDir).isDirectory()) errs.push(`--assets 不是目录: ${assetsDir}`);
    if (errs.length) die(errs);
    // 一切先在同目录的暂存目录里完成（含 compile），全部成功后才逐个原子放入；失败不改动任何已有文件
    const stage = fs.mkdtempSync(path.join(outDir, '.wx-')), stageAssets = path.join(stage, 'assets');
    try {
      const { plan, manifest, report, pageInfo } = await buildPlan(browser, stageAssets);
      const sPlan = path.join(stage, 'plan.json'), sMan = path.join(stage, 'plan.manifest.json'), sOut = path.join(stage, 'out.pptx');
      fs.writeFileSync(sPlan, J(plan)); fs.writeFileSync(sMan, J({ version: 3, pages: pageInfo, manifest, flags: report.flags }));
      let compile = null;
      if (cmd === 'pptx') {   // 绝不替用户追加 --force：暂存目标是新文件，用不着
        const r = spawnSync(process.env.PYTHON || 'python3', [path.join(HERE, 'compile.py'), sPlan, sOut, '--assets', stageAssets, '--web', ...(argv.includes('--production') ? ['--production'] : [])], { encoding: 'utf8' });
        compile = { exit: r.status, log: (r.stdout + r.stderr).split('\n').filter(l => /^\[(HARD|ERROR|SOFT|PENDING|INFO)|E-|已写出/.test(l)).slice(0, 40) };
      }
      const ok = !compile || compile.exit === 0;
      const by = {}, res = {}; manifest.forEach(m => { by[m.strategy] = (by[m.strategy] || 0) + 1; res[m.result] = (res[m.result] || 0) + 1; });
      const blockers = report.flags.filter(f => String(f.code).startsWith('E-'));
      let published = [];
      if (ok) {
        const assetFiles = fs.existsSync(stageAssets) ? fs.readdirSync(stageAssets) : [];
        const clash = FORCE ? [] : assetFiles.filter(f => fs.existsSync(path.join(assetsDir, f)));
        if (clash.length) die([`资产已存在，未覆盖（加 --force 才替换）: ${clash.slice(0, 5).join(', ')} @ ${assetsDir}`]);
        fs.mkdirSync(assetsDir, { recursive: true });
        for (const f of assetFiles) { copyAtomic(path.join(stageAssets, f), path.join(assetsDir, f)); }
        if (cmd === 'pptx') { copyAtomic(sOut, out); published.push(out); }
        copyAtomic(sPlan, planPath); copyAtomic(sMan, manPath); published.push(planPath, manPath);
      }
      console.log(J({ status: !ok ? 'BLOCK' : blockers.length ? 'BLOCK' : 'DONE', plan: ok ? planPath : undefined, manifest: ok ? manPath : undefined, pptx: ok && cmd === 'pptx' ? out : undefined, assets: ok ? assetsDir : undefined,
        elements: manifest.length, by_strategy: by, by_result: res, flags: report.flags.length, blocking_flags: blockers, compile, note: ok ? undefined : '编译失败：未写出任何文件（暂存已清理）' }));
      if (!ok || blockers.length) process.exitCode = 1;
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  } else if (cmd === 'audit') {
    const shotsDir = path.resolve(opt('--shots', 'audit-shots'));
    if (fs.existsSync(shotsDir) && !fs.statSync(shotsDir).isDirectory()) die([`--shots 不是目录: ${shotsDir}`]);
    if (shotsDir === path.dirname(deckPath)) die([`--shots 不能是 deck 所在目录: ${shotsDir}`]);
    fs.mkdirSync(shotsDir, { recursive: true });
    const shotNames = (n) => Array.from({ length: n }, (_, k) => `slide-${String(k + 1).padStart(2, '0')}.png`).concat('audit.json');
    const exist = shotNames(500).concat([375, 768, 1440].map(w => `resp-${w}.png`)).filter(f => fs.existsSync(path.join(shotsDir, f)));
    if (exist.length && !FORCE) die([`${shotsDir} 已有审计产物（${exist.slice(0, 3).join(', ')}…），未覆盖；换目录或加 --force`]);
    const shot = async (pg, name) => { const dest = path.join(shotsDir, name), t = tmpBeside(dest, '.png'); await pg.screenshot({ path: t }); placeAtomic(t, dest); };
    const R = { deck: deckArg, checks: [], slides: [] };
    const add = (area, name, status, detail) => R.checks.push({ area, name, status, detail });
    // 1 static audit at final state
    const { page, logs } = await open(browser, { q: 'export' });
    const count = await page.evaluate(() => window.Deck.count);
    for (let i = 0; i < count; i++) {
      await page.evaluate((k) => window.Deck.show(k), i);
      const s = await page.evaluate(([idx, MINPX]) => {
        const S = document.querySelectorAll('.dk-stage > .slide')[idx], SR = S.getBoundingClientRect(), out = { overflow: [], small: [], broken: [], chartErr: [], contrast: [], contrastUnknown: [], unkRects: [], fonts: [], motion: { n: 0, steps: 0, ends: 0, bad: [] }, textLen: 0 };
        const rgba = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
        const lum = (c) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b); };
        const avail = (name) => { const t = 'mmmmwwwiii测试あ한', c = document.createElement('canvas').getContext('2d'); const w = (f) => { c.font = `40px ${f}`; return c.measureText(t).width; }; return w(`"${name}", monospace`) !== w('monospace') || w(`"${name}", serif`) !== w('serif'); };
        const seen = new Set();
        S.querySelectorAll('*').forEach(el => {
          const cs = getComputedStyle(el); if (cs.display === 'none' || el.closest('aside.notes,[aria-hidden=true]') || el.dataset.x === 'skip') return;
          const r = el.getBoundingClientRect(), id = (el.tagName.toLowerCase() + (el.id ? '#' + el.id : el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''));
          const own = [...el.childNodes].some(k => k.nodeType === 3 && k.textContent.trim());
          if (own) {
            out.textLen += el.textContent.length;
            const fs = parseFloat(cs.fontSize); if (fs < MINPX && !el.closest('[data-x=skip]')) out.small.push(`${id} ${fs}px`);
            if (el.scrollWidth > el.clientWidth + 2 && cs.overflow !== 'visible') out.overflow.push(`${id} scrollW ${el.scrollWidth}>${el.clientWidth}`);
            if (el.scrollHeight > el.clientHeight + 2 && cs.overflowY !== 'visible' && cs.display !== 'inline') out.overflow.push(`${id} scrollH ${el.scrollHeight}>${el.clientHeight}`);
            const f = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(); if (!seen.has(f)) { seen.add(f); if (!/^(serif|sans-serif|monospace|system-ui|ui-.*)$/.test(f) && !avail(f)) out.fonts.push(f); }
            // contrast vs nearest opaque ancestor background
            let bg = null, unknown = false; for (let e = el; e && !bg; e = e.parentElement) { const c2 = getComputedStyle(e); if (c2.backgroundImage !== 'none') { unknown = true; break; } const c = rgba(c2.backgroundColor); if (c && c.a > .95) bg = c; }
            // 文字正下方最上层的“实色兄弟层”（如纵深板）才是真实底色；它必须完整包住文字框，否则按未知处理
            if (bg && !unknown && r.width && r.height) { const px0 = r.left + r.width / 2, py0 = r.top + r.height / 2; if (px0 >= 0 && py0 >= 0 && px0 <= innerWidth && py0 <= innerHeight) {
              for (const u of document.elementsFromPoint(px0, py0)) { if (u === el || el.contains(u) || u.contains(el) || !S.contains(u) || u === S) continue;
                const ub = rgba(getComputedStyle(u).backgroundColor); if (getComputedStyle(u).backgroundImage !== 'none' || /^(IMG|CANVAS|VIDEO|svg)$/i.test(u.tagName)) break;
                if (ub && ub.a > .95) { const ur = u.getBoundingClientRect(); if (ur.left <= r.left + 1 && ur.right >= r.right - 1 && ur.top <= r.top + 1 && ur.bottom >= r.bottom - 1) bg = ub; else unknown = true; break; } } } }
            // 文字下方（同页、非祖先）若压着图片/画布/SVG/视频/渐变层，静态无法算出对比度：记 UNVERIFIED，不当作通过
            if (!unknown && r.width && r.height) { const px = r.left + r.width / 2, py = r.top + r.height / 2; if (px < 0 || py < 0 || px > innerWidth || py > innerHeight) unknown = true; else if (document.elementsFromPoint(px, py).some(u => u !== el && !el.contains(u) && !u.contains(el) && S.contains(u) && (/^(IMG|CANVAS|VIDEO|svg)$/i.test(u.tagName) || getComputedStyle(u).backgroundImage !== 'none'))) unknown = true; }
            if (!bg && !unknown) unknown = true;
            if (unknown) { out.contrastUnknown.push(id); out.unkRects.push({ id, x: r.left, y: r.top, w: r.width, h: r.height, fg: rgba(cs.color), fs, bold: +cs.fontWeight >= 700 }); }
            const fg = rgba(cs.color);
            if (bg && fg && !unknown) { const a = lum(fg) + .05, b = lum(bg) + .05, ratio = Math.max(a, b) / Math.min(a, b), large = fs >= 24 || (fs >= 18.66 && +cs.fontWeight >= 700); if (ratio < (large ? 3 : 4.5) * (fg.a < 1 ? 1 : 1)) out.contrast.push(`${id} ${ratio.toFixed(2)}:1 (${fs}px)`); }
          }
          const out2 = (r.left < SR.left - 2 || r.top < SR.top - 2 || r.right > SR.right + 2 || r.bottom > SR.bottom + 2);
          if (out2 && own && !el.hasAttribute('data-bleed') && !el.closest('[data-bleed]')) out.overflow.push(`${id} text outside stage`);
          if (el.tagName === 'IMG' && (!el.complete || el.naturalWidth === 0)) out.broken.push(el.src.slice(-60));
          if (el.dataset.chartError) out.chartErr.push(`${id} ${el.dataset.chartError}`);   // chart.js 无法画出的图：HTML 不能静默空白而 PPTX 却有原生图
          if (el.tagName === 'IMG' && el.naturalWidth && el.naturalWidth < r.width * 1.0) out.small.push(`img ${el.naturalWidth}px < ${Math.round(r.width)} rendered`);
          if (el.dataset.m) { out.motion.n++; if (!['fade', 'rise', 'sink', 'slide', 'scale', 'wipe', 'mask', 'grow', 'growx', 'draw', 'count', 'drift'].includes(el.dataset.m)) out.motion.bad.push(el.dataset.m);
            const end = (+(el.dataset.at ?? .6)) + (+(el.dataset.dur ?? .72)); if (el.dataset.m !== 'drift') out.motion.ends = Math.max(out.motion.ends, end); }
          if (el.dataset.step) out.motion.steps = Math.max(out.motion.steps, +el.dataset.step);
        });
        out.hasTitle = !!S.querySelector('h1,h2'); out.transition = S.dataset.transition || null; out.role = S.dataset.role || null; out.hasNotes = !!(S.querySelector('aside.notes') || S.dataset.notes);
        return out;
      }, [i, MIN_PX]);
      await shot(page, `slide-${String(i + 1).padStart(2, '0')}.png`);
      // B3：静态无法判定的文字底（图片/渐变/多层），用“隐藏文字后的真实像素”实测：文字框内逐像素对比度，取最不利 5%（p5）与中位数
      s.contrastPx = []; s.contrastResidual = [];
      if (s.unkRects.length) {
        const st = await page.addStyleTag({ content: '.dk-stage .slide *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important}' });
        const buf = await page.screenshot(); await st.evaluate((n) => n.remove());
        const res = await page.evaluate(async ([b64, rects, LIMIT]) => {
          const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
          const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0);
          const k = img.width / innerWidth, lin = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
          const L = (r, g, b) => .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b);
          return rects.map((q) => {
            const x0 = Math.max(0, Math.floor(q.x * k)), y0 = Math.max(0, Math.floor(q.y * k)), x1 = Math.min(img.width, Math.ceil((q.x + q.w) * k)), y1 = Math.min(img.height, Math.ceil((q.y + q.h) * k));
            if (!q.fg || q.fg.a < .5 || x1 - x0 < 2 || y1 - y0 < 2 || q.x < 0 || q.y < 0) return { id: q.id, unmeasurable: true };
            const d = cx.getImageData(x0, y0, x1 - x0, y1 - y0).data, lf = L(q.fg.r, q.fg.g, q.fg.b), ratios = [];
            for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 250) continue; const lb = L(d[i], d[i + 1], d[i + 2]), a = Math.max(lf, lb) + .05, b = Math.min(lf, lb) + .05; ratios.push(a / b); }
            if (ratios.length < 16) return { id: q.id, unmeasurable: true };
            ratios.sort((m, n) => m - n); const p5 = ratios[Math.floor(ratios.length * .05)], med = ratios[Math.floor(ratios.length * .5)];
            return { id: q.id, p5: +p5.toFixed(2), med: +med.toFixed(2), need: (q.fs >= 24 || (q.fs >= 18.66 && q.bold)) ? 3 : 4.5, px: ratios.length };
          });
        }, [buf.toString('base64'), s.unkRects, null]);
        for (const r of res) { if (r.unmeasurable) s.contrastResidual.push(r.id); else s.contrastPx.push(r); }
      }
      R.slides.push({ page: i + 1, ...s });
    }
    const all = (k) => R.slides.flatMap(s => s[k].map(x => `p${s.page} ${x}`));
    add('Web', 'deck loads, slides found', count > 0 ? 'PASS' : 'BLOCK', `${count} slides`);
    add('Web', 'no console errors / failed requests', logs.length ? 'BLOCK' : 'PASS', logs.slice(0, 5).join(' | ') || 'clean');
    add('设计', 'text overflow / outside stage', all('overflow').length ? 'BLOCK' : 'PASS', all('overflow').slice(0, 6).join('; ') || 'none');
    add('设计', `min text size ≥ ${MIN_PX}px (limits.json min_pt.text ${LIM.type.min_pt.text}pt) / image resolution`, all('small').length ? 'WARN' : 'PASS', all('small').slice(0, 6).join('; ') || 'none');
    add('设计', 'charts drawn (HTML ↔ PPTX parity)', all('chartErr').length ? 'BLOCK' : 'PASS', all('chartErr').join('; ') || 'none');
    add('设计', 'broken images', all('broken').length ? 'BLOCK' : 'PASS', all('broken').join('; ') || 'none');
    { const px = R.slides.flatMap((s) => s.contrastPx.map((r) => ({ ...r, id: `p${s.page} ${r.id}` })));
      const blk = px.filter((r) => r.med < r.need), wrn = px.filter((r) => r.med >= r.need && r.p5 < r.need);
      const resid = R.slides.flatMap((s) => s.contrastResidual.map((x) => `p${s.page} ${x}`));
      const fmt = (r) => `${r.id} p5 ${r.p5}:1 / median ${r.med}:1 (need ${r.need})`;
      add('设计', 'text contrast: flat bg computed statically; image/gradient bg measured on rendered pixels (worst 5%)',
        all('contrast').length || blk.length ? 'BLOCK' : wrn.length ? 'WARN' : resid.length ? 'UNVERIFIED' : 'PASS',
        [...all('contrast'), ...blk.map(fmt), ...wrn.map(fmt)].slice(0, 6).join('; ') || (resid.length ? `${resid.length} text runs not measurable (transparent/clipped/off-stage) — needs human review: ${resid.slice(0, 4).join('; ')}` : `${px.length} runs measured on pixels, all ≥ AA at worst-5%`)); }
    const fonts = [...new Set(R.slides.flatMap(s => s.fonts))];
    add('PDF/PPTX', 'declared fonts installed on this machine', fonts.length ? 'WARN' : 'PASS', fonts.length ? `missing: ${fonts.join(', ')} → substituted in PDF; PPTX depends on the target machine` : 'all resolved');
    add('设计', 'every slide has a title (h1/h2) for outline + a11y', R.slides.every(s => s.hasTitle) ? 'PASS' : 'BLOCK', R.slides.filter(s => !s.hasTitle).map(s => 'p' + s.page).join(',') || 'ok');
    const badm = R.slides.flatMap(s => s.motion.bad.map(x => `p${s.page} ${x}`));
    add('动态', 'motion tokens valid', badm.length ? 'BLOCK' : 'PASS', badm.join('; ') || 'ok');
    const slow = R.slides.filter(s => s.motion.ends > 3.2).map(s => `p${s.page} ${s.motion.ends.toFixed(1)}s`);
    add('动态', 'entrance choreography ≤ 3.2 s per slide (audience must not wait)', slow.length ? 'WARN' : 'PASS', slow.join('; ') || `max ${Math.max(...R.slides.map(s => s.motion.ends)).toFixed(2)}s`);
    add('动态', 'every slide declares role + notes (narrative intent / presenter)', R.slides.every(s => s.role && s.hasNotes) ? 'PASS' : 'WARN', R.slides.filter(s => !s.role || !s.hasNotes).map(s => 'p' + s.page).join(',') || 'ok');
    await page.context().close();
    // 1b 动态审计（B4）：用 WAAPI 读真实时序，不再用 data-at 缺省值估算（运行时自动编排是 0.25 + i×0.09 s，含 data-stagger）
    {
      const MO = LIM.motion, { page: pm } = await open(browser, { q: '', dpr: 1 });
      const rows = [];
      for (let i = 0; i < count; i++) {
        await pm.evaluate((k) => window.Deck.go(k, { instant: true, force: true }), i); await pm.waitForTimeout(60);
        rows.push(await pm.evaluate(([k, WL]) => {
          const S = document.querySelectorAll('.dk-stage > .slide')[k], skip = ['offset', 'easing', 'composite', 'computedOffset'];
          const an = S.getAnimations({ subtree: true }).filter((a) => a.effect && a.effect.target && a.effect.getComputedTiming().iterations !== Infinity && a.effect.target.dataset.m !== 'drift');
          const ev = [], bad = [], ends = [];
          for (const a of an) {
            const t = a.effect.getTiming(), st = +t.delay || 0, en = st + (+t.duration || 0), tg = a.effect.target;
            const props = [...new Set(a.effect.getKeyframes().flatMap((f) => Object.keys(f)).filter((q) => !skip.includes(q)))];
            ends.push(en); ev.push([st, 1], [en, -1]);
            for (const q of props) if (!WL.includes(q)) bad.push(`${tg.tagName.toLowerCase()}${tg.id ? '#' + tg.id : tg.className && typeof tg.className === 'string' ? '.' + tg.className.split(' ')[0] : ''}:${q}`);
          }
          ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]); let cur = 0, peak = 0; for (const [, d] of ev) { cur += d; peak = Math.max(peak, cur); }
          const steps = new Set([...S.querySelectorAll('[data-step]')].map((e) => e.dataset.step)).size;
          const objs = {}; S.querySelectorAll('[data-m]').forEach((e) => { const c = typeof e.className === 'string' ? e.className.split(' ')[0] : ''; if (c) objs[`${e.tagName.toLowerCase()}.${c}`] = e.dataset.m; });
          return { n: an.length, peak, endMs: ends.length ? Math.max(...ends) : 0, bad: [...new Set(bad)], steps, objs, role: S.dataset.role || null, transition: S.dataset.transition || document.documentElement.dataset.transition || null };
        }, [i, MO.property_whitelist]));
      }
      // 作者 CSS：@keyframes 与 transition 里的非白名单属性（运行时会取消 slide 内的 CSS 动画，但声明本身就是违规意图，须在源头清掉）
      const cssBad = await pm.evaluate((WL) => {
        const ok = new Set(WL.map((w) => w.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()))), bad = new Set();
        for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (_) { continue; } if (/deck\.css/.test(sh.href || '')) continue;
          const walk = (rs) => { for (const r of rs) { if (r.type === CSSRule.KEYFRAMES_RULE) for (const kf of r.cssRules) for (let i = 0; i < kf.style.length; i++) { const q = kf.style[i]; if (!ok.has(q) && !/^(animation-|--)/.test(q)) bad.add(`@keyframes ${r.name}:${q}`); } else if (r.cssRules) walk(r.cssRules); } }; walk(rules); }
        document.querySelectorAll('.dk-stage .slide, .dk-stage .slide *').forEach((e) => { const c = getComputedStyle(e); const d = c.transitionDuration.split(',').some((x) => parseFloat(x) > 0); if (d) c.transitionProperty.split(',').map((x) => x.trim()).forEach((q) => { if (q !== 'all' && !ok.has(q)) bad.add(`transition ${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''}:${q}`); else if (q === 'all') bad.add(`transition: all on ${e.tagName.toLowerCase()}`); }); });
        return [...bad];
      }, MO.property_whitelist);
      await pm.context().close();
      const conc = rows.map((r, i) => [i + 1, r.peak]).filter(([, v]) => v > MO.max_concurrent);
      const stp = rows.map((r, i) => [i + 1, r.steps]).filter(([, v]) => v > MO.max_steps);
      const bp = [...rows.flatMap((r, i) => r.bad.map((x) => `p${i + 1} ${x}`)), ...cssBad];
      const slowM = rows.map((r, i) => [i + 1, r.endMs / 1000]).filter(([, v]) => v > MO.max_entrance_s);
      const seen = {}, conflicts = []; rows.forEach((r, i) => { for (const [k, m] of Object.entries(r.objs)) { if (seen[k] && seen[k].m !== m) conflicts.push(`${k}: p${seen[k].p} ${seen[k].m} ≠ p${i + 1} ${m}`); else if (!seen[k]) seen[k] = { m, p: i + 1 }; } });
      const wrongT = rows.map((r, i) => [i + 1, r]).filter(([, r]) => r.transition && MO.role_transition[r.role] && !MO.role_transition[r.role].includes(r.transition)).map(([p, r]) => `p${p} role=${r.role} transition=${r.transition} (expect ${MO.role_transition[r.role].join('|')})`);
      add('动态', `concurrent animations per slide ≤ ${MO.max_concurrent} (WAAPI getAnimations, measured)`, conc.length ? 'BLOCK' : 'PASS', conc.map(([p, v]) => `p${p} ${v}`).join('; ') || `max ${Math.max(0, ...rows.map((r) => r.peak))}`);
      add('动态', `build steps per slide ≤ ${MO.max_steps}`, stp.length ? 'BLOCK' : 'PASS', stp.map(([p, v]) => `p${p} ${v} steps`).join('; ') || `max ${Math.max(0, ...rows.map((r) => r.steps))}`);
      add('动态', `animated properties ⊆ {${MO.property_whitelist.join(', ')}} (property whitelist, no layout)`, bp.length ? 'BLOCK' : 'PASS', bp.slice(0, 6).join('; ') || 'ok');
      add('动态', `entrance end time ≤ ${MO.max_entrance_s} s (measured endTime incl. runtime stagger)`, slowM.length ? 'WARN' : 'PASS', slowM.map(([p, v]) => `p${p} ${v.toFixed(2)}s`).join('; ') || `max ${Math.max(0, ...rows.map((r) => r.endMs / 1000)).toFixed(2)}s`);
      add('动态', 'same object → same motion across slides', conflicts.length ? 'WARN' : 'PASS', conflicts.slice(0, 4).join('; ') || 'consistent');
      add('动态', 'transition kind matches slide role (motion.md)', wrongT.length ? 'WARN' : 'PASS', wrongT.slice(0, 4).join('; ') || 'ok / undeclared');
      R.motion = { limits: MO, slides: rows.map((r, i) => ({ page: i + 1, animations: r.n, peak_concurrent: r.peak, end_ms: Math.round(r.endMs), steps: r.steps, bad_properties: r.bad, role: r.role, transition: r.transition })) };
      writeAtomic(path.join(shotsDir, 'motion-report.json'), J(R.motion));
    }
    // 2 real playthrough (motion ON): keyboard through every slide and build step, then back, overview, presenter, hash recovery
    {
      const { page: p2, logs: l2 } = await open(browser, { q: '', dpr: 1 });
      const t0 = Date.now(); const seq = [];
      await p2.evaluate(() => window.Deck.go(0, { instant: true, force: true }));
      const total = await p2.evaluate(() => window.Deck.count);
      for (let k = 0; k < total * 4 + 4; k++) { const st = await p2.evaluate(() => [window.Deck.index]); seq.push(st[0]); await p2.keyboard.press('ArrowRight'); await p2.waitForTimeout(90); if (st[0] === total - 1 && (await p2.evaluate(() => window.Deck.index)) === total - 1 && k > total) break; }
      await p2.waitForTimeout(900);
      const reachedEnd = await p2.evaluate(() => window.Deck.index === window.Deck.count - 1);
      await p2.keyboard.press('Home'); await p2.waitForTimeout(100); const home = await p2.evaluate(() => window.Deck.index);
      await p2.keyboard.press('End'); await p2.waitForTimeout(100); const end = await p2.evaluate(() => window.Deck.index);
      await p2.keyboard.press('ArrowLeft'); await p2.waitForTimeout(900); const back = await p2.evaluate(() => window.Deck.index);
      await p2.keyboard.press('o'); const ov = await p2.evaluate(() => document.querySelectorAll('.dk-thumb').length);
      await p2.keyboard.press('Escape'); await p2.keyboard.press('p'); const pn = await p2.evaluate(() => document.querySelector('.dk-panel').classList.contains('is-open')); await p2.keyboard.press('p');
      const jt = Math.min(3, total); await p2.keyboard.type(String(jt)); await p2.keyboard.press('Enter'); await p2.waitForTimeout(900); const jump = await p2.evaluate(() => window.Deck.index);
      await p2.reload({ waitUntil: 'load' }); await p2.waitForSelector('html[data-dk-ready="1"]', { state: 'attached' }); const rec = await p2.evaluate(() => window.Deck.index);
      const errs = await p2.evaluate(() => window.Deck.errors);
      add('Web', 'keyboard playthrough start→end with motion on', reachedEnd ? 'PASS' : 'BLOCK', `${seq.length} presses, ${Date.now() - t0} ms`);
      add('Web', 'Home/End/←/jump(n⏎)', home === 0 && end === total - 1 && back === total - 2 && jump === jt - 1 ? 'PASS' : 'BLOCK', `home=${home} end=${end} back=${back} jump=${jump}`);
      add('Web', 'overview (O) + presenter panel (P)', ov === total && pn ? 'PASS' : 'BLOCK', `thumbs=${ov}/${total}, panel=${pn}`);
      add('Web', 'refresh recovery (hash/localStorage)', rec === jt - 1 ? 'PASS' : 'BLOCK', `restored index ${rec}`);
      add('动态', 'runtime motion errors / console during playthrough', errs || l2.length ? 'BLOCK' : 'PASS', l2.slice(0, 4).join(' | ') || `Deck.errors=${errs}`);
      // frame pacing probe during a push transition
      const fp = await p2.evaluate(async () => { window.Deck.go(0, { instant: true, force: true }); await new Promise(r => setTimeout(r, 200)); const ts = []; let on = true; const loop = (t) => { ts.push(t); if (on) requestAnimationFrame(loop); }; requestAnimationFrame(loop); window.Deck.go(1); await new Promise(r => setTimeout(r, 1800)); on = false; const d = ts.slice(1).map((t, i) => t - ts[i]); return { frames: ts.length, avg: d.reduce((a, b) => a + b, 0) / d.length, p95: d.sort((a, b) => a - b)[Math.floor(d.length * .95)] }; });
      add('性能', 'frame pacing during transition (headless software GL; indicative only)', fp.p95 < 50 ? 'PASS' : 'WARN', `avg ${fp.avg.toFixed(1)} ms, p95 ${fp.p95.toFixed(1)} ms over ${fp.frames} frames`);
      R.frame = fp;
      await p2.context().close();
    }
    // 3 responsive
    R.responsive = [];
    for (const [w, h, name] of [[375, 812, 'mobile'], [768, 1024, 'tablet'], [1440, 900, 'desktop']]) {
      const { page: p3, ctx, logs: l3 } = await open(browser, { w, h, dpr: 1, q: 'still', mobile: w < 800 });
      await p3.evaluate(() => window.Deck.go(1, { instant: true, force: true })); await p3.waitForTimeout(200);
      const m = await p3.evaluate(() => { const st = document.querySelector('.dk-stage').getBoundingClientRect(), bar = document.querySelector('.dk-bar').getBoundingClientRect(), bs = [...document.querySelectorAll('.dk-bar button')].filter(b => b.offsetParent).map(b => b.getBoundingClientRect()); return { sw: document.scrollingElement.scrollWidth, iw: innerWidth, stage: [Math.round(st.width), Math.round(st.height), Math.round(st.left), Math.round(st.top)], barTop: bar.top, stageBottom: st.bottom, minBtn: Math.min(...bs.map(b => Math.min(b.width, b.height))), scale: +getComputedStyle(document.documentElement).getPropertyValue('--dk-s') }; });
      await shot(p3, `resp-${w}.png`);
      const fits = m.sw <= m.iw && m.stage[2] >= -1 && m.stage[2] + m.stage[0] <= w + 1 && m.stageBottom <= m.barTop + 1;
      R.responsive.push({ w, h, name, ...m, fits });
      add('响应式', `${w}px: stage fits, no horizontal scroll, controls clear of stage, buttons ≥ 32px`, fits && m.minBtn >= 32 ? 'PASS' : 'BLOCK', `stage ${m.stage[0]}×${m.stage[1]} scale ${m.scale.toFixed(3)}; minBtn ${m.minBtn}px; scrollW ${m.sw}/${m.iw}${m.scale < .4 ? ' · text <40% scale: preview-grade legibility' : ''}`);
      await ctx.close();
    }
    writeAtomic(path.join(shotsDir, 'audit.json'), J(R));
    const bad = R.checks.filter(c => c.status === 'BLOCK').length, unv = R.checks.filter(c => c.status === 'UNVERIFIED').length;
    console.log(J({ status: bad ? 'BLOCK' : unv ? 'UNVERIFIED' : 'PASS', checks: R.checks, shots: shotsDir }));
    if (bad) process.exitCode = 1; else if (unv) process.exitCode = 4;
  } else { console.error('unknown command ' + cmd); process.exitCode = 2; }
} finally { await browser.close(); }
