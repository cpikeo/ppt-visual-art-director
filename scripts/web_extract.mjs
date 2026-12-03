/* DOM → plan.json：浏览器内逐元素抽取（extractSlide）、设计意图与素材登记。由 web_export.mjs 注入共享上下文。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMITS } from './page.mjs';
const PPI = LIMITS.canvas.px_per_in;   // px/in 唯一出处 limits.json

export function makeExtract(C) {
  const { PAGE, SUPPORTED_IMG, deckPath, inside, open, sha } = C;
  /* 设计意图的 HTML 写法（data-*）→ plan 字段。契约单一出处：本表；web.md 字段表与之一致。 */
  const DESIGN_ATTRS = {
    'focus-el': 'focus_element',
    temperament: 'temperament',
    negative: 'negative_space',
    'hero-ratio': 'hero_ratio',
    'reading-path': 'reading_path',
    exception: 'exception',
    motif: 'brief.motif',
  };
  /* 枚举唯一出处：plan.schema.json。extract 只读不抄，避免两份真相。 */
  const SCHEMA = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'plan.schema.json'), 'utf8'));
  const ROLES = SCHEMA.$defs.page.properties.role.enum;
  const COMP = SCHEMA.$defs.page.properties.composition.properties;
  const TEXT_TYPES = SCHEMA.$defs.textType.enum;
  const TEMPERAMENTS = COMP.temperament.enum;
  const NEG_ROLES = COMP.negative_space.properties.role.enum;
  /* ---------------- in-page extraction (runs in the browser) ---------------- */
  function extractSlide([idx, TEXT_TYPES]) {
    const S = document.querySelectorAll('.dk-stage > .slide')[idx];
    const SR = S.getBoundingClientRect(),
      items = [],
      flags = [];
    let n = 0;
    const PX = 1 / window.DK_CONTRACT.page.px_per_in;   // limits.json canvas.px_per_in（chart.js 生成块）
    const rgba = (c) => {
      const m = /rgba?\(([^)]+)\)/.exec(c || '');
      if (!m) return null;
      const p = m[1]
        .split(/[ ,\/]+/)
        .filter(Boolean)
        .map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
    };
    const hex = (c) =>
      '#' +
      [c.r, c.g, c.b]
        .map((v) => Math.round(v).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
    const rel = (r) => ({ x: r.left - SR.left, y: r.top - SR.top, w: r.width, h: r.height });
    const inch = (b) => ({
      x: +(b.x * PX).toFixed(4),
      y: +(b.y * PX).toFixed(4),
      w: +(b.w * PX).toFixed(4),
      h: +(b.h * PX).toFixed(4),
    });
    const flag = (id, code, msg) => flags.push({ id, code, msg });
    const effOpacity = (el) => {
      let o = 1;
      for (let e = el; e && e !== S.parentElement; e = e.parentElement) o *= +getComputedStyle(e).opacity;
      return o;
    };
    const natural = (f) =>
      /noto|source ?han|思源/i.test(f)
        ? 1.448
        : /yahei|微软/i.test(f)
          ? 1.32
          : /simsun|simhei|宋体|黑体/i.test(f)
            ? 1.15
            : 1.2;
    const fam = (cs) => cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
    const INLINE = new Set([
      'SPAN',
      'B',
      'STRONG',
      'EM',
      'I',
      'BR',
      'A',
      'SMALL',
      'SUB',
      'SUP',
      'MARK',
      'U',
      'S',
      'CODE',
    ]);
    const hasBox = (cs) =>
      rgba(cs.backgroundColor)?.a > 0 ||
      cs.backgroundImage !== 'none' ||
      ['Top', 'Right', 'Bottom', 'Left'].some(
        (s) => parseFloat(cs['border' + s + 'Width']) > 0 && cs['border' + s + 'Style'] !== 'none',
      );
    /* 2D 变换：把 transform + 独立属性 translate/rotate/scale 合成一个矩阵，按线性部分分类。
     只有“纯旋转”能原生表达（PPTX xfrm rot）；缩放、错切、镜像、组合、3D 一律触发局部栅格并写明原因。 */
    const xform = (cs) => {
      const none = { rot: 0, why: '' };
      const tr = cs.translate,
        ro = cs.rotate,
        sc = cs.scale,
        tf = cs.transform;
      if ((!tf || tf === 'none') && (!tr || tr === 'none') && (!ro || ro === 'none') && (!sc || sc === 'none'))
        return none;
      let m = new DOMMatrix();
      try {
        if (tr && tr !== 'none') {
          const p = tr.split(/\s+/).map(parseFloat);
          m = m.translate(p[0] || 0, p[1] || 0, p[2] || 0);
        }
        if (ro && ro !== 'none') {
          const t = ro.split(/\s+/);
          if (t.length > 1) return { rot: 0, why: 'transform-3d (rotate axis)' };
          m = m.rotate(parseFloat(ro));
        }
        if (sc && sc !== 'none') {
          const p = sc.split(/\s+/).map(parseFloat);
          m = m.scale(p[0], p[1] ?? p[0], p[2] ?? 1);
        }
        if (tf && tf !== 'none') m = m.multiply(new DOMMatrix(tf));
      } catch (e) {
        return { rot: 0, why: 'transform-unparsable' };
      }
      if (!m.is2D) return { rot: 0, why: 'transform-3d' };
      const { a, b, c, d } = m,
        sx = Math.hypot(a, b),
        sy = Math.hypot(c, d),
        det = a * d - b * c,
        E = 0.01,
        parts = [];
      const rot = (Math.atan2(b, a) * 180) / Math.PI;
      const skewed = sx * sy > 0 && Math.abs(a * c + b * d) / (sx * sy) > E;
      if (det < 0) parts.push('flip');
      if (skewed) {
        parts.push('skew');
        if (Math.abs(Math.sqrt(Math.abs(det)) - 1) > E) parts.push('scale');
      } else if (Math.abs(sx - 1) > E || Math.abs(sy - 1) > E)
        parts.push(Math.abs(sx - sy) > E ? 'scale-nonuniform' : 'scale');
      if (parts.length) {
        if (!skewed && Math.abs(rot) > 0.05) parts.push('rotate');
        return { rot: 0, why: 'transform-' + parts.join('+') };
      }
      return { rot: Math.round(rot * 10) / 10, why: '' };
    };
    const needsRaster = (el, cs) => {
      if (el.dataset.x === 'raster') return 'data-x=raster';
      if (['SVG', 'CANVAS', 'VIDEO'].includes(el.tagName.toUpperCase())) return el.tagName.toLowerCase() + ' → raster';
      if (cs.filter !== 'none') return 'filter';
      if ((cs.backdropFilter || 'none') !== 'none') return 'backdrop-filter';
      if (cs.mixBlendMode !== 'normal') return 'mix-blend-mode';
      if (cs.clipPath !== 'none') return 'clip-path';
      if ((cs.maskImage || 'none') !== 'none') return 'mask';
      if ((cs.webkitBackgroundClip || cs.backgroundClip) === 'text') return 'background-clip:text';
      if ((cs.writingMode || 'horizontal-tb') !== 'horizontal-tb') return 'writing-mode:' + cs.writingMode;
      if (cs.columnCount !== 'auto' && cs.columnCount !== '1') return 'multi-column text';
      if ((cs.perspective || 'none') !== 'none' || cs.transformStyle === 'preserve-3d')
        return 'perspective / preserve-3d';
      const x = xform(cs);
      if (x.why) return x.why;
      if (x.rot) {
        const kids = [...el.children].some((k) => !INLINE.has(k.tagName));
        if (kids) return 'rotated container (children cannot inherit rotation natively)';
        if (el.tagName === 'IMG' || /^url\(/.test(cs.backgroundImage)) return 'rotated image/background';
      }
      return '';
    };
    const rotation = (cs) => xform(cs).rot;
    const layoutBox = (el, cs) => {
      // un-rotated layout box, centred on the visual centre
      const r = el.getBoundingClientRect(),
        rot = rotation(cs);
      if (!rot) return rel(r);
      const w = el.offsetWidth,
        h = el.offsetHeight,
        cx = r.left + r.width / 2 - SR.left,
        cy = r.top + r.height / 2 - SR.top;
      return { x: cx - w / 2, y: cy - h / 2, w, h };
    };
    /* 版权：只继承真实来源。元素/祖先/子孙上的 data-rights 全为 cleared 才是 cleared，任一 blocked 即 blocked，其余（含无声明）一律 pending；栅格化本身不构成授权。 */
    const rightsOf = (el) => {
      const v = new Set();
      const up = el.closest('[data-rights]');
      if (up) v.add(up.dataset.rights);
      el.querySelectorAll('[data-rights]').forEach((k) => v.add(k.dataset.rights));
      const imgs = [el, ...el.querySelectorAll('*')].filter(
        (k) => k.tagName === 'IMG' || /^url\(/.test(getComputedStyle(k).backgroundImage),
      );
      if (imgs.some((k) => !(k.dataset.rights || k.closest('[data-rights]')))) v.add('pending');
      if (v.has('blocked')) return 'blocked';
      if (!v.size || [...v].some((x) => x !== 'cleared')) return 'pending';
      return 'cleared';
    };
    /* 素材来源：data-asset='{"source","reference","generation":{tool,prompt,brief?},"used_as_evidence"}' 放在 img / 背景元素 / 其祖先上；
     rights 仍由 data-rights 继承。这里只收集事实（自身、祖先、子孙），栅格化与否都不改写它们；sha256 一律在 Node 侧由真实字节算出。 */
    const provOf = (el) => {
      const metas = [],
        seen = new Set(),
        take = (k) => {
          if (!k || seen.has(k)) return;
          seen.add(k);
          try {
            const m = JSON.parse(k.dataset.asset);
            if (m && typeof m === 'object') metas.push(m);
          } catch (_) {
            metas.push({ _invalid: k.dataset.asset.slice(0, 60) });
          }
        };
      take(el.closest('[data-asset]'));
      el.querySelectorAll('[data-asset]').forEach(take);
      return { rights: rightsOf(el), metas };
    };
    const marks = {};
    const mark = (el) => {
      const id = 'r' + idx + '_' + ++n;
      el.setAttribute('data-dk-eid', id);
      marks[id] = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '');
      return id;
    }; // marks: 源元素选择器，写进 manifest 便于逐元素追溯
    const boxShadow = (v) => {
      // 单层外阴影 → plan.shadow（OOXML outerShdw）；内阴影/多层返回 null（仍记 W-SHADOW）
      if (!v || v === 'none' || /inset/.test(v) || (v.match(/(?:[^,(]|\([^)]*\))+/g) || []).length > 1) return null;
      const m = /(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px/.exec(v);
      const c = m && rgba(m[1]);
      if (!c) return null;
      const dx = +m[2], dy = +m[3];
      return {
        color: hex(c), alpha: Math.max(0.01, +c.a.toFixed(3)), blur_pt: +(m[4] * 0.75).toFixed(2),
        dist_pt: +(Math.hypot(dx, dy) * 0.75).toFixed(2), dir: Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360),
      };
    };
    const gradient = (bg, id) => {
      const m = /linear-gradient\((.*)\)$/.exec(bg);
      if (!m) return null;
      const parts = m[1].match(/(?:[^,(]|\([^)]*\))+/g).map((s) => s.trim());
      let ang = 180;
      const first = parts[0];
      if (/deg$/.test(first)) {
        ang = parseFloat(first);
        parts.shift();
      } else if (/^to /.test(first)) {
        ang = { 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top': 0 }[first] ?? 180;
        parts.shift();
      }
      const stops = parts.map((p) => rgba(/rgba?\([^)]*\)/.exec(p)?.[0])).filter(Boolean);
      if (stops.length < 2) return null;
      
      const a = stops[0],
        b = stops[stops.length - 1],
        plan = ((ang - 90 + 540) % 360) - 180;
      const g = { from: hex(a), to: hex(b), angle: plan };
      if (stops.length > 2) {
        const raw = parts.filter((p) => /rgba?\(/.test(p));
        g.stops = stops.map((s, i) => {
          const m = /\)\s*(-?[\d.]+)%/.exec(raw[i] || '');
          const alpha = s.a < 1 ? { alpha: Math.max(0.01, +s.a.toFixed(3)) } : {};
          return { pos: m ? +m[1] / 100 : i / (stops.length - 1), color: hex(s), ...alpha };
        });
      }
      if (a.a < 1) g.from_alpha = Math.max(0.01, +a.a.toFixed(3));
      if (b.a < 1) g.to_alpha = Math.max(0.01, +b.a.toFixed(3));
      return g;
    };
    const textFrom = (root) => {
      // → runs [{t,style}] with CSS whitespace collapsed
      const out = [];
      const walk = (node, cs, o = 1) => {
        if (node.nodeType === 3) {
          let t = node.textContent;
          const ws = cs.whiteSpace;
          if (!/^pre/.test(ws)) t = t.replace(/\s+/g, ' ');
          const tt = cs.textTransform;
          if (tt === 'uppercase') t = t.toUpperCase();
          else if (tt === 'lowercase') t = t.toLowerCase();
          if (t) out.push({ t, cs, o });
        } else if (node.nodeType === 1) {
          if (node.tagName === 'BR') {
            out.push({ t: '\n', cs, o });
            return;
          }
          const c = getComputedStyle(node);
          if (c.display === 'none') return;
          node.childNodes.forEach((k) => walk(k, c, o * +c.opacity));
        }
      };
      root.childNodes.forEach((k) => walk(k, getComputedStyle(root)));
      return out;
    };
    const emitText = (el, cs, rectOverride) => {
      const runs = textFrom(el);
      let all = runs.map((r) => r.t).join('');
      if (!all.replace(/[\s\n]/g, '')) return;
      // trim edges of first/last runs
      runs[0].t = runs[0].t.replace(/^\s+/, '');
      runs[runs.length - 1].t = runs[runs.length - 1].t.replace(/\s+$/, '');
      all = runs
        .map((r) => r.t)
        .join('')
        .replace(/ *\n */g, '\n');
      const op = effOpacity(el),
        bgc = (() => {
          for (let e = el; e; e = e.parentElement) {
            const c = rgba(getComputedStyle(e).backgroundColor);
            if (c && c.a > 0.5) return c;
          }
          return { r: 255, g: 255, b: 255 };
        })();
      const colorOf = (c) => {
        const k = rgba(c.color);
        return hex(k);
      }; // 墨色本身；透明度走原生 alpha（元素 opacity × 颜色 alpha），不再与背景色预混合
      const alphaOf = (c, o = 1) => {
        const k = rgba(c.color);
        const a = +(k.a * op * o).toFixed(3);
        return a < 1 ? Math.max(0.01, a) : 1;
      };
      const italicOf = (c) => c.fontStyle === 'italic' || c.fontStyle.startsWith('oblique');
      const px2pt = (v) => +(parseFloat(v) * 0.75).toFixed(2);
      const base = {
        fs: px2pt(cs.fontSize),
        col: colorOf(cs),
        alpha: alphaOf(cs),
        italic: italicOf(cs),
        bold: +cs.fontWeight >= 600,
        font: fam(cs),
        ls: cs.letterSpacing === 'normal' ? 0 : +(parseFloat(cs.letterSpacing) * 0.75).toFixed(2),
      };
      const rr = runs
        .filter((r) => r.t)
        .map((r) => {
          const c = r.cs;
          const o = { text: r.t.replace(/ *\n */g, '\n') };
          const f = px2pt(c.fontSize),
            col = colorOf(c),
            b = +c.fontWeight >= 600,
            fm = fam(c),
            al = alphaOf(c, r.o),
            it = italicOf(c),
            ls2 = c.letterSpacing === 'normal' ? 0 : +(parseFloat(c.letterSpacing) * 0.75).toFixed(2);
          if (f !== base.fs) o.font_size = f;
          if (col !== base.col) o.color = col;
          if (b !== base.bold) o.bold = b;
          if (fm !== base.font) o.font = fm;
          if (it !== base.italic) o.italic = it;
          if (al !== base.alpha) o.alpha = al;
          if (ls2 !== base.ls) o.letter_spacing_pt = Math.max(-40, Math.min(40, ls2));
          return o;
        });
      const merged = [];
      rr.forEach((r) => {
        const p = merged[merged.length - 1];
        if (p && JSON.stringify({ ...p, text: 0 }) === JSON.stringify({ ...r, text: 0 })) p.text += r.text;
        else merged.push({ ...r });
      });
      const rng = document.createRange();
      rng.selectNodeContents(el);
      const rects = [...rng.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      if (!rects.length) return;
      const ur = rects.reduce(
        (a, r) => ({
          l: Math.min(a.l, r.left),
          t: Math.min(a.t, r.top),
          r: Math.max(a.r, r.right),
          b: Math.max(a.b, r.bottom),
        }),
        { l: 1e9, t: 1e9, r: -1e9, b: -1e9 },
      );
      const er = el.getBoundingClientRect(),
        pl = parseFloat(cs.paddingLeft) || 0,
        pr = parseFloat(cs.paddingRight) || 0;
      let bx = rectOverride
        ? rel(rectOverride)
        : { x: er.left - SR.left + pl, y: ur.t - SR.top, w: er.width - pl - pr, h: ur.b - ur.t };
      if (!rectOverride && cs.display.startsWith('inline'))
        bx = { x: ur.l - SR.left, y: ur.t - SR.top, w: ur.r - ur.l, h: ur.b - ur.t };
      const lhpx =
        cs.lineHeight === 'normal' ? parseFloat(cs.fontSize) * natural(base.font) : parseFloat(cs.lineHeight);
      const lines = Math.max(1, Math.round(bx.h / lhpx)),
        grow = lines === 1 ? 0.08 : 0.02;
      const rtl = cs.direction === 'rtl',
        align =
          {
            start: rtl ? 'right' : 'left',
            left: 'left',
            center: 'center',
            right: 'right',
            end: rtl ? 'left' : 'right',
            justify: 'justify',
            'justify-all': 'justify',
            'match-parent': 'left',
          }[cs.textAlign] || 'left';
      const dw = bx.w * grow;
      if (align === 'left' || align === 'justify') bx.w += dw;
      else if (align === 'right') {
        bx.x -= dw;
        bx.w += dw;
      } else {
        bx.x -= dw / 2;
        bx.w += dw;
      }
      /* 文字语义角色：H1/H2 = title，其余默认 text；data-x-type 只能显式声明 plan.schema.json 的 textType（body|caption|footer|number…）。
         角色决定字号下限（limits.json type.min_pt）：caption = 口径/来源/图注（≥ 14pt）；footer = 页码、页脚等非信息 chrome（≥ 12pt）。 */
      const tag = el.tagName,
        declared = el.dataset.xType,
        okType = declared && TEXT_TYPES.includes(declared),
        type = okType ? declared : /^H[12]$/.test(tag) ? 'title' : 'text';
      const id = el.id || el.dataset.id || 'e' + ++n;
      if (declared && !okType) flag(id, 'W-DESIGN', `data-x-type="${declared}" 不是合法文字角色（${TEXT_TYPES.join('｜')}），已按默认角色处理`);
      const ls = lhpx / (parseFloat(cs.fontSize) * natural(base.font));
      const it = {
        id: 't' + idx + '_' + id.replace(/[^\w-]/g, ''),
        type,
        ...inch(bx),
        content: all,
        font_size: base.fs,
        font: base.font,
        color: base.col,
        bold: base.bold,
        align,
        pad_in: 0,
        line_spacing: +Math.min(3, Math.max(0.8, ls)).toFixed(3),
        valign: 'top',
      };
      if (base.ls) it.letter_spacing_pt = Math.max(-40, Math.min(40, base.ls));
      if (base.italic) it.italic = true;
      if (base.alpha < 1) it.alpha = base.alpha;
      if (merged.length > 1 || merged.some((m) => Object.keys(m).length > 1)) it.runs = merged;
      const rot = rotation(cs);
      if (rot) it.rotation = rot;
      /* 文字转换覆盖面：能原生表达的写进 plan（italic / justify / alpha / 字体 / 字重 / 字距 / 行距 / 对齐），表达不了的显式告警，不静默丢失 */
      const wts = new Set(runs.map((r) => +r.cs.fontWeight));
      wts.add(+cs.fontWeight);
      const oddW = [...wts].filter((w) => ![400, 700].includes(w));
      if (oddW.length)
        flag(it.id, 'W-WEIGHT', `font-weight ${oddW.join('/')} has no native equivalent: ≥600 → bold, else regular`);
      const fams = new Set([base.font, ...runs.map((r) => fam(r.cs))]);
      [...fams]
        .filter((f) =>
          /^(sans-serif|serif|monospace|system-ui|ui-[\w-]+|cursive|fantasy|-apple-system|emoji|math)$/i.test(f),
        )
        .forEach((f) =>
          flag(it.id, 'W-FONT-GENERIC', `first font-family "${f}" is generic: PowerPoint substitutes by machine`),
        );
      if (cs.textTransform === 'capitalize' || cs.textTransform === 'full-width')
        flag(it.id, 'W-TEXT-TRANSFORM', `text-transform:${cs.textTransform} not applied to PPTX text`);
      if (parseFloat(cs.textIndent) !== 0) flag(it.id, 'W-TEXT-INDENT', 'text-indent not converted');
      if (cs.fontVariantCaps !== 'normal')
        flag(it.id, 'W-FONT-VARIANT', `font-variant-caps:${cs.fontVariantCaps} not converted`);
      if (parseFloat(cs.webkitTextStrokeWidth) > 0) flag(it.id, 'W-TEXT-STROKE', '-webkit-text-stroke dropped');
      if (cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none'))
        flag(it.id, 'W-TEXT-CLAMP', 'ellipsis / line-clamp truncation not reproduced: full text kept in PPTX');
      if (rtl) flag(it.id, 'W-RTL', 'direction:rtl: start/end alignment mirrored; bidi layout not verified');
      if (cs.textShadow !== 'none') flag(it.id, 'W-SHADOW', 'text-shadow dropped (no native equivalent)');
      if (cs.textDecorationLine !== 'none') flag(it.id, 'W-DECOR', 'text-decoration dropped');
      items.push({
        item: it,
        strategy: 'native-text',
        src: el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : ''),
      });
    };
    const emitBox = (el, cs, op, isSlide) => {
      const b = layoutBox(el, cs);
      if (b.w < 0.5 || b.h < 0.5) return;
      const id = el.id || el.dataset.id || 'b' + ++n,
        pid = 's' + idx + '_' + id.replace(/[^\w-]/g, '');
      const bg = isSlide ? null : rgba(cs.backgroundColor),
        bgImg = cs.backgroundImage;
      const rad = isSlide ? 0 : parseFloat(cs.borderTopLeftRadius) || 0,
        mn = Math.min(b.w, b.h);
      const shape =
        (rad >= mn * 0.48 && Math.abs(b.w - b.h) < mn * 0.15) ||
        (cs.borderTopLeftRadius.includes('%') && parseFloat(cs.borderTopLeftRadius) >= 50)
          ? 'oval'
          : rad > 1
            ? 'round_rect'
            : 'rect';
      const base = { type: 'shape', shape_kind: shape, ...inch(b), overlap_allowed: true };
      if (shape === 'round_rect') base.corner_in = +Math.min(rad, mn / 2) * PX;
      const rot = rotation(cs);
      if (rot) base.rotation = rot;
      let emitted = false;
      if (/^url\(/.test(bgImg)) {
        const url = /url\(["']?([^"')]+)["']?\)/.exec(bgImg)[1];
        items.push({
          item: {
            id: pid + '_bg',
            type: 'image',
            ...inch(b),
            overlap_allowed: true,
            image_role: el.dataset.xRole || 'background',
            info_duty: el.dataset.duty,
            alpha: op < 1 ? +op.toFixed(3) : undefined,
            _src: url,
            _prov: provOf(el),
            _eid: mark(el),
            _emode: 'self',
            _pos: cs.backgroundPosition,
            alt: el.dataset.alt,
            asset_reason: el.dataset.reason || 'CSS background image',
          },
          strategy: 'native-image',
          src: 'css-background',
        });
        emitted = true;
      } else if (bgImg !== 'none') {
        const g = gradient(bgImg, pid);
        if (g) {
          items.push({
            item: { ...base, id: pid, gradient: g },
            strategy: 'native-shape(gradient)',
            src: 'css-gradient',
          });
          emitted = true;
        } else {
          const rid = mark(el);
          flag(pid, 'W-RASTER', 'complex background-image rasterized (self only)');
          items.push({
            item: {
              id: pid,
              type: 'image',
              ...inch(b),
              overlap_allowed: true,
              image_role: 'texture',
              info_duty: 'atmosphere',
              _raster: rid,
              _prov: provOf(el),
              _mode: 'self',
              alt: '',
            },
            strategy: 'raster',
            src: 'complex-bg',
          });
          emitted = true;
        }
      }
      if (!emitted && bg && bg.a > 0) {
        const a = +(bg.a * op).toFixed(3);
        const it = { ...base, id: pid, color: hex(bg) };
        if (a < 1) it.fill_alpha = a;
        items.push({ item: it, strategy: 'native-shape', src: 'css-box' });
        emitted = true;
      }
      const sides = isSlide
        ? []
        : ['Top', 'Right', 'Bottom', 'Left']
            .map((s) => ({
              s,
              w: parseFloat(cs['border' + s + 'Width']) || 0,
              c: rgba(cs['border' + s + 'Color']),
              st: cs['border' + s + 'Style'],
            }))
            .filter((x) => x.w > 0 && x.st !== 'none' && x.c && x.c.a > 0);
      if (sides.length === 4 && sides.every((x) => x.w === sides[0].w && hex(x.c) === hex(sides[0].c))) {
        const last = items[items.length - 1];
        const st = { color: hex(sides[0].c), width_pt: +(sides[0].w * 0.75).toFixed(2) };
        if (emitted && last.item.id === pid) last.item.stroke = st;
        else
          items.push({
            item: { ...base, id: pid + '_bd', stroke: st },
            strategy: 'native-shape(stroke)',
            src: 'css-border',
          });
      } else
        sides.forEach((x) => {
          // single-side rules → thin rects
          const t = {
            Top: [0, 0, b.w, x.w],
            Bottom: [0, b.h - x.w, b.w, x.w],
            Left: [0, 0, x.w, b.h],
            Right: [b.w - x.w, 0, x.w, b.h],
          }[x.s];
          items.push({
            item: {
              type: 'shape',
              shape_kind: 'rect',
              overlap_allowed: true,
              id: pid + '_' + x.s[0],
              ...inch({ x: b.x + t[0], y: b.y + t[1], w: t[2], h: t[3] }),
              color: hex(x.c),
            },
            strategy: 'native-shape(rule)',
            src: 'css-border-' + x.s.toLowerCase(),
          });
        });
      const shd = boxShadow(cs.boxShadow);
      const host = items.find((x) => x.item.id === pid && x.item.type === 'shape');
      if (shd && host) host.item.shadow = shd;
      else if (cs.boxShadow !== 'none') flag(pid, 'W-SHADOW', 'box-shadow dropped (inset / multi-layer / no shape host)');
    };
    const walk = (el, top) => {
      if (el.nodeType !== 1 || el.closest('aside.notes') || el.classList.contains('notes')) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.dataset.x === 'skip') {
        if (el.dataset.x === 'skip') {
          const sid = el.id || String(el.className || '').split(' ')[0] || el.tagName.toLowerCase();
          flag(sid, 'I-SKIP', 'data-x=skip → HTML/PDF only');
          items.push({
            skipped: 'skipped',
            id: 'k' + idx + '_' + ++n + '_' + sid.replace(/[^\w-]/g, ''),
            type: 'skip',
            strategy: 'skip',
            src: 'data-x=skip',
            reason: 'author-declared HTML/PDF-only element',
          });
        }
        return;
      }
      const op = effOpacity(el);
      if (op < 0.01) return;
      if (el.dataset.chart) {
        let chart;
        try {
          chart = JSON.parse(el.dataset.chart);
        } catch (e) {
          flag(el.id, 'E-CHART', 'invalid data-chart JSON');
          items.push({
            skipped: 'dropped',
            id: 'c' + idx + '_' + (el.id || ++n),
            type: 'chart',
            strategy: 'native-chart',
            src: 'data-chart',
            reason: 'invalid data-chart JSON: ' + String(e.message).slice(0, 80),
          });
          return;
        }
        const id = 'c' + idx + '_' + (el.id || ++n);
        // 图表契约只在 HTML 侧解析一次（web/chart.js → contract.js ← limits.json）：缺省值显式写进 plan，PPTX 侧不再另行推导
        const DC = window.DeckChart,
          R = DC && DC.resolve(chart, { mode: DC.mode(el) });
        if (!R)
          flag(
            el.id,
            'W-CHART-CONTRACT',
            'chart.js/contract.js not loaded: plan carries raw chart (PPTX falls back to model.py defaults)',
          );
        else if (chart.kind !== 'table')
          chart = {
            ...chart,
            legend: R.legend,
            data_labels: R.data_labels,
            palette: R.palette,
            color_map: R.color_map,
            ...(R.unit && !chart.unit ? { unit: R.unit } : {}),
            ...(R.axis_min != null ? { value_axis: { ...(chart.value_axis || {}), min: R.axis_min } } : {}),
          };
        items.push({
          item: {
            id,
            type: 'chart',
            ...inch(rel(el.getBoundingClientRect())),
            chart,
            alt: el.dataset.alt || chart.title || 'chart',
            overlap_allowed: true,
          },
          strategy: 'native-chart',
          src: 'data-chart',
        });
        return;
      }
      const why = top ? '' : needsRaster(el, cs);
      if (why) {
        const rid = mark(el),
          b = rel(el.getBoundingClientRect());
        flag(rid, 'W-RASTER', `${el.tagName.toLowerCase()}#${el.id || ''} rasterized (${why}); not editable`);
        items.push({
          item: {
            id: 'x' + rid,
            type: 'image',
            ...inch(b),
            overlap_allowed: true,
            image_role: el.dataset.xRole || 'illustration',
            info_duty: el.dataset.duty || 'structure',
            alt: el.dataset.alt || el.getAttribute('aria-label') || '',
            asset_reason: `rasterized ${why}`,
            _raster: rid,
            _prov: provOf(el),
            _mode: 'tree',
          },
          strategy: 'raster',
          src: why,
        });
        return;
      }
      if (el.tagName === 'IMG') {
        const b = layoutBox(el, cs),
          fit = cs.objectFit,
          ar = el.naturalWidth / el.naturalHeight,
          br = b.w / b.h,
          rad = parseFloat(cs.borderTopLeftRadius) || 0;
        /* Fit / Fill / Stretch 与 model.media_box / crop_geometry 同一解释：cover → fill（裁切）｜contain → fit（完整显示）｜
           fill → stretch（非等比拉伸，默认禁止，须 data-fit="stretch" 显式声明）。比例一致时三者等价，按 fill 导出。 */
        const sameRatio = Math.abs(ar - br) <= 0.02;
        let nativeFit = null,
          rasterWhy = null;
        if (rad > 0) rasterWhy = 'border-radius';
        else if (sameRatio || fit === 'cover') nativeFit = 'fill';
        else if (fit === 'contain') nativeFit = 'fit';
        else if (fit === 'fill' && el.dataset.fit === 'stretch') nativeFit = 'stretch';
        else rasterWhy = 'object-fit:' + fit + ' ≠ cover|contain（不支持）';
        if (rasterWhy || (fit === 'fill' && !sameRatio && nativeFit !== 'stretch')) {
          const rid = mark(el);
          if (fit === 'fill' && !sameRatio && nativeFit !== 'stretch')
            flag(rid, 'E-STRETCH', 'object-fit:fill 会非等比拉伸图片：改 cover（裁切）或 contain（完整显示）；确需拉伸写 data-fit="stretch"');
          flag(rid, 'W-RASTER', `img rasterized (${rasterWhy || 'stretch 未声明'})`);
          items.push({
            item: {
              id: 'x' + rid,
              type: 'image',
              ...inch(b),
              overlap_allowed: true,
              image_role: el.dataset.xRole || 'illustration',
              info_duty: el.dataset.duty,
              alt: el.alt,
              asset_reason: 'rasterized img',
              _raster: rid,
              _prov: provOf(el),
              _mode: 'tree',
            },
            strategy: 'raster',
            src: 'img',
          });
          return;
        }
        items.push({
          item: {
            id: 'i' + idx + '_' + (el.id || ++n),
            type: 'image',
            ...inch(b),
            overlap_allowed: true,
            image_role: el.dataset.xRole || 'illustration',
            info_duty: el.dataset.duty,
            alpha: op < 1 ? +op.toFixed(3) : undefined,
            _src: el.currentSrc || el.src,
            _prov: provOf(el),
            _eid: mark(el),
            _emode: 'tree',
            _pos: cs.objectPosition,
            _cz: el.dataset.cropZoom || '',
            fit: nativeFit === 'fill' ? undefined : nativeFit,
            _dt: el.dataset.duotone || '',
            alt: el.alt || undefined,
            asset_reason: el.dataset.reason || el.alt || 'image',
          },
          strategy: 'native-image',
          src: 'img',
        });
        return;
      }
      if (hasBox(cs) && (!top || cs.backgroundImage !== 'none')) emitBox(el, cs, op, top);
      const kids = [...el.childNodes],
        textual = kids.some((k) => k.nodeType === 3 && k.textContent.trim());
      const plain = kids.every(
        (k) =>
          k.nodeType === 3 ||
          k.nodeType === 8 ||
          (k.nodeType === 1 &&
            INLINE.has(k.tagName) &&
            !hasBox(getComputedStyle(k)) &&
            !needsRaster(k, getComputedStyle(k)) &&
            !k.dataset.chart &&
            k.dataset.x !== 'skip'),
      );
      if (textual && plain) {
        emitText(el, cs);
        return;
      }
      kids.forEach((k) => {
        if (k.nodeType === 1) walk(k, false);
        else if (k.nodeType === 3 && k.textContent.trim()) {
          const w = document.createElement('span');
          k.replaceWith(w);
          w.append(k);
          walk(w, false);
        } /* stray text among blocks */
      });
    };
    const scs = getComputedStyle(S),
      bgc = rgba(scs.backgroundColor);
    walk(S, true);
    return {
      items,
      flags,
      marks,
      bg: bgc && bgc.a > 0 ? hex(bgc) : '#FFFFFF',
      role: S.dataset.role || '',
      focus: S.dataset.focus || '',
      rationale: S.dataset.rationale || '',
      concept: S.dataset.concept || '',
      claim: S.dataset.claim || '',
      weight: S.dataset.weight || '',
      design: {
        focusEl: S.dataset.focusEl || '',
        temperament: S.dataset.temperament || '',
        negative: S.dataset.negative || '',
        heroRatio: S.dataset.heroRatio || '',
        readingPath: S.dataset.readingPath || '',
        exception: S.dataset.exception || '',
        motif: S.dataset.motif || '',
      },
      notes: (S.querySelector('aside.notes')?.textContent || S.dataset.notes || '').trim(),
      title: (S.querySelector('h1,h2')?.textContent || '').trim().replace(/\s+/g, ' '),
      id: S.id || 'p' + (idx + 1),
    };
  }

  /* ---------------- commands ---------------- */
  /* data-focus-el / data-temperament / data-negative / data-hero-ratio / data-reading-path / data-exception → plan.composition。
   写错的值不静默吞掉：记 W-DESIGN 并丢弃该字段，由 --production 的 E-PENDING / W-FOCUS 兜底。 */
  function designComposition(ex, els, report, i) {
    const d = ex.design || {},
      comp = { strategy: 'free', source: 'author' },
      bad = (m) => report.flags.push({ page: i + 1, id: ex.id, code: 'W-DESIGN', msg: m });
    const planId = (hid) => (els.find((e) => e.id === hid || e.id.endsWith('_' + hid)) || {}).id;
    if (d.focusEl) {
      const pid = planId(d.focusEl);
      if (pid) {
        comp.focus_mode = 'single';
        ex._focusElement = pid;
      } else bad(`data-focus-el="${d.focusEl}" 没有对应的已导出元素（须是文字 / 图 / 图表的 id）`);
    }
    if (d.temperament) {
      if (TEMPERAMENTS.includes(d.temperament)) comp.temperament = d.temperament;
      else bad(`data-temperament="${d.temperament}" 不在 ${TEMPERAMENTS.join('|')}`);
    }
    if (d.negative) {
      const [role, ...w] = d.negative.split(':');
      if (NEG_ROLES.includes(role.trim()))
        comp.negative_space = { role: role.trim(), ...(w.join(':').trim() ? { where: w.join(':').trim() } : {}) };
      else bad(`data-negative 的角色 "${role}" 不在 ${NEG_ROLES.join('|')}（写法 role 或 role:位置）`);
    }
    if (d.heroRatio) {
      const n = Number(d.heroRatio);
      if (Number.isFinite(n) && n >= 1) comp.hero_ratio = n;
      else bad(`data-hero-ratio="${d.heroRatio}" 须为 ≥ 1 的数（主角:次要的量级比）`);
    }
    if (d.readingPath) {
      const ids = d.readingPath
          .split(/[,→>]+/)
          .map((x) => x.trim())
          .filter(Boolean),
        miss = ids.filter((x) => !planId(x));
      if (miss.length) bad(`data-reading-path 引用了不存在的元素: ${miss.join(',')}`);
      else comp.reading_path = ids.map(planId);
    }
    if (d.exception) comp.exception = d.exception.trim();
    return comp;
  }

  async function buildPlan(browser, assetsDir) {
    const { page, logs } = await open(browser, { dpr: 2, q: 'export' });
    const meta = await page.evaluate(() => JSON.parse(document.getElementById('deck-meta')?.textContent || '{}'));
    const count = await page.evaluate(() => window.Deck.count);
    fs.mkdirSync(assetsDir, { recursive: true });
    await page.addStyleTag({
      content: `html.dk-iso,html.dk-iso body,html.dk-iso .dk-stage,html.dk-iso .dk-viewport,html.dk-iso .dk-fit{background:transparent!important}html.dk-iso .slide{background:transparent!important}html.dk-iso .slide *{visibility:hidden!important}html.dk-iso .slide [data-dk-iso],html.dk-iso .slide [data-dk-iso] *{visibility:visible!important}html.dk-iso .slide [data-dk-iso=self] *{visibility:hidden!important}`,
    });
    const assets = {},
      pages = [],
      manifest = [],
      pageInfo = [],
      report = { flags: [], logs };
    let aid = 0;
    const motifs = [];
    for (let i = 0; i < count; i++) {
      await page.evaluate((k) => window.Deck.show(k), i);
      await page.waitForTimeout(60);
      const ex = await page.evaluate(extractSlide, [i, TEXT_TYPES]);
      motifs.push(
        ...(ex.design?.motif || '')
          .split(/[,，]/)
          .map((y) => y.trim())
          .filter(Boolean),
      );
      const els = [];
      for (const e of ex.items) {
        if (e.skipped) {
          manifest.push({
            page: i + 1,
            page_id: ex.id,
            id: e.id,
            type: e.type,
            strategy: e.strategy,
            result: e.skipped,
            src: e.src,
            reason: e.reason,
          });
          continue;
        }
        const it = e.item;
        let result = e.strategy.startsWith('native') ? 'native' : 'raster',
          reason;
        // 原生图片：读取失败 / 格式不支持 / 越出 deck 目录 → 不跳过，该元素退为元素级栅格（所见即所得）并写入降级清单
        if (it._src && !it._raster) {
          const fb = (why) => {
            it._raster = it._eid;
            it._mode = it._emode;
            e.strategy = 'raster';
            result = 'raster';
            reason = why;
            report.flags.push({
              page: i + 1,
              id: it.id,
              code: 'W-RASTER',
              msg: `native image downgraded to element raster: ${why}`,
            });
          };
          let buf,
            ext,
            why = '';
          try {
            if (it._src.startsWith('data:')) {
              const m = /^data:image\/([\w.+-]+)[^,]*?(;base64)?,(.*)$/s.exec(it._src);
              if (!m) throw new Error('malformed data URI');
              ext = m[1].toLowerCase().replace('jpeg', 'jpg').replace(/\+.*$/, '');
              buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]));
            } else if (/^https?:/i.test(it._src)) throw new Error('remote URL is never fetched');
            else {
              const p = it._src.startsWith('file:')
                ? fileURLToPath(it._src)
                : path.resolve(path.dirname(deckPath), decodeURIComponent(it._src.split(/[?#]/)[0]));
              if (!inside(path.dirname(deckPath), p)) throw new Error('outside the deck directory');
              ext = path.extname(p).slice(1).toLowerCase();
              buf = fs.readFileSync(p);
            }
            if (!SUPPORTED_IMG.includes(ext)) why = `unsupported native image format .${ext || '?'}`;
          } catch (err) {
            why = String(err.message || err).slice(0, 100);
          }
          if (why) fb(why);
          else {
            const id = 'img' + ++aid;
            ext = ext === 'jpeg' ? 'jpg' : ext;
            fs.writeFileSync(path.join(assetsDir, `${id}.${ext}`), buf);
            assets[id] = nativeAsset(it, id, buf);
            it.image_id = id;
            const pos = (it._pos || '50% 50%')
              .split(' ')
              .map((v) =>
                v.endsWith('%')
                  ? parseFloat(v) / 100
                  : v === 'left' || v === 'top'
                    ? 0
                    : v === 'right' || v === 'bottom'
                      ? 1
                      : 0.5,
              );
            it.crop_focus = { x: pos[0] ?? 0.5, y: pos[1] ?? 0.5 };
          }
        }
        if (it._cz) it.crop_zoom = Math.min(8, Math.max(1, +it._cz || 1));
        if (it._dt) {
          const [dk, lt] = it._dt.split(',').map((v) => v.trim().toUpperCase());
          if (dk && lt) it.duotone = { dark: dk, light: lt };
        }
        if (it._raster) {
          // isolated element screenshot with transparent background
          await page.evaluate(
            ([id, mode]) => {
              document.documentElement.classList.add('dk-iso');
              document.querySelector(`[data-dk-eid="${id}"]`).setAttribute('data-dk-iso', mode);
            },
            [it._raster, it._mode],
          );
          const file = `${it._raster}.png`,
            clip = {
              x: Math.max(0, it.x * PPI),
              y: Math.max(0, it.y * PPI),
              width: Math.min(PAGE.width_px, (it.x + it.w) * PPI) - Math.max(0, it.x * PPI),
              height: Math.min(PAGE.height_px, (it.y + it.h) * PPI) - Math.max(0, it.y * PPI),
            };
          await page.screenshot({ path: path.join(assetsDir, file), clip, omitBackground: true });
          const rf = ex.flags.find((f) => f.id === it._raster);
          it._rinfo = {
            dpr: 2,
            px_w: Math.round(clip.width * 2),
            px_h: Math.round(clip.height * 2),
            scope: it._mode === 'tree' ? 'element + descendants' : 'element only',
            why: rf ? rf.msg : undefined,
          };
          await page.evaluate(() => {
            document.documentElement.classList.remove('dk-iso');
            document.querySelectorAll('[data-dk-iso]').forEach((e) => e.removeAttribute('data-dk-iso'));
          });
          const id = it.id;
          assets[id] = rasterAsset(it);
          it.image_id = id;
          it.x = +(clip.x / PPI).toFixed(4);
          it.y = +(clip.y / PPI).toFixed(4);
          it.w = +(clip.width / PPI).toFixed(4);
          it.h = +(clip.height / PPI).toFixed(4);
          fs.renameSync(path.join(assetsDir, file), path.join(assetsDir, id + '.png'));
        }
        const rinfo = it._rinfo,
          sel = ex.marks[it._raster || it._eid];
        const textLen = typeof it.content === 'string' ? it.content.replace(/\s+/g, '').length : 0;
        for (const k of Object.keys(it)) if (k.startsWith('_') || it[k] === undefined) delete it[k];
        els.push(it);
        manifest.push({
          page: i + 1,
          page_id: ex.id,
          id: it.id,
          type: it.type,
          strategy: e.strategy,
          result,
          src: e.src,
          ...(sel ? { sel } : {}),
          ...(reason || rinfo?.why ? { reason: reason || rinfo.why } : {}),
          ...(rinfo ? { raster: { dpr: rinfo.dpr, px_w: rinfo.px_w, px_h: rinfo.px_h, scope: rinfo.scope } } : {}),
          ...(textLen ? { text_len: textLen, text: it.content } : {}),
          ...(it.type === 'chart' ? { chart: chartSummary(it.chart) } : {}),
          ...(it.fit ? { fit: it.fit, ...(it.crop_focus ? { focus: it.crop_focus } : {}) } : {}),
          x: it.x,
          y: it.y,
          w: it.w,
          h: it.h,
        });
      }
      // 保留了原生对象但丢了属性（阴影/装饰/渐变降级）的元素：结果记为 downgraded，进入验收的降级清单
      ex.flags
        .filter((f) => /^W-(SHADOW|DECOR|GRADIENT|WEIGHT|TEXT-|FONT-|RTL)/.test(f.code))
        .forEach((f) => {
          const m = manifest.find((x) => x.page === i + 1 && x.id === f.id && x.result === 'native');
          if (m) {
            m.result = 'downgraded';
            m.reason = f.code + ' ' + f.msg;
          }
        });
      ex.flags.forEach((f) => report.flags.push({ page: i + 1, ...f }));
      pageInfo.push({
        page: i + 1,
        page_id: ex.id,
        title: ex.title,
        notes_declared: !!ex.notes,
        notes_len: ex.notes.length,
      });
      // Story Spine 字段：缺失或非法不静默改写。回落值只为让 plan 过 schema，同时把页标 draft，production 以 E-PENDING 拦下。
      const spineBad = (m) => report.flags.push({ page: i + 1, id: ex.id, code: 'W-DESIGN', msg: m });
      const roleOk = ROLES.includes(ex.role);
      if (!roleOk) spineBad(ex.role ? `data-role="${ex.role}" 不在 ${ROLES.join('|')}` : 'data-role 缺失（必填）；暂按 build 处理');
      const wNum = Number(ex.weight);
      const weightOk = ex.weight !== '' && Number.isInteger(wNum) && wNum >= 1 && wNum <= 5;
      if (ex.weight !== '' && !weightOk) spineBad(`data-weight="${ex.weight}" 须为 1–5 的整数，已丢弃`);
      pages.push({
        id: ex.id,
        role: roleOk ? ex.role : 'build',
        focus: ex.focus || `【待判断】${ex.title}`,
        composition_rationale: ex.rationale || undefined,
        claim: ex.claim || undefined,
        weight: weightOk ? wNum : undefined,
        concept: ex.concept || undefined,
        background: ex.bg,
        speaker_notes: ex.notes || undefined,
        design_state: ex.focus && ex.rationale && roleOk ? 'judged' : 'draft',
        composition: designComposition(ex, els, report, i),
        ...(ex._focusElement ? { focus_element: ex._focusElement } : {}),
        elements: els,
      });
    }
    const plan = {
      schema_version: 2,
      page: { width_px: PAGE.width_px, height_px: PAGE.height_px },
      deck_id: meta.deck_id || path.basename(deckPath, '.html'),
      title: meta.title || 'Untitled',
      audience: meta.audience || '未声明',
      goal: meta.goal || '未声明',
      core_claim: meta.core_claim || '未声明',
      brief: (() => {
        const b = meta.brief || { insight: '未声明', concept: '未声明', veto: ['未声明'] },
          mo = [...new Set([...(b.motif || []), ...motifs])];
        return mo.length ? { ...b, motif: mo } : b;
      })(),
      page_numbers: { hide: pages.map((p) => p.id) },
      fonts: meta.fonts,
      palette: meta.palette,
      assets,
      pages,
    };
    Object.keys(plan).forEach((k) => plan[k] === undefined && delete plan[k]);
    await page.context().close();
    return { plan, manifest, report, pageInfo };
  }

  function chartSummary(c) {
    // 逐图核验用：HTML 声明经契约解析后的数据、颜色、标签、图例、单位、轴起点
    const d = c.data || {};
    return {
      kind: c.kind,
      horizontal: c.horizontal,
      stacked: c.stacked,
      categories: d.categories,
      series: (d.series || []).map((x) => ({ name: x.name, values: x.values, points: x.points })),
      headers: d.headers,
      rows: d.rows ? d.rows.length : undefined,
      cells: d.rows ? d.rows.map((r) => r.map(String)) : undefined,
      column_align: c.column_align,
      legend: c.legend,
      data_labels: c.data_labels,
      palette: c.palette,
      color_map: c.color_map,
      unit: c.unit,
      axis_min: c.value_axis?.min,
      highlight: c.highlight_category,
    };
  }

  /* DOM → plan 的素材来源映射：唯一一处。原生图与元素级栅格走同一份事实（来源、权利、生成、证据），栅格化不改写、不洗白。
   sha256 只由真实字节计算；作者在 data-asset 里声明的 sha256 与字节不符时记 mismatch（由 checks.py 以 E-ASSET 阻断）。 */
  function nativeAsset(it, id, buf) {
    const m = (it._prov?.metas || [])[0] || {},
      g = m.generation,
      hash = sha(buf);
    const a = {
      source: m.source || `web deck asset ${path.basename(String(it._src).slice(0, 80))}`,
      rights: it._prov?.rights || 'pending',
      reference: m.reference || String(it._src).slice(0, 60),
      sha256: hash,
    };
    if (m.notes) a.notes = String(m.notes);
    if (g)
      a.generation = {
        status: 'generated',
        ...g,
        file: id,
        sha256: g.sha256 && String(g.sha256).toLowerCase() !== hash ? String(g.sha256) : hash,
      };
    a.generated = !!g;
    if (m.used_as_evidence === true || it.info_duty === 'evidence') a.used_as_evidence = true;
    return a;
  }
  function rasterAsset(it) {
    const ms = it._prov?.metas || [],
      gen = ms.some((m) => m.generation),
      ev = ms.some((m) => m.used_as_evidence === true) || it.info_duty === 'evidence';
    const a = {
      source: ms.length
        ? `rasterized from web deck: ${[...new Set(ms.map((m) => m.source).filter(Boolean))].join(' | ') || 'element-level'}`
        : 'rasterized from web deck (element-level)',
      rights: it._prov?.rights || 'pending',
      reference: ms.find((m) => m.reference)?.reference || it._raster,
    };
    if (gen) a.derived_from_generated = true;
    if (ev) a.used_as_evidence = true;
    return a;
  }

  return { buildPlan, chartSummary };
}
