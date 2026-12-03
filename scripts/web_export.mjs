#!/usr/bin/env node
/* Web Presentation → audit / shots / pdf / pptx-image / pptx / plan。
   node scripts/web_export.mjs <cmd> deck.html [out] [--assets DIR] [--shots DIR] [--from-shots DIR] [--dpr 1|2|3] [--vector]
   确定性：终态 DOM → 逐元素策略（原生 | 栅格 | 跳过）→ plan.json → compile.py。绝不整页截图当 PPTX；降级写进报告。
   模块：web_extract.mjs（DOM → plan）｜web_audit.mjs（审计）｜本文件（共享守卫 + 导出命令 + CLI）。
   runCommand(argv, {browser, out}) 可在同一进程内复用浏览器（release.mjs 就这么用）。 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchBrowser } from './launch.mjs';
import { makeExtract } from './web_extract.mjs';
import { runAudit } from './web_audit.mjs';
import { resolvePage } from './page.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const USAGE =
  'usage: web_export.mjs <audit|shots|pdf|pptx-image|pptx|plan> deck.html [out] [--assets DIR] [--shots DIR] [--from-shots DIR] [--dpr 1|2|3] [--vector] [--force]';

export class CliError extends Error {
  constructor(errors) {
    super(errors.join('\n'));
    this.errors = errors;
  }
}

export async function runCommand(argv, { browser: shared = null, out: emit = console.log } = {}) {
  const [cmd, deckArg] = argv;
  const rest = argv.slice(2);
  let exitCode = 0;
  const setExit = (c) => {
    exitCode = c;
  };
  const J = (o) => JSON.stringify(o, null, 2);
  const die = (errs) => {
    throw new CliError(errs);
  };
  if (!cmd || !deckArg) die([USAGE]);
  const FORCE = argv.includes('--force'); // 唯一覆盖开关：只由用户显式给出，脚本绝不自行追加
  const outArg = rest[0] && !rest[0].startsWith('--') ? rest[0] : undefined;
  const opt = (k, d) => {
    const i = rest.indexOf(k);
    return i >= 0 ? rest[i + 1] : d;
  };
  const deckPath = path.resolve(deckArg);
  const deckUrl = pathToFileURL(deckPath).href;
  /* 页面几何：deck-meta.page（缺省 = limits.json canvas.default）。整条导出链只读这里，不再有 1280×720 常数。 */
  const deckMeta = () => {
    try {
      return JSON.parse(/<script[^>]*id="deck-meta"[^>]*>([\s\S]*?)<\/script>/.exec(fs.readFileSync(deckPath, 'utf8'))?.[1] || '{}');
    } catch {
      return {};
    }
  };
  let PAGE;
  try {
    PAGE = resolvePage(deckMeta().page);
  } catch (e) {
    throw new CliError([`deck-meta.page 无效: ${e.message}`]);
  }
  /* 阈值单一事实来源：scripts/limits.json。pt → px 只在这里换算一次（px = pt × 4/3，容差 0.01px）：
     审计的最小字号（text / footer 两个语义角色）与对比度“大字”门槛都从 limits.json 派生，与 checks.py 的 W-PT / contrast_limit 同源。 */
  const LIM = JSON.parse(fs.readFileSync(path.join(HERE, 'limits.json'), 'utf8')),
    px = (pt) => +((pt * 4) / 3 - 0.01).toFixed(2),
    MIN_PX = { text: px(LIM.type.min_pt.text), footer: px(LIM.type.min_pt.footer) },
    CONTRAST = { normal: LIM.contrast.normal, large: LIM.contrast.large, largePx: px(LIM.contrast.large_pt), largeBoldPx: px(LIM.contrast.large_bold_pt) };
  /* ---- 路径守卫 + 原子写入：与 scripts/model.py 的 guard_paths / place_atomic 同口径 ----
   输出不得是符号链接 / 目录 / 硬链接 / 输入文件；扩展名必须匹配；已存在默认不覆盖（--force 才替换）；
   先写同目录临时文件，再 link（目标已存在则原子失败）或 rename（--force）放入；失败不留半成品。 */
  function guardOut(label, p, suffix, inputs = []) {
    const errs = [],
      target = path.resolve(p);
    let lst = null;
    try {
      lst = fs.lstatSync(target);
    } catch {
      /* absent */
    }
    if (lst?.isSymbolicLink()) errs.push(`${label} 是符号链接，拒绝经链接写出: ${target}`);
    if (suffix && path.extname(target).toLowerCase() !== suffix)
      errs.push(`${label} 只能是 ${suffix} 文件: ${path.basename(target)}`);
    for (const i of inputs) {
      if (i && path.resolve(i) === target) errs.push(`${label} 与输入是同一个文件，会覆盖它: ${target}`);
    }
    let st = null;
    try {
      st = fs.statSync(target);
    } catch {
      /* absent */
    }
    if (st?.isDirectory()) errs.push(`${label} 路径是目录: ${target}`);
    else if (!fs.existsSync(path.dirname(target)))
      errs.push(`${label} 所在目录不存在，先建目录: ${path.dirname(target)}`);
    else if (st && st.nlink > 1) errs.push(`${label} 是硬链接（链接数 ${st.nlink}），拒绝覆盖: ${target}`);
    else if (st && !FORCE) errs.push(`${label} 已存在，未写入；确认要替换就加 --force: ${target}`);
    return errs;
  }
  const tmpBeside = (dest, ext = '.part') =>
    path.join(path.dirname(dest), `.${path.basename(dest)}.${crypto.randomBytes(6).toString('hex')}${ext}`);
  function placeAtomic(tmp, dest) {
    try {
      if (FORCE) fs.renameSync(tmp, dest);
      else {
        fs.linkSync(tmp, dest);
        fs.unlinkSync(tmp);
      }
    } finally {
      // linkSync 在目标已存在时抛 EEXIST
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }
  function writeAtomic(dest, data) {
    const t = tmpBeside(dest);
    fs.writeFileSync(t, data, { flag: 'wx' });
    placeAtomic(t, dest);
  }
  function copyAtomic(src, dest) {
    const t = tmpBeside(dest);
    fs.copyFileSync(src, t, fs.constants.COPYFILE_EXCL);
    placeAtomic(t, dest);
  }
  const inside = (root, p) => {
    const r = path.relative(fs.realpathSync(root), fs.realpathSync(p));
    return r !== '' && !r.startsWith('..') && !path.isAbsolute(r);
  };
  const SUPPORTED_IMG = ['png', 'jpg', 'jpeg', 'webp']; // 原生图片：compile.py / python-pptx 能无损嵌入的格式；其余走元素级栅格并记降级

  /* 默认安全、可复现的资源策略：只放行 file: / data: / blob: / about:；任何 http(s) 请求一律中止并记入 logs（audit 判 BLOCK）。
   远程字体、图片、CSS 会让渲染随网络与版本漂移，必须先落到 deck 目录内（assets/）再引用。 */
  async function lockNetwork(ctx, logs) {
    await ctx.route(/^(?!file:|data:|blob:|about:)/i, (route) => {
      logs.push('external-request-blocked: ' + route.request().url());
      return route.abort();
    });
  }
  async function open(browser, { w = PAGE.width_px, h = PAGE.height_px, dpr = 2, q = 'export', mobile = false } = {}) {
    const ctx = await browser.newContext({
      viewport: { width: w, height: h },
      deviceScaleFactor: dpr,
      hasTouch: mobile,
      reducedMotion: q ? 'reduce' : 'no-preference',
    });
    const page = await ctx.newPage();
    const logs = [];
    await lockNetwork(ctx, logs);
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
    page.on('requestfailed', (r) => logs.push('requestfailed: ' + r.url()));
    await page.goto(deckUrl + (q ? `?${q}` : ''), { waitUntil: 'load' });
    await page.waitForSelector('html[data-dk-ready="1"]', { state: 'attached', timeout: 8000 });
    return { ctx, page, logs };
  }

  /* 固定环境的静态终态渲染：同一 Chromium、页面尺寸视口（PAGE）、固定 DPR、reduced-motion、字体与图片就绪、动画终态。
   pdf（pixel）与 shots（基准）共用这一个函数，所以两者的差异只可能来自 PDF 封装/光栅化本身。 */
  async function renderStatic(browser, dpr, onPage) {
    const { ctx, page, logs } = await open(browser, { dpr, q: 'export' });
    try {
      await page.addStyleTag({ content: '*{caret-color:transparent!important}' });
      const count = await page.evaluate(() => window.Deck.count);
      const env = await page.evaluate(() => ({
        ua: navigator.userAgent,
        dpr: devicePixelRatio,
        vw: innerWidth,
        vh: innerHeight,
        fonts: [
          ...new Set(
            [...document.querySelectorAll('.slide *')].map((e) =>
              getComputedStyle(e).fontFamily.split(',')[0].replace(/["']/g, '').trim(),
            ),
          ),
        ],
      }));
      for (let i = 0; i < count; i++) {
        await page.evaluate((k) => window.Deck.show(k), i);
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all([...document.images].map((im) => im.decode().catch(() => 0)));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
        const png = await page.screenshot({
          type: 'png',
          animations: 'disabled',
          caret: 'hide',
          scale: 'device',
          clip: { x: 0, y: 0, width: PAGE.width_px, height: PAGE.height_px },
        });
        await onPage(i, png);
      }
      return { count, env: { ...env, browser: browser.version() }, logs };
    } finally {
      await ctx.close();
    }
  }
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const DPR = Number(opt('--dpr', '2'));
  if (![1, 2, 3].includes(DPR)) die(['--dpr 只能是 1|2|3']);
  if (rest.includes('--mode'))
    die(['--mode 已移除：PDF 只有像素一致模式（与展示版 PPTX 同一批 PNG）；不再提供独立打印排版的矢量 PDF']);

  /* 同一批 PNG：shots 写出基准图（含逐页 SHA-256），pdf 与 pptx-image 用 --from-shots 直接装配这批字节，绝不重新排版/缩放/重绘 */
  function loadShots(dir) {
    const bj = path.join(path.resolve(dir), 'baseline.json');
    if (!fs.existsSync(bj)) die([`--from-shots 目录没有 baseline.json: ${dir}`]);
    const meta = JSON.parse(fs.readFileSync(bj, 'utf8')),
      pages = [];
    if (meta.canvas?.w !== PAGE.width_px || meta.canvas?.h !== PAGE.height_px)
      die([`--from-shots 基准图的页面 ${meta.canvas?.w}×${meta.canvas?.h} ≠ deck-meta.page ${PAGE.width_px}×${PAGE.height_px}`]);
    for (const p of meta.pages) {
      const f = path.join(path.resolve(dir), p.file);
      if (!fs.existsSync(f)) die([`缺少基准图 ${p.file}`]);
      const buf = fs.readFileSync(f);
      if (sha(buf) !== p.sha256) die([`基准图被改动（SHA-256 不符）: ${p.file}`]);
      pages.push({ name: p.file, buf, sha256: p.sha256 });
    }
    return {
      dpr: meta.dpr,
      pages,
      env: { ua: meta.ua, dpr: meta.dpr, vw: meta.vw, vh: meta.vh, fonts: meta.fonts, browser: meta.browser },
    };
  }
  async function pagePngs(browser, dpr) {
    // → { dpr, pages:[{name,buf,sha256}], env, logs }
    const from = opt('--from-shots');
    if (from) return { ...loadShots(from), logs: [] };
    const pages = [],
      r = await renderStatic(browser, dpr, async (i, png) => {
        pages.push({ name: `slide-${String(i + 1).padStart(2, '0')}.png`, buf: png, sha256: sha(png) });
      });
    return { dpr, pages, env: r.env, logs: r.logs };
  }

  const { buildPlan, chartSummary } = makeExtract({ PAGE, SUPPORTED_IMG, deckPath, inside, open, sha });
  // pptx-image 用 --from-shots 装配时不需要浏览器
  let browser = shared;
  if (!browser && !(cmd === 'pptx-image' && rest.includes('--from-shots'))) browser = await launchBrowser();
  try {
    if (cmd === 'shots') {
      // HTML 基准图：与 pdf pixel 同一渲染函数，另起一个干净的浏览器上下文
      const dir = path.resolve(opt('--shots', 'html-baseline'));
      fs.mkdirSync(dir, { recursive: true });
      const exist = fs.readdirSync(dir).filter((f) => /^(slide-\d+\.png|baseline\.json)$/.test(f));
      if (exist.length && !FORCE)
        die([`${dir} 已有基准产物（${exist.slice(0, 3).join(', ')}），未授权覆盖；换目录或显式加 --force`]);
      const pages = [];
      const r = await renderStatic(browser, DPR, async (i, png) => {
        const name = `slide-${String(i + 1).padStart(2, '0')}.png`;
        const t = tmpBeside(path.join(dir, name), '.png');
        fs.writeFileSync(t, png, { flag: 'wx' });
        placeAtomic(t, path.join(dir, name));
        pages.push({ page: i + 1, file: name, sha256: sha(png) });
      });
      for (const f of exist)
        if (/^slide-(\d+)\.png$/.test(f) && +/(\d+)/.exec(f)[1] > r.count)
          fs.rmSync(path.join(dir, f), { force: true }); // --force 重渲染后清掉多出来的旧页
      writeAtomic(path.join(dir, 'baseline.json'), J({ dpr: DPR, ...r.env, canvas: { w: PAGE.width_px, h: PAGE.height_px }, pages }));
      emit(J({ status: 'DONE', shots: dir, pages: r.count, dpr: DPR, console: r.logs }));
    } else if (cmd === 'pdf' || cmd === 'pptx-image') {
      const isPdf = cmd === 'pdf',
        suffix = isPdf ? '.pdf' : '.pptx';
      if (!outArg)
        die([`${cmd} 需要输出路径: web_export.mjs ${cmd} deck.html out${suffix} [--from-shots DIR] [--dpr 2|3]`]);
      const reportPath = path
        .resolve(outArg)
        .replace(/\.(pdf|pptx)$/i, isPdf ? '.pdf-report.json' : '.image-pptx-report.json');
      const errs = [
        ...guardOut(isPdf ? 'PDF' : 'Image PPTX', outArg, suffix, [deckPath]),
        ...guardOut('report', reportPath, '.json', [deckPath]),
      ];
      if (errs.length) die(errs);
      const dest = path.resolve(outArg),
        tmp = tmpBeside(dest, suffix),
        tmpRep = tmpBeside(reportPath),
        work = fs.mkdtempSync(path.join(path.dirname(dest), '.img-'));
      try {
        const shotsSet = await pagePngs(browser, DPR);
        const names = shotsSet.pages.map((p) => {
          fs.writeFileSync(path.join(work, p.name), p.buf);
          return p.name;
        });
        const pages = shotsSet.pages.map((p, i) => ({
          page: i + 1,
          png_sha256: p.sha256,
          px_w: PAGE.width_px * shotsSet.dpr,
          px_h: PAGE.height_px * shotsSet.dpr,
        }));
        let report;
        if (isPdf && rest.includes('--vector')) {
          /* 矢量 PDF（可选）：Chromium 打印路径，保留文字层与大纲；与位图基线的 SSIM 对拍由 web_verify.py 完成。 */
          const { ctx, page, logs } = await open(browser, { dpr: 1, q: 'export' });
          try {
            await page.emulateMedia({ media: 'print' });
            await page.evaluate(async () => {
              await document.fonts.ready;
              await Promise.all([...document.images].map((im) => im.decode().catch(() => 0)));
            });
            await page.pdf({
              path: tmp, width: `${PAGE.width_px}px`, height: `${PAGE.height_px}px`, printBackground: true, preferCSSPageSize: true,
              outline: true, tagged: true,
            });
          } finally {
            await ctx.close();
          }
          report = {
            mode: 'vector',
            page: PAGE,
            dpr: shotsSet.dpr,
            claim: 'Chromium print path: selectable text layer + outline; layout vs bitmap baseline checked by SSIM',
            pages,
            ...shotsSet.env,
            console: logs,
          };
        } else if (isPdf) {
          /* 像素一致 PDF：这批 PNG 原样装进与页面同尺寸的图像页。文字不可选中、不可矢量编辑。 */
          fs.writeFileSync(
            path.join(work, 'index.html'),
            `<!doctype html><meta charset=utf-8><style>@page{size:${PAGE.width_px}px ${PAGE.height_px}px;margin:0}html,body{margin:0;background:#fff}img{display:block;width:${PAGE.width_px}px;height:${PAGE.height_px}px;break-after:page;image-rendering:pixelated}img:last-child{break-after:auto}</style>${names.map((n) => `<img src="${n}">`).join('')}`,
          );
          const ctx = await browser.newContext();
          await lockNetwork(ctx, []);
          const pg = await ctx.newPage();
          await pg.goto(pathToFileURL(path.join(work, 'index.html')).href, { waitUntil: 'load' });
          await pg.evaluate(() => Promise.all([...document.images].map((im) => im.decode())));
          await pg.pdf({ path: tmp, width: `${PAGE.width_px}px`, height: `${PAGE.height_px}px`, printBackground: true, preferCSSPageSize: true });
          await ctx.close();
          if (fs.readFileSync(tmp).subarray(0, 5).toString() !== '%PDF-') throw new Error('生成物不是有效 PDF');
          report = {
            mode: 'pixel',
            page: PAGE,
            dpr: shotsSet.dpr,
            claim:
              'raster-identical image pages (lossless PNG at DPR×) for the same render environment; text is NOT selectable and NOT vector-editable',
            pages,
            ...shotsSet.env,
            console: shotsSet.logs,
          };
        } else {
          /* 展示版 PPTX：每页一张整页 PNG（同一批字节），不可编辑，不伪装为可编辑文件。python-pptx 只做打包，不重采样。 */
          const r = spawnSync(
            process.env.PYTHON || 'python3',
            [path.join(HERE, 'compile.py'), 'image-deck', work, tmp, '--title', deckMeta().title || 'Deck', '--width-px', String(PAGE.width_px), '--height-px', String(PAGE.height_px)],
            { encoding: 'utf8' },
          );
          if (r.status !== 0) throw new Error('compile.py image-deck 失败: ' + (r.stderr || r.stdout).slice(-600));
          report = {
            mode: 'image',
            page: PAGE,
            dpr: shotsSet.dpr,
            claim: 'one full-slide lossless PNG per slide (same bytes as the PDF pages); NOT editable',
            pages,
            ...shotsSet.env,
            console: shotsSet.logs,
          };
        }
        report.file_sha256 = sha(fs.readFileSync(tmp));
        report.pdf_sha256 = isPdf ? report.file_sha256 : undefined;
        report.file_bytes = fs.statSync(tmp).size;
        fs.writeFileSync(tmpRep, J(report));
        placeAtomic(tmp, dest);
        placeAtomic(tmpRep, reportPath);
        emit(
          J({
            status: 'DONE',
            file: outArg,
            report: reportPath,
            mode: report.mode,
            dpr: shotsSet.dpr,
            sha256: report.file_sha256,
          }),
        );
      } finally {
        for (const f of [tmp, tmpRep]) if (fs.existsSync(f)) fs.unlinkSync(f);
        fs.rmSync(work, { recursive: true, force: true });
      }
    } else if (cmd === 'plan' || cmd === 'pptx') {
      if (!outArg) die([`${cmd} 需要输出路径`]);
      const out = path.resolve(outArg),
        outDir = path.dirname(out),
        assetsDir = path.resolve(opt('--assets', path.join(outDir, 'assets')));
      const planPath = cmd === 'plan' ? out : out.replace(/\.pptx$/i, '.plan.json'),
        manPath = planPath.replace(/\.json$/, '.manifest.json');
      const errs = [
        ...(cmd === 'pptx' ? guardOut('PPTX', out, '.pptx', [deckPath]) : []),
        ...guardOut('plan.json', planPath, '.json', [deckPath]),
        ...guardOut('manifest', manPath, '.json', [deckPath]),
      ];
      if (assetsDir === path.dirname(deckPath))
        errs.push(`--assets 不能是 deck 所在目录（那是输入目录，不是产物目录）: ${assetsDir}`);
      if (fs.existsSync(assetsDir) && !fs.statSync(assetsDir).isDirectory())
        errs.push(`--assets 不是目录: ${assetsDir}`);
      if (errs.length) die(errs);
      // 一切先在同目录的暂存目录里完成（含 compile），全部成功后才逐个原子放入；失败不改动任何已有文件
      const stage = fs.mkdtempSync(path.join(outDir, '.wx-')),
        stageAssets = path.join(stage, 'assets');
      try {
        const { plan, manifest, report, pageInfo } = await buildPlan(browser, stageAssets);
        const sPlan = path.join(stage, 'plan.json'),
          sMan = path.join(stage, 'plan.manifest.json'),
          sOut = path.join(stage, 'out.pptx');
        fs.writeFileSync(sPlan, J(plan));
        fs.writeFileSync(sMan, J({ version: 3, page: PAGE, pages: pageInfo, manifest, flags: report.flags }));
        let compile = null;
        if (cmd === 'pptx') {
          // 绝不替用户追加 --force：暂存目标是新文件，用不着
          const r = spawnSync(
            process.env.PYTHON || 'python3',
            [
              path.join(HERE, 'compile.py'),
              sPlan,
              sOut,
              '--assets',
              stageAssets,
              '--web',
              ...(argv.includes('--production') ? ['--production'] : []),
            ],
            { encoding: 'utf8' },
          );
          compile = {
            exit: r.status,
            log: (r.stdout + r.stderr)
              .split('\n')
              .filter((l) => /^\[(HARD|ERROR|SOFT|PENDING|INFO|NOTE)|E-|已写出/.test(l))
              .slice(0, 40),
          };
        }
        const ok = !compile || compile.exit === 0;
        const by = {},
          res = {};
        manifest.forEach((m) => {
          by[m.strategy] = (by[m.strategy] || 0) + 1;
          res[m.result] = (res[m.result] || 0) + 1;
        });
        const blockers = report.flags.filter((f) => String(f.code).startsWith('E-'));
        let published = [];
        if (ok) {
          const assetFiles = fs.existsSync(stageAssets) ? fs.readdirSync(stageAssets) : [];
          const clash = FORCE ? [] : assetFiles.filter((f) => fs.existsSync(path.join(assetsDir, f)));
          if (clash.length)
            die([`资产已存在，未覆盖（加 --force 才替换）: ${clash.slice(0, 5).join(', ')} @ ${assetsDir}`]);
          fs.mkdirSync(assetsDir, { recursive: true });
          for (const f of assetFiles) {
            copyAtomic(path.join(stageAssets, f), path.join(assetsDir, f));
          }
          if (cmd === 'pptx') {
            copyAtomic(sOut, out);
            published.push(out);
          }
          copyAtomic(sPlan, planPath);
          copyAtomic(sMan, manPath);
          published.push(planPath, manPath);
        }
        emit(
          J({
            status: !ok ? 'BLOCK' : blockers.length ? 'BLOCK' : 'DONE',
            plan: ok ? planPath : undefined,
            manifest: ok ? manPath : undefined,
            pptx: ok && cmd === 'pptx' ? out : undefined,
            assets: ok ? assetsDir : undefined,
            elements: manifest.length,
            by_strategy: by,
            by_result: res,
            flags: report.flags.length,
            blocking_flags: blockers,
            compile,
            note: ok ? undefined : '编译失败：未写出任何文件（暂存已清理）',
          }),
        );
        if (!ok || blockers.length) setExit(1);
      } finally {
        fs.rmSync(stage, { recursive: true, force: true });
      }
    } else if (cmd === 'audit') {
      await runAudit(
        { FORCE, J, LIM, MIN_PX, CONTRAST, PAGE, deckArg, deckPath, die, open, opt, emit, placeAtomic, setExit, tmpBeside, writeAtomic },
        browser,
      );
    } else {
      console.error('unknown command ' + cmd);
      setExit(2);
    }
  } finally {
    if (!shared && browser) await browser.close();
  }
  return exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(await runCommand(process.argv.slice(2)));
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    console.error(JSON.stringify({ status: 'ERROR', errors: e.errors }, null, 2));
    process.exit(2);
  }
}
