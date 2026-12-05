import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clamp01, smoothstep, seg, damp, tFromScroll, parseT, nextTs, initialT } from '../../src/journey/story.ts';

test('clamp01 钳到 0–1', () => {
  assert.equal(clamp01(-1), 0);
  assert.equal(clamp01(0.4), 0.4);
  assert.equal(clamp01(2), 1);
});

test('smoothstep 端点为 0/1，中点 0.5，单调', () => {
  assert.equal(smoothstep(0.2, 0.8, 0.1), 0);
  assert.equal(smoothstep(0.2, 0.8, 0.9), 1);
  assert.ok(Math.abs(smoothstep(0.2, 0.8, 0.5) - 0.5) < 1e-12);
  assert.ok(smoothstep(0.2, 0.8, 0.3) < smoothstep(0.2, 0.8, 0.4));
});

test('seg 是线性进度并钳制', () => {
  assert.ok(Math.abs(seg(0.35, 0.3, 0.5) - 0.25) < 1e-12);
  assert.equal(seg(0, 0.3, 0.5), 0);
  assert.equal(seg(1, 0.3, 0.5), 1);
});

test('damp 指数逼近：dt 越大越接近目标，永不过冲，dt=0 不动', () => {
  assert.equal(damp(0, 1, 0, 7), 0);
  const a = damp(0, 1, 0.016, 7);
  const b = damp(0, 1, 0.1, 7);
  const c = damp(0, 1, 60, 7);
  assert.ok(0 < a && a < b && b <= 1);
  assert.equal(c, 1);
  assert.ok(Number.isFinite(damp(0, 1, 1000, 7)));
  assert.equal(damp(0.2, 0.6, NaN, 7), 0.2);
  assert.equal(damp(0.2, 0.6, -1, 7), 0.2);
});

test('tFromScroll：0 到 1，轨迹不足一屏时为 0，负数钳 0', () => {
  assert.equal(tFromScroll(0, 7000, 1000), 0);
  assert.equal(tFromScroll(6000, 7000, 1000), 1);
  assert.equal(tFromScroll(3000, 7000, 1000), 0.5);
  assert.equal(tFromScroll(0, 500, 1000), 0);
  assert.equal(tFromScroll(-50, 7000, 1000), 0);
});

test('parseT：合法值钳到 0–1，非法为 null', () => {
  assert.equal(parseT('0.4'), 0.4);
  assert.equal(parseT('7'), 1);
  assert.equal(parseT('-1'), 0);
  assert.equal(parseT('abc'), null);
  assert.equal(parseT(''), null);
});

test('nextTs：reduced 时直接跟随，否则阻尼', () => {
  assert.equal(nextTs(0.2, 0.6, 0.016, true), 0.6);
  const v = nextTs(0.2, 0.6, 0.016, false);
  assert.ok(0.2 < v && v < 0.6);
});

test('initialT：?t= 优先；否则 reduced 直接落 1（终态），常规落 0', () => {
  assert.equal(initialT(0.4, true), 0.4);
  assert.equal(initialT(0.4, false), 0.4);
  assert.equal(initialT(null, true), 1);
  assert.equal(initialT(null, false), 0);
});

import { BEATS, beatIndex, headAlong, heroOn, waveOn, allOn, buildingWarmth, lineAlpha, doorsAlpha, pointGlow, weighGlow, cameraAt, scrubT, dragT, HERO_ALONG, DIM, TRAIL } from '../../src/journey/story.ts';
import { BAND_COMPANY, BAND_TALENT, curvePoint } from '../../src/journey/layout.ts';

const DEG15 = Math.tan((15 * Math.PI) / 180);

test('主角落在人才带（左臂）上，且不在交叠段', () => {
  assert.ok(HERO_ALONG >= BAND_TALENT.from && HERO_ALONG < BAND_COMPANY.from, `HERO_ALONG=${HERO_ALONG}`);
});

