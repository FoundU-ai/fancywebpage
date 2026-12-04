import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, MAIN_RIBBON, FAR_RIBBONS, curvePoint, curveBeyond, scatter, heroIndex, neighborsOf, placeBuildings } from '../../src/journey/layout.ts';
import { HERO_ALONG } from '../../src/journey/story.ts';

test('mulberry32 同种子同序列，值在 [0,1)', () => {
  const a = mulberry32(7), b = mulberry32(7);
  for (let i = 0; i < 20; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
});

test('curvePoint 端点在 x0/x1，z 不超出 zOffset±zAmp', () => {
  const p0 = curvePoint(MAIN_RIBBON, 0), p1 = curvePoint(MAIN_RIBBON, 1);
  assert.equal(p0.x, MAIN_RIBBON.x0);
  assert.equal(p1.x, MAIN_RIBBON.x1);
  for (let i = 0; i <= 50; i++) {
    const p = curvePoint(MAIN_RIBBON, i / 50);
    assert.ok(Math.abs(p.z - MAIN_RIBBON.zOffset) <= MAIN_RIBBON.zAmp + 1e-9);
  }
});

test('scatter：数量、组别、沿带均匀、横向不超带宽', () => {
  const dots = scatter(MAIN_RIBBON, 320, mulberry32(1), 0);
  assert.equal(dots.length, 320);
  assert.ok(dots.every((d) => d.group === 0));
  assert.ok(dots.every((d) => d.along >= 0 && d.along < 1));
  assert.ok(dots.every((d) => Math.abs(d.lateral) <= MAIN_RIBBON.width / 2 - 0.4 + 1e-9));
  const sorted = [...dots].map((d) => d.along).sort((x, y) => x - y);
  assert.ok(sorted[160] > 0.35 && sorted[160] < 0.65);
});

test('heroIndex 取最接近 HERO_ALONG 的点', () => {
  const dots = scatter(MAIN_RIBBON, 320, mulberry32(1), 0);
  const h = heroIndex(dots, HERO_ALONG);
  const best = dots.reduce((m, d, i) => (Math.abs(d.along - HERO_ALONG) < Math.abs(dots[m].along - HERO_ALONG) ? i : m), 0);
  assert.equal(h, best);
  assert.equal(dots[h].group, 0);
});

test('neighborsOf：k 个不重复、不含自己、按距离升序', () => {
  const dots = scatter(MAIN_RIBBON, 320, mulberry32(1), 0);
  const nb = neighborsOf(dots, 100, 4);
  assert.equal(nb.length, 4);
  assert.equal(new Set(nb).size, 4);
  assert.ok(!nb.includes(100));
  const dist = (i: number) => Math.hypot(dots[i].x - dots[100].x, dots[i].z - dots[100].z);
  assert.ok(dist(nb[0]) <= dist(nb[1]) && dist(nb[1]) <= dist(nb[2]) && dist(nb[2]) <= dist(nb[3]));
});

test('placeBuildings：order 0 离锚点最近，楼心间距不小于 1', () => {
  const b = placeBuildings({ x: 50, z: 0 }, 14, mulberry32(3), 0, 10);
  assert.equal(b.length, 14);
  assert.ok(b.every((x) => x.group === 0));
  const d = (x: (typeof b)[number]) => Math.hypot(x.x - 50, x.z);
  assert.equal(b[0].order, 0);
  for (const x of b) assert.ok(d(b[0]) <= d(x) + 1e-9);
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) assert.ok(Math.hypot(b[i].x - b[j].x, b[i].z - b[j].z) >= 1);
});

test('FAR_RIBBONS 两条，zOffset 一正一负', () => {
  assert.equal(FAR_RIBBONS.length, 2);
  assert.ok(FAR_RIBBONS.some((r) => r.zOffset > 0) && FAR_RIBBONS.some((r) => r.zOffset < 0));
});

test('curveBeyond：沿带子末端切线方向外扩 dist，距离端点恰好 dist 且 x 更大', () => {
  const end = curvePoint(MAIN_RIBBON, 1);
  const a = curveBeyond(MAIN_RIBBON, 10);
  assert.ok(Math.abs(Math.hypot(a.x - end.x, a.z - end.z) - 10) < 1e-9);
  assert.ok(a.x > end.x);
});
