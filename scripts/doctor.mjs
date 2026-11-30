#!/usr/bin/env node
/* 环境自检：node scripts/doctor.mjs [--json]
   退出码：0 = 必需项全部就绪；4 = 必需项无法确认（环境 UNVERIFIED，不是稿件 BLOCK）。可选项缺失只写 note，不改退出码。 */
import { spawnSync } from 'node:child_process';
import { launchBrowser, classifyLaunchError } from './launch.mjs';
import { chromium } from 'playwright';
const rows = [], add = (required, name, ok, detail, hint) => rows.push({ required, name, status: ok ? 'OK' : required ? 'UNVERIFIED' : 'MISSING(optional)', detail, ...(ok ? {} : { hint }) });
const PY = process.env.PYTHON || 'python3';
add(true, 'node >= 20', +process.versions.node.split('.')[0] >= 20, process.version, '安装 Node 20+');
const py = (code) => spawnSync(PY, ['-c', code], { encoding: 'utf8' });
const v = py('import sys;print(sys.version.split()[0])'); add(true, 'python3 >= 3.10', v.status === 0 && (() => { const [a, b] = v.stdout.trim().split('.').map(Number); return a > 3 || (a === 3 && b >= 10); })(), v.stdout.trim() || String(v.error), '安装 Python 3.10+ 或设置 PYTHON');
for (const [mod, pipn] of [['pptx', 'python-pptx'], ['jsonschema', 'jsonschema'], ['PIL', 'Pillow'], ['lxml', 'lxml']]) { const r = py(`import ${mod}`); add(true, `py:${pipn}`, r.status === 0, r.status === 0 ? 'import ok' : (r.stderr.trim().split('\n').pop() || 'missing'), 'pip install -r requirements.txt'); }
for (const [mod, pipn, why] of [['numpy', 'numpy', '像素/SSIM 比对（BSD）'], ['pypdf', 'pypdf', '无损封装核验与 PDF 文字层（BSD）'], ['pymupdf', 'PyMuPDF', '可选：PDF 渲染交叉验证（AGPL-3.0；合规不允许则不装）']]) { const r = py(`import ${mod}`); add(mod === 'numpy' ? true : false, `py:${pipn}`, r.status === 0, r.status === 0 ? 'import ok' : why, `pip install ${pipn}`); }
try { const b = await chromium.launch(); const ver = b.version(); await b.close(); add(true, 'chromium launch', true, ver); } catch (e) { const c = classifyLaunchError(e); add(true, 'chromium launch', false, `${c.reason}: ${c.detail}`, c.hint); }
const so = spawnSync(process.env.SOFFICE || 'soffice', ['--version'], { encoding: 'utf8' }); add(false, 'LibreOffice (PPTX render check)', so.status === 0, (so.stdout || '').trim() || '未安装：PPTX 真实渲染对照将是 UNVERIFIED，需 --allow-unverified libreoffice', '安装 libreoffice-impress');
const fc = spawnSync('fc-list', [':lang=zh'], { encoding: 'utf8' }); add(false, 'CJK font', fc.status === 0 && fc.stdout.trim().length > 0, fc.status === 0 && fc.stdout.trim() ? fc.stdout.split('\n')[0].split(':')[1]?.trim() : '未找到中文字体', 'apt install fonts-noto-cjk');
const bad = rows.filter((r) => r.required && r.status !== 'OK'), status = bad.length ? 'UNVERIFIED' : 'OK';
if (process.argv.includes('--json')) console.log(JSON.stringify({ status, exit_code: bad.length ? 4 : 0, checks: rows }, null, 2));
else { for (const r of rows) console.log(`${r.status.padEnd(18)} ${r.required ? '[必需]' : '[可选]'} ${r.name} — ${r.detail}${r.hint ? `  → ${r.hint}` : ''}`); console.log(`DOCTOR ${status}${bad.length ? '（环境问题，不是稿件问题；exit 4）' : ''}`); }
process.exit(bad.length ? 4 : 0);