test('cameraAt：开场宽阔、越走越精准——到 0.28 半径缩到开场的一半以下，且一路收窄', () => {
  const wide = cameraAt(0, 1.6).radius;
  assert.ok(wide > cameraAt(0.28, 1.6).radius * 2, `${wide} vs ${cameraAt(0.28, 1.6).radius}`);
  for (let t = 0.02; t <= 0.28; t += 0.02) assert.ok(cameraAt(t, 1.6).radius <= cameraAt(t - 0.02, 1.6).radius + 1e-9, `t=${t} 不应变宽`);
  // 开场整只 U 入画：两条带散开的开口端到 ±49.8，楼群最右到 x≈58.6（透视下远端更窄，留余量）
  const c0 = cameraAt(0, 1.6);
  const hw0 = c0.radius * DEG15 * 1.6;
  assert.ok(49.8 <= hw0 * 0.85, `开口端 ±49.8 vs ${hw0.toFixed(1)}`);
  assert.ok(58.6 <= hw0 * 0.95, `楼群右缘 58.6 vs ${hw0.toFixed(1)}`);
});

test('cameraAt：视角从平到立体——phi 一路不减，四拍里慢慢抬，纸立起来那一下最猛', () => {
  const start = cameraAt(0, 1.6).phi;
  let prev = start;
  for (let t = 0.02; t <= 1; t += 0.02) {
    const p = cameraAt(t, 1.6).phi;
    assert.ok(p >= prev - 1e-12, `t=${t} phi 不该回落`);
    prev = p;
  }
  assert.ok(cameraAt(0.72, 1.6).phi > start + 0.15, '前四拍要慢慢立体起来');
  assert.ok(cameraAt(0.9, 1.6).phi > cameraAt(0.72, 1.6).phi + 0.3, '纸立起来');
});

test('cameraAt：U 正立（theta 恒 0）；交汇处镜头居中、画面宽到能同时看见两臂', () => {
  for (const t of [0, 0.2, 0.4, 0.6, 0.8, 1]) assert.equal(cameraAt(t, 1.6).theta, 0);
  const c = cameraAt(0.4, 1.6);
  assert.ok(Math.abs(c.tx) < 2, `tx=${c.tx}`);
  const halfWidth = c.radius * DEG15 * 1.6;
  assert.ok(halfWidth >= 30, `halfWidth=${halfWidth.toFixed(1)} 应 ≥ 30（两臂在 ±28）`);
});

test('cameraAt：右臂那拍（横屏）——楼群完整入画，不被右边缘切掉', () => {
  const c = cameraAt(0.7, 1.6);
  const halfWidth = c.radius * DEG15 * 1.6;
  assert.ok(58.6 - c.tx <= halfWidth * 0.95, `楼群右缘 ${58.6 - c.tx} vs ${halfWidth.toFixed(1)}`);
  assert.ok(c.tx + halfWidth > 50, '右臂散开的开口端也在画面里');
});

test('cameraAt：终帧整只 U 入画（含外侧楼群），标题落在杯口', () => {
  const c = cameraAt(1, 1.6);
  const halfWidth = c.radius * DEG15 * 1.6;
  // 楼群最右到 x≈58.6；透视下远端更窄，留 15% 余量
  assert.ok(halfWidth * 0.85 >= 58.6, `halfWidth=${halfWidth.toFixed(1)}`);
  assert.ok(c.phi > 0.7 && c.phi < 1.1, `phi=${c.phi} 立起来但别趴下`);
});

