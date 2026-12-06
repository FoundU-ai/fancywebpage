import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FLOOR_H,
  HERO_START_Y,
  HERO_TOP_Y,
  ORBIT_Y,
  SECTIONS,
  TOWER_FLOORS,
  ballAt,
  cameraAt,
  copyAt,
  heroAt,
  logosAt,
  narrowOf,
  planAt,
  sectionIndex,
  sectionRest,
  towerAt,
} from '../../src/layers/story.ts';
import { routePoint } from '../../src/layers/layout.ts';

const ASPECTS = [0.46, 0.75, 1, 1.6, 2.2];

test('四段首尾相接，从 0 到 1', () => {
  assert.equal(SECTIONS[0].a, 0);
  assert.equal(SECTIONS[SECTIONS.length - 1].b, 1);
  for (let i = 1; i < SECTIONS.length; i++) assert.equal(SECTIONS[i].a, SECTIONS[i - 1].b);
});

test('sectionIndex：每段左闭右开，1 归最后一段', () => {
  SECTIONS.forEach((s, i) => {
    assert.equal(sectionIndex(s.a), i);
    if (i < SECTIONS.length - 1) assert.equal(sectionIndex(s.b), i + 1);
  });
  assert.equal(sectionIndex(1), SECTIONS.length - 1);
  assert.equal(sectionIndex(-5), 0);
});

test('sectionRest：前三段落在段内，最后一段是终态', () => {
  for (let i = 0; i < SECTIONS.length; i++) {
    const s = SECTIONS[i];
    const r = sectionRest(i);
    assert.ok(r >= s.a && r <= s.b, `第 ${i} 段落点 ${r} 不在 [${s.a}, ${s.b}]`);
    assert.equal(sectionIndex(r), i);
  }
  assert.equal(sectionRest(SECTIONS.length - 1), 1);
  assert.equal(sectionRest(-3), sectionRest(0));
  assert.equal(sectionRest(99), 1);
});

test('narrowOf：宽屏 0、竖屏 1、坏比例按横屏算', () => {
  assert.equal(narrowOf(1.6), 0);
  assert.equal(narrowOf(1.2), 0);
  assert.equal(narrowOf(0.5), 1);
  assert.ok(narrowOf(0.85) > 0.4 && narrowOf(0.85) < 0.6);
  // 坏比例（0 / NaN）按 1:1 算，不抛错
  assert.equal(narrowOf(0), narrowOf(1));
  assert.equal(narrowOf(NaN), narrowOf(1));
});

test('cameraAt：全程、各种比例都有限；首尾帧等于关键帧；竖屏退得更远', () => {
  for (const aspect of ASPECTS) {
    for (let t = 0; t <= 1.0001; t += 0.01) {
      const c = cameraAt(t, aspect);
      for (const v of Object.values(c)) assert.ok(Number.isFinite(v), `t=${t} aspect=${aspect}`);
    }
    const c0 = cameraAt(0, aspect);
    const c1 = cameraAt(1, aspect);
    assert.ok(Number.isFinite(c0.px) && Number.isFinite(c1.px));
    // 竖屏：注视点回到中线
    if (aspect <= 0.5) {
      assert.ok(cameraAt(0.7, aspect).lx === 0, '竖屏注视点回到中线');
      const wide = cameraAt(0.7, 1.6);
      const tall = cameraAt(0.7, aspect);
      const dist = (c: { px: number; py: number; pz: number; lx: number; ly: number; lz: number }) =>
        Math.hypot(c.px - c.lx, c.py - c.ly, c.pz - c.lz);
      assert.ok(dist(tall) > dist(wide) * 1.5, '竖屏镜头应沿视线退远');
    }
  }
  // 镜头连续：关键帧两侧取值一致（段与段之间不会跳）
  for (const k of [0.2, 0.3, 0.52, 0.62, 0.78, 0.84, 0.96]) {
    const a = cameraAt(k - 1e-6, 1.6);
    const b = cameraAt(k + 1e-6, 1.6);
    const jump = Math.hypot(a.px - b.px, a.py - b.py, a.pz - b.pz, a.lx - b.lx, a.ly - b.ly, a.lz - b.lz);
    assert.ok(jump < 1e-3, `关键帧 t=${k} 两侧跳了 ${jump}`);
  }
  // 每 1% 的位移有上限：最大的一段是 0.78→0.84 从 3/4 视角甩到俯瞰，峰值约 13
  let prev = cameraAt(0, 1.6);
  for (let t = 0.01; t <= 1.0001; t += 0.01) {
    const c = cameraAt(t, 1.6);
    const jump = Math.hypot(c.px - prev.px, c.py - prev.py, c.pz - prev.pz);
    assert.ok(jump < 14, `t=${t.toFixed(2)} 镜头跳了 ${jump.toFixed(2)}`);
    prev = c;
  }
});

