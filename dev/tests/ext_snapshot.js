// 扩展图种纯函数快照：同一 spec + 固定主题 → SVG SHA-256（Node，无需浏览器）。用法：node dev/tests/ext_snapshot.js [chart-ext 路径]
const path = require('path'), crypto = require('crypto');
const ext = require(path.resolve(process.argv[2] || path.join(__dirname, '../../web/chart-ext.js')));
const CAT = ['A', 'B', 'C', 'D'], S2 = [{ id: 's1', name: '甲', values: [10, 20, 15, 30] }, { id: 's2', name: '乙', values: [8, 12, 22, 18] }];
const SPECS = {
  scatter: { kind: 'scatter', data: { series: [{ id: 's1', name: '甲', points: [{ x: 1, y: 3, r: 5, label: 'p1' }, { x: 4, y: 8, r: 20, label: 'p2' }, { x: 7, y: 5, r: 10 }] }] } },
  slope: { kind: 'slope', data: { categories: ['前', '后'], series: [{ id: 's1', name: '甲', values: [10, 20] }, { id: 's2', name: '乙', values: [8, 12] }] } },
  dumbbell: { kind: 'dumbbell', data: { categories: CAT, series: S2 } },
  waterfall: { kind: 'waterfall', data: { categories: ['起', '增', '减', '终'], series: [{ id: 's1', name: '变动', values: [50, 20, -15, 55] }], totals: [0, 3] } },
  heatmap: { kind: 'heatmap', data: { categories: CAT, rows: [{ name: 'r1', values: [1, 5, 3, 9] }, { name: 'r2', values: [4, 2, 8, 6] }], series: [{ id: 'h', name: 'h', values: [0] }] } },
  'stacked-area': { kind: 'stacked-area', data: { categories: [1, 2, 3, 4], series: S2 } },
};
const pal = ['#E0592A', '#2F6F8F', '#C9A227'], out = {};
for (const [k, s] of Object.entries(SPECS)) {
  const r = ext.render(s, { surface: '#FFFFFF', ink: '#111111', color: (id, i) => pal[i % 3], measure: (t, px) => String(t).length * px * .6, h: 360 });
  out[k] = crypto.createHash('sha256').update(r.svg).digest('hex').slice(0, 16);
}
console.log(JSON.stringify(out));