test('cameraAt：竖屏（手机 390×844）——横屏构图装不进窄屏，每拍各有一组取值', () => {
  const A = 390 / 844;
  const halfWidth = (t: number) => cameraAt(t, A).radius * DEG15 * A;
  const hero = curvePoint(BAND_TALENT, HERO_ALONG);
  // 单条带那拍：主角落在画面左侧 1/4 附近（横屏的 tx 会把它推出画面），半径别拉太远，点还看得见
  for (const t of [0.1, 0.2, 0.28]) {
    const c = cameraAt(t, A);
    const frac = (hero.x - (c.tx - halfWidth(t))) / (2 * halfWidth(t));
    assert.ok(frac > 0.12 && frac < 0.4, `t=${t} 主角在画面横向 ${frac.toFixed(2)} 处`);
    assert.ok(c.radius <= 130, `t=${t} radius=${c.radius.toFixed(0)}`);
  }
  // 开场：整只 U（两条带散开的开口端到 ±49.8）占满宽度但不贴边
  assert.ok(halfWidth(0) >= 55 && halfWidth(0) <= 62, `halfWidth(0)=${halfWidth(0).toFixed(1)}`);
  assert.ok(49.8 <= halfWidth(0) * 0.9, `开口端 ±49.8 vs ${halfWidth(0).toFixed(1)}`);
  // 右臂那拍：臂（含散开的开口端）在画面里，楼群（最右到 x≈58.6）在臂的右侧、完整入画
  const c7 = cameraAt(0.7, A);
  assert.ok(c7.tx + halfWidth(0.7) > 50, `右臂开口端 ${50 - c7.tx} 超出 ${halfWidth(0.7).toFixed(1)}`);
  assert.ok(58.6 - c7.tx <= halfWidth(0.7) * 0.95, `楼群右缘 ${58.6 - c7.tx} vs ${halfWidth(0.7).toFixed(1)}`);
  // 终帧：U 左端的开口与楼群右缘都入画
  const c1 = cameraAt(1, A);
  assert.ok(50 + c1.tx <= halfWidth(1) && 58.6 - c1.tx <= halfWidth(1), `halfWidth(1)=${halfWidth(1).toFixed(1)} tx=${c1.tx}`);
  // 比例越窄不变近；所有取值有限
  for (const t of [0, 0.23, 0.5, 0.77, 1]) {
    assert.ok(cameraAt(t, 0.4).radius >= cameraAt(t, A).radius - 1e-9, `t=${t}`);
    for (const k of ['phi', 'radius', 'tx', 'ty', 'tz', 'theta'] as const) assert.ok(Number.isFinite(cameraAt(t, 1.6)[k]));
  }
});

test('scrubT：指针在轨道上的位置换算成进度，两侧夹到 0/1，轨道宽 0 不除零', () => {
  assert.ok(Math.abs(scrubT(500, 400, 400) - 0.25) < 1e-12);
  assert.equal(scrubT(300, 400, 400), 0);
  assert.equal(scrubT(900, 400, 400), 1);
  assert.equal(scrubT(400, 400, 0), 0);
});

test('dragT：横向拖拽换算成进度——拖满一屏走 0.6，夹到 0–1', () => {
  assert.ok(Math.abs(dragT(0.2, 720, 1440) - 0.5) < 1e-12);
  assert.equal(dragT(0.9, 720, 1440), 1);
  assert.equal(dragT(0.1, -720, 1440), 0);
});

test('beatIndex 边界：区间左闭右开，1 落最后一拍', () => {
  assert.equal(beatIndex(0), 0);
  assert.equal(beatIndex(0.1), 1);
  assert.equal(beatIndex(0.28), 2);
  assert.equal(beatIndex(0.52), 3);
  assert.equal(beatIndex(0.72), 4);
  assert.equal(beatIndex(0.9), 5);
  assert.equal(beatIndex(1), 5);
  assert.equal(BEATS.length, 6);
});

test('headAlong：看见拍停在主角处，流动拍单调到 1，之后保持 1', () => {
  assert.equal(headAlong(0.2), HERO_ALONG);
  const a = headAlong(0.3), b = headAlong(0.4), c = headAlong(0.5);
  assert.ok(HERO_ALONG < a && a < b && b < c && c < 1);
  assert.equal(headAlong(0.6), 1);
});

test('开关函数在拍内 0→1', () => {
  assert.equal(heroOn(0.1), 0);
  assert.equal(heroOn(0.16), 1);
  assert.equal(waveOn(0.28), 0);
  assert.equal(waveOn(0.32), 1);
  assert.equal(allOn(0.72), 0);
  assert.equal(allOn(0.9), 1);
});

test('buildingWarmth：靠近带子的楼先暖，每栋 0→1', () => {
  assert.equal(buildingWarmth(0.52, 0, 10), 0);
  assert.ok(buildingWarmth(0.6, 0, 10) > buildingWarmth(0.6, 9, 10));
  assert.equal(buildingWarmth(0.72, 9, 10), 1);
});

