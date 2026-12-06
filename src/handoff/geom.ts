// 地图 ↔ 故事交棒的几何。全是纯函数，不依赖 three / gsap：
// 地图页（src/handoff.ts）、独立故事页上的小纸球（src/handoff/guest.ts）
// 和地图页首屏的内联脚本（index.html）共用同一套算法——换页前后纸球才不会跳一下。
export interface Rect { left: number; top: number; width: number; height: number }

/** 小纸球的直径与离屏幕右下角的边距 */
export const ballSize = () => (innerWidth < 720 ? 96 : 132);
export const ballInset = () => (innerWidth < 720 ? 16 : 28);
/** 小纸球安放在右下角时的盒子 */
export const ballRect = (): Rect => {
  const s = ballSize(), m = ballInset();
  return { left: innerWidth - s - m, top: innerHeight - s - m, width: s, height: s };
};
export const fullRect = (): Rect => ({ left: 0, top: 0, width: innerWidth, height: innerHeight });

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

/** 与 GSAP 的 power3.inOut 是同一条曲线：进度线性补间，缓动在几何里施加 */
export const easeInOut = (t: number) => {
  t = clamp01(t);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

export const mixRect = (a: Rect, b: Rect, k: number): Rect => ({
  left: lerp(a.left, b.left, k),
  top: lerp(a.top, b.top, k),
  width: lerp(a.width, b.width, k),
  height: lerp(a.height, b.height, k),
});

/** 圆角：纸球是正圆，展开的过程里越来越方，铺满时没有圆角 */
export const radiusOf = (rect: Rect, t: number) => Math.min(rect.width, rect.height) * 0.5 * (1 - easeInOut(t));

/** 自动收展的时长（秒）：走完整程约 0.95s，从半路接手则按剩余路程缩短 */
export const autoDuration = (dist: number) => 0.35 + 0.6 * clamp01(dist);

/**
 * 拖拽小纸球：抓着它往屏幕中央拖，地图就跟着长大。
 * 进度 t 取位移在「球心 → 屏幕中心」方向上的分量（拖过这段距离的 78% 就全展开）；
 * 球心先跟手（带一点阻尼），越展开越被吸向屏幕中心，t=1 时正好铺满。
 */
export function dragView(dx: number, dy: number): { t: number; rect: Rect } {
  const b = ballRect(), s = b.width;
  const bx = b.left + s / 2, by = b.top + s / 2;
  const cx = innerWidth / 2, cy = innerHeight / 2;
  const vx = cx - bx, vy = cy - by;
  const dist = Math.hypot(vx, vy) || 1;
  const along = (dx * vx + dy * vy) / dist;
  const t = clamp01(along / (dist * 0.78));
  const rub = 1 / (1 + Math.hypot(dx, dy) / 420); // 跟手阻尼
  const k = easeInOut(t);
  const fx = lerp(bx + dx * rub, cx, k), fy = lerp(by + dy * rub, cy, k);
  const w = lerp(s, innerWidth, k), h = lerp(s, innerHeight, k);
  return { t, rect: { left: fx - w / 2, top: fy - h / 2, width: w, height: h } };
}

/** 拖过这段进度（或朝屏幕中心甩出去）松手才算展开，否则弹回纸球 */
export const COMMIT_T = 0.28;
export const COMMIT_V = 0.9; // px/ms，朝屏幕中心方向

/**
 * 松手后的自动长大（跨页也在走）：从交棒时的盒子与进度 p 出发，按墙钟走到铺满。
 * 故事页、地图页首屏的内联脚本、主程序三处按同一个 t0 算，所以换页不停顿。
 */
export function growFrom(from: Rect, p: number, t0: number, now: number): { t: number; rect: Rect } {
  const k = clamp01((now - t0) / 1000 / autoDuration(1 - p));
  return { t: p + (1 - p) * k, rect: mixRect(from, fullRect(), easeInOut(k)) };
}
