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

import { BEATS, beatIndex, headAlong, heroOn, waveOn, allOn, buildingWarmth, lineAlpha, doorsAlpha, pointGlow, cameraAt, HERO_ALONG } from '../../src/journey/story.ts';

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

test('pointGlow：无人点亮时为基础亮度 0.12', () => {
  const g = pointGlow(0.7, { heroOn: 0, head: HERO_ALONG, waveOn: 0, all: 0 });
  assert.equal(g.core, 0.12);
  assert.equal(g.halo, 0);
});

test('pointGlow：主角点亮为 1，邻居随距离衰减', () => {
  const s = { heroOn: 1, head: HERO_ALONG, waveOn: 0, all: 0 };
  assert.equal(pointGlow(HERO_ALONG, s, true).core, 1);
  assert.equal(pointGlow(HERO_ALONG, s, true).halo, 1);
  const n = pointGlow(HERO_ALONG + 0.03, s).core;
  assert.ok(n > 0.12 && n < 1);
  assert.equal(pointGlow(HERO_ALONG + 0.2, s).core, 0.12);
});

test('pointGlow：主角按索引认定，窗口里挤着的第二个点只算邻居', () => {
  const s = { heroOn: 1, head: HERO_ALONG, waveOn: 0, all: 0 };
  const mate = pointGlow(HERO_ALONG + 0.002, s);
  assert.ok(mate.core > 0.12 && mate.core < 0.9);
  assert.ok(mate.halo > 0 && mate.halo < 0.5);
});

test('pointGlow：浪头最亮，走过的地方留在 0.55，未到的不亮', () => {
  const s = { heroOn: 1, head: 0.6, waveOn: 1, all: 0 };
  assert.ok(pointGlow(0.6, s).core > 0.95);
  assert.equal(pointGlow(0.35, s).core, 0.55);
  assert.equal(pointGlow(0.8, s).core, 0.12);
});

test('pointGlow：到处一拍全部点亮，可逆回到起点', () => {
  const on = pointGlow(0.9, { heroOn: 1, head: 1, waveOn: 1, all: 1 });
  assert.ok(on.core >= 0.9);
  const back = pointGlow(0.9, { heroOn: 0, head: HERO_ALONG, waveOn: 0, all: 0 });
  assert.equal(back.core, 0.12);
  assert.equal(back.halo, 0);
});

test('cameraAt：纸立起来时 phi 变大、半径拉远；竖屏更远', () => {
  const a = cameraAt(0.7, 1.6), b = cameraAt(0.9, 1.6), c = cameraAt(0.7, 0.5);
  assert.ok(b.phi > a.phi + 0.4 && b.radius > a.radius * 1.8);
  assert.ok(c.radius >= a.radius * 1.8);
  for (const t of [0, 0.23, 0.5, 0.77, 1]) for (const k of ['phi', 'radius', 'tx', 'ty', 'tz', 'theta'] as const) assert.ok(Number.isFinite(cameraAt(t, 1.6)[k]));
});
