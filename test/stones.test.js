const test = require('node:test');
const assert = require('node:assert');
const { room, layout, scatter, stonePath, area } = require('../src/renderer/stones');

test('each stone keeps its exact share of the map', () => {
  for (const [W, H, b] of [[1180, 720, 546], [860, 500, 384], [1700, 1000, 714]]) {
    const space = room(W, H, { r: 298, b });
    const full = area([...space.outer, ...space.inner.slice().reverse()]);
    for (const n of [1, 2, 3, 6, 12, 31]) {
      const nodes = Array.from({ length: n }, (_, i) => ({ id: i, value: 4e9 / (i + 1) ** 1.3 }));
      const total = nodes.reduce((s, d) => s + d.value, 0);
      const cells = layout(nodes, space);
      assert.strictEqual(cells.length, n);
      cells.forEach((c, i) => {
        const want = (nodes[i].value / total) * full, got = area(c.poly);
        // the gap between stones takes a little off each one
        assert.ok(Math.abs(got - want) < want * 0.08 + Math.sqrt(want) * 8, `${W}x${H}, ${n} stones, #${i}: ${got} vs ${want}`);
        assert.strictEqual(c.id, i);
        assert.ok(stonePath(c) && !stonePath(c).includes('NaN'));
      });
    }
  }
});

test('removing a stone leaves the others about where they were', () => {
  const space = room(1180, 720, { r: 298, b: 546 });
  const nodes = Array.from({ length: 20 }, (_, i) => ({ id: i, value: 4e9 / (i + 1) ** 1.3 }));
  const before = layout(nodes, space).map((c) => [c.x + c.w / 2, c.y + c.h / 2]);
  const after = layout(nodes.filter((n) => n.id !== 15), space);
  for (const c of after.slice(0, 6)) assert.ok(Math.hypot(c.x + c.w / 2 - before[c.id][0], c.y + c.h / 2 - before[c.id][1]) < 60);
});

test('nothing to draw', () => assert.deepStrictEqual(layout([], room(1180, 720, { r: 298, b: 546 })), []));

test('stars stay inside the shape, off the text, and never move', () => {
  const sky = room(1180, 720, { r: 298, b: 546 }).sky, box = { x: 400, y: 100, w: 170, h: 92 };
  const few = scatter(sky, 165, box), more = scatter(sky, 175, box);
  assert.strictEqual(few.length, 165);
  assert.strictEqual(more.length, 175);
  assert.deepStrictEqual(more.slice(0, 165), few);
  assert.ok(few.every(([x, y]) => !(x > 400 && x < 570 && y > 100 && y < 192)));
});
