import * as THREE from 'three';
import { canvas2D } from './canvas2d';
import { SLAB_DEPTH } from './geo';

// 深入城市后脚下的纸雕街区：一张 canvas 纹理画出街廓、街道与江河/海岸，
// 同时把街道几何导出给候选人光点的 shader，让「灯」真的走在「路」上。

export type Water = 'river' | 'coast' | undefined;

export interface Street { axis: 0 | 1; pos: number; from: number; to: number; major: boolean }
export interface Block { x: number; z: number; s: number }
export interface RiverPoint { x: number; z: number; nx: number; nz: number } // 河道上的点与法线（桥沿法线跨河）
export interface Ground {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial; // 受光的纸面：能接住楼群的投影
  streets: Street[];
  ringRoads: number[];  // 环形大道半径
  blocks: Block[];
  R: number;
  streams: THREE.Mesh;        // 沿街道流动的橙黄光流
  streamMat: THREE.ShaderMaterial;
  isWater: (x: number, z: number) => boolean;
  riverAt: ((t: number) => RiverPoint) | null; // t ∈ 0..1，从西到东沿河采样；没有江河时为 null
}

const PAPER = '#f2e9d6';
const BLOCK = '#e6d9bf';
const STREET = '#f9f3e6';
const WATER = '#d4e5f6';
const SHORE = '#b3cdea';
const TEX = 1024;
const GRID = 1.5; // 街区间距（世界单位）

type Rng = () => number;

/** 二次贝塞尔曲线上的点 */
function bezier(p0: number[], p1: number[], p2: number[], t: number): [number, number] {
  const u = 1 - t;
  return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
}

/** 江河：一条横贯城区的 S 形曲线（与城市半径挂钩，建地面之前就能算出河道位置） */
const RIVER_HALF = 0.55;
export function riverPointAt(R: number, t: number): RiverPoint {
  const p0 = [-R * 1.15, R * 0.5], p1 = [R * 0.15, R * 0.02], p2 = [R * 1.15, R * 0.4];
  const [x, z] = bezier(p0, p1, p2, t);
  const u = 1 - t;
  const tx = 2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]);
  const tz = 2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
  const L = Math.hypot(tx, tz) || 1;
  return { x, z, nx: -tz / L, nz: tx / L };
}

