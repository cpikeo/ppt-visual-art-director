/* 浏览器启动的唯一入口 + 环境自检（node scripts/launch.mjs --doctor [--json]）。
   启动失败 = 环境 UNVERIFIED（退出码 4，一行 JSON，不抛堆栈）；退出码 1 只表示稿件 BLOCK。 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export const EXIT_UNVERIFIED = 4;

export function classifyLaunchError(e) {
  const m = String(e?.message || e);
  const lib = /error while loading shared libraries: (\S+?):/.exec(m)?.[1];
  if (lib) {
    return { reason: 'ENV_BROWSER_LIBS', detail: `缺系统库 ${lib}`,
      hint: 'Linux: npx playwright install --with-deps chromium（需 root），或 apt 安装 libnspr4 libnss3 libgbm1 libasound2' };
  }
  if (/Executable doesn't exist|playwright install/i.test(m)) {
    return { reason: 'ENV_BROWSER_MISSING', detail: '未安装 Chromium', hint: 'npx playwright install chromium' };
  }
  if (/sandbox|EPERM|EACCES/i.test(m)) {
    return { reason: 'ENV_BROWSER_SANDBOX', detail: '沙箱/权限限制', hint: '以非 root 运行，或检查 user namespace 权限' };
  }
  return { reason: 'ENV_BROWSER_LAUNCH', detail: m.split('\n')[0].slice(0, 200), hint: '运行 npm run doctor' };
}

export async function launchBrowser() {
  try {
    return await chromium.launch();
  } catch (e) {
    const c = classifyLaunchError(e);
    console.error(JSON.stringify({ status: 'UNVERIFIED', exit_code: EXIT_UNVERIFIED, scope: 'environment', ...c,
      note: '浏览器无法启动：环境问题，不是稿件问题；不得视为 PASS' }, null, 2));
    process.exit(EXIT_UNVERIFIED);
  }
}

async function doctor(json) {
  const PY = process.env.PYTHON || 'python3';
  const rows = [];
  const add = (required, name, ok, detail, hint) =>
    rows.push({ required, name, status: ok ? 'OK' : required ? 'UNVERIFIED' : 'MISSING(optional)', detail, ...(ok ? {} : { hint }) });
  const py = (code) => spawnSync(PY, ['-c', code], { encoding: 'utf8' });
  add(true, 'node >= 20', +process.versions.node.split('.')[0] >= 20, process.version, '安装 Node 20+');
  const v = py('import sys;print(sys.version.split()[0])');
  const [a, b] = v.stdout.trim().split('.').map(Number);
  add(true, 'python3 >= 3.10', v.status === 0 && (a > 3 || (a === 3 && b >= 10)), v.stdout.trim() || String(v.error), '安装 Python 3.10+ 或设置 PYTHON');
  for (const [mod, pipn] of [['pptx', 'python-pptx'], ['jsonschema', 'jsonschema'], ['PIL', 'Pillow'], ['lxml', 'lxml'],
    ['numpy', 'numpy'], ['pypdf', 'pypdf'], ['pypdfium2', 'pypdfium2']]) {
    const r = py(`import ${mod}`);
    add(true, `py:${pipn}`, r.status === 0, r.status === 0 ? 'import ok' : 'missing', 'pip install -r requirements.txt（PEP 668 环境请用 venv）');
  }
  try {
    const br = await chromium.launch();
    const ver = br.version();
    await br.close();
    add(true, 'chromium launch', true, ver);
  } catch (e) {
    const c = classifyLaunchError(e);
    add(true, 'chromium launch', false, `${c.reason}: ${c.detail}`, c.hint);
  }
  const so = spawnSync(process.env.SOFFICE || 'soffice', ['--version'], { encoding: 'utf8' });
  add(false, 'LibreOffice (PPTX render check)', so.status === 0, (so.stdout || '').trim() || '未安装：PPTX 真实渲染对照为 UNVERIFIED', '安装 libreoffice-impress');
  const fc = spawnSync('fc-list', [':lang=zh'], { encoding: 'utf8' });
  add(false, 'CJK font', fc.status === 0 && fc.stdout.trim().length > 0, '见 fc-list :lang=zh', 'apt install fonts-noto-cjk');
  const bad = rows.filter((r) => r.required && r.status !== 'OK');
  const status = bad.length ? 'UNVERIFIED' : 'OK';
  if (json) console.log(JSON.stringify({ status, exit_code: bad.length ? 4 : 0, checks: rows }, null, 2));
  else {
    for (const r of rows) console.log(`${r.status.padEnd(18)} ${r.required ? '[必需]' : '[可选]'} ${r.name} — ${r.detail}${r.hint ? `  → ${r.hint}` : ''}`);
    console.log(`DOCTOR ${status}${bad.length ? '（环境问题，不是稿件问题；exit 4）' : ''}`);
  }
  process.exit(bad.length ? 4 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes('--doctor')) {
  await doctor(process.argv.includes('--json'));
}
