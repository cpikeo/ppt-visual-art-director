/* 页面几何的 Node 侧镜像：规则与 model.py 的 resolve_page 完全相同（范围与默认值只读 limits.json）。
   开发仓库 dev/tests/test_page_contract.py 用同一组输入对拍两种实现，防止漂移。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const LIMITS = JSON.parse(fs.readFileSync(path.join(HERE, 'limits.json'), 'utf8'));

export function resolvePage(spec, cv = LIMITS.canvas) {
  if (spec === undefined || spec === null) return { width_px: cv.default.width_px, height_px: cv.default.height_px };
  if (typeof spec !== 'object' || Array.isArray(spec)) throw new Error('page 必须是 {width_px, height_px}');
  const out = {};
  for (const k of ['width_px', 'height_px']) {
    const v = spec[k];
    if (!Number.isInteger(v) || v < cv.min_px || v > cv.max_px)
      throw new Error(`page.${k} 必须是 ${cv.min_px}–${cv.max_px} 的整数，得到 ${JSON.stringify(v)}`);
    out[k] = v;
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  /* CLI：node page.mjs '<json|null>' → 解析结果或错误（供跨语言对拍） */
  try {
    console.log(JSON.stringify(resolvePage(JSON.parse(process.argv[2] ?? 'null'))));
  } catch (e) {
    console.log(JSON.stringify({ error: String(e.message) }));
  }
}
