// color_map 键语义（id 优先、name 兜底）、深浅孪生按底面取色、主系列 ≥ 3:1 自动调整、排序、扩展图取到浅场色值
const test = require('node:test'), assert = require('node:assert');
const C = require('../../web/color.js'), K = require('../../web/chart-core.js'), E = require('../../web/chart-ext.js');
const LIGHT = '#F5F7FA', DARK = '#0F141A';
const twin = { dark: { ret: '#F79E76', m1: '#8FA3B8' }, light: { ret: '#B8461A', m1: '#4F6A86' } };
const entries = [{ id: 'ret', name: '零售' }, { id: 'm1', name: '线上' }];
test('孪生映射：浅色页取浅场值，深色页取深场值', () => {
  assert.deepStrictEqual(K.resolveColors({ entries, map: K.pickTwin(twin, LIGHT), surface: LIGHT }).colors, { ret: '#B8461A', m1: '#4F6A86' });
  assert.deepStrictEqual(K.resolveColors({ entries, map: K.pickTwin(twin, DARK), surface: DARK }).colors, { ret: '#F79E76', m1: '#8FA3B8' });
});
test('color_map：id 命中；缺 id 用 name 兜底；id 优先于 name', () => {
  const byId = K.resolveColors({ entries, explicit: { ret: '#B8461A', m1: '#4F6A86' }, surface: LIGHT }).colors;
  const byName = K.resolveColors({ entries: [{ name: '零售' }, { name: '线上' }], explicit: { 零售: '#B8461A', 线上: '#4F6A86' }, surface: LIGHT }).colors;
  assert.deepStrictEqual(Object.values(byId), Object.values(byName));
  assert.strictEqual(K.resolveColors({ entries: [{ id: 'ret', name: '零售' }], explicit: { ret: '#B8461A', 零售: '#1F3A5F' }, surface: LIGHT }).colors.ret, '#B8461A');
});
test('主系列对底面不足 3:1 自动调整；退让色 ≥ 1.5:1', () => {
  const r = K.resolveColors({ entries: [{ id: 'a', name: 'a' }], explicit: { a: '#C9D6E2' }, surface: LIGHT });
  assert.ok(C.contrast(r.colors.a, LIGHT) >= 3 && r.fixed.length === 1);
  assert.ok(C.contrast(K.mute('#B8461A', LIGHT), LIGHT) >= C.CHECK.muted);
});
test('缺 id 且映射不含 name → issues', () => { assert.ok(K.resolveColors({ entries: [{ name: 'x' }], map: { ret: '#B8461A' }, surface: LIGHT }).issues.length === 1); });
test('扩展图（line 类）在浅色页取到浅场色值', () => {
  const RC = K.resolveColors({ entries: [{ id: 'ret', name: '零售' }, { id: 'm1', name: '线上' }], map: K.pickTwin(twin, LIGHT), surface: LIGHT });
  const out = E.render({ kind: 'slope', data: { categories: ['前', '后'], series: [{ id: 'ret', name: '零售', values: [10, 20] }, { id: 'm1', name: '线上', values: [8, 12] }] } }, { surface: LIGHT, ink: '#111', color: (id) => RC.colors[id], measure: (s, px) => s.length * px * .6, h: 360 });
  assert.deepStrictEqual(out.resolved.color_map, { ret: '#B8461A', m1: '#4F6A86' });
  assert.ok(out.svg.includes('#B8461A') && !out.svg.includes('#F79E76'));
});
test('sort：bar 默认降序；时间序列、line 不动；null 排末', () => {
  const mk = (kind, cats, v, extra) => ({ kind, ...extra, data: { categories: cats, series: [{ values: v }] } });
  assert.deepStrictEqual(K.sortOrder(mk('bar', ['a', 'b', 'c'], [1, 3, 2]), ['a', 'b', 'c'], [{ values: [1, 3, 2] }]).order, [1, 2, 0]);
  assert.deepStrictEqual(K.sortOrder(mk('bar', ['2021', '2022', '2023'], [1, 3, 2]), ['2021', '2022', '2023'], [{ values: [1, 3, 2] }]).order, [0, 1, 2]);
  assert.deepStrictEqual(K.sortOrder(mk('line', ['a', 'b'], [1, 3]), ['a', 'b'], [{ values: [1, 3] }]).order, [0, 1]);
  assert.deepStrictEqual(K.sortOrder(mk('bar', ['a', 'b', 'c'], [null, 3, 2]), ['a', 'b', 'c'], [{ values: [null, 3, 2] }]).order, [1, 2, 0]);
});
test('niceTicks / scale / fmt 共享实现', () => {
  assert.deepStrictEqual(K.niceTicks(0, 37).ticks, [0, 10, 20, 30, 40]);
  assert.strictEqual(K.fmt(-12345.6, 1, { unit: '%' }), '−12,345.6%'); assert.strictEqual(K.fmt(120000, 0, { zh: true }), '12万');
});
