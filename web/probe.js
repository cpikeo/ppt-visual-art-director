/* 浏览器端探针（在 Chromium 内执行，不是服务端运行时）：由 Python 经 Playwright 注入并调用。
   extractSlide = DOM → plan 元素；auditSlide / motionRow / motionCss / pixelContrast / framePacing = 审计测量。
   这里只测量并返回事实，不做任何 PASS/BLOCK 判定——判定只在 Python（web_audit.py / web_export.py）。 */
(() => {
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
        if (R && R.color_issues) R.color_issues.forEach((msg) => flag(el.id, 'E-CHART-COLOR', msg));
        if (!R)
          flag(
            el.id,
            'W-CHART-CONTRACT',
            'chart.js/contract.js not loaded: plan carries raw chart (PPTX falls back to chart_model.py defaults)',
          );
        else if (chart.kind !== 'table')
          chart = {
            ...chart,
            legend: R.legend,
            data_labels: R.data_labels,
            palette: R.palette,
            color_map: R.color_map,
            ...(R.item_ids.every(Boolean) && R.item_ids.length ? { item_ids: R.item_ids } : {}),
            color_source: R.color_source,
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
        /* Fit / Fill / Stretch 与 geometry.media_box / crop_geometry 同一解释：cover → fill（裁切）｜contain → fit（完整显示）｜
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
const auditSlide = ([idx, MINPX, CT]) => {
        const S = document.querySelectorAll('.dk-stage > .slide')[idx],
          SR = S.getBoundingClientRect(),
          out = {
            overflow: [],
            small: [],
            broken: [],
            chartErr: [],
            contrast: [],
            contrastUnknown: [],
            unkRects: [],
            fonts: [],
            motion: { n: 0, steps: 0, ends: 0, bad: [] },
            textLen: 0,
          };
        const rgba = (c) => {
          const m = /rgba?\(([^)]+)\)/.exec(c);
          if (!m) return null;
          const p = m[1]
            .split(/[ ,\/]+/)
            .filter(Boolean)
            .map(Number);
          return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
        };
        const lum = (c) => window.DeckColor.lum(c.r, c.g, c.b);   // 系数来自 limits.json（chart.js 生成块）
        const avail = (name) => {
          const t = 'mmmmwwwiii测试あ한',
            c = document.createElement('canvas').getContext('2d');
          const w = (f) => {
            c.font = `40px ${f}`;
            return c.measureText(t).width;
          };
          return w(`"${name}", monospace`) !== w('monospace') || w(`"${name}", serif`) !== w('serif');
        };
        /* 文字真实越出框的高度（布局 px）。scrollHeight 会把行内盒的 content area 也算进来：
           line-height 小于字体内容区（CJK 字体约 1.45em，展示行距 1.05–1.15）时，行内盒越出行盒，会把没有溢出的文本框误判为溢出。
           这里改量“行盒”（高 = line-height，以各行内盒的中线为中心）相对框的越界量。 */
        const lineOverflow = (el, cs) => {
          const box = el.getBoundingClientRect(),
            k = el.offsetHeight ? box.height / el.offsetHeight : 1,
            rg = document.createRange();
          rg.selectNodeContents(el);
          const lh = (parseFloat(cs.lineHeight) || 0) * k;
          let top = Infinity,
            bottom = -Infinity;
          for (const q of rg.getClientRects()) {
            if (!q.width) continue;
            const half = (lh || q.height) / 2,
              mid = (q.top + q.bottom) / 2;
            top = Math.min(top, mid - half);
            bottom = Math.max(bottom, mid + half);
          }
          if (bottom < top) return 0;
          const bt = (parseFloat(cs.borderTopWidth) || 0) * k,
            bb = (parseFloat(cs.borderBottomWidth) || 0) * k;
          return Math.max(bottom - (box.bottom - bb), box.top + bt - top) / k;
        };
        const seen = new Set();
        S.querySelectorAll('*').forEach((el) => {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || el.closest('aside.notes,[aria-hidden=true]') || el.dataset.x === 'skip') return;
          const r = el.getBoundingClientRect(),
            id =
              el.tagName.toLowerCase() +
              (el.id
                ? '#' + el.id
                : el.className && typeof el.className === 'string'
                  ? '.' + el.className.split(' ')[0]
                  : '');
          const own = [...el.childNodes].some((k) => k.nodeType === 3 && k.textContent.trim());
          if (own) {
            out.textLen += el.textContent.length;
            const fs = parseFloat(cs.fontSize);
            /* 字号下限按语义角色（limits.json type.min_pt）：footer（页码、页脚等非信息 chrome）用 footer 下限，其余正文类用 text 下限。
               标题/数字的更高下限（24pt）是 compile 的 W-PT 提示，不在这里 BLOCK。 */
            const minPx = el.dataset.xType === 'footer' ? MINPX.footer : MINPX.text;
            if (fs < minPx && !el.closest('[data-x=skip]')) out.small.push(`${id} ${fs}px`);
            /* 26.1：溢出判定不再依赖 overflow 取值。绝对定位文本框默认 overflow:visible，文字溢出框外（或被舞台裁掉）
               过去恰好逃过检查；scrollWidth/Height 对 visible 同样给出内容真实范围。行内元素无盒，跳过。 */
            if (!(el instanceof SVGElement) && cs.display !== 'inline' && el.clientWidth > 0) {
              if (el.scrollWidth > el.clientWidth + 2) out.overflow.push(`${id} scrollW ${el.scrollWidth}>${el.clientWidth}`);
              if (el.scrollHeight > el.clientHeight + 2 && lineOverflow(el, cs) > 2) out.overflow.push(`${id} scrollH ${el.scrollHeight}>${el.clientHeight}`);
            }
            const f = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
            if (!seen.has(f)) {
              seen.add(f);
              if (!/^(serif|sans-serif|monospace|system-ui|ui-.*)$/.test(f) && !avail(f)) out.fonts.push(f);
            }
            // contrast vs nearest opaque ancestor background
            let bg = null,
              unknown = false;
            for (let e = el; e && !bg; e = e.parentElement) {
              const c2 = getComputedStyle(e);
              if (c2.backgroundImage !== 'none') {
                unknown = true;
                break;
              }
              const c = rgba(c2.backgroundColor);
              if (c && c.a > 0.95) bg = c;
            }
            // 文字正下方最上层的“实色兄弟层”（如纵深板）才是真实底色；它必须完整包住文字框，否则按未知处理
            if (bg && !unknown && r.width && r.height) {
              const px0 = r.left + r.width / 2,
                py0 = r.top + r.height / 2;
              if (px0 >= 0 && py0 >= 0 && px0 <= innerWidth && py0 <= innerHeight) {
                for (const u of document.elementsFromPoint(px0, py0)) {
                  if (u === el || el.contains(u) || u.contains(el) || !S.contains(u) || u === S) continue;
                  const ub = rgba(getComputedStyle(u).backgroundColor);
                  if (getComputedStyle(u).backgroundImage !== 'none' || /^(IMG|CANVAS|VIDEO|svg)$/i.test(u.tagName))
                    break;
                  if (ub && ub.a > 0.95) {
                    const ur = u.getBoundingClientRect();
                    if (
                      ur.left <= r.left + 1 &&
                      ur.right >= r.right - 1 &&
                      ur.top <= r.top + 1 &&
                      ur.bottom >= r.bottom - 1
                    )
                      bg = ub;
                    else unknown = true;
                    break;
                  }
                }
              }
            }
            // 文字下方（同页、非祖先）若压着图片/画布/SVG/视频/渐变层，静态无法算出对比度：记 UNVERIFIED，不当作通过
            if (!unknown && r.width && r.height) {
              const px = r.left + r.width / 2,
                py = r.top + r.height / 2;
              if (px < 0 || py < 0 || px > innerWidth || py > innerHeight) unknown = true;
              else if (
                document
                  .elementsFromPoint(px, py)
                  .some(
                    (u) =>
                      u !== el &&
                      !el.contains(u) &&
                      !u.contains(el) &&
                      S.contains(u) &&
                      (/^(IMG|CANVAS|VIDEO|svg)$/i.test(u.tagName) || getComputedStyle(u).backgroundImage !== 'none'),
                  )
              )
                unknown = true;
            }
            if (!bg && !unknown) unknown = true;
            if (unknown) {
              out.contrastUnknown.push(id);
              out.unkRects.push({
                id,
                x: r.left,
                y: r.top,
                w: r.width,
                h: r.height,
                fg: rgba(cs.color),
                fs,
                bold: +cs.fontWeight >= 700,
              });
            }
            const fg = rgba(cs.color);
            if (bg && fg && !unknown) {
              const a = lum(fg) + 0.05,
                b = lum(bg) + 0.05,
                ratio = Math.max(a, b) / Math.min(a, b),
                large = fs >= CT.largePx || (fs >= CT.largeBoldPx && +cs.fontWeight >= 700);
              if (ratio < (large ? CT.large : CT.normal))
                out.contrast.push(`${id} ${ratio.toFixed(2)}:1 (${fs}px)`);
            }
          }
          const svgEl = el instanceof SVGElement,
            out2 = r.left < SR.left - 2 || r.top < SR.top - 2 || Math.max(r.right, svgEl ? 0 : r.left + el.scrollWidth * (SR.width / S.offsetWidth)) > SR.right + 2 || Math.max(r.bottom, svgEl ? 0 : r.top + (own && el.scrollHeight > el.clientHeight && lineOverflow(el, cs) <= 2 ? el.clientHeight : el.scrollHeight) * (SR.height / S.offsetHeight)) > SR.bottom + 2;
          if (out2 && own && !el.hasAttribute('data-bleed') && !el.closest('[data-bleed]'))
            out.overflow.push(`${id} text outside stage`);
          if (el.tagName === 'IMG' && (!el.complete || el.naturalWidth === 0)) out.broken.push(el.src.slice(-60));
          if (el.dataset.chartError) out.chartErr.push(`${id} ${el.dataset.chartError}`); // chart.js 无法画出的图：HTML 不能静默空白而 PPTX 却有原生图
          if (el.tagName === 'IMG' && el.naturalWidth && el.naturalWidth < r.width * 1.0)
            out.small.push(`img ${el.naturalWidth}px < ${Math.round(r.width)} rendered`);
          if (el.dataset.m) {
            out.motion.n++;
            if (
              ![
                'fade',
                'rise',
                'sink',
                'slide',
                'scale',
                'wipe',
                'mask',
                'grow',
                'growx',
                'draw',
                'count',
                'drift',
              ].includes(el.dataset.m)
            )
              out.motion.bad.push(el.dataset.m);
            const end = +(el.dataset.at ?? 0.6) + +(el.dataset.dur ?? 0.72);
            if (el.dataset.m !== 'drift') out.motion.ends = Math.max(out.motion.ends, end);
          }
          if (el.dataset.step) out.motion.steps = Math.max(out.motion.steps, +el.dataset.step);
        });
        out.hasTitle = !!S.querySelector('h1,h2');
        out.transition = S.dataset.transition || null;
        out.role = S.dataset.role || null;
        out.hasNotes = !!(S.querySelector('aside.notes') || S.dataset.notes);
        return out;
      };
const pixelContrast = async ([b64, rects, CT]) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + b64;
          await img.decode();
          const cv = document.createElement('canvas');
          cv.width = img.width;
          cv.height = img.height;
          const cx = cv.getContext('2d', { willReadFrequently: true });
          cx.drawImage(img, 0, 0);
          const k = img.width / innerWidth,
            L = (r, g, b) => window.DeckColor.lum(r, g, b);
          return rects.map((q) => {
            const x0 = Math.max(0, Math.floor(q.x * k)),
              y0 = Math.max(0, Math.floor(q.y * k)),
              x1 = Math.min(img.width, Math.ceil((q.x + q.w) * k)),
              y1 = Math.min(img.height, Math.ceil((q.y + q.h) * k));
            if (!q.fg || q.fg.a < 0.5 || x1 - x0 < 2 || y1 - y0 < 2 || q.x < 0 || q.y < 0)
              return { id: q.id, unmeasurable: true };
            const d = cx.getImageData(x0, y0, x1 - x0, y1 - y0).data,
              lf = L(q.fg.r, q.fg.g, q.fg.b),
              ratios = [];
            for (let i = 0; i < d.length; i += 4) {
              if (d[i + 3] < 250) continue;
              const lb = L(d[i], d[i + 1], d[i + 2]),
                a = Math.max(lf, lb) + 0.05,
                b = Math.min(lf, lb) + 0.05;
              ratios.push(a / b);
            }
            if (ratios.length < 16) return { id: q.id, unmeasurable: true };
            ratios.sort((m, n) => m - n);
            const p5 = ratios[Math.floor(ratios.length * 0.05)],
              med = ratios[Math.floor(ratios.length * 0.5)];
            return {
              id: q.id,
              p5: +p5.toFixed(2),
              med: +med.toFixed(2),
              need: q.fs >= CT.largePx || (q.fs >= CT.largeBoldPx && q.bold) ? CT.large : CT.normal,
              px: ratios.length,
            };
          });
        };
