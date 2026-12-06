import { easeInOut, growFrom, radiusOf, type Rect } from '../handoff/geom';
import { ballAt } from './story';
import '../handoff/guest.css';

// 环中心的地球 = 地图页的小纸球，在三层故事页的一端。
// 嵌在地图页里（iframe）时只打一个标记：真的球由地图页画（位置按 story.ts 的 ballAt 同一个式子算），纸张纹理也由外层铺；
// 独立打开时本页画一张替身图——地图页首屏用的同一张球面渲染图——点一下交棒给地图页，它接着从同一个位置展开。
// 交棒的几何与 URL 参数都是地图页现有的那套（src/handoff/geom.ts、index.html 首屏脚本），这里只复用、不改

export const embedded = parent !== window;
if (embedded) document.documentElement.classList.add('embedded');

/** 装上替身球；返回每帧的定位函数（嵌在地图页里时没有球，返回 null） */
export function mountBall(): ((t: number) => void) | null {
  if (embedded) return null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ball = document.createElement('button');
  ball.id = 'ball';
  ball.type = 'button';
  ball.setAttribute('aria-label', '进入地图：候选人与企业的分布');
  ball.innerHTML = '<img alt="" src="/ball-map.webp">';
  ball.style.opacity = '0';
  ball.style.pointerEvents = 'none';
  ball.tabIndex = -1;
  document.body.append(ball);

  const place = (r: Rect, t: number) => {
    const s = ball.style;
    s.left = `${r.left}px`; s.top = `${r.top}px`; s.width = `${r.width}px`; s.height = `${r.height}px`;
    s.borderRadius = `${radiusOf(r, t)}px`;
    s.setProperty('--shadow', String(0.5 + 0.5 * easeInOut(Math.min(1, t * 4)))); // 与地图页的 paint 同一个式子
  };

  let cur = ballAt(0, innerWidth, innerHeight);
  let leaving = false;
  const update = (t: number) => {
    cur = ballAt(t, innerWidth, innerHeight);
    if (leaving) return;
    place({ left: cur.x - cur.r, top: cur.y - cur.r, width: cur.r * 2, height: cur.r * 2 }, 0);
    ball.style.opacity = cur.o.toFixed(3);
    const on = cur.o > 0.5;
    ball.style.pointerEvents = on ? 'auto' : 'none';
    ball.tabIndex = on ? 0 : -1;
  };
  update(0);

  // 交棒：起点盒子、进度与点击时刻写进 URL，地图页首屏的替身按同一个墙钟接着长大——换页不停顿。
  // 进度取 0.1 只是让地图页走「从给定盒子长大」那条路（进度为 0 时它会从右下角的角落起算）
  const tap = () => {
    if (leaving) return;
    leaving = true;
    const p = 0.1;
    const from: Rect = { left: cur.x - cur.r, top: cur.y - cur.r, width: cur.r * 2, height: cur.r * 2 };
    const t0 = Date.now();
    ball.classList.add('grow');
    if (!reduced) {
      // 这一页还没卸载的片刻，球先自己长大
      const loop = () => {
        if (!leaving) return;
        const g = growFrom(from, p, t0, Date.now());
        place(g.rect, g.t);
        requestAnimationFrame(loop);
      };
      loop();
    }
    const debug = new URLSearchParams(location.search).has('debug') ? '&debug' : '';
    const q = `from=story&p=${p}&x=${cur.x.toFixed(1)}&y=${cur.y.toFixed(1)}&w=${from.width.toFixed(1)}&h=${from.height.toFixed(1)}&t0=${t0}${debug}`;
    setTimeout(() => location.assign(`/?${q}`), reduced ? 0 : 180);
  };
  ball.addEventListener('click', tap);
  return update;
}