export function buildGround(R: number, water: Water, rand: Rng, exclude: { x: number; z: number; r: number }[] = []): Ground | null {
  // 江河：一条横贯城区的 S 形曲线；海岸：南侧一片带缓弯岸线的海
  const river = water === 'river'
    ? { p0: [-R * 1.15, R * 0.5], p1: [R * 0.15, R * 0.02], p2: [R * 1.15, R * 0.4], half: RIVER_HALF }
    : null;
  const riverPts: [number, number][] = [];
  if (river) for (let i = 0; i <= 48; i++) riverPts.push(bezier(river.p0, river.p1, river.p2, i / 48));
  const coastZ = (x: number) => R * (0.3 + 0.1 * Math.sin(x / R * 2.6 + 0.6));
  const inWater = (x: number, z: number) => {
    if (river) {
      let best = Infinity;
      for (const p of riverPts) { const d = Math.hypot(p[0] - x, p[1] - z); if (d < best) best = d; }
      return best < river.half;
    }
    if (water === 'coast') return z > coastZ(x);
    return false;
  };
  // 河道上的一点与它的法线（桥沿法线跨河摆放）
  const riverAt = river ? (t: number): RiverPoint => riverPointAt(R, t) : null;

  // ---- 街道：等距网格线，裁到陆地与圆盘内，取最长的一段 ----
  const streets: Street[] = [];
  const K = Math.floor((R * 0.92) / GRID);
  for (let k = -K; k <= K; k++) {
    const pos = k * GRID;
    for (const axis of [0, 1] as const) {
      let bestFrom = 0, bestTo = 0, from = NaN;
      const lim = Math.sqrt(Math.max(0, (R * 0.9) ** 2 - pos * pos));
      for (let a = -lim - 0.2; a <= lim + 0.2; a += 0.2) {
        const x = axis === 0 ? a : pos, z = axis === 0 ? pos : a;
        const land = Math.abs(a) <= lim && !inWater(x, z);
        if (land) { if (Number.isNaN(from)) from = a; }
        else if (!Number.isNaN(from)) { if (a - from > bestTo - bestFrom) { bestFrom = from; bestTo = a; } from = NaN; }
      }
      if (!Number.isNaN(from) && lim + 0.2 - from > bestTo - bestFrom) { bestFrom = from; bestTo = lim + 0.2; }
      if (bestTo - bestFrom > 1.2) streets.push({ axis, pos, from: bestFrom, to: bestTo, major: k % 3 === 0 });
    }
  }

  // 环形大道：大城市在内外城之间留一圈圆形 avenue，光流沿弧线跑
  const ringRoads = R > 6.2 ? [R * 0.55] : [];

  // ---- 街廓：网格 cell，中心与四角都在陆地上、且不压着地标才算可建 ----
  const blocks: Block[] = [];
  const cells: Block[] = [];
  const N = Math.ceil(R / GRID);
  for (let k = -N; k < N; k++) for (let m = -N; m < N; m++) {
    const cx = (k + 0.5) * GRID, cz = (m + 0.5) * GRID;
    const d = Math.hypot(cx, cz);
    if (d > R * 0.9) continue;
    const cell = { x: cx, z: cz, s: GRID };
    cells.push(cell);
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => [cx + sx * GRID * 0.5, cz + sz * GRID * 0.5]);
    const onRing = ringRoads.some((rr) => Math.abs(d - rr) < 0.6);
    const clear = !onRing && d > 2.6 && d < R * 0.86 && !exclude.some((e) => Math.hypot(cx - e.x, cz - e.z) < e.r);
    if (clear && !inWater(cx, cz) && corners.every(([x, z]) => !inWater(x, z))) blocks.push(cell);
  }

  // ---- 纹理 ----
  const c = document.createElement('canvas');
  c.width = c.height = TEX;
  const ctx = canvas2D(c);
  if (!ctx) return null;
  const px = TEX / 2 / R;
  const X = (x: number) => TEX / 2 + x * px;
  const Y = (z: number) => TEX / 2 + z * px;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, TEX, TEX);
  // 街廓：比纸面略深的贴纸块，深浅略有差异
  for (const b of cells) {
    const wet = inWater(b.x, b.z);
    if (wet) continue;
    ctx.fillStyle = `rgba(214, 198, 165, ${0.35 + rand() * 0.4})`;
    const g = 3.5 / px;
    ctx.fillRect(X(b.x - b.s / 2) + g, Y(b.z - b.s / 2) + g, b.s * px - g * 2, b.s * px - g * 2);
  }
  // 水
  if (river) {
    const path = () => {
      ctx.beginPath();
      riverPts.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Y(z)) : ctx.moveTo(X(x), Y(z))));
    };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    path(); ctx.strokeStyle = SHORE; ctx.lineWidth = river.half * 2 * px + 6; ctx.stroke();
    path(); ctx.strokeStyle = WATER; ctx.lineWidth = river.half * 2 * px; ctx.stroke();
    path(); ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = river.half * 0.5 * px; ctx.stroke();
  } else if (water === 'coast') {
    ctx.beginPath();
    ctx.moveTo(X(-R), Y(coastZ(-R)));
    for (let x = -R; x <= R; x += R / 24) ctx.lineTo(X(x), Y(coastZ(x)));
    ctx.lineTo(X(R), Y(R * 1.2)); ctx.lineTo(X(-R), Y(R * 1.2)); ctx.closePath();
    ctx.globalAlpha = 0.9; ctx.fillStyle = WATER; ctx.fill(); ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(X(-R), Y(coastZ(-R)));
    for (let x = -R; x <= R; x += R / 24) ctx.lineTo(X(x), Y(coastZ(x)));
    ctx.strokeStyle = SHORE; ctx.lineWidth = 3; ctx.stroke();
    // 岸线外几道淡淡的白浪
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2;
    for (let k = 1; k <= 3; k++) {
      ctx.beginPath();
      for (let x = -R; x <= R; x += R / 24) {
        const y = Y(coastZ(x) + k * 0.55 + 0.08 * Math.sin(x * 1.7 + k));
        x === -R ? ctx.moveTo(X(x), y) : ctx.lineTo(X(x), y);
      }
      ctx.stroke();
    }
  }
  // 街道：比纸面更亮的线，把街廓分开；主干道更宽并带一条浅色中线
  ctx.lineCap = 'butt';
  for (const st of streets) {
    const draw = (color: string, w: number, dash?: number[]) => {
      ctx.beginPath();
      ctx.setLineDash(dash ?? []);
      if (st.axis === 0) { ctx.moveTo(X(st.from), Y(st.pos)); ctx.lineTo(X(st.to), Y(st.pos)); }
      else { ctx.moveTo(X(st.pos), Y(st.from)); ctx.lineTo(X(st.pos), Y(st.to)); }
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
    };
    draw(STREET, (st.major ? 0.34 : 0.2) * px);
    if (st.major) draw('#e4d8bd', 0.05 * px, [0.5 * px, 0.4 * px]);
  }
  // 环形大道
  for (const rr of ringRoads) {
    ctx.beginPath(); ctx.arc(TEX / 2, TEX / 2, rr * px, 0, Math.PI * 2);
    ctx.strokeStyle = STREET; ctx.lineWidth = 0.34 * px; ctx.stroke();
    ctx.beginPath(); ctx.arc(TEX / 2, TEX / 2, rr * px, 0, Math.PI * 2);
    ctx.setLineDash([0.5 * px, 0.4 * px]); ctx.strokeStyle = '#e4d8bd'; ctx.lineWidth = 0.05 * px; ctx.stroke();
    ctx.setLineDash([]);
  }
  // 边缘渐隐到纸底
  ctx.globalCompositeOperation = 'destination-in';
  const g = ctx.createRadialGradient(TEX / 2, TEX / 2, TEX * 0.36, TEX / 2, TEX / 2, TEX * 0.5);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, TEX, TEX);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  // 受光材质而不是纯贴图：顶光 + 日光下亮度与原来的无光材质几乎一致，但能接住楼群的投影
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, roughness: 1, metalness: 0 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(R * 2, R * 2), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = SLAB_DEPTH + 0.012;
  mesh.renderOrder = 1;
  mesh.receiveShadow = true;
  mesh.visible = false;

  // ---- 光流：每条街道一条窄带，shader 里跑橙→黄渐变的彗尾 ----
  const pos: number[] = [], along: number[] = [], side: number[] = [], len: number[] = [], seed: number[] = [];
  const idx: number[] = [];
  const W = 0.11;
  const y = SLAB_DEPTH + 0.03;
  let base = 0;
  const quad = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number, L: number, sd: number) => {
    pos.push(ax, y, az, bx, y, bz, cx, y, cz, dx, y, dz);
    along.push(0, 0, 1, 1);
    side.push(-1, 1, -1, 1);
    len.push(L, L, L, L);
    seed.push(sd, sd, sd, sd);
    idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    base += 4;
  };
  for (const st of streets) {
    const L = st.to - st.from;
    const sd = rand();
    if (st.axis === 0) quad(st.from, st.pos - W, st.from, st.pos + W, st.to, st.pos - W, st.to, st.pos + W, L, sd);
    else quad(st.pos - W, st.from, st.pos + W, st.from, st.pos - W, st.to, st.pos + W, st.to, L, sd);
  }
  for (const rr of ringRoads) {
    const n = 96, sd = rand();
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      // 环上每个小段都映射到整圈的 along，用 aAlong 之外的 aSeg 存段起点：这里直接把 along 压缩到段内再在 shader 里还原
      pos.push(Math.cos(a0) * (rr - W), y, Math.sin(a0) * (rr - W), Math.cos(a0) * (rr + W), y, Math.sin(a0) * (rr + W),
        Math.cos(a1) * (rr - W), y, Math.sin(a1) * (rr - W), Math.cos(a1) * (rr + W), y, Math.sin(a1) * (rr + W));
      along.push(i / n, i / n, (i + 1) / n, (i + 1) / n);
      side.push(-1, 1, -1, 1);
      len.push(rr * Math.PI * 2, rr * Math.PI * 2, rr * Math.PI * 2, rr * Math.PI * 2);
      seed.push(sd, sd, sd, sd);
      idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
      base += 4;
    }
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  sg.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
  sg.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  sg.setAttribute('aLen', new THREE.Float32BufferAttribute(len, 1));
  sg.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  sg.setIndex(idx);
  const streamMat = new THREE.ShaderMaterial({
    vertexShader: STREAM_VERT,
    fragmentShader: STREAM_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uA: { value: new THREE.Color('#f46213') },
      uB: { value: new THREE.Color('#ffd93a') },
    },
    transparent: true,
    depthWrite: false,
  });
  const streams = new THREE.Mesh(sg, streamMat);
  streams.renderOrder = 2;
  streams.visible = false;
  return { mesh, mat, streets, ringRoads, blocks, R, streams, streamMat, isWater: inWater, riverAt };
}