const motionRow = ([k, WL]) => {
            const S = document.querySelectorAll('.dk-stage > .slide')[k],
              skip = ['offset', 'easing', 'composite', 'computedOffset'];
            const an = S.getAnimations({ subtree: true }).filter(
              (a) =>
                a.effect &&
                a.effect.target &&
                a.effect.getComputedTiming().iterations !== Infinity &&
                a.effect.target.dataset.m !== 'drift',
            );
            const ev = [],
              bad = [],
              ends = [];
            for (const a of an) {
              const t = a.effect.getTiming(),
                st = +t.delay || 0,
                en = st + (+t.duration || 0),
                tg = a.effect.target;
              const props = [
                ...new Set(
                  a.effect
                    .getKeyframes()
                    .flatMap((f) => Object.keys(f))
                    .filter((q) => !skip.includes(q)),
                ),
              ];
              ends.push(en);
              ev.push([st, 1], [en, -1]);
              for (const q of props)
                if (!WL.includes(q))
                  bad.push(
                    `${tg.tagName.toLowerCase()}${tg.id ? '#' + tg.id : tg.className && typeof tg.className === 'string' ? '.' + tg.className.split(' ')[0] : ''}:${q}`,
                  );
            }
            ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
            let cur = 0,
              peak = 0;
            for (const [, d] of ev) {
              cur += d;
              peak = Math.max(peak, cur);
            }
            const steps = new Set([...S.querySelectorAll('[data-step]')].map((e) => e.dataset.step)).size;
            const objs = {};
            S.querySelectorAll('[data-m]').forEach((e) => {
              const c = typeof e.className === 'string' ? e.className.split(' ')[0] : '';
              if (c) objs[`${e.tagName.toLowerCase()}.${c}`] = e.dataset.m;
            });
            return {
              n: an.length,
              peak,
              endMs: ends.length ? Math.max(...ends) : 0,
              bad: [...new Set(bad)],
              steps,
              objs,
              role: S.dataset.role || null,
              why: S.dataset.transitionWhy || null,
            transition: S.dataset.transition || document.documentElement.dataset.transition || null,
            };
          };
