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