test('heroAt：起点在原点；业务段贴着路线走；组织段升到楼顶；品牌段停在环中心', () => {
  const h0 = heroAt(0, 5, false);
  assert.equal(h0.x, 0);
  assert.equal(h0.z, 0);
  assert.equal(h0.y, HERO_START_Y);
  for (let t = 0.37; t <= 0.55; t += 0.01) {
    const h = heroAt(t, 5, false);
    const p = routePoint((t - 0.37) / 0.18);
    assert.ok(Math.abs(h.x - p.x) < 1e-9 && Math.abs(h.z - p.z) < 1e-9, `t=${t} 不在路线上`);
    assert.equal(h.y, 0.4);
  }
  assert.ok(Math.abs(heroAt(0.78, 5, false).y - HERO_TOP_Y) < 1e-9);
  assert.equal(heroAt(0.9, 5, false).y, ORBIT_Y);
  for (let t = 0; t <= 1; t += 0.02) {
    const h = heroAt(t, 5, false);
    assert.ok(h.core >= 0 && h.core <= 1 && h.halo >= 0 && h.halo <= 1, `t=${t} 亮度越界`);
  }
  // 开场点亮：没到时间不亮，滚过去就亮；降级模式下直接亮
  assert.equal(heroAt(0, 0, false).core, 0);
  assert.equal(heroAt(0, 0, true).core, 1);
  assert.ok(heroAt(0.2, 0, false).core > 0);
});

test('towerAt：第 3 段里楼层一层接一层长出来，光点到顶时整栋亮', () => {
  const start = towerAt(0.54, 0.4);
  for (let i = 1; i <= TOWER_FLOORS; i++) assert.equal(start[i].rise, 0);
  assert.equal(start[0].rise, 1, '平面图是第 0 层，一直在');
  const done = towerAt(0.78, HERO_TOP_Y);
  for (let i = 1; i <= TOWER_FLOORS; i++) {
    assert.equal(done[i].rise, 1);
    assert.equal(done[i].lit, 1);
  }
  // 中途：楼层从下往上依次就位，下面的比上面的先长
  const mid = towerAt(0.66, 7);
  assert.equal(mid[1].rise, 1);
  assert.ok(mid[2].rise >= mid[3].rise && mid[3].rise >= mid[4].rise);
  // 光点只到第 2 层：第 1、2 层亮，第 4 层没亮
  const h = towerAt(0.7, 2 * FLOOR_H);
  assert.equal(h[1].lit, 1);
  assert.equal(h[4].lit, 0);
  // 品牌段整栋楼淡出
  assert.equal(towerAt(0.9, HERO_TOP_Y)[1].alpha, 0);
});

test('planAt / logosAt：各自的进度单调、先地面后环绕再开洞', () => {
  let prevDraw = -1;
  let prevHead = -1;
  for (let t = 0; t <= 1; t += 0.01) {
    const p = planAt(t);
    assert.ok(p.draw >= prevDraw && p.head >= prevHead);
    prevDraw = p.draw;
    prevHead = p.head;
  }
  assert.equal(planAt(0.27).draw, 0);
  assert.equal(planAt(0.355).draw, 1);
  assert.equal(planAt(0.885).fade, 0);
  assert.equal(logosAt(0.895).mode, 0);
  assert.equal(logosAt(0.965).mode, 1);
  assert.equal(logosAt(0.955).hole, 0);
  assert.equal(logosAt(0.975).hole, 1);
  // 标题等环成形、洞开了才出
  const p4 = (t: number) => (t - SECTIONS[3].a) / (SECTIONS[3].b - SECTIONS[3].a);
  assert.equal(copyAt(0.95, 5, false)[3].o, 0);
  assert.equal(copyAt(1, 5, false)[3].o, 1);
  assert.ok(p4(0.974) > 0.88);
});

test('ballAt：洞没开球就不在；洞开了在屏幕正中浮现；横屏直径约 450（短边的 25%）、竖屏按短边算更大', () => {
  assert.equal(ballAt(0.95, 1440, 900).o, 0);
  const b = ballAt(1, 1440, 900);
  assert.equal(b.o, 1);
  assert.equal(b.x, 720);
  assert.equal(b.y, 450);
  assert.ok(b.r > 220 && b.r < 230, `横屏半径 ${b.r}`);
  const p = ballAt(1, 390, 844);
  assert.equal(p.x, 195);
  assert.equal(p.y, 422);
  assert.ok(p.r > 125 && p.r < 133, `竖屏半径 ${p.r}`);
  // 浮现过程中透明度只增不减；浮现时略微放大
  let prev = -1;
  for (let t = 0.9; t <= 1; t += 0.005) {
    const s = ballAt(t, 1440, 900);
    assert.ok(s.o >= prev, `t=${t} 透明度回落`);
    prev = s.o;
  }
  assert.ok(ballAt(0.96, 1440, 900).r < b.r);
  // 坏尺寸不抛错
  const z = ballAt(1, 0, 0);
  assert.ok(Number.isFinite(z.r) && z.r === 0);
});

test('copyAt：每段落点处只有这一段的文案在场；段与段之间有交接空档', () => {
  for (let i = 1; i < SECTIONS.length - 1; i++) {
    const states = copyAt(sectionRest(i), 5, false);
    states.forEach((s, j) => {
      if (j === i) assert.ok(s.o > 0.9, `第 ${i} 段落点处自己的文案应可见（o=${s.o}）`);
      else assert.equal(s.o, 0, `第 ${i} 段落点处第 ${j} 段文案不应可见`);
    });
  }
  // 开场：第一块靠时间淡入
  assert.equal(copyAt(0, 0, false)[0].o, 0);
  assert.equal(copyAt(0, 5, false)[0].o, 1);
  assert.equal(copyAt(0, 0, true)[0].o, 1);
  // 全程透明度不越界
  for (let t = 0; t <= 1; t += 0.02) {
    for (const s of copyAt(t, 5, false)) assert.ok(s.o >= 0 && s.o <= 1);
  }
});
