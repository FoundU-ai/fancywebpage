// 纯函数：带曲线、点散布、最近邻、楼群摆放（零依赖，供测试与场景共用）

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

export interface RibbonSpec {
  x0: number;
  x1: number;
  width: number;
  zAmp: number;
  zWave: number;
  zOffset: number;
  phase: number;
}

export const MAIN_RIBBON: RibbonSpec = { x0: -60, x1: 40, width: 7, zAmp: 6, zWave: 2.2, zOffset: 0, phase: 0 };
export const FAR_RIBBONS: RibbonSpec[] = [
  { ...MAIN_RIBBON, zAmp: 4, zOffset: 22, phase: 1.3 },
  { ...MAIN_RIBBON, zAmp: 4, zOffset: -22, phase: 2.9 },
];

export const curvePoint = (s: RibbonSpec, along: number): Vec2 => ({
  x: s.x0 + (s.x1 - s.x0) * along,
  z: s.zOffset + s.zAmp * Math.sin(along * Math.PI * s.zWave + s.phase),
});

// 单位法向量：对曲线做数值微分后旋转 90°，指向 +z 侧
export const curveNormal = (s: RibbonSpec, along: number): Vec2 => {
  const e = 1e-3;
  const p0 = curvePoint(s, along - e);
  const p1 = curvePoint(s, along + e);
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const len = Math.hypot(dx, dz) || 1;
  return { x: -dz / len, z: dx / len };
};

// 带子终点沿切线方向再往前 dist：楼群/远带的锚点
export const curveBeyond = (s: RibbonSpec, dist: number): Vec2 => {
  const p0 = curvePoint(s, 0.98);
  const p1 = curvePoint(s, 1);
  const len = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
  return { x: p1.x + ((p1.x - p0.x) / len) * dist, z: p1.z + ((p1.z - p0.z) / len) * dist };
};

export interface Dot {
  along: number;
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
    out.push({ along, lateral, x: p.x + nrm.x * lateral, z: p.z + nrm.z * lateral, seed: rng(), group });
  }
  return out;
};

export const heroIndex = (dots: Dot[], targetAlong: number): number => {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < dots.length; i++) {
    const d = Math.abs(dots[i].along - targetAlong);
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
