import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLEAR_X,
  CLEAR_Z,
  DESKS,
  FIELD_R,
  PLAN_D,
  PLAN_W,
  ROUTE_PTS,
  STATIONS,
  WALLS,
  drawOrder,
  logoCells,
  mulberry32,
  nearestRoute,
  neighborsOf,
  routePoint,
  scatterDots,
} from '../../src/layers/layout.ts';

test('路线：首尾端点保留，弧长参数单调，routePoint 钳制', () => {
  const first = ROUTE_PTS[0];
  const last = ROUTE_PTS[ROUTE_PTS.length - 1];
  assert.deepEqual([first.x, first.z], [-21, 9.5]);
  assert.deepEqual([last.x, last.z], [0, 0]);
  for (let i = 1; i < ROUTE_PTS.length; i++) assert.ok(ROUTE_PTS[i].u > ROUTE_PTS[i - 1].u);
  assert.deepEqual(routePoint(-1), { x: first.x, z: first.z });
  assert.deepEqual(routePoint(2), { x: 0, z: 0 });
  // 沿路线走的每一步都是小步（Chaikin 切角后没有长直线段跳变）
  let prev = routePoint(0);
  for (let u = 0.01; u <= 1.0001; u += 0.01) {
    const p = routePoint(u);
    assert.ok(Math.hypot(p.x - prev.x, p.z - prev.z) < 2.5, `u=${u} 跳了`);
    prev = p;
  }
});

test('nearestRoute：工位节点都落在路线上；任意点返回 0–1；路线起点附近为 0', () => {
  for (const s of STATIONS) {
    const p = routePoint(s.u);
    assert.ok(Math.hypot(p.x - s.x, p.z - s.z) < 0.05, `工位 (${s.x}, ${s.z}) 离路线太远`);
    assert.ok(s.u >= 0 && s.u <= 1);
  }
  assert.ok(nearestRoute(-21, 9.5) < 0.02);
  assert.ok(nearestRoute(0, 0) > 0.98);
  for (let x = -30; x <= 30; x += 7) {
    for (let z = -20; z <= 20; z += 5) {
      const u = nearestRoute(x, z);
      assert.ok(u >= 0 && u <= 1);
    }
  }
});

test('平面图：墙和工位都在楼层范围内；入场次序离入口越远越晚', () => {
  for (const [x0, z0, x1, z1] of WALLS) {
    for (const [x, z] of [[x0, z0], [x1, z1]]) {
      assert.ok(Math.abs(x) <= PLAN_W / 2 && Math.abs(z) <= PLAN_D / 2, `墙 (${x},${z}) 出界`);
    }
  }
  for (const [cx, cz, w, d] of DESKS) {
    assert.ok(Math.abs(cx) + w / 2 <= PLAN_W / 2 && Math.abs(cz) + d / 2 <= PLAN_D / 2);
  }
  assert.equal(drawOrder(-21, 9.5), 0);
  assert.ok(drawOrder(15, -10) > drawOrder(-10, 5));
});

test('mulberry32：同种子同序列，值在 [0,1)', () => {
  const a = mulberry32(7);
  const b = mulberry32(7);
  for (let i = 0; i < 50; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
});

test('万点：都在圆盘内、主角脚下留空、尺寸两档', () => {
  const dots = scatterDots(4200, 11);
  assert.equal(dots.length, 4200);
  let big = 0;
  for (const d of dots) {
    assert.ok(Math.hypot(d.x, d.z) <= FIELD_R + 1e-6);
    assert.ok(d.along >= 0 && d.along <= 1);
    assert.ok(d.size >= 0.05 && d.size <= 0.3);
    if (d.size >= 0.2) big++;
  }
  assert.ok(big > 150 && big < 400, `大星数量 ${big}`);
  // 极少数点 8 次都没抽到空地外也允许，但 99% 以上必须在空地外
  const inside = dots.filter((d) => (d.x * d.x) / (CLEAR_X * CLEAR_X) + (d.z * d.z) / (CLEAR_Z * CLEAR_Z) < 1).length;
  assert.ok(inside / dots.length < 0.01, `空地内落了 ${inside} 颗`);
  // 同种子可复现
  assert.deepEqual(scatterDots(10, 11), scatterDots(10, 11));
});

test('neighborsOf：离原点最近的 k 颗，都不少于 minDist，按距离升序', () => {
  const dots = scatterDots(500, 3);
  const idx = neighborsOf(dots, 14, 9);
  assert.equal(idx.length, 14);
  const dists = idx.map((i) => Math.hypot(dots[i].x, dots[i].z));
  dists.forEach((d) => assert.ok(d >= 9));
  for (let i = 1; i < dists.length; i++) assert.ok(dists[i] >= dists[i - 1]);
  // 没有一颗 9 以外的点比选中的更近（空地边缘那几颗不够远，本就不该入选）
  const farthest = dists[dists.length - 1];
  dots.forEach((d, i) => {
    const dd = Math.hypot(d.x, d.z);
    if (!idx.includes(i) && dd >= 9) assert.ok(dd >= farthest - 1e-9);
  });
});

test('logoCells：不压在楼脚下，按离楼脚的距离升序，数量对', () => {
  const cells = logoCells(92);
  assert.equal(cells.length, 92);
  cells.forEach(({ x, z }) => {
    assert.ok(!(Math.abs(x) < PLAN_W / 2 - 0.5 && Math.abs(z) < PLAN_D / 2 + 1), `格子 (${x}, ${z}) 压在楼脚`);
  });
  for (let i = 1; i < cells.length; i++) {
    const d = (c: { x: number; z: number }) => (c.x * c.x) / (52 * 52) + ((c.z + 4) * (c.z + 4)) / (50 * 50);
    assert.ok(d(cells[i]) >= d(cells[i - 1]) - 1e-12);
  }
  // 最近的一圈先被占满，所以前几个格子都在楼脚边上
  assert.ok(Math.abs(cells[0].x) < 20 && Math.abs(cells[0].z) < 15);
});
