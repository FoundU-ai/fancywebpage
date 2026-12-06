// 纯数据：平面图、路线、万点、logo 地面格（只被 story.ts 依赖，供测试与场景共用）

export type Vec2 = { x: number; z: number };
type Seg2 = [number, number, number, number];

export const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);

// 平面图：30 × 20 的一个楼层，中间是核心（业务目标），四周是房间与工位
export const PLAN_W = 30;
export const PLAN_D = 20;

// 墙线：外框留一个入口（左上），内墙各留门洞——路线正好从门洞穿过去
export const WALLS: Seg2[] = [
  [-15, -10, 15, -10],
  [15, -10, 15, 10],
  [15, 10, -15, 10],
  [-15, -10, -15, 8.7], // 左外墙到 8.7 为止，上面是入口
  // 两道竖墙
  [-5, -10, -5, -8],
  [-5, -6.4, -5, 1],
  [-5, 3.5, -5, 10],
  [5, -10, 5, -3.5],
  [5, -1, 5, 6.6],
  [5, 8.2, 5, 10],
  // 左右两道横墙
  [-15, 0, -11, 0],
  [-8.5, 0, -5, 0],
  [5, 0, 8.5, 0],
  [11, 0, 15, 0],
  // 核心
  [-2.5, -2.5, 2.5, -2.5],
  [2.5, -2.5, 2.5, 2.5],
  [2.5, 2.5, -2.5, 2.5],
  [-2.5, 2.5, -2.5, -2.5],
];

// 工位 / 会议桌：[中心 x, 中心 z, 宽, 深]
export const DESKS: [number, number, number, number][] = [
  [-13.5, 6.5, 2.4, 1.2],
  [-13.5, 4, 2.4, 1.2],
  [-7.5, 6.5, 2.4, 1.2],
  [-7.5, 4, 2.4, 1.2],
  [-13.5, -3, 2.4, 1.2],
  [-13.5, -6, 2.4, 1.2],
  [-6.5, -3.5, 2.4, 1.2],
  [-12, -9, 3, 1],
  [-3.5, -8.5, 2, 1],
  [3.5, 9.2, 2, 1],
  [13, 3, 2.4, 1.2],
  [13, 6, 2.4, 1.2],
  [6.5, 3, 2.4, 1.2],
  [13, -5, 2.4, 1.2],
  [13, -8, 2.4, 1.2],
  [7, -6, 2.4, 1.2],
  [7, -9, 2.4, 1.2],
];

export function deskSegs(): Seg2[] {
  const out: Seg2[] = [];
  for (const [cx, cz, w, d] of DESKS) {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    out.push([x0, z0, x1, z0], [x1, z0, x1, z1], [x1, z1, x0, z1], [x0, z1, x0, z0]);
  }
  return out;
}

// ---------- 路线 ----------
// 从左上入口进来，穿过左边两间房、下面一排、右边两间房，最后从上面回到核心
const ROUTE_RAW: [number, number][] = [
  [-21, 9.5],
  [-12, 9.5],
  [-12, 1.2],
  [-9.75, 1.2],
  [-9.75, -5],
  [-9.75, -7.2],
  [3, -7.2],
  [5, -2.25],
  [9.75, -2.25],
  [9.75, 1.2],
  [9.75, 5],
  [9.75, 7.4],
  [0, 7.4],
  [0, 0],
];

// Chaikin 切角：拐角变圆，线稿才像手画的
const chaikin = (pts: [number, number][], iterations: number): [number, number][] => {
  let cur = pts;
  for (let it = 0; it < iterations; it++) {
    const next: [number, number][] = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i];
      const b = cur[i + 1];
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(cur[cur.length - 1]);
    cur = next;
  }
  return cur;
};

export const ROUTE = chaikin(ROUTE_RAW, 2);

