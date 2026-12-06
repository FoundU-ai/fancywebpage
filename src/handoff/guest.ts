import { ballRect, mixRect, easeInOut, autoDuration, dragView, radiusOf, growFrom, COMMIT_T, COMMIT_V, type Rect } from './geom';
import './guest.css';

// 独立打开的故事页（/journey/）上的小纸球——地图页交棒的另一端。由 vite.config.ts 注入，不改 journey/ 里的文件。
// 嵌在地图页里（iframe）时只做一个标记：纸张纹理由外层统一铺，小纸球由地图页自己画
if (parent !== window) {
  document.documentElement.classList.add('embedded');
} else {
  standalone();
}

function standalone() {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ball = document.createElement('button');
  ball.id = 'ball';
  ball.type = 'button';
  ball.setAttribute('aria-label', '展开地图');
  ball.innerHTML = '<img alt="" src="/ball-map.webp">';
  const place = (r: Rect, t: number) => {
    const s = ball.style;
    s.left = `${r.left}px`; s.top = `${r.top}px`; s.width = `${r.width}px`; s.height = `${r.height}px`;
    s.borderRadius = `${radiusOf(r, t)}px`;
    s.setProperty('--shadow', String(0.5 + 0.5 * easeInOut(Math.min(1, t * 4)))); // 与地图页的 paint 同一个式子
  };
  place(ballRect(), 0);
  document.body.append(ball);

  let leaving = false;
  let last = { t: 0, rect: ballRect() as Rect };
  // 交棒：起点盒子、进度与松手时刻都写进 URL，地图页的首屏按同一个墙钟接着长大——换页不停顿
  const handoff = (p: number, from: Rect) => {
    if (leaving) return;
    leaving = true;
    const t0 = Date.now();
    ball.classList.add('grow');
    if (!reduced) {
      // 这一页还没卸载的片刻，纸球先自己长大
      const loop = () => {
        if (!leaving) return;
        const g = growFrom(from, p, t0, Date.now());
        place(g.rect, g.t);
        requestAnimationFrame(loop);
      };
      loop();
    }
    const cx = from.left + from.width / 2, cy = from.top + from.height / 2;
    const debug = new URLSearchParams(location.search).has('debug') ? '&debug' : '';
    const q = `from=story&p=${p.toFixed(4)}&x=${cx.toFixed(1)}&y=${cy.toFixed(1)}&w=${from.width.toFixed(1)}&h=${from.height.toFixed(1)}&t0=${t0}${debug}`;
    setTimeout(() => location.assign(`/?${q}`), reduced ? 0 : 180);
  };
  const tap = () => handoff(0, ballRect());

  // 拖纸球：与地图页里的同一套几何
  let d: { x: number; y: number; lx: number; ly: number; lt: number; v: number; moved: boolean } | null = null;
  let suppressClick = false;
  let spring = 0;
  ball.addEventListener('pointerdown', (e) => {
    if (leaving || (e.pointerType === 'mouse' && e.button !== 0)) return;
    cancelAnimationFrame(spring);
    ball.setPointerCapture(e.pointerId);
    d = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, lt: performance.now(), v: 0, moved: false };
  });
  ball.addEventListener('pointermove', (e) => {
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      ball.classList.add('drag');
    }
    const b = ballRect();
    const ux = innerWidth / 2 - (b.left + b.width / 2), uy = innerHeight / 2 - (b.top + b.height / 2);
    const L = Math.hypot(ux, uy) || 1;
    const now = performance.now(), dt = Math.max(1, now - d.lt);
    d.v = d.v * 0.5 + (((e.clientX - d.lx) * ux + (e.clientY - d.ly) * uy) / L / dt) * 0.5;
    d.lx = e.clientX; d.ly = e.clientY; d.lt = now;
    const v = dragView(dx, dy);
    last = v;
    place(v.rect, v.t);
  });
  const end = () => {
    const drag = d;
    d = null;
    if (!drag) return;
    suppressClick = true;
    ball.classList.remove('drag');
    if (!drag.moved) { tap(); return; }
    if (last.t >= COMMIT_T || drag.v > COMMIT_V) { handoff(last.t, last.rect); return; }
    // 拖得不够：弹回纸球
    const from = last, t0 = performance.now(), dur = autoDuration(from.t) * 1000;
    const back = () => {
      const k = 1 - easeInOut(Math.min(1, (performance.now() - t0) / dur));
      place(mixRect(ballRect(), from.rect, k), from.t * k);
      if (k > 0) spring = requestAnimationFrame(back);
    };
    back();
  };
  ball.addEventListener('pointerup', end);
  ball.addEventListener('pointercancel', end);
  // 键盘（Enter / 空格）触发的 click 没有坐标；拖完松手也会来一个 click，要拦掉
  ball.addEventListener('click', (e) => {
    if (suppressClick) { suppressClick = false; return; }
    if (e.detail === 0) tap();
  });
  // 「进入地图」那扇门：同样的交棒（点一下，纸球从故事页的右下角长大）
  document.querySelector('a[href="/"]')?.addEventListener('click', (e) => { e.preventDefault(); tap(); });
}
