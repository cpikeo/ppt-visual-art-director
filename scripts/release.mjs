#!/usr/bin/env node
/* 构建期发行：deck.html → 同一批 PNG → PDF + 展示版 PPTX；同一 DOM → 可编辑 PPTX；核验；SHA-256；静态下载页。
   node scripts/release.mjs deck.html --out dist/NAME [--dpr 2|3] [--force] [--allow-unverified libreoffice] [--powerpoint-evidence FILE]
   无 API、无队列、无第二套导出器：只顺序调用 web_export.mjs 与 web_verify.py。
   覆盖保护：out 已存在默认拒绝；--force 时先在同级暂存目录完整构建，成功后才替换，失败不动旧产物并清理暂存。

   默认 production；--draft 退回草稿口径。--design-signoff FILE 为人工签收（sha 绑定 design-report.json）。设计步骤产物（视觉证据报告，非设计评分）：reports/design-report.json、contact-sheet.png、grayscale-sheet.png。

   发行门禁（gate，唯一口径）：
     BLOCKED               任一核验 BLOCK、任一步骤失败、渲染不确定（两次独立渲染的 PNG 不同）、或存在未获允许的 UNVERIFIED。不生成可下载清单。
     PASS_WITH_LIMITATIONS 无 BLOCK；UNVERIFIED 只剩“允许的例外”，并逐条写入 release.json 的 limitations：
                             · powerpoint（永久例外）：没有 Microsoft PowerPoint 实机证据；
                             · libreoffice（仅当显式 --allow-unverified libreoffice）：本机无 LibreOffice，未做 PPTX 真实渲染对照；
                             · contrast（仅当显式 --allow-unverified contrast）：图片/渐变底上的文字对比度无法静态计算，须人工看图。
     Web 审计（audit：静态 + 键盘 + 375/768/1440）强制执行，且审计对象是随包发布的 site/deck.html（生产形态：运行时路径已改写、同一份 assets）。
     BLOCKED 绝不替换已有的同名发行目录：新结果落在 <out>.BLOCKED，旧产物原样保留。
     PASS                  无 BLOCK 且无任何 UNVERIFIED：必须给出与本次可编辑 PPTX SHA-256 相符的 --powerpoint-evidence，并有 LibreOffice 渲染对照。
   普通 UNVERIFIED 不会被汇总成 PASS。 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './launch.mjs';
import { runCommand, CliError } from './web_export.mjs';
import { decideGate, validateSignoff, checkKind as kind } from './gate.mjs';
import { resolvePage, LIMITS } from './page.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url)),
  ROOT = path.join(HERE, '..');
const argv = process.argv.slice(2),
  deck = argv[0],
  opt = (k, d) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : d;
  },
  FORCE = argv.includes('--force'),
  DRAFT = argv.includes('--draft'),
  VECTOR = argv.includes('--vector-pdf');
const die = (m) => {
  console.error('ERROR ' + m);
  process.exit(2);
};
if (!deck || !opt('--out'))
  die(
    'usage: release.mjs deck.html --out dist/NAME [--dpr 2|3] [--force] [--allow-unverified libreoffice,contrast] [--powerpoint-evidence FILE] [--design-signoff FILE] [--draft]',
  );
const deckPath = path.resolve(deck),
  out = path.resolve(opt('--out')),
  dpr = opt('--dpr', '2');
const ALLOW = new Set((opt('--allow-unverified', '') || '').split(',').filter(Boolean));
for (const a of ALLOW)
  if (!['libreoffice', 'contrast'].includes(a))
    die(`--allow-unverified 只接受 libreoffice | contrast（powerpoint 永远是披露例外）: ${a}`);
if (!fs.existsSync(deckPath)) die('deck 不存在: ' + deckPath);
if (fs.existsSync(out) && !FORCE) die(`${out} 已存在，未覆盖；换目录或加 --force`);
const PY = (process.env.PYTHON ||= 'python3'),
  version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const html = fs.readFileSync(deckPath, 'utf8'),
  meta = (() => {
    try {
      return JSON.parse(/<script[^>]*id="deck-meta"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] || '{}');
    } catch {
      return {};
    }
  })();
const slug =
  String(meta.deck_id || path.basename(path.dirname(deckPath)))
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-|-$/g, '') || 'deck';
const browser = await launchBrowser(); // 整次 release 唯一一次 Chromium 启动；失败 = 环境 UNVERIFIED（退出码 4）
fs.mkdirSync(path.dirname(out), { recursive: true });
const stage = fs.mkdtempSync(path.join(path.dirname(out), `.release-${slug}-`));
let current = null; // 正在运行的子进程：中断时一并结束（同步 spawnSync 会让信号处理器无法运行，所以必须异步）
const sh = (label, cmd, args, env = {}) =>
  new Promise((resolve) => {
    const c = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
    current = c;
    let o = '';
    c.stdout.on('data', (d) => {
      o += d;
    });
    c.stderr.on('data', (d) => {
      o += d;
    });
    c.on('error', (e) => resolve({ label, code: 127, out: String(e) }));
    c.on('close', (code) => {
      current = null;
      resolve({ label, code, out: o });
    });
  });
for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () => {
    try {
      current?.kill('SIGKILL');
    } catch {
      /* gone */
    }
    fs.rmSync(stage, { recursive: true, force: true });
    process.exit(130);
  });
