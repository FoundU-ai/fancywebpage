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

export const BEATS = [
  { key: 'start', a: 0.00, b: 0.10 },
  { key: 'see', a: 0.10, b: 0.28 },
  { key: 'flow', a: 0.28, b: 0.52 },
  { key: 'young', a: 0.52, b: 0.72 },
  { key: 'every', a: 0.72, b: 0.90 },
  { key: 'doors', a: 0.90, b: 1.00 },
] as const;

export const HERO_ALONG = 0.22;

export const beatIndex = (t: number): number => {
  const c = clamp01(t);
  for (let i = 0; i < BEATS.length - 1; i++) {
    if (c < BEATS[i].b) return i;
  }
  return BEATS.length - 1;
};

export const headAlong = (t: number): number => {
  if (t <= 0.28) return HERO_ALONG;
  if (t >= 0.52) return 1;
  const k = seg(t, 0.28, 0.52);
  const eased = (1 - Math.cos(Math.PI * k)) / 2;
  return HERO_ALONG + (1 - HERO_ALONG) * eased;
};

export const heroOn = (t: number): number => smoothstep(0.10, 0.16, t);
export const waveOn = (t: number): number => smoothstep(0.28, 0.32, t);
export const allOn = (t: number): number => smoothstep(0.72, 0.90, t);

export const buildingWarmth = (t: number, order: number, count: number): number => {
  const ratio = count > 0 ? order / count : 0;
  const start = 0.52 + 0.12 * ratio;
  return smoothstep(start, start + 0.08, t);
};

export const lineAlpha = (t: number, i: number): number => {
  if (i < 0 || i >= BEATS.length) return 0;
  const { a, b } = BEATS[i];
  const w = b - a;
  const fadeIn = smoothstep(a, a + 0.15 * w, t);
  if (i === BEATS.length - 1) return fadeIn;
  return fadeIn * (1 - smoothstep(b - 0.12 * w, b, t));
};

export const doorsAlpha = (t: number): number => smoothstep(0.90, 0.96, t);

export interface GlowState {
  heroOn: number;
  head: number;
  waveOn: number;
  all: number;
}

export interface Glow {
  core: number;
  halo: number;
}

// 主角按索引认定（isHero）：320 个点的间距比任何 along 窗口都窄，按窗口算会同时点亮两颗
export const pointGlow = (along: number, s: GlowState, isHero = false): Glow => {
  let core = 0.12;
  let halo = 0;
  if (s.heroOn > 0 && isHero) {
    core = Math.max(core, s.heroOn);
    halo = Math.max(halo, s.heroOn);
  }
  if (s.heroOn > 0) {
    const d = Math.abs(along - HERO_ALONG);
    if (d < 0.06) {
      const k = 1 - d / 0.06;
      core = Math.max(core, s.heroOn * 0.7 * k);
      halo = Math.max(halo, s.heroOn * 0.35 * k);
    }
  }
  if (s.waveOn > 0 && along >= HERO_ALONG && along <= s.head) {
    const trail = s.head - along;
    const near = Math.exp(-18 * trail);
    core = Math.max(core, Math.max(near, 0.55) * s.waveOn);
    halo = Math.max(halo, near * s.waveOn);
  }
  if (s.all > 0) {
    core = Math.max(core, 0.9 * s.all);
    halo = Math.max(halo, 0.5 * s.all);
  }
  return { core: clamp01(core), halo: clamp01(halo) };
};

export interface CamGoal {
  phi: number;
  radius: number;
  tx: number;
  ty: number;
  tz: number;
  theta: number;
}

// 近景五帧 tz=-5：相机目标在带的 −z 侧，带子落在画面下半，上方留给文字；远景两帧同理 tz=-14，三条带整体下沉
const CAM_KEYS: ({ t: number } & CamGoal)[] = [
  { t: 0.00, phi: 0.18, radius: 62, tx: -46, ty: 0, tz: -5, theta: 0 },
  { t: 0.10, phi: 0.18, radius: 60, tx: -40, ty: 0, tz: -5, theta: 0 },
  { t: 0.28, phi: 0.20, radius: 56, tx: -38, ty: 0, tz: -5, theta: 0 },
  { t: 0.52, phi: 0.24, radius: 58, tx: 30, ty: 0, tz: -5, theta: 0 },
  { t: 0.72, phi: 0.40, radius: 54, tx: 50, ty: 0, tz: 0, theta: 0 },
  { t: 0.90, phi: 0.95, radius: 136, tx: 46, ty: 0, tz: -14, theta: -0.35 },
  { t: 1.00, phi: 0.98, radius: 142, tx: 46, ty: 0, tz: -14, theta: -0.40 },
];

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

export const cameraAt = (t: number, aspect: number): CamGoal => {
  const c = clamp01(t);
  let i = 0;
  while (i < CAM_KEYS.length - 2 && c > CAM_KEYS[i + 1].t) i++;
  const k0 = CAM_KEYS[i];
  const k1 = CAM_KEYS[i + 1];
  const w = smoothstep(k0.t, k1.t, c);
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? Math.max(0.25, aspect) : 1;
  const portraitScale = Math.max(1, 0.9 / safeAspect);
  return {
    phi: lerp(k0.phi, k1.phi, w),
    radius: lerp(k0.radius, k1.radius, w) * portraitScale,
    tx: lerp(k0.tx, k1.tx, w),
    ty: lerp(k0.ty, k1.ty, w),
    tz: lerp(k0.tz, k1.tz, w),
    theta: lerp(k0.theta, k1.theta, w),
  };
};
