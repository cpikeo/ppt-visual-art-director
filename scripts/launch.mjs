/* 浏览器启动的唯一入口：启动失败 = 环境 UNVERIFIED（退出码 4，一行 JSON，不抛堆栈）。
   退出码 1 只表示 BLOCK（稿件有问题）；环境问题不能冒充稿件问题。 */
import { chromium } from 'playwright';
export const EXIT_UNVERIFIED = 4;
export function classifyLaunchError(e) {
  const m = String(e?.message || e), lib = /error while loading shared libraries: (\S+?):/.exec(m)?.[1];
  if (lib) return { reason: 'ENV_BROWSER_LIBS', detail: `缺系统库 ${lib}`, hint: 'Linux: npx playwright install --with-deps chromium（需 root），或 apt 安装 libnspr4 libnss3 libgbm1 libasound2 等' };
  if (/Executable doesn't exist|browserType\.launch.*executable|playwright install/i.test(m)) return { reason: 'ENV_BROWSER_MISSING', detail: '未安装 Chromium', hint: 'npx playwright install chromium' };
  if (/sandbox|EPERM|EACCES|No usable sandbox/i.test(m)) return { reason: 'ENV_BROWSER_SANDBOX', detail: '沙箱/权限限制', hint: '在容器内以非 root 运行，或检查 user namespace 权限' };
  return { reason: 'ENV_BROWSER_LAUNCH', detail: m.split('\n')[0].slice(0, 200), hint: '运行 npm run doctor 查看环境自检' };
}
export async function launchBrowser() {
  try { return await chromium.launch(); }
  catch (e) {
    const c = classifyLaunchError(e);
    console.error(JSON.stringify({ status: 'UNVERIFIED', exit_code: EXIT_UNVERIFIED, scope: 'environment', ...c, note: '浏览器无法启动：这是环境问题，不是稿件问题；不得视为 PASS' }, null, 2));
    process.exit(EXIT_UNVERIFIED);
  }
}
