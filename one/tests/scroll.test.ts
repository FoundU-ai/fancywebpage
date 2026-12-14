import test from 'node:test';
import assert from 'node:assert/strict';
import { Scroll, segmentsAt, stops, totalSpan } from '../../src/one/scroll.ts';

// 模拟浏览器把滚动位置对齐到设备像素，尤其覆盖非整数缩放和软键盘改变高度的情况。
function setup(dpr: number, mapReady: boolean) {
  Object.assign(globalThis, {
    innerHeight: 780, history: {}, location: { search: '' },
    addEventListener() {},
    scrollTo(_x: number, y: number) {
      Object.assign(globalThis, { scrollY: Math.round(y * dpr) / dpr });
    },
  });
  return new Scroll(true, { atEnd: () => false, leaveMap: () => false, mapReady: () => mapReady });
}

test('视口缩放和键盘开合后，地图仍精确停在可交互位置', () => {
  for (const dpr of [1, 1.25, 1.5, 2, 3]) {
    for (const pinned of [true, false]) {
      const scroll = setup(dpr, true);
      if (pinned) scroll.pin(stops()[7] / totalSpan());
      else scroll.goTo(stops()[7]);
      scroll.update(0);
      for (const height of [512, 390, 844, 780]) {
        Object.assign(globalThis, { innerHeight: height });
        scroll.reflow();
        scroll.update(0);
        assert.equal(scroll.pos, stops()[7]);
        assert.equal(segmentsAt(scroll.pos).morph, 1);
        assert.equal(segmentsAt(scroll.pos).ring, 0);
      }
    }
  }
});

test('地图不可用时，正向和反向翻页都跳过地球和地图', () => {
  const scroll = setup(1, false);
  const pages = stops();
  scroll.goTo(pages[5]);
  scroll.goTo(pages[6]);
  scroll.update(0);
  assert.equal(scroll.pos, totalSpan());
  scroll.back();
  scroll.update(0);
  assert.equal(scroll.pos, pages[5]);
});
