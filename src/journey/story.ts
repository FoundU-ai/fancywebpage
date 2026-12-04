// 纯函数：插值、滚动进度与阻尼（零依赖，供测试与场景共用）

export const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);

export const smoothstep = (a: number, b: number, x: number): number => {
  if (a === b) return x < a ? 0 : 1;
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};

export const seg = (t: number, a: number, b: number): number =>
  a === b ? (t < a ? 0 : 1) : clamp01((t - a) / (b - a));

export const damp = (cur: number, goal: number, dt: number, rate: number): number => {
  if (!(dt > 0) || !Number.isFinite(dt)) return cur;
  const f = 1 - Math.exp(-dt * rate);
  return cur + (goal - cur) * f;
};

export const tFromScroll = (scrollY: number, trackH: number, vh: number): number => {
  const span = trackH - vh;
  if (!(span > 0)) return 0;
  return clamp01(scrollY / span);
};

export const parseT = (raw: string | null | undefined): number | null => {
  if (raw == null) return null;
  const s = raw.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? clamp01(n) : null;
};

export const nextTs = (ts: number, t: number, dt: number, reduced: boolean): number =>
  reduced ? t : damp(ts, t, dt, 7);

export const initialT = (paramT: number | null, reduced: boolean): number =>
  paramT !== null ? paramT : reduced ? 1 : 0;
