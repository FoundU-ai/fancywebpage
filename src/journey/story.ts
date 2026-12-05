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

// 主角在人才带（左臂）上段：整条 U 的 7% 处
export const HERO_ALONG = 0.07;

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

// 没人点亮时一颗星的基础亮度（分量 1 的那颗）。带子是点组成的，暗态也要看得见是「点」
export const DIM = 0.4;
// 浪头走过之后留下的亮度——和暗态拉开，走过的路才看得出亮了
export const TRAIL = 0.75;

// 主角按索引认定（isHero）：点的间距比任何 along 窗口都窄，按窗口算会同时点亮两颗
export const pointGlow = (along: number, s: GlowState, isHero = false): Glow => {
  let core = DIM;
  let halo = 0;
  if (s.heroOn > 0 && isHero) {
    core = Math.max(core, s.heroOn);
    halo = Math.max(halo, s.heroOn);
  }
  if (s.heroOn > 0) {
    const d = Math.abs(along - HERO_ALONG);
    if (d < 0.06) {
      const k = 1 - d / 0.06;
      core = Math.max(core, s.heroOn * 0.9 * k);
      halo = Math.max(halo, s.heroOn * 0.5 * k);
    }
  }
  if (s.waveOn > 0 && along >= HERO_ALONG && along <= s.head) {
    const trail = s.head - along;
    const near = Math.exp(-18 * trail);
    core = Math.max(core, Math.max(near, TRAIL) * s.waveOn);
    halo = Math.max(halo, near * s.waveOn);
  }
  if (s.all > 0) {
    core = Math.max(core, s.all);
    halo = Math.max(halo, 0.7 * s.all);
  }
  return { core: clamp01(core), halo: clamp01(halo) };
};

// 一颗粒再乘自己的分量 weight（0–1，见 layout.dotWeight）：暗的时候按分量淡下去——带形（中线密亮、边缘和两头散淡）靠这个；
// 点亮时整条带都亮，分量只让中线更亮一点——不然光头和浪都会被压成一团土灰
export const weighGlow = (g: Glow, weight: number): Glow => {
  const w = clamp01(weight);
  const lit = 0.6 + 0.4 * w;
  return { core: DIM * w + Math.max(0, g.core - DIM) * lit, halo: g.halo * lit };
};

export interface CamGoal {
  phi: number;
  radius: number;
  tx: number;
  ty: number;
  tz: number;
  theta: number;
}

// 镜头。theta 恒 0：相机在 U 的杯底一侧往开口看，U 在画面里正立。
// 横屏（aspect ≥ 1.2）：
//   0.00 宽阔、平：整只 U 两条带（含散开的开口端）都在，占画面六成宽
//   0.28 单条带：贴到左臂，主角落在画面左侧 1/5、中线略下，文字在右侧
//   0.40 交汇：镜头居中退一步，两臂在画面两侧、杯底在下方——看两条带怎么叠在一起
//   0.52 右臂 + 外侧楼群：臂在右 7/10 处、楼群在它右边完整入画，文字不压带
//   0.90 纸立起来：抬到 47°、拉远，整只 U 入画，标题落在杯口里
// p：窄屏（aspect ≤ 0.5，手机竖屏）的 radius / tx / tz。横屏构图装不进竖屏：主角会被 tx 推出画面、
//   整只 U 要占满宽度、右臂那拍楼群得挪到臂的右侧——所以每拍各给一组，中间比例线性过渡
type CamKey = { t: number } & CamGoal & { p?: Partial<Pick<CamGoal, 'radius' | 'tx' | 'tz'>> };
const CAM_KEYS: CamKey[] = [
  { t: 0.00, phi: 0.14, radius: 150, tx: 0, ty: 0, tz: -1, theta: 0, p: { radius: 470, tx: 3, tz: -1 } },
  { t: 0.10, phi: 0.16, radius: 95, tx: -12, ty: 0, tz: -19, theta: 0, p: { radius: 113, tx: -28, tz: -18.5 } },
  { t: 0.28, phi: 0.18, radius: 64, tx: -19, ty: 0, tz: -17.5, theta: 0, p: { radius: 81, tx: -30, tz: -17.5 } },
  { t: 0.40, phi: 0.22, radius: 122, tx: 0, ty: 0, tz: 9, theta: 0, p: { radius: 330, tx: 0, tz: -10 } },
  { t: 0.52, phi: 0.3, radius: 122, tx: 14, ty: 0, tz: -8, theta: 0, p: { radius: 165, tx: 45, tz: -22 } },
  { t: 0.72, phi: 0.3, radius: 122, tx: 14, ty: 0, tz: -8, theta: 0, p: { radius: 165, tx: 45, tz: -22 } },
  { t: 0.90, phi: 0.82, radius: 170, tx: 0, ty: 0, tz: 0, theta: 0, p: { radius: 470, tx: 5, tz: -21 } },
  { t: 1.00, phi: 0.86, radius: 172, tx: 0, ty: 0, tz: 0, theta: 0, p: { radius: 470, tx: 5, tz: -21 } },
];

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
type Fitted = 'radius' | 'tx' | 'tz';
// 同一拍、同一字段：横屏值与窄屏值各自插值，再按屏幕比例混合
const fitted = (k0: CamKey, k1: CamKey, w: number, f: Fitted, narrow: number): number => {
  const wide = lerp(k0[f], k1[f], w);
  const tall = lerp(k0.p?.[f] ?? k0[f], k1.p?.[f] ?? k1[f], w);
  return lerp(wide, tall, narrow);
};

export const cameraAt = (t: number, aspect: number): CamGoal => {
  const c = clamp01(t);
  let i = 0;
  while (i < CAM_KEYS.length - 2 && c > CAM_KEYS[i + 1].t) i++;
  const k0 = CAM_KEYS[i];
  const k1 = CAM_KEYS[i + 1];
  const w = smoothstep(k0.t, k1.t, c);
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? Math.max(0.25, aspect) : 1;
  // 比例从 1.2 窄到 0.5，横屏构图过渡到窄屏构图
  const narrow = clamp01((1.2 - safeAspect) / 0.7);
  return {
    phi: lerp(k0.phi, k1.phi, w),
    radius: fitted(k0, k1, w, 'radius', narrow),
    tx: fitted(k0, k1, w, 'tx', narrow),
    ty: lerp(k0.ty, k1.ty, w),
    tz: fitted(k0, k1, w, 'tz', narrow),
    theta: lerp(k0.theta, k1.theta, w),
  };
};

// 两种拖拽输入 → t（都只改滚动位置，真值仍只有滚动进度一个）
// 进度条：指针在轨道上的位置
export const scrubT = (clientX: number, left: number, width: number): number =>
  width > 0 ? clamp01((clientX - left) / width) : 0;
// 画面横向拖拽：拖满一屏走 0.6
export const DRAG_SPAN = 0.6;
export const dragT = (startT: number, dx: number, viewportW: number): number =>
  clamp01(startT + (dx / Math.max(1, viewportW)) * DRAG_SPAN);