const CUM: number[] = [0];
for (let i = 1; i < ROUTE.length; i++) {
  const a = ROUTE[i - 1];
  const b = ROUTE[i];
  CUM.push(CUM[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
}
export const ROUTE_LEN = CUM[CUM.length - 1];

// 路线折线的每个顶点带自己的弧长参数
export const ROUTE_PTS: (Vec2 & { u: number })[] = ROUTE.map(([x, z], i) => ({ x, z, u: CUM[i] / ROUTE_LEN }));

// 弧长参数 u ∈ [0,1] → 路线上的点
export const routePoint = (u: number): Vec2 => {
  const target = clamp01(u) * ROUTE_LEN;
  let lo = 0;
  let hi = CUM.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (CUM[mid] <= target) lo = mid;
    else hi = mid;
  }
  const a = ROUTE[lo];
  const b = ROUTE[hi];
  const segLen = CUM[hi] - CUM[lo];
  const k = segLen > 0 ? (target - CUM[lo]) / segLen : 0;
  return { x: a[0] + (b[0] - a[0]) * k, z: a[1] + (b[1] - a[1]) * k };
};

// 平面上任意一点：路线上离它最近的点的参数——墙线按这个值决定「什么时候被点亮」
export const nearestRoute = (x: number, z: number): number => {
  let best = Infinity;
  let bestU = 0;
  for (let i = 0; i < ROUTE.length - 1; i++) {
    const a = ROUTE[i];
    const b = ROUTE[i + 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len2 = dx * dx + dz * dz;
    const k = len2 > 0 ? clamp01(((x - a[0]) * dx + (z - a[1]) * dz) / len2) : 0;
    const px = a[0] + dx * k;
    const pz = a[1] + dz * k;
    const d = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d < best) {
      best = d;
      bestU = (CUM[i] + Math.sqrt(len2) * k) / ROUTE_LEN;
    }
  }
  return bestU;
};

// 路过的工位：路线上的几处节点，光点到就着起来（吸附到切角后的路线上，光点正好穿过）
const STATION_PTS: [number, number][] = [
  [-12, 9.5],
  [-9.75, -5],
  [3, -7.2],
  [9.75, 1.2],
  [9.75, 7.4],
  [0, 7.4],
];
export const STATIONS: (Vec2 & { u: number })[] = STATION_PTS.map(([x, z]) => {
  const u = nearestRoute(x, z);
  const p = routePoint(u);
  return { x: p.x, z: p.z, u };
});

// 线稿入场的次序：离入口越远越晚
export const DRAW_SPAN = 60;
export const drawOrder = (x: number, z: number): number =>
  Math.hypot(x - ROUTE_RAW[0][0], z - ROUTE_RAW[0][1]) / DRAW_SPAN;

// ---------- 可复现随机 ----------
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// ---------- 万点 ----------
export interface Dot {
  x: number;
  z: number;
  size: number;
  along: number; // 0 左（橙）→ 1 右（黄）
  seed: number;
}

export const FIELD_R = 100;
export const CLEAR_X = 10; // 主角升起的地方留一小块空地
export const CLEAR_Z = 7;

// 地面上的一片圆盘：靠中心密、往外疏；平面图脚下留空
export const scatterDots = (n: number, seed: number): Dot[] => {
  const rnd = mulberry32(seed);
  const out: Dot[] = [];
  for (let i = 0; i < n; i++) {
    let x = 0;
    let z = 0;
    for (let tries = 0; tries < 8; tries++) {
      const r = FIELD_R * Math.pow(rnd(), 0.72);
      const a = rnd() * Math.PI * 2;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
      if ((x * x) / (CLEAR_X * CLEAR_X) + (z * z) / (CLEAR_Z * CLEAR_Z) >= 1) break;
    }
    const v = rnd();
    // 多数是细尘，少数是大星
    const size = v < 0.06 ? 0.2 + 0.1 * rnd() : 0.05 + 0.1 * v * v;
    out.push({ x, z, size, along: clamp01((x + FIELD_R) / (2 * FIELD_R)), seed: rnd() });
  }
  return out;
};

// 离原点（主角升起的地方）最近的 k 颗：开场跟着亮一下
export const neighborsOf = (dots: Dot[], k: number, minDist: number): number[] =>
  dots
    .map((d, i) => ({ i, d: Math.hypot(d.x, d.z) }))
    .filter((o) => o.d >= minDist)
    .sort((a, b) => a.d - b.d)
    .slice(0, k)
    .map((o) => o.i);

// ---------- logo 地面格 ----------
// 楼脚四周的格子；镜头在 0.86 那帧是从 +z 俯视，画面覆盖 z ∈ [−58, 25]，所以格子往 −z 多铺
export const CELL_X = 9;
export const CELL_Z = 7;
export const TILE_W = 7.4;
export const TILE_H = 4.4;
const GRID = { x0: 0, z0: -10, cols: 13, rows: 12 };

export const logoCells = (count: number): Vec2[] => {
  const cells: (Vec2 & { d: number })[] = [];
  for (let i = 0; i < GRID.cols; i++) {
    for (let j = 0; j < GRID.rows; j++) {
      const x = GRID.x0 + (i - (GRID.cols - 1) / 2) * CELL_X;
      const z = GRID.z0 + (j - (GRID.rows - 1) / 2) * CELL_Z;
      if (Math.abs(x) < PLAN_W / 2 - 0.5 && Math.abs(z) < PLAN_D / 2 + 1) continue;
      const d = (x * x) / (52 * 52) + ((z + 4) * (z + 4)) / (50 * 50);
      cells.push({ x, z, d });
    }
  }
  cells.sort((a, b) => a.d - b.d);
  return cells.slice(0, count).map(({ x, z }) => ({ x, z }));
};
