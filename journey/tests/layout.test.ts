import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mulberry32, U_CURVE, BANDS, BAND_TALENT, BAND_COMPANY, CITY_ALONG, bezierPoint, curvePoint, curveNormal, cityAnchor, scatter, bandHalf, tipness,
  dotWeight, pickHero, neighborsOf, placeBuildings,
} from '../../src/journey/layout.ts';
import { HERO_ALONG } from '../../src/journey/story.ts';

const bothBands = () => [...scatter(BAND_TALENT, 1400, mulberry32(1), 0), ...scatter(BAND_COMPANY, 1400, mulberry32(2), 1)];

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
  assert.ok(Math.abs(a.x) < BAND_TALENT.core * 2 && Math.abs(b.x) < BAND_COMPANY.core * 2);
  assert.ok(a.z > 15 && b.z > 15, '都在杯底（z > 15）');
});

test('curveNormal 单位长，右臂上指向外侧（+x，楼群那一侧）', () => {
  const n = curveNormal(BAND_COMPANY, 0.75);
  assert.ok(Math.abs(Math.hypot(n.x, n.z) - 1) < 1e-9);
  assert.ok(n.x > 0.9);
});

test('bandHalf：杯底一头收拢到 core、开口一头散到 flare，越靠开口越宽，开口端是杯底端的 2.5 倍以上', () => {
  for (const s of BANDS) {
    const cup = s.tip === 0 ? 1 : 0;
    assert.ok(Math.abs(bandHalf(s, cup) - s.core) < 1e-9, '杯底一头 = core');
    assert.ok(Math.abs(bandHalf(s, s.tip) - s.flare) < 1e-9, '开口一头 = flare');
    assert.ok(bandHalf(s, s.tip) >= bandHalf(s, cup) * 2.5, '两头要散得开');
    assert.equal(tipness(s, s.tip), 1);
    assert.equal(tipness(s, cup), 0);
    for (let a = 0.02; a <= 1; a += 0.02) {
      const w0 = bandHalf(s, a - 0.02);
      const w1 = bandHalf(s, a);
      assert.ok(s.tip === 1 ? w1 >= w0 - 1e-12 : w1 <= w0 + 1e-12, `along=${a} 半宽应随开口端单调`);
    }
  }
});

test('scatter：数量、组别、带内进度、横向不超该处的半宽，全局 u 落在本带区间内，左带的点不越过右带', () => {
  const dots = bothBands();
  assert.equal(dots.length, 2800);
  assert.ok(dots.slice(0, 1400).every((d) => d.group === 0) && dots.slice(1400).every((d) => d.group === 1));
  for (const d of dots) {
    assert.ok(d.along >= 0 && d.along < 1);
    assert.ok(Math.abs(d.lateral) <= bandHalf(BANDS[d.group], d.along) + 1e-9);
    assert.ok(d.u >= BANDS[d.group].from - 1e-12 && d.u <= BANDS[d.group].to + 1e-12);
    assert.ok(d.weight > 0 && d.weight <= 1, `weight=${d.weight}`);
    assert.ok(d.size > 0, `size=${d.size}`);
  }
  assert.ok(dots.slice(0, 1400).every((d) => d.x < curvePoint(BAND_TALENT, 1).x + BAND_TALENT.core + 1));
  assert.ok(dots.slice(1400).every((d) => d.x > curvePoint(BAND_COMPANY, 0).x - BAND_COMPANY.core - 1));
});

test('scatter：银河带的截面——一半左右挤在中线内侧 1/4，外侧稀；开口一头散得比杯底一头宽得多', () => {
  const dots = scatter(BAND_TALENT, 1400, mulberry32(1), 0);
  const frac = dots.map((d) => Math.abs(d.lateral) / bandHalf(BAND_TALENT, d.along));
  const inner = frac.filter((f) => f < 0.25).length / frac.length;
  const outer = frac.filter((f) => f > 0.75).length / frac.length;
  assert.ok(inner > 0.42 && inner < 0.58, `中线内侧 1/4 占 ${inner.toFixed(3)}`);
  assert.ok(outer < 0.2, `外侧 1/4 占 ${outer.toFixed(3)}`);
  const tip = dots.filter((d) => d.along < 0.12).map((d) => Math.abs(d.lateral));
  const cup = dots.filter((d) => d.along > 0.88).map((d) => Math.abs(d.lateral));
  assert.ok(Math.max(...tip) > Math.max(...cup) * 1.8, '开口一头要散得开');
  // 开口一头更稀：同样多的点摊在更宽的带上（每单位长度的点数相同、带宽翻倍以上）
  const avgHalf = (list: typeof dots) => list.reduce((s, d) => s + bandHalf(BAND_TALENT, d.along), 0) / list.length;
  assert.ok(avgHalf(dots.filter((d) => d.along < 0.12)) > avgHalf(dots.filter((d) => d.along > 0.88)) * 2);
});

