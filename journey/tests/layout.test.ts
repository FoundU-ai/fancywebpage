import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mulberry32, U_CURVE, BANDS, BAND_TALENT, BAND_COMPANY, CITY_ALONG, bezierPoint, curvePoint, curveNormal, cityAnchor, scatter, heroIndex,
  neighborsOf, placeBuildings,
} from '../../src/journey/layout.ts';
import { HERO_ALONG } from '../../src/journey/story.ts';

const bothBands = () => [...scatter(BAND_TALENT, 320, mulberry32(1), 0), ...scatter(BAND_COMPANY, 320, mulberry32(2), 1)];

test('mulberry32 同种子同序列，值在 [0,1)', () => {
  const a = mulberry32(7), b = mulberry32(7);
  for (let i = 0; i < 20; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
});

test('bezierPoint：u=0 落 p0、u=1 落 p3、u=0.5 在正中的杯底', () => {
  assert.deepEqual(bezierPoint(U_CURVE, 0), U_CURVE.p0);
  assert.deepEqual(bezierPoint(U_CURVE, 1), U_CURVE.p3);
  const m = bezierPoint(U_CURVE, 0.5);
  assert.ok(Math.abs(m.x) < 1e-9 && m.z > 0);
});

test('U 正立：两端在上、杯底在下，左半在左、右半在右，两臂向外张', () => {
  let maxZ = -Infinity, minZ = Infinity;
  for (let i = 0; i <= 100; i++) {
    const p = bezierPoint(U_CURVE, i / 100);
    maxZ = Math.max(maxZ, p.z);
    minZ = Math.min(minZ, p.z);
    if (i < 45) assert.ok(p.x < 0, `u=${i / 100} 应在左半`);
    if (i > 55) assert.ok(p.x > 0, `u=${i / 100} 应在右半`);
  }
  const bottom = bezierPoint(U_CURVE, 0.5), tipL = bezierPoint(U_CURVE, 0), tipR = bezierPoint(U_CURVE, 1);
  assert.ok(bottom.z >= maxZ - 1e-9, '杯底是最低点');
  assert.ok(Math.abs(tipL.z - minZ) < 1e-9 && Math.abs(tipR.z - minZ) < 1e-9, '两端是最高点');
  assert.ok(bottom.z > tipL.z + 30, 'U 要够高（≥ 30）');
  assert.ok(tipR.x - tipL.x > 50, 'U 要够宽（≥ 50）');
  assert.ok(bezierPoint(U_CURVE, 0.25).x > tipL.x + 5, '左臂向内收');
  assert.ok(bezierPoint(U_CURVE, 0.75).x < tipR.x - 5, '右臂向内收');
});

test('两条带：人才带从左端起、企业带到右端止，杯底一段交叠；左橙右黄', () => {
  assert.equal(BANDS.length, 2);
  assert.equal(BAND_TALENT.from, 0);
  assert.equal(BAND_COMPANY.to, 1);
  assert.ok(BAND_TALENT.to > BAND_COMPANY.from, '两带要有交叠');
  assert.ok(BAND_COMPANY.from <= 0.5 && 0.5 <= BAND_TALENT.to, '交叠段要包住杯底');
  assert.equal(BAND_TALENT.c0, '#f46213');
  assert.equal(BAND_COMPANY.c1, '#ffe047');
});

test('curvePoint：带内进度换算到整条 U 上，两条带在交叠段里都落在杯底附近', () => {
  const a = curvePoint(BAND_TALENT, 1), b = curvePoint(BAND_COMPANY, 0);
  assert.deepEqual(a, bezierPoint(U_CURVE, BAND_TALENT.to));
  assert.deepEqual(curvePoint(BAND_COMPANY, 0.5), bezierPoint(U_CURVE, (BAND_COMPANY.from + BAND_COMPANY.to) / 2));
  assert.ok(Math.abs(a.x) < BAND_TALENT.width * 2 && Math.abs(b.x) < BAND_COMPANY.width * 2);
  assert.ok(a.z > 15 && b.z > 15, '都在杯底（z > 15）');
});

test('curveNormal 单位长，右臂上指向外侧（+x，楼群那一侧）', () => {
  const n = curveNormal(BAND_COMPANY, 0.75);
  assert.ok(Math.abs(Math.hypot(n.x, n.z) - 1) < 1e-9);
  assert.ok(n.x > 0.9);
});

test('scatter：数量、组别、带内进度、横向不超带宽，全局 u 落在本带区间内，左带的点不越过右带', () => {
  const dots = bothBands();
  assert.equal(dots.length, 640);
  assert.ok(dots.slice(0, 320).every((d) => d.group === 0) && dots.slice(320).every((d) => d.group === 1));
  for (const d of dots) {
    assert.ok(d.along >= 0 && d.along < 1);
    assert.ok(Math.abs(d.lateral) <= BANDS[d.group].width / 2 - 0.4 + 1e-9);
    assert.ok(d.u >= BANDS[d.group].from - 1e-12 && d.u <= BANDS[d.group].to + 1e-12);
  }
  assert.ok(dots.slice(0, 320).every((d) => d.x < BAND_TALENT.width * 2));
  assert.ok(dots.slice(320).every((d) => d.x > -BAND_COMPANY.width * 2));
});

test('heroIndex 取全局 u 最接近 HERO_ALONG 的点，它在人才带上', () => {
  const dots = bothBands();
  const h = heroIndex(dots, HERO_ALONG);
  const best = dots.reduce((m, d, i) => (Math.abs(d.u - HERO_ALONG) < Math.abs(dots[m].u - HERO_ALONG) ? i : m), 0);
  assert.equal(h, best);
  assert.equal(dots[h].group, 0);
});

test('neighborsOf：k 个不重复、不含自己、按距离升序', () => {
  const dots = bothBands();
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

test('cityAnchor：楼群在企业带外侧（+x），整群楼都不压带子', () => {
  const a = cityAnchor();
  const onBand = curvePoint(BAND_COMPANY, CITY_ALONG);
  const outer = onBand.x + BAND_COMPANY.width / 2;
  assert.ok(a.x > outer + 5, `anchor.x=${a.x} 应在外缘 ${outer} 之外`);
  assert.ok(Math.abs(a.z - onBand.z) < 4, '大致与带上取点同高（法线略带一点 z）');
  for (const b of placeBuildings(a, 14, mulberry32(3), 0, 8)) {
    assert.ok(b.x - b.w / 2 > outer, `楼 x=${b.x.toFixed(2)} 压到带子`);
  }
});
