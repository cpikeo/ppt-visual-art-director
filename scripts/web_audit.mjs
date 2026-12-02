/* Web 审计：静态 + 键盘通关 + 375/768/1440 + 动态实测（WAAPI）。由 web_export.mjs 注入共享上下文与（可复用的）浏览器。 */
import fs from 'node:fs';
import path from 'node:path';

export async function runAudit(C, browser) {
  const {
    FORCE,
    J,
    LIM,
    MIN_PX,
    CONTRAST,
    PAGE,
    deckArg,
    deckPath,
    die,
    open,
    opt,
    emit,
    placeAtomic,
    setExit,
    tmpBeside,
    writeAtomic,
  } = C;
  const shotsDir = path.resolve(opt('--shots', 'audit-shots'));
  if (fs.existsSync(shotsDir) && !fs.statSync(shotsDir).isDirectory()) die([`--shots 不是目录: ${shotsDir}`]);
  if (shotsDir === path.dirname(deckPath)) die([`--shots 不能是 deck 所在目录: ${shotsDir}`]);
  fs.mkdirSync(shotsDir, { recursive: true });
  const shotNames = (n) =>
    Array.from({ length: n }, (_, k) => `slide-${String(k + 1).padStart(2, '0')}.png`).concat('audit.json');
  const exist = shotNames(500)
    .concat([375, 768, 1440].map((w) => `resp-${w}.png`))
    .filter((f) => fs.existsSync(path.join(shotsDir, f)));
  if (exist.length && !FORCE)
    die([`${shotsDir} 已有审计产物（${exist.slice(0, 3).join(', ')}…），未覆盖；换目录或加 --force`]);
  const shot = async (pg, name) => {
    const dest = path.join(shotsDir, name),
      t = tmpBeside(dest, '.png');
    await pg.screenshot({ path: t });
    placeAtomic(t, dest);
  };
  const R = { deck: deckArg, checks: [], slides: [] };
  // 三态 PASS|BLOCK|UNVERIFIED；WARN 不是状态，记为 PASS + note
  const add = (area, name, status, detail) =>
    R.checks.push({ area, name, status: status === 'WARN' ? 'PASS' : status, detail, ...(status === 'WARN' ? { note: true } : {}) });
  // 1 static audit at final state
  const { page, logs } = await open(browser, { q: 'export' });
  const count = await page.evaluate(() => window.Deck.count);
  for (let i = 0; i < count; i++) {
    await page.evaluate((k) => window.Deck.show(k), i);
    const s = await page.evaluate(
      ([idx, MINPX, CT]) => {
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
        const lum = (c) => {
          const f = (v) => {
            v /= 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
        };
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
      },
      [i, MIN_PX, CONTRAST],
    );
    await shot(page, `slide-${String(i + 1).padStart(2, '0')}.png`);
    // B3：静态无法判定的文字底（图片/渐变/多层），用“隐藏文字后的真实像素”实测：文字框内逐像素对比度，取最不利 5%（p5）与中位数
    s.contrastPx = [];
    s.contrastResidual = [];
    if (s.unkRects.length) {
      const st = await page.addStyleTag({
        content:
          '.dk-stage .slide *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important}',
      });
      const buf = await page.screenshot();
      await st.evaluate((n) => n.remove());
      const res = await page.evaluate(
        async ([b64, rects, CT]) => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + b64;
          await img.decode();
          const cv = document.createElement('canvas');
          cv.width = img.width;
          cv.height = img.height;
          const cx = cv.getContext('2d', { willReadFrequently: true });
          cx.drawImage(img, 0, 0);
          const k = img.width / innerWidth,
            lin = (v) => {
              v /= 255;
              return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            };
          const L = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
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
        },
        [buf.toString('base64'), s.unkRects, CONTRAST],
      );
      for (const r of res) {
        if (r.unmeasurable) s.contrastResidual.push(r.id);
        else s.contrastPx.push(r);
      }
    }
    R.slides.push({ page: i + 1, ...s });
  }
  const all = (k) => R.slides.flatMap((s) => s[k].map((x) => `p${s.page} ${x}`));
  add('Web', 'deck loads, slides found', count > 0 ? 'PASS' : 'BLOCK', `${count} slides`);
  add(
    'Web',
    'no console errors / failed requests',
    logs.length ? 'BLOCK' : 'PASS',
    logs.slice(0, 5).join(' | ') || 'clean',
  );
  /* chart.js 内嵌的 DK_CONTRACT 是 limits.json 的派生副本（浏览器端读不到该文件）。两者漂移会让 HTML 图表与原生 PPTX 图表各说各话：这里逐键比对，漂移 BLOCK。 */
  {
    const want = {
      dark_luminance: LIM.contrast.dark_background_luminance,
      contract: LIM.chart.contract,
      deemphasis: LIM.chart.deemphasis,
      palette: LIM.defaults.palette,
      style: LIM.chart.style,
      font_pt: LIM.chart.font_pt,
    };
    const got = await page.evaluate(() => window.DK_CONTRACT || null);
    const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
    const drift = got ? Object.keys(want).filter((k) => canon(got[k]) !== canon(want[k])) : ['(window.DK_CONTRACT 缺失)'];
    add('图表', 'chart.js DK_CONTRACT = limits.json（HTML 图表与原生图表同一契约）', drift.length ? 'BLOCK' : 'PASS', drift.length ? `漂移：${drift.join(', ')}` : 'identical');
  }
  /* 页面几何：deck.js 在浏览器里按 deck-meta.page 排版舞台。这里实测 .slide 的布局尺寸 = 解析出的 PAGE，
     运行时与导出链读到的不是同一个页面就 BLOCK（deck.js 内的默认值是 limits.json 的浏览器端镜像）。 */
  {
    const got = await page.evaluate(() => {
      const s = document.querySelector('.slide');
      return s ? { w: s.offsetWidth, h: s.offsetHeight, page: window.Deck?.page || null } : null;
    });
    const okGeom = got && got.w === PAGE.width_px && got.h === PAGE.height_px && got.page?.width_px === PAGE.width_px && got.page?.height_px === PAGE.height_px;
    add('Web', `页面几何 ${PAGE.width_px}×${PAGE.height_px}：运行时舞台 = deck-meta.page`, okGeom ? 'PASS' : 'BLOCK', got ? `slide ${got.w}×${got.h}; Deck.page ${JSON.stringify(got.page)}` : 'no .slide');
  }
  add(
    '设计',
    'text overflow / outside stage',
    all('overflow').length ? 'BLOCK' : 'PASS',
    all('overflow').slice(0, 6).join('; ') || 'none',
  );
  add(
    '设计',
    `min text size ≥ ${MIN_PX.text}px (limits.json min_pt.text ${LIM.type.min_pt.text}pt; footer ${LIM.type.min_pt.footer}pt) / image resolution`,
    all('small').length ? 'WARN' : 'PASS',
    all('small').slice(0, 6).join('; ') || 'none',
  );
  add(
    '设计',
    'charts drawn (HTML ↔ PPTX parity)',
    all('chartErr').length ? 'BLOCK' : 'PASS',
    all('chartErr').join('; ') || 'none',
  );
  add('设计', 'broken images', all('broken').length ? 'BLOCK' : 'PASS', all('broken').join('; ') || 'none');
  {
    const px = R.slides.flatMap((s) => s.contrastPx.map((r) => ({ ...r, id: `p${s.page} ${r.id}` })));
    const blk = px.filter((r) => r.med < r.need),
      wrn = px.filter((r) => r.med >= r.need && r.p5 < r.need);
    const resid = R.slides.flatMap((s) => s.contrastResidual.map((x) => `p${s.page} ${x}`));
    const fmt = (r) => `${r.id} p5 ${r.p5}:1 / median ${r.med}:1 (need ${r.need})`;
    add(
      '设计',
      'text contrast: flat bg computed statically; image/gradient bg measured on rendered pixels (worst 5%)',
      all('contrast').length || blk.length ? 'BLOCK' : wrn.length ? 'WARN' : resid.length ? 'UNVERIFIED' : 'PASS',
      [...all('contrast'), ...blk.map(fmt), ...wrn.map(fmt)].slice(0, 6).join('; ') ||
        (resid.length
          ? `${resid.length} text runs not measurable (transparent/clipped/off-stage) — needs human review: ${resid.slice(0, 4).join('; ')}`
          : `${px.length} runs measured on pixels, all ≥ AA at worst-5%`),
    );
  }
  const fonts = [...new Set(R.slides.flatMap((s) => s.fonts))];
  add(
    'PDF/PPTX',
    'declared fonts installed on this machine',
    fonts.length ? 'WARN' : 'PASS',
    fonts.length
      ? `missing: ${fonts.join(', ')} → substituted in PDF; PPTX depends on the target machine`
      : 'all resolved',
  );
  add(
    '设计',
    'every slide has a title (h1/h2) for outline + a11y',
    R.slides.every((s) => s.hasTitle) ? 'PASS' : 'BLOCK',
    R.slides
      .filter((s) => !s.hasTitle)
      .map((s) => 'p' + s.page)
      .join(',') || 'ok',
  );
  const badm = R.slides.flatMap((s) => s.motion.bad.map((x) => `p${s.page} ${x}`));
  add('动态', 'motion tokens valid', badm.length ? 'BLOCK' : 'PASS', badm.join('; ') || 'ok');
  const slow = R.slides.filter((s) => s.motion.ends > 3.2).map((s) => `p${s.page} ${s.motion.ends.toFixed(1)}s`);
  add(
    '动态',
    'entrance choreography ≤ 3.2 s per slide (audience must not wait)',
    slow.length ? 'WARN' : 'PASS',
    slow.join('; ') || `max ${Math.max(...R.slides.map((s) => s.motion.ends)).toFixed(2)}s`,
  );
  add(
    '动态',
    'every slide declares role + notes (narrative intent / presenter)',
    R.slides.every((s) => s.role && s.hasNotes) ? 'PASS' : 'WARN',
    R.slides
      .filter((s) => !s.role || !s.hasNotes)
      .map((s) => 'p' + s.page)
      .join(',') || 'ok',
  );
  await page.context().close();
  // 1b 动态审计（B4）：用 WAAPI 读真实时序，不再用 data-at 缺省值估算（运行时自动编排是 0.25 + i×0.09 s，含 data-stagger）
  {
    const MO = LIM.motion,
      { page: pm } = await open(browser, { q: '', dpr: 1 });
    const rows = [];
    for (let i = 0; i < count; i++) {
      await pm.evaluate((k) => window.Deck.go(k, { instant: true, force: true }), i);
      await pm.waitForTimeout(60);
      rows.push(
        await pm.evaluate(
          ([k, WL]) => {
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
          },
          [i, MO.property_whitelist],
        ),
      );
    }
    // 作者 CSS：@keyframes 与 transition 里的非白名单属性（运行时会取消 slide 内的 CSS 动画，但声明本身就是违规意图，须在源头清掉）
    const cssBad = await pm.evaluate((WL) => {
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
    }, MO.property_whitelist);
    await pm.context().close();
    const conc = rows.map((r, i) => [i + 1, r.peak]).filter(([, v]) => v > MO.max_concurrent);
    const stp = rows.map((r, i) => [i + 1, r.steps]).filter(([, v]) => v > MO.max_steps);
    const bp = [...rows.flatMap((r, i) => r.bad.map((x) => `p${i + 1} ${x}`)), ...cssBad];
    const slowM = rows.map((r, i) => [i + 1, r.endMs / 1000]).filter(([, v]) => v > MO.max_entrance_s);
    const seen = {},
      conflicts = [];
    rows.forEach((r, i) => {
      for (const [k, m] of Object.entries(r.objs)) {
        if (seen[k] && seen[k].m !== m) conflicts.push(`${k}: p${seen[k].p} ${seen[k].m} ≠ p${i + 1} ${m}`);
        else if (!seen[k]) seen[k] = { m, p: i + 1 };
      }
    });
    const wrongT = rows
        .map((r, i) => [i + 1, r])
        .filter(([, r]) => r.transition && r.transition !== 'push' && !r.why)
        .map(([p, r]) => `p${p} transition=${r.transition} without data-transition-why`);
    add(
      '动态',
      `concurrent animations per slide ≤ ${MO.max_concurrent} (WAAPI getAnimations, measured)`,
      conc.length ? 'BLOCK' : 'PASS',
      conc.map(([p, v]) => `p${p} ${v}`).join('; ') || `max ${Math.max(0, ...rows.map((r) => r.peak))}`,
    );
    add(
      '动态',
      `build steps per slide ≤ ${MO.max_steps}`,
      stp.length ? 'BLOCK' : 'PASS',
      stp.map(([p, v]) => `p${p} ${v} steps`).join('; ') || `max ${Math.max(0, ...rows.map((r) => r.steps))}`,
    );
    add(
      '动态',
      `animated properties ⊆ {${MO.property_whitelist.join(', ')}} (property whitelist, no layout)`,
      bp.length ? 'BLOCK' : 'PASS',
      bp.slice(0, 6).join('; ') || 'ok',
    );
    add(
      '动态',
      `entrance end time ≤ ${MO.max_entrance_s} s (measured endTime incl. runtime stagger)`,
      slowM.length ? 'WARN' : 'PASS',
      slowM.map(([p, v]) => `p${p} ${v.toFixed(2)}s`).join('; ') ||
        `max ${Math.max(0, ...rows.map((r) => r.endMs / 1000)).toFixed(2)}s`,
    );
    add(
      '动态',
      'same object → same motion across slides',
      conflicts.length ? 'WARN' : 'PASS',
      conflicts.slice(0, 4).join('; ') || 'consistent',
    );
    add(
      '动态',
      'non-default transition declares data-transition-why (motion.md)',
      wrongT.length ? 'WARN' : 'PASS',
      wrongT.slice(0, 4).join('; ') || 'ok / undeclared',
    );
    R.motion = {
      limits: MO,
      slides: rows.map((r, i) => ({
        page: i + 1,
        animations: r.n,
        peak_concurrent: r.peak,
        end_ms: Math.round(r.endMs),
        steps: r.steps,
        bad_properties: r.bad,
        role: r.role,
        transition: r.transition,
      })),
    };
    writeAtomic(path.join(shotsDir, 'motion-report.json'), J(R.motion));
  }
  // 2 real playthrough (motion ON): keyboard through every slide and build step, then back, overview, presenter, hash recovery
  {
    const { page: p2, logs: l2 } = await open(browser, { q: '', dpr: 1 });
    const t0 = Date.now();
    const seq = [];
    await p2.evaluate(() => window.Deck.go(0, { instant: true, force: true }));
    const total = await p2.evaluate(() => window.Deck.count);
    for (let k = 0; k < total * 4 + 4; k++) {
      const st = await p2.evaluate(() => [window.Deck.index]);
      seq.push(st[0]);
      await p2.keyboard.press('ArrowRight');
      await p2.waitForTimeout(90);
      if (st[0] === total - 1 && (await p2.evaluate(() => window.Deck.index)) === total - 1 && k > total) break;
    }
    await p2.waitForTimeout(900);
    const reachedEnd = await p2.evaluate(() => window.Deck.index === window.Deck.count - 1);
    await p2.keyboard.press('Home');
    await p2.waitForTimeout(100);
    const home = await p2.evaluate(() => window.Deck.index);
    await p2.keyboard.press('End');
    await p2.waitForTimeout(100);
    const end = await p2.evaluate(() => window.Deck.index);
    await p2.keyboard.press('ArrowLeft');
    await p2.waitForTimeout(900);
    const back = await p2.evaluate(() => window.Deck.index);
    await p2.keyboard.press('o');
    const ov = await p2.evaluate(() => document.querySelectorAll('.dk-thumb').length);
    await p2.keyboard.press('Escape');
    await p2.keyboard.press('p');
    const pn = await p2.evaluate(() => document.querySelector('.dk-panel').classList.contains('is-open'));
    await p2.keyboard.press('p');
    const jt = Math.min(3, total);
    await p2.keyboard.type(String(jt));
    await p2.keyboard.press('Enter');
    await p2.waitForTimeout(900);
    const jump = await p2.evaluate(() => window.Deck.index);
    await p2.reload({ waitUntil: 'load' });
    await p2.waitForSelector('html[data-dk-ready="1"]', { state: 'attached' });
    const rec = await p2.evaluate(() => window.Deck.index);
    const errs = await p2.evaluate(() => window.Deck.errors);
    add(
      'Web',
      'keyboard playthrough start→end with motion on',
      reachedEnd ? 'PASS' : 'BLOCK',
      `${seq.length} presses, ${Date.now() - t0} ms`,
    );
    add(
      'Web',
      'Home/End/←/jump(n⏎)',
      home === 0 && end === total - 1 && back === total - 2 && jump === jt - 1 ? 'PASS' : 'BLOCK',
      `home=${home} end=${end} back=${back} jump=${jump}`,
    );
    add(
      'Web',
      'overview (O) + presenter panel (P)',
      ov === total && pn ? 'PASS' : 'BLOCK',
      `thumbs=${ov}/${total}, panel=${pn}`,
    );
    add('Web', 'refresh recovery (hash/localStorage)', rec === jt - 1 ? 'PASS' : 'BLOCK', `restored index ${rec}`);
    add(
      '动态',
      'runtime motion errors / console during playthrough',
      errs || l2.length ? 'BLOCK' : 'PASS',
      l2.slice(0, 4).join(' | ') || `Deck.errors=${errs}`,
    );
    // frame pacing probe during a push transition
    const fp = await p2.evaluate(async () => {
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
      };
    });
    add(
      '性能',
      'frame pacing during transition (headless software GL; indicative only)',
      fp.p95 < 50 ? 'PASS' : 'WARN',
      `avg ${fp.avg.toFixed(1)} ms, p95 ${fp.p95.toFixed(1)} ms over ${fp.frames} frames`,
    );
    R.frame = fp;
    await p2.context().close();
  }
  // 3 responsive
  R.responsive = [];
  for (const [w, h, name] of [
    [375, 812, 'mobile'],
    [768, 1024, 'tablet'],
    [1440, 900, 'desktop'],
  ]) {
    const { page: p3, ctx, logs: l3 } = await open(browser, { w, h, dpr: 1, q: 'still', mobile: w < 800 });
    await p3.evaluate(() => window.Deck.go(1, { instant: true, force: true }));
    await p3.waitForTimeout(200);
    const m = await p3.evaluate(() => {
      const st = document.querySelector('.dk-stage').getBoundingClientRect(),
        bar = document.querySelector('.dk-bar').getBoundingClientRect(),
        bs = [...document.querySelectorAll('.dk-bar button')]
          .filter((b) => b.offsetParent)
          .map((b) => b.getBoundingClientRect());
      return {
        sw: document.scrollingElement.scrollWidth,
        iw: innerWidth,
        stage: [Math.round(st.width), Math.round(st.height), Math.round(st.left), Math.round(st.top)],
        barTop: bar.top,
        stageBottom: st.bottom,
        minBtn: Math.min(...bs.map((b) => Math.min(b.width, b.height))),
        scale: +getComputedStyle(document.documentElement).getPropertyValue('--dk-s'),
      };
    });
    await shot(p3, `resp-${w}.png`);
    const fits = m.sw <= m.iw && m.stage[2] >= -1 && m.stage[2] + m.stage[0] <= w + 1 && m.stageBottom <= m.barTop + 1;
    R.responsive.push({ w, h, name, ...m, fits });
    add(
      '响应式',
      `${w}px: stage fits, no horizontal scroll, controls clear of stage, buttons ≥ 32px`,
      fits && m.minBtn >= 32 ? 'PASS' : 'BLOCK',
      `stage ${m.stage[0]}×${m.stage[1]} scale ${m.scale.toFixed(3)}; minBtn ${m.minBtn}px; scrollW ${m.sw}/${m.iw}${m.scale < 0.4 ? ' · text <40% scale: preview-grade legibility' : ''}`,
    );
    await ctx.close();
  }
  writeAtomic(path.join(shotsDir, 'audit.json'), J(R));
  const bad = R.checks.filter((c) => c.status === 'BLOCK').length,
    unv = R.checks.filter((c) => c.status === 'UNVERIFIED').length;
  emit(J({ status: bad ? 'BLOCK' : unv ? 'UNVERIFIED' : 'PASS', checks: R.checks, shots: shotsDir }));
  if (bad) setExit(1);
  else if (unv) setExit(4);
}
