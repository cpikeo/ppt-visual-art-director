#!/usr/bin/env node
/* 契约生成器：把 scripts/limits.json 里浏览器端必须知道的那一部分写进 web/ 的“生成块”。
   浏览器读不到 limits.json，所以不手抄：改数值只改 limits.json，然后 `npm run contract`。
   用法：node scripts/gen_contract.mjs          重新生成（原地替换生成块）
         node scripts/gen_contract.mjs --check  只比对，漂移则退出码 1（release 与 CI 使用）
   生成块以 `>>> GENERATED … <<< GENERATED` 标记，禁止手改；块外的代码是手写的。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const L = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/limits.json'), 'utf8'));
const J = (v) => JSON.stringify(v, null, 1);

export const BLOCKS = {
  'web/chart.js': {
    name: 'DK_CONTRACT',
    body: () => `window.DK_CONTRACT = ${J({
      dark_luminance: L.contrast.dark_background_luminance,
      color: { luma: L.color.luma, srgb_linear_threshold: L.color.srgb_linear_threshold },
      page: { ...L.canvas, px_per_in: L.canvas.px_per_in },
      contract: L.chart.contract,
      deemphasis: L.chart.deemphasis,
      palette: L.defaults.palette,
      style: L.chart.style,
      font_pt: L.chart.font_pt,
    })};`,
  },
  'web/deck.js': {
    name: 'DK_PAGE',
    body: () => `const DK_PAGE = ${J({ min_px: L.canvas.min_px, max_px: L.canvas.max_px, default: L.canvas.default })};`,
  },
};

const wrap = (name, body) =>
  `/* >>> GENERATED ${name}：由 scripts/gen_contract.mjs 从 scripts/limits.json 生成，禁止手改（改 limits.json 后运行 npm run contract） */\n${body}\n/* <<< GENERATED ${name} */`;
const RE = (name) => new RegExp(`/\\* >>> (?:GENERATED ${name}|${name})[\\s\\S]*?/\\* <<< (?:GENERATED ${name}|${name}) \\*/`);

export function run(check) {
  const drift = [];
  for (const [rel, { name, body }] of Object.entries(BLOCKS)) {
    const file = path.join(ROOT, rel);
    const cur = fs.readFileSync(file, 'utf8');
    if (!RE(name).test(cur)) { drift.push(`${rel}: 缺少 ${name} 生成块标记`); continue; }
    const next = cur.replace(RE(name), () => wrap(name, body()));
    if (next !== cur) { if (check) drift.push(`${rel}: ${name} 与 limits.json 不一致`); else fs.writeFileSync(file, next); }
  }
  return drift;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const drift = run(check);
  if (drift.length) { console.error(drift.join('\n')); process.exit(1); }
  console.log(check ? 'CONTRACT OK：web/ 生成块与 limits.json 一致' : '已生成 web/ 契约块');
}