test('lineAlpha：只在所属拍可见，拍中为 1；最后一拍到 t=1 保持可见', () => {
  assert.equal(lineAlpha(0.05, 1), 0);
  assert.equal(lineAlpha(0.19, 1), 1);
  assert.equal(lineAlpha(0.28, 1), 0);
  assert.equal(lineAlpha(0.62, 3), 1);
  assert.equal(lineAlpha(0.62, 2), 0);
  assert.equal(lineAlpha(1, 5), 1);
});

test('doorsAlpha 从 0.90 起淡入，0.96 全显', () => {
  assert.equal(doorsAlpha(0.9), 0);
  assert.equal(doorsAlpha(0.96), 1);
});

test('pointGlow：无人点亮时为基础亮度 DIM', () => {
  const g = pointGlow(0.7, { heroOn: 0, head: HERO_ALONG, waveOn: 0, all: 0 });
  assert.equal(g.core, DIM);
  assert.equal(g.halo, 0);
});

test('weighGlow：暗的时候按分量淡下去（带形）；点亮时整条带都亮、中线更亮——边缘的尘也能亮到四成以上', () => {
  const dim = { core: DIM, halo: 0 };
  assert.deepEqual(weighGlow(dim, 0.3), { core: DIM * 0.3, halo: 0 }, '暗态 = 基础亮度 × 分量');
  assert.deepEqual(weighGlow({ core: 1, halo: 1 }, 1), { core: 1, halo: 1 }, '中线大星点亮 = 全亮');
  const dust = weighGlow({ core: 1, halo: 1 }, 0.1);
  assert.ok(dust.core > 0.4 && dust.core < 0.5, `边缘尘点亮 ${dust.core.toFixed(3)} 应过四成`);
  assert.ok(dust.halo > 0.6 && dust.halo < 0.7, `halo ${dust.halo.toFixed(3)}`);
  // 分量越高越亮（单调）
  let prev = 0;
  for (const w of [0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
    const c = weighGlow({ core: 1, halo: 1 }, w).core;
    assert.ok(c > prev, `w=${w} core=${c}`);
    prev = c;
  }
});

test('pointGlow：主角点亮为 1，邻居随距离衰减', () => {
  const s = { heroOn: 1, head: HERO_ALONG, waveOn: 0, all: 0 };
  assert.equal(pointGlow(HERO_ALONG, s, true).core, 1);
  assert.equal(pointGlow(HERO_ALONG, s, true).halo, 1);
  const n = pointGlow(HERO_ALONG + 0.03, s).core;
  assert.ok(n > DIM && n < 1);
  assert.equal(pointGlow(HERO_ALONG + 0.2, s).core, DIM);
});

test('pointGlow：主角按索引认定，窗口里挤着的第二个点只算邻居', () => {
  const s = { heroOn: 1, head: HERO_ALONG, waveOn: 0, all: 0 };
  const mate = pointGlow(HERO_ALONG + 0.002, s);
  assert.ok(mate.core > DIM && mate.core < 0.9);
  assert.ok(mate.halo > 0 && mate.halo < 0.5);
});

test('pointGlow：浪头最亮，走过的地方留在 TRAIL（和暗态拉开），未到的不亮', () => {
  const s = { heroOn: 1, head: 0.6, waveOn: 1, all: 0 };
  assert.ok(pointGlow(0.6, s).core > 0.95);
  assert.equal(pointGlow(0.35, s).core, TRAIL);
  assert.ok(TRAIL > DIM + 0.25, `走过的 ${TRAIL} 要和暗态 ${DIM} 拉得开`);
  assert.equal(pointGlow(0.8, s).core, DIM);
});

test('pointGlow：到处一拍全部点亮，可逆回到起点', () => {
  const on = pointGlow(0.9, { heroOn: 1, head: 1, waveOn: 1, all: 1 });
  assert.equal(on.core, 1);
  assert.ok(on.halo >= 0.7, `全亮时整条带都有光晕：${on.halo}`);
  const back = pointGlow(0.9, { heroOn: 0, head: HERO_ALONG, waveOn: 0, all: 0 });
  assert.equal(back.core, DIM);
  assert.equal(back.halo, 0);
});