const wx = async (label, args) => {
  // 进程内调用 web_export：复用同一个浏览器，不再每步冷启动
  let o = '';
  try {
    const code = await runCommand(args, {
      browser,
      out: (t) => {
        o += t + '\n';
      },
    });
    return { label, code, out: o };
  } catch (e) {
    return {
      label,
      code: e instanceof CliError ? 2 : 1,
      out: e instanceof CliError ? e.message : String(e.stack || e),
    };
  }
};
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let ok = false;
try {
  const dl = path.join(stage, 'downloads'),
    work = path.join(stage, 'work'),
    site = path.join(stage, 'site'),
    rep = path.join(stage, 'reports');
  [dl, work, site, rep].forEach((d) => fs.mkdirSync(d, { recursive: true }));
  // 生产形态站点：先放好运行时与 assets，Web 审计跑在这份副本上（不是源文件），随后才注入下载清单
  fs.cpSync(path.join(ROOT, 'web'), path.join(site, 'web'), { recursive: true });
  const adir = path.join(path.dirname(deckPath), 'assets');
  if (fs.existsSync(adir)) fs.cpSync(adir, path.join(site, 'assets'), { recursive: true });
  /* 无 JS 回退的打印页面尺寸：deck.css 的静态 @page 只是 16:9 缺省；这里按 deck-meta.page 注入真实几何（4:3 / 自定义） */
  let pg = resolvePage(null, LIMITS.canvas);
  try {
    pg = resolvePage(JSON.parse(/<script[^>]*id=["']deck-meta["'][^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] || '{}').page, LIMITS.canvas);
  } catch {
    /* 非法 page 由 audit 阻断，这里保持缺省 */
  }
  const pageCss = `<style id="dk-page-fallback">@page{size:${pg.width_px}px ${pg.height_px}px;margin:0}</style>`;
  const siteHtml = html.replace(/(?:\.\.\/)+web\//g, 'web/').replace(/<\/head>/i, `${pageCss}</head>`);
  fs.writeFileSync(path.join(site, 'deck.html'), siteHtml);
  const E = (...a) => a,
    A = path.join(work, 'frames'),
    B = path.join(work, 'baseline');
  const F = {
    vpdf: `${slug}-vector.pdf`,
    pdf: `${slug}.pdf`,
    image: `${slug}-image.pptx`,
    editable: `${slug}-editable.pptx`,
  };
  const steps = [
    await wx('frames', E('shots', deckPath, '--shots', A, '--dpr', dpr)), // 同一批 PNG：PDF 与展示版 PPTX 的唯一像素来源
    await wx('baseline', E('shots', deckPath, '--shots', B, '--dpr', dpr)), // 另起浏览器上下文再渲染一次：独立基准，同时检验渲染确定性
    await wx('pdf', E('pdf', deckPath, path.join(dl, F.pdf), '--from-shots', A)),
    ...(VECTOR ? [await wx('pdf-vector', E('pdf', deckPath, path.join(dl, F.vpdf), '--vector', '--from-shots', A))] : []),
    await wx('pptx-image', E('pptx-image', deckPath, path.join(dl, F.image), '--from-shots', A)),
    await wx(
      'pptx',
      E(
        'pptx',
        deckPath,
        path.join(dl, F.editable),
        '--assets',
        path.join(work, 'assets'),
        ...(DRAFT ? [] : ['--production']),
      ),
    ),
  ];
  const bad = steps.find((s) => s.code !== 0);
  if (bad && bad.label === 'pptx' && /E-PENDING/.test(bad.out)) {
    // 设计判断未完成：不是工具故障，是稿件 BLOCK（退出码 1），并留下可读的 release.json
    const detail = bad.out
      .split('\n')
      .filter((l) => /E-PENDING/.test(l))
      .map((l) => l.replace(/^[\s"]+|[",\s]+$/g, ''))
      .slice(0, 12);
    const rj = {
      name: slug,
      version,
      gate: 'BLOCKED',
      mode: 'production',
      counts: { PASS: 0, BLOCK: detail.length, UNVERIFIED: 0 },
      checks: detail.map((d) => ({
        area: '设计意图',
        name: 'E-PENDING: design judgement still a placeholder (production)',
        status: 'BLOCK',
        detail: d,
      })),
      limitations: [
        {
          kind: 'BLOCK',
          code: 'E-PENDING',
          detail:
            '设计判断仍是占位：补 data-focus / data-rationale / deck-meta 的受众、目标、主张与 brief 后重跑；--draft 可降为草稿口径（不得当作发行）',
        },
      ],
      files: [],
    };
    const dest = out + '.BLOCKED';
    fs.rmSync(dest, { recursive: true, force: true });
    fs.writeFileSync(path.join(stage, 'release.json'), JSON.stringify(rj, null, 2));
    fs.rmSync(dl, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
    fs.renameSync(stage, dest);
    ok = true;
    console.log(JSON.stringify({ gate: 'BLOCKED', out: dest, reason: 'E-PENDING', details: detail }, null, 2));
    process.exitCode = 1;
    throw Object.assign(new Error('__blocked__'), { handled: true });
  }
  if (bad) throw new Error(`${bad.label} 失败，未发布任何文件:\n${bad.out.slice(-1500)}`);
  const au = await wx('audit', E('audit', path.join(site, 'deck.html'), '--shots', path.join(work, 'audit'))); // 退出码 0 PASS / 1 BLOCK / 4 UNVERIFIED，均需解析 JSON
  let auditChecks;
  try {
    auditChecks = JSON.parse(au.out.slice(au.out.indexOf('{'))).checks.map((c) => ({
      ...c,
      area: 'Web审计/' + c.area,
    }));
  } catch {
    auditChecks = [
      { area: 'Web审计', name: 'web audit executed on production site', status: 'BLOCK', detail: au.out.slice(-400) },
    ];
  }
  for (const f of fs.readdirSync(dl))
    if (/\.(plan(\.manifest)?|pdf-report|image-pptx-report)\.json$/.test(f))
      fs.renameSync(path.join(dl, f), path.join(/\.plan/.test(f) ? work : rep, f));
  const stem = (n) => n.replace(/\.(pdf|pptx)$/, '');
  // design 步骤 = 视觉证据报告：像素占用 / 最大空白矩形 / 分区签名 / 尺寸与灰度代理 / 像素相似度；只量事实并提出复核问题，不评价好看与否
  const planFile = path.join(work, `${stem(F.editable)}.plan.json`),
    designDir = path.join(rep, 'design');
  const ds = await sh('design', PY, [
    'scripts/design_report.py',
    '--plan',
    planFile,
    '--shots',
    B,
    '--out',
    designDir,
    '--json',
    path.join(rep, 'design-report.json'),
  ]);
  if (ds.code !== 0) throw new Error('design 步骤失败（输入错误）:\n' + ds.out.slice(-1000));
  for (const f of ['contact-sheet.png', 'grayscale-sheet.png'])
    fs.renameSync(path.join(designDir, f), path.join(rep, f));
  fs.rmSync(designDir, { recursive: true, force: true });
  const designRep = JSON.parse(fs.readFileSync(path.join(rep, 'design-report.json'), 'utf8')),
    designSha = sha(path.join(rep, 'design-report.json'));
  const pageIds = designRep.review_scope.pages;
  let signoff = null,
    signoffNote = null;
  if (opt('--design-signoff')) {
    try {
      const ev = JSON.parse(fs.readFileSync(path.resolve(opt('--design-signoff')), 'utf8')),
        r = validateSignoff(ev, { designSha, editableSha: sha(path.join(dl, F.editable)), pageIds });
      if (r.ok) signoff = ev;
      else signoffNote = r.note;
    } catch (e) {
      signoffNote = '签收文件无法解析: ' + e.message;
    }
  }
  const v = await sh('verify', PY, [
    'scripts/web_verify.py',
    '--pptx',
    path.join(dl, F.editable),
    '--manifest',
    path.join(work, `${stem(F.editable)}.plan.manifest.json`),
    '--pdf',
    path.join(dl, F.pdf),
    '--pdf-report',
    path.join(rep, `${stem(F.pdf)}.pdf-report.json`),
    '--image-pptx',
    path.join(dl, F.image),
    '--image-pptx-report',
    path.join(rep, `${stem(F.image)}.image-pptx-report.json`),
    '--shots',
    B,
    '--render-pptx',
    '--out',
    path.join(work, 'verify'),
    '--json',
    path.join(work, 'verify.json'),
  ]);
  if (v.code === 2 || !fs.existsSync(path.join(work, 'verify.json')))
    throw new Error('verify 输入错误:\n' + v.out.slice(-1500));
  const vr = JSON.parse(fs.readFileSync(path.join(work, 'verify.json'), 'utf8'));
  // 三态 PASS|BLOCK|UNVERIFIED；审计里的 WARN/INFO 是 PASS 上的 note，不是第四个状态
  const checks = [...vr.checks, ...auditChecks].map((c) =>
    c.status === 'WARN' || c.status === 'INFO' ? { ...c, status: 'PASS', note: true } : c,
  );
  let vectorFile = null;
  if (VECTOR) {
    // 矢量 PDF 与位图基线做 SSIM 对拍；不合格则丢弃该文件，位图 PDF 作为回退（披露，不阻断）
    const vv = await sh('verify-vector', PY, [
      'scripts/web_verify.py',
      '--pdf',
      path.join(dl, F.vpdf),
      '--pdf-report',
      path.join(rep, `${stem(F.vpdf)}.pdf-report.json`),
      '--shots',
      B,
      '--out',
      path.join(work, 'verify-v'),
      '--json',
      path.join(work, 'verify-v.json'),
    ]);
    const vj = fs.existsSync(path.join(work, 'verify-v.json'))
      ? JSON.parse(fs.readFileSync(path.join(work, 'verify-v.json'), 'utf8'))
      : null;
    if (vj?.status === 'PASS') {
      vectorFile = F.vpdf;
      checks.push(...vj.checks.map((c) => ({ ...c, area: 'PDF(矢量)' })));
    } else {
      fs.rmSync(path.join(dl, F.vpdf), { force: true });
      checks.push({
        area: 'PDF(矢量)',
        name: 'vector PDF dropped; bitmap PDF is the fallback',
        status: 'PASS',
        note: true,
        detail: vj
          ? vj.checks
              .filter((c) => c.status !== 'PASS')
              .map((c) => c.detail)
              .join('; ')
          : vv.out.slice(-300),
      });
    }
  }
  // 渲染确定性：两次独立渲染的逐页 PNG 必须字节相同，否则“像素一致”无从谈起
  const ba = JSON.parse(fs.readFileSync(path.join(A, 'baseline.json'), 'utf8')),
    bb = JSON.parse(fs.readFileSync(path.join(B, 'baseline.json'), 'utf8'));
  const diff = ba.pages.filter((p, i) => p.sha256 !== bb.pages[i]?.sha256).map((p) => p.page);
  checks.push({
    area: '渲染',
    name: 'render determinism: two independent renders yield byte-identical PNGs',
    status: diff.length || ba.pages.length !== bb.pages.length ? 'BLOCK' : 'PASS',
    detail: diff.length ? `pages differ: ${diff.join(',')}` : `${ba.pages.length} pages identical`,
  });
  if (!checks.some((c) => /PowerPoint/.test(c.name)))
    checks.push({
      area: 'PPTX',
      name: 'Microsoft PowerPoint real render',
      status: 'UNVERIFIED',
      detail: 'not run in this environment (no PowerPoint); LibreOffice is a different layout engine',
    });
  // PowerPoint 证据：只在与本次可编辑 PPTX 的 SHA-256 相符时才算数
  const editSha = sha(path.join(dl, F.editable));
  let pptEvidence = null;
  if (opt('--powerpoint-evidence')) {
    try {
      const ev = JSON.parse(fs.readFileSync(path.resolve(opt('--powerpoint-evidence')), 'utf8'));
      if (ev.editable_pptx_sha256 === editSha && ev.application && ev.reviewer && ev.date) pptEvidence = ev;
    } catch {
      /* ignored: stays UNVERIFIED */
    }
  }
  for (const c of checks)
    if (c.status === 'UNVERIFIED' && kind(c) === 'powerpoint' && pptEvidence) {
      c.status = 'PASS';
      c.detail = `evidence: ${pptEvidence.application}, ${pptEvidence.reviewer}, ${pptEvidence.date}`;
    }
  const { gate, blocks, unv, disallowed, needSignoff } = decideGate({
    checks,
    allow: ALLOW,
    reviewCount: pageIds.length,
    signedOff: !!signoff,
  });
  const limitations = [
    ...unv.map((c) => ({
      kind: 'UNVERIFIED',
      area: c.area,
      name: c.name,
      detail: c.detail,
      allowed: !disallowed.includes(c),
    })),
    ...checks.filter((c) => c.note).map((c) => ({ kind: c.warn ? 'WARN' : 'NOTE', area: c.area, name: c.name, detail: c.detail })),
    ...checks
      .filter((c) => c.provisional)
      .map((c) => ({
        kind: 'UNCALIBRATED_THRESHOLD',
        area: c.area,
        name: c.name,
        detail: '阈值为 provisional、未经真实基准样本校准：本项结果只说明「未超出暂定阈值」，不构成稳定生产质量的证据（见 limits.json _governance）',
      })),
    ...(vr.downgrades || []).map((d) => ({
      kind: 'DOWNGRADE',
      area: '导出降级',
      name: `${d.id} @p${d.page}`,
      detail: d.why,
      ...d,
    })),
    ...designRep.observations.map((o) => ({
      kind: 'REVIEW_SIGNAL',
      code: o.code,
      area: '复核信号（测量事实，不是设计结论）',
      name: `${o.code} ${o.where}`,
      detail: `${o.observation}${o.evidence ? `（${o.evidence}）` : ''} → 复核：${o.review_question}`,
      pages: o.pages,
    })),
    ...(signoff
      ? [
          {
            kind: 'DESIGN_SIGNOFF',
            area: '人工签收',
            name: signoff.reviewer,
            detail: `${signoff.reviewer} @ ${signoff.date} 签收完整页面集合 ${pageIds.length} 页与整稿序列（design-report sha ${designSha.slice(0, 12)}…）`,
          },
        ]
      : needSignoff
        ? [
          {
            kind: 'HUMAN_REVIEW_PENDING',
            area: '人工签收',
            name: '--design-signoff',
            detail:
              signoffNote ||
              `未提供有效的 --design-signoff：全部 ${pageIds.length} 页与整稿序列须由人 / AI 对真实渲染审查并签收（对照 contact-sheet.png / grayscale-sheet.png）；机器不输出「好看 / 不好看」，没有复核信号也不等于合格`,
          },
        ]
        : []),
    ...(DRAFT
      ? [
          {
            kind: 'DRAFT_MODE',
            area: '设计意图',
            name: '--draft',
            detail: '以草稿口径发行：未启用 production 的 E-PENDING 阻断；不得当作正式发行',
          },
        ]
      : []),
    {
      kind: 'SCOPE',
      detail:
        '像素一致只对应同一渲染环境（同一 Chromium、视口、DPR、字体、图片、动画终态）的基准；不同设备/播放器的显示差异未验证。',
    },
    { kind: 'SCOPE', detail: '动画与转场只存在于 Web 运行时；PDF / PPTX 导出的是终态，未导出任何动画。' },
    { kind: 'SCOPE', detail: '可编辑 PPTX 与 HTML 的换行、字重、行高可能存在差异；不承诺跨渲染器 100% 一致。' },
  ];
  // 站点：deck 副本（runtime 路径改写到 ./web）+ 运行时 + assets；只在 gate≠BLOCKED 时注入下载清单
  const labels = {
    [F.vpdf]: 'PDF · 矢量（Chromium 打印，带文字层、可检索）',
    [F.pdf]: 'PDF · 像素一致图像页（文字不可选）',
    [F.image]: 'PPTX · 展示版（整页图像，不可编辑）',
    [F.editable]: 'PPTX · 可编辑（原生对象，含披露的局部栅格）',
  };
  const files = [F.pdf, ...(vectorFile ? [vectorFile] : []), F.image, F.editable].map((f) => {
    const p = path.join(dl, f);
    return {
      name: f,
      path: `downloads/${f}`,
      bytes: fs.statSync(p).size,
      sha256: sha(p),
      kind: path.extname(f).slice(1),
      label: labels[f],
    };
  });
  const pdfRep = JSON.parse(fs.readFileSync(path.join(rep, `${stem(F.pdf)}.pdf-report.json`), 'utf8'));
  const release = {
    name: slug,
    version,
    gate,
    mode: DRAFT ? 'draft' : 'production',
    design: {
      report: 'reports/design-report.json',
      sha256: designSha,
      status: designRep.status,
      review_scope_pages: pageIds,
      attention_pages: designRep.attention_list.map((r) => r.id),
      signals: designRep.observations.length,
      signed_off: !!signoff,
      // 视觉证据三维度，互不替代：生成 ≠ 渲染 ≠ 观察 ≠ 评审（见 references/review.md 一）
      visual_evidence: {
        generation: 'GENERATED',
        render: designRep.pages.every((r) => r.evidence?.render === 'RENDERED') ? 'RENDERED' : 'RENDER_FAILED',
        review: signoff ? 'REVIEWED' : signoffNote ? 'UNVERIFIED' : 'NOT_OBSERVED',
      },
      occupancy_measurement: designRep.pages.reduce((acc, r) => ((acc[r.measurements.status] = (acc[r.measurements.status] || 0) + 1), acc), {}),
    },
    verify_status: vr.status,
    powerpoint: pptEvidence ? 'PASS' : 'UNVERIFIED',
    pdf: { mode: pdfRep.mode, dpr: pdfRep.dpr, claim: pdfRep.claim },
    stats: vr.stats,
    files,
    counts: { PASS: checks.filter((c) => c.status === 'PASS').length, BLOCK: blocks.length, UNVERIFIED: unv.length },
    limitations,
    checks: checks.map(({ area, name, status, detail }) => ({
      area,
      name,
      status,
      detail: String(detail).slice(0, 400),
    })),
  };
  fs.writeFileSync(path.join(stage, 'release.json'), JSON.stringify(release, null, 2));
  fs.writeFileSync(path.join(stage, 'verify.json'), JSON.stringify({ ...vr, checks }, null, 2));
  fs.writeFileSync(
    path.join(stage, 'SHA256SUMS'),
    files.map((f) => `${f.sha256}  downloads/${f.name}`).join('\n') + '\n',
  );
  const injected =
    gate !== 'BLOCKED'
      ? `<script type="application/json" id="deck-release">${JSON.stringify({ gate, files: files.map(({ name, path: p, bytes, sha256, label }) => ({ name, path: p, bytes, sha256, label })) })}</script>`
      : '';
  fs.writeFileSync(path.join(site, 'deck.html'), siteHtml.replace(/<\/head>/i, injected + '</head>'));
  if (gate !== 'BLOCKED') {
    fs.mkdirSync(path.join(site, 'downloads'));
    for (const f of files) fs.copyFileSync(path.join(dl, f.name), path.join(site, 'downloads', f.name));
  } else fs.rmSync(dl, { recursive: true, force: true }); // BLOCKED：不留可下载文件，避免未通过门禁的产物流出
  fs.rmSync(work, { recursive: true, force: true });
  // 原子放入：旧产物先挪开，新产物到位后才删旧的；任何一步失败都还原
  const dest = gate === 'BLOCKED' && fs.existsSync(out) ? out + '.BLOCKED' : out; // BLOCKED 不得顶掉旧的合格产物
  if (dest !== out && fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
  const old = fs.existsSync(dest) ? dest + '.old-' + crypto.randomBytes(4).toString('hex') : null;
  if (old) fs.renameSync(dest, old);
  try {
    fs.renameSync(stage, dest);
  } catch (e) {
    if (old) fs.renameSync(old, dest);
    throw e;
  }
  if (old) fs.rmSync(old, { recursive: true, force: true });
  ok = true;
  console.log(
    JSON.stringify(
      {
        gate,
        out: dest,
        verify_status: vr.status,
        counts: release.counts,
        files: files.map((f) => ({ name: f.name, bytes: f.bytes, sha256: f.sha256 })),
        stats: vr.stats?.by_result,
        limitations: limitations.filter((l) => l.kind !== 'SCOPE').length,
      },
      null,
      2,
    ),
  );
  if (gate === 'BLOCKED') process.exitCode = 1;
} catch (e) {
  if (!e.handled) {
    console.error(String(e.message || e));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  if (!ok) fs.rmSync(stage, { recursive: true, force: true });
}
