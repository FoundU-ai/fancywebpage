// 纯函数：U 形曲线、两条带、点散布、最近邻、楼群摆放（零依赖，供测试与场景共用）

export type Rng = () => number;

export const mulberry32 = (seed: number): Rng => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export interface Vec2 {
  x: number;
  z: number;
}

export interface Curve {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
}

// 整只 U 是一条三次贝塞尔（贴在纸上，y=0）：两端在 −z（画面上方）、杯底在 +z，照 logo 的比例——高 55、宽 68
export const U_CURVE: Curve = {
  p0: { x: -34, z: -30 },
  p1: { x: -44, z: 44 },
  p2: { x: 44, z: 44 },
  p3: { x: 34, z: -30 },
};

export const bezierPoint = (c: Curve, u: number): Vec2 => {
  const k = 1 - u;
  const a = k * k * k;
  const b = 3 * k * k * u;
  const d = 3 * k * u * u;
  const e = u * u * u;
  return {
    x: a * c.p0.x + b * c.p1.x + d * c.p2.x + e * c.p3.x,
    z: a * c.p0.z + b * c.p1.z + d * c.p2.z + e * c.p3.z,
  };
};

// 一条带 = U 的一段 [from, to]。along 是带内进度 0–1，u 是整条 U 上的进度——光走到哪、哪个点亮，都按 u 算
export interface RibbonSpec {
  curve: Curve;
  from: number;
  to: number;
  width: number;
  c0: string;
  c1: string;
}

// 两条带：左臂橙 = 人，右臂黄 = 企业；杯底 12% 交叠——那一段就是「拉手」，两条半透明的带叠在一起，颜色也叠
export const BAND_TALENT: RibbonSpec = { curve: U_CURVE, from: 0, to: 0.56, width: 7, c0: '#f46213', c1: '#ff9a2e' };
export const BAND_COMPANY: RibbonSpec = { curve: U_CURVE, from: 0.44, to: 1, width: 7, c0: '#ffc93c', c1: '#ffe047' };
export const BANDS: RibbonSpec[] = [BAND_TALENT, BAND_COMPANY];

export const curveU = (s: RibbonSpec, along: number): number => s.from + (s.to - s.from) * along;

export const curvePoint = (s: RibbonSpec, along: number): Vec2 => bezierPoint(s.curve, curveU(s, along));

// 单位法向量：对曲线做数值微分后旋转 90°——沿带前进时指向右侧（右臂上即朝 +x 的外侧）
export const curveNormal = (s: RibbonSpec, along: number): Vec2 => {
  const e = 1e-3;
  const p0 = curvePoint(s, along - e);
  const p1 = curvePoint(s, along + e);
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const len = Math.hypot(dx, dz) || 1;
  return { x: -dz / len, z: dx / len };
};

// 楼群在企业带四分之三处的外侧：光沿右臂上行，路过它
export const CITY_ALONG = 0.75;
export const cityAnchor = (): Vec2 => {
  const p = curvePoint(BAND_COMPANY, CITY_ALONG);
  const n = curveNormal(BAND_COMPANY, CITY_ALONG);
  return { x: p.x + n.x * 12, z: p.z + n.z * 12 };
};

export interface Dot {
  along: number;
  u: number;
  lateral: number;
  x: number;
  z: number;
  seed: number;
  group: 0 | 1;
}

export const scatter = (s: RibbonSpec, n: number, rng: Rng, group: 0 | 1): Dot[] => {
  const half = s.width / 2 - 0.4;
  const out: Dot[] = [];
  for (let i = 0; i < n; i++) {
    const along = rng();
    const lateral = (rng() * 2 - 1) * half;
    const p = curvePoint(s, along);
    const nrm = curveNormal(s, along);
    out.push({ along, u: curveU(s, along), lateral, x: p.x + nrm.x * lateral, z: p.z + nrm.z * lateral, seed: rng(), group });
  }
  return out;
};

export const heroIndex = (dots: Dot[], targetU: number): number => {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < dots.length; i++) {
    const d = Math.abs(dots[i].u - targetU);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
};

export const neighborsOf = (dots: Dot[], idx: number, k: number): number[] => {
  const cx = dots[idx].x;
  const cz = dots[idx].z;
  return dots
    .map((d, i) => ({ i, d: Math.hypot(d.x - cx, d.z - cz) }))
    .filter((e) => e.i !== idx)
    .sort((a, b) => a.d - b.d)
    .slice(0, k)
    .map((e) => e.i);
};

export interface Building {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  order: number;
  group: 0 | 1;
}

// 网格 cell = 2.2 + spread·0.04（spread=10 时即 2.6），抖动 ±0.5，w/d∈[1.2,2.2]，h∈[2.5,9]；
// order = 按到锚点距离的名次；返回按 order 升序
export const placeBuildings = (anchor: Vec2, n: number, rng: Rng, group: 0 | 1, spread: number): Building[] => {
  const cell = 2.2 + spread * 0.04;
  const cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.6)));
  const rows = Math.max(1, Math.ceil(n / cols));
  const out: Building[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols && out.length < n; c++) {
      const gx = (c - (cols - 1) / 2) * cell;
      const gz = (r - (rows - 1) / 2) * cell;
      const x = anchor.x + gx + (rng() * 2 - 1) * 0.5;
      const z = anchor.z + gz + (rng() * 2 - 1) * 0.5;
      const w = 1.2 + rng() * 1.0;
      const d = 1.2 + rng() * 1.0;
      const h = 2.5 + rng() * 6.5;
      out.push({ x, z, w, d, h, order: 0, group });
    }
  }
  const ranked = out
    .map((b) => ({ b, dist: Math.hypot(b.x - anchor.x, b.z - anchor.z) }))
    .sort((p, q) => p.dist - q.dist);
  ranked.forEach((e, i) => (e.b.order = i));
  return ranked.map((e) => e.b);
};