test('dotWeight：个头大的更亮；离中线越远、越靠开口端越淡；范围 (0, 1]，杯底中线上的最大星为 1', () => {
  const s = BAND_TALENT; // 人才带的开口端在 along=0
  assert.ok(dotWeight(s, 0.1, 0, 1) < dotWeight(s, 0.9, 0, 1) * 0.6, '开口端要淡得多');
  assert.ok(dotWeight(s, 0.3, 0.9, 0.7) < dotWeight(s, 0.3, 0.1, 0.7), '边缘更淡');
  assert.ok(dotWeight(s, 0.3, 0.2, 0.9) > dotWeight(s, 0.3, 0.2, 0.3), '大星更亮');
  assert.equal(dotWeight(s, 1, 0, 1), 1);
  for (const along of [0, 0.3, 0.7, 1]) for (const lat of [0, 0.5, 1]) for (const seed of [0.01, 0.5, 1]) {
    const w = dotWeight(s, along, lat, seed);
    assert.ok(w > 0 && w <= 1, `along=${along} lat=${lat} seed=${seed} → ${w}`);
  }
});

test('pickHero：主角是中线附近的大星，全局 u 最接近 HERO_ALONG，在人才带上', () => {
  const dots = bothBands();
  const h = pickHero(dots, HERO_ALONG);
  const d = dots[h];
  assert.equal(d.group, 0);
  assert.ok(d.size >= 1, `size=${d.size}`);
  assert.ok(Math.abs(d.lateral) <= bandHalf(BAND_TALENT, d.along) * 0.3, `lateral=${d.lateral}`);
  const isCoreStar = (x: (typeof dots)[number]) => x.size >= 1 && Math.abs(x.lateral) <= bandHalf(BANDS[x.group], x.along) * 0.3;
  const cands = dots.map((x, i) => ({ i, x })).filter(({ x }) => isCoreStar(x));
  assert.ok(cands.length > 50, '中线大星要够多');
  const best = cands.reduce((m, c) => (Math.abs(c.x.u - HERO_ALONG) < Math.abs(dots[m].u - HERO_ALONG) ? c.i : m), cands[0].i);
  assert.equal(h, best);
  assert.ok(Math.abs(d.u - HERO_ALONG) < 0.02, `离目标 ${Math.abs(d.u - HERO_ALONG)}`);
  // 主角的连线要凑得出 4 颗看得见的星（主角在开口端附近，那一带本来就淡）
  assert.equal(neighborsOf(dots, h, 4, 2.5, 0.4).length, 4);
});

test('neighborsOf：k 个不重复、不含自己、按距离升序；可要求最少距离与最低分量', () => {
  const dots = bothBands();
  const nb = neighborsOf(dots, 100, 4, 2.5, 0.5);
  assert.equal(nb.length, 4);
  assert.equal(new Set(nb).size, 4);
  assert.ok(!nb.includes(100));
  const dist = (i: number) => Math.hypot(dots[i].x - dots[100].x, dots[i].z - dots[100].z);
  assert.ok(dist(nb[0]) <= dist(nb[1]) && dist(nb[1]) <= dist(nb[2]) && dist(nb[2]) <= dist(nb[3]));
  for (const i of nb) assert.ok(dist(i) >= 2.5 && dots[i].weight >= 0.5, `i=${i} dist=${dist(i)} w=${dots[i].weight}`);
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

test('cityAnchor：楼群在企业带外侧（+x），整群楼都不压散开的带子', () => {
  const a = cityAnchor();
  const onBand = curvePoint(BAND_COMPANY, CITY_ALONG);
  const outer = onBand.x + bandHalf(BAND_COMPANY, CITY_ALONG);
  assert.ok(a.x > outer + 5, `anchor.x=${a.x} 应在外缘 ${outer} 之外`);
  assert.ok(Math.abs(a.z - onBand.z) < 7, '大致与带上取点同高（法线略带一点 z）');
  for (const b of placeBuildings(a, 14, mulberry32(3), 0, 8)) {
    assert.ok(b.x - b.w / 2 > outer, `楼 x=${b.x.toFixed(2)} 压到带子`);
  }
});
