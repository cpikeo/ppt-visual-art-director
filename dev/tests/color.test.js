// node --test dev/tests   —— 12 个种子：冷暖相反、ΔL* ≥ 40、事件色对比 ≥ 3:1、分类色板对自己的 audit 达标（CVD 不足者必须登记 needs_direct_label）
const test = require('node:test'), assert = require('node:assert');
const C = require('../../web/color.js');
const SEEDS = { warm1: '#E8743B', warm2: '#C8102E', warm3: '#F2A900', cool1: '#0B5FFF', cool2: '#1F8A70', cool3: '#6A4CFF', neutral1: '#8A7F72', neutral2: '#6B7785', vivid1: '#FF2D87', vivid2: '#00C2FF', low1: '#7C6F64', low2: '#5E6E6A' };
for (const [name, brand] of Object.entries(SEEDS)) test('derive ' + name, () => {
  const r = C.derive({ brand }), [, c0, h0] = C.toOklch(brand);
  for (const m of ['dark', 'light']) {
    const t = r[m], [, wc, wh] = C.toOklch(t.world.bg);
    assert.ok(C.dL(t.world.bg, t.world.ink) >= 40, `${m} bg↔ink ΔL*`);
    assert.ok(C.contrast(t.event.accent, t.world.bg) >= 3, `${m} 事件色 ≥ 3:1`);
    assert.ok(wc <= .03, `${m} 世界层低彩`);
    if (c0 >= .03) assert.notStrictEqual(C.warm(wh), C.warm(h0), `${m} 世界与事件冷暖相反（world ${wh.toFixed(0)}° / brand ${h0.toFixed(0)}°）`);
    const cat = t.data.categorical, ser = cat.map((color, i) => ({ id: 's' + i, color, direct_label: true }));
    cat.forEach((c, i) => assert.ok(C.contrast(c, t.world.bg) >= 3, `${m} 分类色 ${i} ≥ 3:1`));
    const bad = C.audit(cat.map((color, i) => ({ id: 's' + i, color })), t.world.bg).filter((x) => x.code !== 'MUTED-NEEDS-LABEL');
    assert.ok(bad.every((x) => x.code.startsWith('CVD-')), `${m} 只允许 CVD 兜底项：` + JSON.stringify(bad.filter((x) => !x.code.startsWith('CVD-'))));
    assert.strictEqual(bad.length > 0, t.data.needs_direct_label.length > 0, `${m} needs_direct_label 与 audit 一致`);
    assert.deepStrictEqual(C.audit(ser, t.world.bg), [], `${m} 全直标后 audit 通过`);
  }
  assert.ok(C.dL(r.dark.world.bg, r.light.world.bg) >= 40, '深浅场 ΔL* ≥ 40');
  assert.strictEqual(r.dark.event.accent === brand.toUpperCase() || r.light.event.accent === brand.toUpperCase(), true, '至少一侧保留品牌硬值');
});
test('samples / material 入口', () => {
  assert.ok(C.derive({ samples: ['#C8602A', '#D98A4E', '#8A4A22'] }).dark.event.accent);
  assert.ok(C.derive({ material: 'concrete' }).light.world.bg); assert.strictEqual(C.derive({}), null);
});
