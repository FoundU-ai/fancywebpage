import { Scene } from './scene';
import { Scroll } from './scroll';
import { Overlay } from './overlay';
import { mountBall } from './ball';
import { SECTIONS, copyAt, hintFade, sectionIndex, sectionRest } from './story';

const canvas = document.getElementById('scene') as HTMLCanvasElement | null;
const track = document.getElementById('track') as HTMLElement | null;
const params = new URLSearchParams(location.search);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

if (!canvas || !track) throw new Error('缺 #scene 或 #track');
const lastSection = SECTIONS.length - 1;

let scene: Scene;
try {
  scene = new Scene(canvas);
} catch (err) {
  // 没有 WebGL（或被禁用）：把文案层摊开成静态页，别留一张白纸
  document.body.classList.add('no-webgl');
  throw err;
}

const scroll = new Scroll(track, reduced);
const overlay = new Overlay(document.body, (i) => scroll.goSection(i));
overlay.intro(reduced);
// 环中心的地球（独立打开时是替身图；嵌在地图页里时为 null）
const ball = mountBall();

function resize(): void {
  scene.resize();
}
addEventListener('resize', resize);
if (visualViewport) visualViewport.addEventListener('resize', resize);

// 键盘走段：和导航一样，一段一段跳
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const i = sectionIndex(scroll.t);
  let target: number;
  switch (e.key) {
    case 'ArrowDown':
    case 'PageDown':
    case ' ':
      // 还没读到这一段的落点就先到落点，否则下一段
      target = scroll.t < sectionRest(i) - 0.01 ? i : Math.min(i + 1, lastSection);
      break;
    case 'ArrowUp':
    case 'PageUp':
      target = Math.max(i - 1, 0);
      break;
    case 'Home':
      target = 0;
      break;
    case 'End':
      target = lastSection;
      break;
    default:
      return;
  }
  e.preventDefault();
  scroll.goSection(target);
});

let raf = 0;
let last = performance.now();
const start = last;
let time = 0;

function frame(now: number): void {
  // 单一 rAF：滚动 → t → 画面与文案，全部从 t 派生
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  time = (now - start) / 1000;
  scroll.update(dt);
  const t = scroll.t;
  scene.render(t, time, dt, reduced);
  ball?.(t);
  overlay.setCopy(copyAt(t, time, reduced));
  overlay.setSection(sectionIndex(t));
  overlay.setProgress(t);
  overlay.setHint(hintFade(t));
  raf = requestAnimationFrame(frame);
}

// 页面不可见就一帧不画
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(raf);
    raf = 0;
  } else if (!raf) {
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
});

if (params.has('debug')) {
  (window as unknown as { __dbg: unknown }).__dbg = { scroll, scene, seek: (t: number) => scroll.seek(t) };
}

raf = requestAnimationFrame(frame);