const STREAM_VERT = /* glsl */ `
  attribute float aAlong;
  attribute float aSide;
  attribute float aLen;
  attribute float aSeed;
  varying float vAlong;
  varying float vSide;
  varying float vLen;
  varying float vSeed;
  void main() {
    vAlong = aAlong; vSide = aSide; vLen = aLen; vSeed = aSeed;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// 光流：沿街 3.2 个单位一颗「彗星」，亮头长尾；颜色沿街从橙到黄线性渐变，像 DOROT 的彩带
const STREAM_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uA;
  uniform vec3 uB;
  varying float vAlong;
  varying float vSide;
  varying float vLen;
  varying float vSeed;
  void main() {
    float along = vSeed > 0.5 ? vAlong : 1.0 - vAlong;
    float cycles = max(1.0, floor(vLen / 3.2 + 0.5));
    float x = along * cycles - uTime * 0.55 + vSeed * 7.0;
    float comet = pow(1.0 - fract(x), 4.0);
    vec3 col = mix(uA, uB, vAlong);
    col = mix(col, vec3(1.0, 0.97, 0.86), comet * 0.35);
    float alpha = comet * smoothstep(0.0, 0.5, 1.0 - abs(vSide)) * 0.85;
    alpha *= smoothstep(0.0, 0.08, vAlong) * (1.0 - smoothstep(0.92, 1.0, vAlong));
    gl_FragColor = vec4(col, alpha * uOpacity);
  }
`;

/** 给光点分配一条街道：按街道长度加权抽取 */
export function pickStreet(streets: Street[], rand: Rng): Street {
  let total = 0;
  for (const s of streets) total += s.to - s.from;
  let r = rand() * total;
  for (const s of streets) { r -= s.to - s.from; if (r <= 0) return s; }
  return streets[streets.length - 1];
}