const motionCss = (WL) => {
      const ok = new Set(WL.map((w) => w.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()))),
        bad = new Set();
      for (const sh of document.styleSheets) {
        let rules;
        try {
          rules = sh.cssRules;
        } catch (_) {
          continue;
        }
        if (/deck\.css/.test(sh.href || '')) continue;
        const walk = (rs) => {
          for (const r of rs) {
            if (r.type === CSSRule.KEYFRAMES_RULE)
              for (const kf of r.cssRules)
                for (let i = 0; i < kf.style.length; i++) {
                  const q = kf.style[i];
                  if (!ok.has(q) && !/^(animation-|--)/.test(q)) bad.add(`@keyframes ${r.name}:${q}`);
                }
            else if (r.cssRules) walk(r.cssRules);
          }
        };
        walk(rules);
      }
      document.querySelectorAll('.dk-stage .slide, .dk-stage .slide *').forEach((e) => {
        const c = getComputedStyle(e);
        const d = c.transitionDuration.split(',').some((x) => parseFloat(x) > 0);
        if (d)
          c.transitionProperty
            .split(',')
            .map((x) => x.trim())
            .forEach((q) => {
              if (q !== 'all' && !ok.has(q))
                bad.add(
                  `transition ${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''}:${q}`,
                );
              else if (q === 'all') bad.add(`transition: all on ${e.tagName.toLowerCase()}`);
            });
      });
      return [...bad];
};
const framePacing = async () => {
      window.Deck.go(0, { instant: true, force: true });
      await new Promise((r) => setTimeout(r, 200));
      const ts = [];
      let on = true;
      const loop = (t) => {
        ts.push(t);
        if (on) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      window.Deck.go(1);
      await new Promise((r) => setTimeout(r, 1800));
      on = false;
      const d = ts.slice(1).map((t, i) => t - ts[i]);
      return {
        frames: ts.length,
        avg: d.reduce((a, b) => a + b, 0) / d.length,
        p95: d.sort((a, b) => a - b)[Math.floor(d.length * 0.95)],
      }
};

const pageGeometry = () => { const s = document.querySelector('.slide'); return s ? { w: s.offsetWidth, h: s.offsetHeight, page: window.Deck?.page || null } : null; };
const responsive = () => {
  const st = document.querySelector('.dk-stage').getBoundingClientRect(), bar = document.querySelector('.dk-bar').getBoundingClientRect(),
    bs = [...document.querySelectorAll('.dk-bar button')].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect());
  return { sw: document.scrollingElement.scrollWidth, iw: innerWidth, stage: [Math.round(st.width), Math.round(st.height), Math.round(st.left), Math.round(st.top)],
    barTop: bar.top, stageBottom: st.bottom, minBtn: Math.min(...bs.map((b) => Math.min(b.width, b.height))), scale: +getComputedStyle(document.documentElement).getPropertyValue('--dk-s') };
};
const slideFonts = () => [...new Set([...document.querySelectorAll('.slide *')].map((e) => getComputedStyle(e).fontFamily.split(',')[0].replace(/["']/g, '').trim()))];
window.__vad = { extractSlide, auditSlide, pixelContrast, motionRow, motionCss, framePacing, pageGeometry, responsive, slideFonts };
})();
