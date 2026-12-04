import { Scroll } from './scroll';

const track = document.getElementById('track')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const scroll = new Scroll(track, reduced);

let last = performance.now();
function tick(now: number) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  scroll.update(dt);
  document.title = `t=${scroll.ts.toFixed(3)}`;
}
requestAnimationFrame(tick);
