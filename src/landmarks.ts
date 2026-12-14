import * as THREE from 'three';
import { canvas2D } from './canvas2d';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// 地标：用基本几何体拼出「一眼认得出」的轮廓，但不再是单色剪影——
// 每个构件有自己的颜色（玻璃、混凝土、红墙、黄瓦、钢桁架），楼身带程序生成的窗格贴图。
// 同一座地标的构件合并成一个几何体（顶点色 + uv），一次绘制；所有构件以 y=0 为地面。

type Win = 0 | 1;
type Part = {
  w: number; h: number; d: number; x?: number; y?: number; z?: number;
  ry?: number; rz?: number; taper?: number; twist?: number; segs?: number;
  prof?: (t: number) => number; // 沿高度的收分曲线（0 底 → 1 顶），覆盖 taper
  color: string; win?: Win;     // win = 1 时侧面贴窗格
  bay?: number; floor?: number; // 窗格的开间 / 层高（世界单位）
};

// 材质色板
const C = {
  white: '#f0ece3', stone: '#e4dccd', concrete: '#cfc8bb', marble: '#f4efe6',
  silver: '#cdd2d8', steel: '#9aa3b2', darkSteel: '#4f5866',
  glass: '#b4c6de', glassL: '#c3d3e8',
  redWall: '#b4392e', redDark: '#8f2a22', roofY: '#e3aa2e', roofD: '#3e4756',
  gold: '#d2a63c', magenta: '#b23a4e',
  hill: '#b3c19a',   // 山体（N 南山塔的南山）
  lionFace: '#e8b04a', // 醒狮头：比金更橙的狮金色
  wood: '#c98f56',   // 洪崖洞的吊脚楼木色
};

// ---- 窗格贴图：4 开间 × 4 层一块，可平铺。墙格纯白（让顶点色透出来），窗是深玻璃；
// 另有一张发光贴图让约三成窗亮着灯（白天只透一点点暖） ----
let winTex: { map: THREE.CanvasTexture; em: THREE.CanvasTexture } | null = null;
export function getWinTexture() {
  if (winTex) return winTex;
  const N = 256, cell = 64;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const ctx = canvas2D(c);
  const e = document.createElement('canvas'); e.width = e.height = N;
  const ex = canvas2D(e);
  if (!ctx || !ex) return { map: null, em: null };
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, N, N);
  ex.fillStyle = '#000'; ex.fillRect(0, 0, N, N);
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const x = i * cell, y = j * cell;
    const tone = 0.72 + rnd() * 0.28;
    // 窗玻璃只比墙深一截：远看是细密的楼层纹理，而不是黑白棋盘
    const g = ctx.createLinearGradient(x, y, x + cell, y + cell);
    g.addColorStop(0, `rgb(${(170 * tone) | 0},${(178 * tone) | 0},${(196 * tone) | 0})`);
    g.addColorStop(1, `rgb(${(138 * tone) | 0},${(148 * tone) | 0},${(170 * tone) | 0})`);
    ctx.fillStyle = g; ctx.fillRect(x + 13, y + 14, cell - 26, cell - 28);
    ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.fillRect(x + cell / 2 - 1, y + 14, 2, cell - 28);
    if (rnd() < 0.3) {
      ex.fillStyle = `rgba(255,${(190 + rnd() * 40) | 0},${(110 + rnd() * 40) | 0},${(0.6 + rnd() * 0.4).toFixed(2)})`;
      ex.fillRect(x + 13, y + 14, cell - 26, cell - 28);
    }
  }
  const mk = (cv: HTMLCanvasElement, aniso: number) => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    return t;
  };
  winTex = { map: mk(c, 8), em: mk(e, 4) };
  return winTex;
}

function tag(g: THREE.BufferGeometry, color: string) {
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

/** 不贴窗的面：uv 全指到贴图左上角的墙格（纯白） */
export function zeroUV(g: THREE.BufferGeometry) {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.002, 0.002);
}

/** 盒子的四个侧面按尺寸铺窗格，顶底面指到墙格 */
export function scaleBoxUV(g: THREE.BufferGeometry, w: number, h: number, d: number, hs: number, bay: number, floor: number) {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const side = 2 * (hs + 1);
  const counts = [side, side, 4, 4, side, side];
  const reps: [number, number][] = [
    [Math.max(1, Math.round(d / bay)), Math.max(1, Math.round(h / floor))], [Math.max(1, Math.round(d / bay)), Math.max(1, Math.round(h / floor))],
    [0, 0], [0, 0],
    [Math.max(1, Math.round(w / bay)), Math.max(1, Math.round(h / floor))], [Math.max(1, Math.round(w / bay)), Math.max(1, Math.round(h / floor))],
  ];
  let o = 0;
  for (let f = 0; f < 6; f++) {
    const [ru, rv] = reps[f];
    for (let i = 0; i < counts[f]; i++) uv.setXY(o + i, (uv.getX(o + i) * ru) / 4, (uv.getY(o + i) * rv) / 4);
    o += counts[f];
  }
}

/** 圆柱侧面铺窗格，顶底面指到墙格 */
function scaleCylUV(g: THREE.BufferGeometry, r: number, h: number, bay = 0.22, floor = 0.26) {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const ru = Math.max(1, Math.round((Math.PI * 2 * r) / bay)) / 4;
  const rv = Math.max(1, Math.round(h / floor)) / 4;
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(n.getY(i)) > 0.9) uv.setXY(i, 0.002, 0.002);
    else uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * rv);
  }
}

// ---- 构件 ----

function box(parts: THREE.BufferGeometry[], b: Part) {
  const hs = b.segs ?? 1;
  const g = new THREE.BoxGeometry(b.w, b.h, b.d, 1, hs, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const t = (p.getY(i) + b.h / 2) / b.h; // 0 底 → 1 顶
    const s = b.prof ? b.prof(t) : 1 - (1 - (b.taper ?? 1)) * t;
    const a = (b.twist ?? 0) * t;
    const x = p.getX(i) * s, z = p.getZ(i) * s;
    p.setX(i, x * Math.cos(a) - z * Math.sin(a));
    p.setZ(i, x * Math.sin(a) + z * Math.cos(a));
  }
  g.computeVertexNormals();
  if (b.win) scaleBoxUV(g, b.w, b.h, b.d, hs, b.bay ?? 0.22, b.floor ?? 0.26); else zeroUV(g);
  if (b.rz) g.rotateZ(b.rz);
  if (b.ry) g.rotateY(b.ry);
  g.translate(b.x ?? 0, (b.y ?? 0) + b.h / 2, b.z ?? 0);
  tag(g, b.color);
  parts.push(g);
}

function cyl(parts: THREE.BufferGeometry[], rTop: number, rBot: number, h: number, x: number, y: number, z: number, segs: number, color: string, win: Win = 0, sx = 1) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  if (win) scaleCylUV(g, (rTop + rBot) / 2, h); else zeroUV(g);
  if (sx !== 1) g.scale(sx, 1, 1);
  g.translate(x, y + h / 2, z);
  tag(g, color);
  parts.push(g);
}

function sphere(parts: THREE.BufferGeometry[], r: number, x: number, y: number, z: number, color: string) {
  const g = new THREE.SphereGeometry(r, 28, 18);
  zeroUV(g); g.translate(x, y, z); tag(g, color);
  parts.push(g);
}

function dome(parts: THREE.BufferGeometry[], r: number, x: number, y: number, z: number, color: string) {
  const g = new THREE.SphereGeometry(r, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  zeroUV(g); g.translate(x, y, z); tag(g, color);
  parts.push(g);
}

function ring(parts: THREE.BufferGeometry[], r: number, tube: number, y: number, color: string, sx = 1) {
  const g = new THREE.TorusGeometry(r, tube, 8, 48);
  g.rotateX(Math.PI / 2);
  if (sx !== 1) g.scale(sx, 1, 1);
  g.translate(0, y, 0);
  zeroUV(g); tag(g, color);
  parts.push(g);
}

function cone(parts: THREE.BufferGeometry[], r: number, h: number, x: number, y: number, z: number, segs: number, color: string, sx = 1, sz = 1, ry = 0) {
  const g = new THREE.ConeGeometry(r, h, segs);
  if (ry) g.rotateY(ry);
  if (sx !== 1 || sz !== 1) g.scale(sx, 1, sz);
  g.translate(x, y + h / 2, z);
  zeroUV(g); tag(g, color);
  parts.push(g);
}

/** 两点之间的细杆（桁架、斜撑、斜柱） */
function strut(parts: THREE.BufferGeometry[], ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, color: string) {
  const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r, r, len, 6);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  g.translate(ax, ay, az);
  zeroUV(g); tag(g, color);
  parts.push(g);
}

/** 从底部半径 spread 收拢到顶部 0.18 的斜柱，放在方位角 a（弧度）上 */
function leg(parts: THREE.BufferGeometry[], len: number, r0: number, r1: number, spread: number, a: number, color: string) {
  const g = new THREE.CylinderGeometry(r1, r0, len, 10);
  g.translate(0, len / 2, 0);
  g.rotateZ(Math.atan2(spread - 0.18, len));
  g.translate(spread, 0, 0);
  g.rotateY(-a);
  zeroUV(g); tag(g, color);
  parts.push(g);
}

// ---- 原型库 ----

const BUILDERS: Record<string, () => THREE.BufferGeometry> = {
  // 东方明珠：白混凝土三斜柱 + 绛红大小球 + 观景环 + 天线
  pearl() {
    const p: THREE.BufferGeometry[] = [];
    cyl(p, 1.3, 1.45, 0.3, 0, 0, 0, 32, C.white);
    dome(p, 1.0, 0, 0.25, 0, C.stone);
    for (let i = 0; i < 3; i++) leg(p, 5.0, 0.2, 0.12, 1.05, (i * Math.PI * 2) / 3, C.white);
    cyl(p, 0.24, 0.32, 6.6, 0, 0, 0, 20, C.white);
    ring(p, 1.0, 0.05, 3.3, C.white);
    sphere(p, 0.82, 0, 3.3, 0, C.magenta);
    sphere(p, 0.5, 0, 5.7, 0, C.magenta);
    sphere(p, 0.22, 0, 6.45, 0, C.magenta);
    cyl(p, 0.05, 0.09, 1.9, 0, 6.6, 0, 8, C.steel);
    cyl(p, 0.02, 0.04, 1.0, 0, 8.5, 0, 6, C.redWall);
    return merge(p);
  },
  // 上海中心：扭转收分的玻璃塔 + 冠部
  twist() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.6, h: 0.3, d: 2.4, color: C.stone });
    box(p, { w: 2.2, h: 9.6, d: 1.9, taper: 0.42, twist: 1.6, segs: 28, color: C.glass, win: 1, bay: 0.18, floor: 0.2 });
    box(p, { w: 0.55, h: 0.5, d: 0.45, y: 9.6, color: C.steel });
    return merge(p);
  },
  // 环球金融中心：下段整塔、上段两条腿夹着「开瓶器」的口
  swfc() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.3, h: 0.4, d: 1.9, color: C.concrete });
    box(p, { w: 1.8, h: 6.2, d: 1.4, y: 0.4, color: C.glassL, win: 1 });
    box(p, { w: 0.62, h: 2.6, d: 1.4, x: -0.59, y: 6.6, color: C.glassL, win: 1 });
    box(p, { w: 0.62, h: 2.6, d: 1.4, x: 0.59, y: 6.6, color: C.glassL, win: 1 });
    box(p, { w: 1.8, h: 0.9, d: 1.4, y: 9.2, color: C.glassL, win: 1 });
    return merge(p);
  },
  // 金茂大厦：一段主塔 + 节节收分的 10 层腰檐 + 金色塔尖
  jinmao() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.4, h: 0.5, d: 2.4, color: C.concrete });
    box(p, { w: 1.9, h: 4.0, d: 1.9, y: 0.5, color: C.silver, win: 1 });
    let w = 1.9, y = 4.5;
    for (let k = 0; k < 10; k++) {
      box(p, { w, h: 0.42, d: w, y, color: C.silver, win: 1, floor: 0.21 });
      box(p, { w: w + 0.1, h: 0.05, d: w + 0.1, y: y + 0.42, color: C.steel });
      y += 0.46; w *= 0.86;
    }
    cyl(p, 0.04, 0.1, 1.3, 0, y, 0, 8, C.gold);
    return merge(p);
  },
  // 中国尊：腰身内收的玻璃方塔
  zun() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 3.0, h: 0.5, d: 3.0, color: C.stone });
    box(p, { w: 2.5, h: 9.2, d: 2.5, y: 0.5, prof: (t) => 1 - 0.3 * Math.pow(t, 0.8), segs: 30, color: C.glass, win: 1, bay: 0.2, floor: 0.2 });
    box(p, { w: 1.75, h: 0.4, d: 1.75, y: 9.7, color: C.steel });
    return merge(p);
  },
  // 央视总部：两座相向倾斜的塔 + 顶部横臂 + 基座
  cctv() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 4.8, h: 0.6, d: 1.9, color: C.concrete });
    box(p, { w: 1.0, h: 6.4, d: 1.5, x: -1.5, y: 0.6, rz: -0.09, color: C.silver, win: 1 });
    box(p, { w: 1.0, h: 6.4, d: 1.5, x: 1.5, y: 0.6, rz: 0.09, color: C.silver, win: 1 });
    box(p, { w: 4.6, h: 1.3, d: 1.5, x: 0.2, y: 6.5, color: C.silver, win: 1 });
    box(p, { w: 1.2, h: 2.2, d: 1.5, x: 2.2, y: 4.3, color: C.silver, win: 1 });
    return merge(p);
  },
  // 楼阁式塔（雷峰塔 / 大雁塔）：石台基、红墙、深瓦重檐、金刹
  pagoda() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.6, h: 0.35, d: 2.6, color: C.stone });
    let w = 2.0, y = 0.35;
    for (let k = 0; k < 6; k++) {
      box(p, { w, h: 0.6, d: w, y, color: C.redWall, win: 1, bay: 0.42, floor: 0.3 });
      cone(p, w * 0.88, 0.3, 0, y + 0.6, 0, 4, C.roofD, 1, 1, Math.PI / 4);
      y += 0.86; w *= 0.86;
    }
    cyl(p, 0.04, 0.1, 1.1, 0, y, 0, 8, C.gold);
    sphere(p, 0.08, 0, y + 1.15, 0, C.gold);
    return merge(p);
  },
  // 电视塔：混凝土柱 + 玻璃观景盘 + 红白相间的天线
  tvtower() {
    const p: THREE.BufferGeometry[] = [];
    cyl(p, 0.42, 0.62, 4.6, 0, 0, 0, 20, C.concrete, 1);
    cyl(p, 1.15, 0.8, 0.55, 0, 4.6, 0, 24, C.glassL);
    cyl(p, 0.62, 1.0, 0.5, 0, 5.15, 0, 20, C.concrete);
    cyl(p, 0.16, 0.4, 1.3, 0, 5.65, 0, 12, C.white);
    cyl(p, 0.05, 0.1, 2.4, 0, 6.95, 0, 8, C.white);
    for (let k = 0; k < 3; k++) cyl(p, 0.085, 0.095, 0.32, 0, 7.2 + k * 0.7, 0, 8, C.redWall);
    return merge(p);
  },
  // 广州塔：24 根白斜柱编成的椭圆网格 + 几道环 + 观景台 + 天线
  canton() {
    const p: THREE.BufferGeometry[] = [];
    cyl(p, 1.55, 1.9, 0.25, 0, 0, 0, 32, C.stone, 0, 1.3);
    for (let i = 0; i < 24; i++) {
      const a0 = (i / 24) * Math.PI * 2, a1 = a0 + 1.4;
      strut(p, Math.cos(a0) * 1.5 * 1.3, 0.25, Math.sin(a0) * 1.5, Math.cos(a1) * 0.55 * 1.3, 8.4, Math.sin(a1) * 0.55, 0.035, C.white);
    }
    ring(p, 1.12, 0.04, 2.2, C.white, 1.3);
    ring(p, 0.95, 0.04, 3.8, C.white, 1.3);
    ring(p, 0.78, 0.04, 5.4, C.white, 1.3);
    ring(p, 0.62, 0.04, 7.0, C.white, 1.3);
    cyl(p, 0.78, 0.82, 0.45, 0, 5.2, 0, 24, C.glassL, 0, 1.15);
    cyl(p, 0.06, 0.14, 1.8, 0, 8.4, 0, 8, C.steel);
    cyl(p, 0.02, 0.04, 1.0, 0, 10.2, 0, 6, C.steel);
    return merge(p);
  },
  // 宫殿（太和殿）：三层汉白玉台基、红墙檐柱、黄琉璃瓦重檐、两侧配殿
  hall() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 4.0, h: 0.14, d: 3.0, color: C.marble });
    box(p, { w: 3.6, h: 0.14, d: 2.6, y: 0.14, color: C.marble });
    box(p, { w: 3.2, h: 0.14, d: 2.2, y: 0.28, color: C.marble });
    box(p, { w: 2.8, h: 0.95, d: 1.8, y: 0.42, color: C.redWall, win: 1, bay: 0.36, floor: 0.4 });
    for (let i = 0; i < 8; i++) cyl(p, 0.05, 0.05, 0.95, -1.3 + i * 0.371, 0.42, 1.0, 8, C.redDark);
    cone(p, 2.5, 0.55, 0, 1.37, 0, 4, C.roofY, 1, 0.7, Math.PI / 4);
    box(p, { w: 2.0, h: 0.5, d: 1.2, y: 1.75, color: C.redWall, win: 1, bay: 0.36, floor: 0.4 });
    cone(p, 1.9, 0.75, 0, 2.25, 0, 4, C.roofY, 1, 0.65, Math.PI / 4);
    box(p, { w: 1.1, h: 0.12, d: 0.3, y: 3.0, color: C.roofD });
    for (const sx of [-1, 1]) {
      box(p, { w: 1.5, h: 0.2, d: 1.2, x: sx * 3.0, color: C.marble });
      box(p, { w: 1.2, h: 0.55, d: 0.9, x: sx * 3.0, y: 0.2, color: C.redWall, win: 1, bay: 0.36, floor: 0.4 });
      cone(p, 1.0, 0.4, sx * 3.0, 0.75, 0, 4, C.roofY, 1, 0.75, Math.PI / 4);
    }
    return merge(p);
  },
  // 拱门（东方之门）：两腿 + 顶部横梁，通体玻璃
  arch() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 3.8, h: 0.3, d: 1.6, color: C.concrete });
    box(p, { w: 1.1, h: 5.6, d: 1.3, x: -1.15, y: 0.3, taper: 0.8, segs: 6, color: C.glass, win: 1 });
    box(p, { w: 1.1, h: 5.6, d: 1.3, x: 1.15, y: 0.3, taper: 0.8, segs: 6, color: C.glass, win: 1 });
    box(p, { w: 3.4, h: 2.4, d: 1.3, y: 5.9, taper: 0.55, segs: 8, color: C.glass, win: 1 });
    return merge(p);
  },
  // 中银大厦式：四根三角棱柱节节升高 + 深色 X 斜撑
  prism() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.6, h: 0.3, d: 2.0, color: C.concrete });
    const hs = [3.2, 5.0, 6.8, 8.8];
    hs.forEach((h, i) => {
      const x = (i % 2) * 0.75 - 0.375, z = i > 1 ? 0.65 : -0.65;
      const g = new THREE.CylinderGeometry(0.42, 0.42, h, 3);
      g.rotateY(Math.PI / 6);
      scaleCylUV(g, 0.42, h);
      g.translate(x, h / 2, z);
      tag(g, C.silver);
      p.push(g);
      const seg = (h - 0.6) / 3;
      for (let k = 0; k < 3; k++) {
        const y0 = 0.3 + k * seg, y1 = y0 + seg;
        strut(p, x - 0.36, y0, z + 0.23, x + 0.36, y1, z + 0.23, 0.025, C.darkSteel);
        strut(p, x + 0.36, y0, z + 0.23, x - 0.36, y1, z + 0.23, 0.025, C.darkSteel);
      }
    });
    cyl(p, 0.03, 0.08, 1.2, 0.375, 8.8, 0.65, 6, C.steel);
    return merge(p);
  },
  // 钢桁架桥（长江大桥）：桥面 + 两侧交叉桁架 + 桥墩
  bridge() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 7.6, h: 0.14, d: 1.0, y: 0.55, color: C.darkSteel });
    for (const sz of [-0.46, 0.46]) {
      box(p, { w: 7.6, h: 0.08, d: 0.08, y: 1.5, z: sz, color: C.darkSteel });
      for (let i = 0; i <= 8; i++) box(p, { w: 0.07, h: 0.95, d: 0.07, x: -3.6 + i * 0.9, y: 0.62, z: sz, color: C.darkSteel });
      for (let i = 0; i < 8; i++) {
        const x = -3.6 + i * 0.9;
        strut(p, x, 0.62, sz, x + 0.9, 1.5, sz, 0.03, C.darkSteel);
        strut(p, x + 0.9, 0.62, sz, x, 1.5, sz, 0.03, C.darkSteel);
      }
    }
    for (const sx of [-1.9, 1.9]) cyl(p, 0.28, 0.34, 0.55, sx, 0, 0, 10, C.concrete);
    return merge(p);
  },
  // 双子塔（国金 / 世茂海峡 / 来福士）：群楼 + 两栋玻璃塔 + 天线
  twin() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.8, h: 0.3, d: 1.8, color: C.stone });
    box(p, { w: 1.25, h: 8.2, d: 1.25, x: -0.75, y: 0.3, taper: 0.85, segs: 4, color: C.glassL, win: 1 });
    box(p, { w: 1.15, h: 7.0, d: 1.15, x: 0.85, y: 0.3, taper: 0.85, segs: 4, color: C.glassL, win: 1 });
    box(p, { w: 0.5, h: 0.35, d: 0.5, x: -0.75, y: 8.5, color: C.steel });
    cyl(p, 0.02, 0.05, 1.0, 0.85, 7.3, 0, 6, C.steel);
    return merge(p);
  },
  // 带冠冕的收分超高层（平安 / 紫峰 / IFS / 海天中心）
  crown() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.6, h: 0.4, d: 2.6, color: C.concrete });
    box(p, { w: 2.2, h: 8.6, d: 2.2, y: 0.4, taper: 0.55, segs: 8, color: C.glass, win: 1 });
    cone(p, 0.62, 1.4, 0, 9.0, 0, 4, C.silver, 1, 1, Math.PI / 4);
    cyl(p, 0.03, 0.07, 1.6, 0, 10.4, 0, 6, C.steel);
    return merge(p);
  },
  // 春笋（深圳华润）：带窗格的玻璃圆柱 + 弹头穹顶
  bullet() {
    const p: THREE.BufferGeometry[] = [];
    cyl(p, 1.1, 1.2, 0.3, 0, 0, 0, 28, C.white);
    cyl(p, 0.95, 1.1, 4.6, 0, 0.3, 0, 28, C.glassL, 1);
    dome(p, 0.95, 0, 4.9, 0, C.glassL);
    cyl(p, 0.03, 0.1, 1.2, 0, 5.85, 0, 8, C.steel);
    return merge(p);
  },
  // 郑州二七纪念塔：两座八角塔身连成一体、三层连廊相接，红砖白缝、塔顶金星
  erqi() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.3, h: 0.35, d: 1.1, color: C.stone });
    for (const sx of [-0.55, 0.55]) {
      cyl(p, 0.3, 0.36, 5.2, sx, 0.35, 0, 8, C.redWall, 1);
      for (let k = 0; k < 4; k++) cyl(p, 0.35, 0.35, 0.09, sx, 0.95 + k * 1.15, 0, 8, C.marble);
      cone(p, 0.34, 0.75, sx, 5.55, 0, 8, C.roofD);
      sphere(p, 0.075, sx, 6.35, 0, C.gold);
    }
    for (let k = 0; k < 3; k++) box(p, { w: 0.85, h: 0.3, d: 0.55, y: 1.45 + k * 1.15, color: C.redWall, win: 1, bay: 0.3, floor: 0.3 });
    return merge(p);
  },
  // 东莞·篮球城市：石座上一颗金色篮球，两道接缝环
  basket() {
    const p: THREE.BufferGeometry[] = [];
    cyl(p, 0.55, 0.85, 0.9, 0, 0, 0, 16, C.stone);
    cyl(p, 0.62, 0.62, 0.1, 0, 0.9, 0, 16, C.marble);
    sphere(p, 1.15, 0, 2.6, 0, C.gold);
    const seam = (rx: number) => {
      const g = new THREE.TorusGeometry(1.17, 0.028, 8, 48);
      g.rotateX(Math.PI / 2 + rx);
      g.translate(0, 2.6, 0);
      zeroUV(g); tag(g, C.darkSteel);
      p.push(g);
    };
    seam(0); seam(Math.PI / 2);
    return merge(p);
  },
  // 佛山·叠滘龙舟：石座上一条龙舟——金龙头、红船身、五桨手齐划、船尾金尾鳍
  dragonboat() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 3.6, h: 0.7, d: 1.3, color: C.stone });
    box(p, { w: 2.9, h: 0.62, d: 0.68, y: 0.7, color: C.redWall });
    box(p, { w: 2.9, h: 0.08, d: 0.72, y: 1.01, color: C.gold });
    const bow = new THREE.BoxGeometry(0.6, 0.55, 0.55);
    bow.rotateZ(0.55);
    bow.translate(1.6, 1.05, 0);
    zeroUV(bow); tag(bow, C.redWall);
    p.push(bow);
    const neck = new THREE.BoxGeometry(0.22, 0.62, 0.26);
    neck.rotateZ(0.35);
    neck.translate(1.9, 1.6, 0);
    zeroUV(neck); tag(neck, C.gold);
    p.push(neck);
    box(p, { w: 0.42, h: 0.3, d: 0.34, x: 2.08, y: 1.9, color: C.gold });
    box(p, { w: 0.24, h: 0.13, d: 0.24, x: 2.27, y: 1.83, color: C.marble });
    for (const sz of [-0.11, 0.11]) {
      const horn = new THREE.ConeGeometry(0.06, 0.26, 6);
      horn.rotateZ(-0.4);
      horn.translate(2.0, 2.15, sz);
      zeroUV(horn); tag(horn, C.marble);
      p.push(horn);
    }
    const tail = new THREE.ConeGeometry(0.17, 0.6, 4);
    tail.rotateZ(-0.5);
    tail.translate(-1.7, 1.3, 0);
    zeroUV(tail); tag(tail, C.gold);
    p.push(tail);
    for (let i = 0; i < 5; i++) {
      const x = -1.0 + i * 0.38;
      sphere(p, 0.13, x, 1.15, 0, C.white);
      const oar = new THREE.BoxGeometry(0.05, 0.6, 0.05);
      oar.rotateZ(0.55);
      oar.translate(x + 0.12, 1.0, 0.34);
      zeroUV(oar); tag(oar, C.wood);
      p.push(oar);
    }
    cyl(p, 0.14, 0.14, 0.2, 0.95, 1.12, 0, 12, C.gold);
    sphere(p, 0.14, 0.95, 1.32, 0, C.redWall);
    return merge(p);
  },
  // 大连·城堡酒店：石砌主楼 + 四座锥顶塔楼 + 女儿墙垛口
  castle() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 3.2, h: 0.5, d: 2.2, color: C.stone });
    box(p, { w: 2.0, h: 3.0, d: 1.3, y: 0.5, color: C.white, win: 1, bay: 0.3, floor: 0.36 });
    cyl(p, 0.44, 0.5, 2.6, -1.15, 0.5, 0.5, 12, C.stone, 1);
    cone(p, 0.6, 0.85, -1.15, 3.1, 0.5, 12, C.roofD);
    cyl(p, 0.44, 0.5, 2.6, 1.15, 0.5, 0.5, 12, C.stone, 1);
    cone(p, 0.6, 0.85, 1.15, 3.1, 0.5, 12, C.roofD);
    cyl(p, 0.5, 0.55, 3.6, 0, 0.5, -0.5, 12, C.stone, 1);
    cone(p, 0.66, 1.0, 0, 4.1, -0.5, 12, C.roofD);
    for (let i = 0; i < 5; i++) box(p, { w: 0.22, h: 0.22, d: 0.22, x: -0.8 + i * 0.4, y: 3.5, z: 0.6, color: C.stone });
    return merge(p);
  },
  // 新加坡滨海湾金沙：三座收分玻璃塔顶着一条船形空中平台
  mbs() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 4.2, h: 0.3, d: 1.7, color: C.stone });
    for (const [x, w] of [[-1.25, 0.8], [0, 0.9], [1.25, 0.8]] as [number, number][]) {
      box(p, { w, h: 7.6, d: w, x, y: 0.3, taper: 0.82, segs: 4, color: C.glass, win: 1, bay: 0.22, floor: 0.24 });
    }
    box(p, { w: 4.9, h: 0.42, d: 1.5, y: 7.9, color: C.white });
    box(p, { w: 4.6, h: 0.1, d: 0.35, y: 8.32, z: 0.55, color: C.glassL });
    return merge(p);
  },
  // 首尔 N 南山塔：一座绿色小山托着白塔身、六棱观景舱与天线
  nseoul() {
    const p: THREE.BufferGeometry[] = [];
    cone(p, 2.5, 1.7, 0, 0, 0, 26, C.hill);
    cyl(p, 0.32, 0.46, 4.4, 0, 1.55, 0, 16, C.white, 1);
    cyl(p, 0.88, 0.7, 0.62, 0, 5.95, 0, 6, C.glassL);
    cyl(p, 0.5, 0.66, 0.4, 0, 6.57, 0, 6, C.white);
    cyl(p, 0.05, 0.12, 2.3, 0, 6.97, 0, 8, C.steel);
    for (let k = 0; k < 2; k++) cyl(p, 0.075, 0.075, 0.28, 0, 7.5 + k * 0.62, 0, 8, C.redWall);
    return merge(p);
  },
  // 纽约帝国大厦：五段节节退台的艺术装饰塔 + 桅杆
  empire() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 3.2, h: 0.4, d: 2.5, color: C.concrete });
    box(p, { w: 2.3, h: 2.1, d: 1.8, y: 0.4, color: C.silver, win: 1 });
    box(p, { w: 1.75, h: 2.3, d: 1.4, y: 2.5, color: C.silver, win: 1 });
    box(p, { w: 1.2, h: 2.2, d: 0.95, y: 4.8, color: C.silver, win: 1 });
    box(p, { w: 0.75, h: 1.5, d: 0.6, y: 7.0, color: C.steel, win: 1, bay: 0.18, floor: 0.2 });
    box(p, { w: 0.45, h: 1.1, d: 0.4, y: 8.5, color: C.steel });
    cyl(p, 0.05, 0.12, 2.0, 0, 9.6, 0, 8, C.steel);
    return merge(p);
  },
  // 悉尼歌剧院：白石台座上两组贝壳风帆
  opera() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 4.0, h: 0.55, d: 2.4, color: C.marble });
    box(p, { w: 3.6, h: 0.16, d: 2.0, y: 0.55, color: C.stone });
    const sail = (r: number, h: number, x: number, z: number, lean: number) => {
      const g = new THREE.ConeGeometry(r, h, 4);
      g.rotateY(Math.PI / 4);
      g.scale(0.55, 1, 1);
      g.rotateZ(lean);
      g.translate(x, 0.71 + h / 2, z);
      zeroUV(g); tag(g, C.white);
      p.push(g);
    };
    sail(1.15, 3.4, -0.75, 0.25, -0.16);
    sail(0.95, 2.7, 0.1, 0.3, -0.2);
    sail(0.8, 2.1, 0.75, 0.35, -0.24);
    sail(0.75, 1.9, -0.35, -0.5, -0.3);
    sail(0.6, 1.4, 0.35, -0.55, -0.34);
    return merge(p);
  },
  // 墨尔本尤里卡塔：细长的蓝玻璃板楼，顶部一道金色皇冠与白条
  eureka() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.2, h: 0.3, d: 1.7, color: C.concrete });
    box(p, { w: 1.05, h: 7.2, d: 0.95, y: 0.3, taper: 0.93, segs: 10, color: C.glass, win: 1, bay: 0.2, floor: 0.22 });
    box(p, { w: 1.1, h: 0.55, d: 1.0, y: 7.5, color: C.gold });
    box(p, { w: 1.1, h: 0.12, d: 1.0, y: 8.05, color: C.white });
    box(p, { w: 1.02, h: 0.9, d: 0.92, y: 8.17, color: C.glass, win: 1, bay: 0.2, floor: 0.22 });
    box(p, { w: 1.12, h: 0.28, d: 1.0, y: 9.07, color: C.white });
    return merge(p);
  },
  // 柏林勃兰登堡门：六根石柱承着横梁，顶上一尊金色四马战车
  brandenburg() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 3.8, h: 0.25, d: 1.15, color: C.stone });
    for (let i = 0; i < 6; i++) {
      const x = -1.25 + i * 0.5;
      cyl(p, 0.13, 0.15, 2.7, x, 0.25, 0, 10, C.stone);
      box(p, { w: 0.3, h: 0.25, d: 0.5, x, y: 2.95, color: C.stone });
    }
    box(p, { w: 3.7, h: 0.42, d: 1.0, y: 2.6, color: C.marble });
    box(p, { w: 3.5, h: 0.28, d: 0.9, y: 3.02, color: C.stone });
    box(p, { w: 3.0, h: 0.2, d: 0.85, y: 3.3, color: C.marble });
    for (let i = 0; i < 4; i++) box(p, { w: 0.16, h: 0.4, d: 0.1, x: -0.42 + i * 0.28, y: 3.5, z: -0.18, color: C.gold });
    box(p, { w: 0.42, h: 0.3, d: 0.26, y: 3.55, z: 0.12, color: C.gold });
    sphere(p, 0.09, 0, 3.95, 0.12, C.gold);
    cyl(p, 0.012, 0.02, 0.5, 0, 4.0, 0.12, 6, C.gold);
    return merge(p);
  },
  // 深圳平安金融中心：八棱强收分的玻璃巨塔，直指天际的尖冠
  pingan() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.1, h: 0.3, d: 2.1, color: C.concrete });
    box(p, { w: 1.15, h: 8.8, d: 1.15, y: 0.3, taper: 0.55, segs: 8, color: C.glass, win: 1, bay: 0.2, floor: 0.22 });
    cyl(p, 0.06, 0.16, 1.0, 0, 9.1, 0, 8, C.steel);
    return merge(p);
  },
  // 重庆洪崖洞：崖壁上层层叠起的吊脚楼群，木色楼身、深色坡顶
  hongya() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.7, h: 0.4, d: 1.9, color: C.stone });
    const widths = [2.2, 1.85, 1.5, 1.15];
    widths.forEach((w, k) => {
      const y = 0.4 + k * 0.8;
      box(p, { w, h: 0.8, d: 1.5 - k * 0.18, y, color: C.wood, win: 1, bay: 0.26, floor: 0.3 });
      cone(p, w * 0.64, 0.42, 0, y + 0.4, 0, 4, C.roofD, 1, 1, Math.PI / 4);
    });
    return merge(p);
  },
  // 天津之眼：永乐桥上的一枚摩天轮——桥面、A 形支架、轮辐与轿厢
  tianjinEye() {
    const p: THREE.BufferGeometry[] = [];
    cyl(p, 0.18, 0.24, 0.75, -1.2, 0, 0, 12, C.stone);
    cyl(p, 0.18, 0.24, 0.75, 1.2, 0, 0, 12, C.stone);
    box(p, { w: 3.4, h: 0.28, d: 0.6, y: 0.75, color: C.concrete });
    for (const sx of [-0.35, 0.35]) {
      const g = new THREE.CylinderGeometry(0.06, 0.08, 1.55, 8);
      g.rotateZ(sx > 0 ? -0.42 : 0.42);
      g.translate(sx, 1.65, 0);
      zeroUV(g); tag(g, C.steel);
      p.push(g);
    }
    const wheel = new THREE.TorusGeometry(1.15, 0.05, 8, 44);
    wheel.translate(0, 2.45, 0);
    zeroUV(wheel); tag(wheel, C.darkSteel);
    p.push(wheel);
    for (let i = 0; i < 8; i++) {
      const g = new THREE.BoxGeometry(0.05, 2.2, 0.05);
      g.rotateZ((i * Math.PI) / 4);
      g.translate(0, 2.45, 0);
      zeroUV(g); tag(g, C.steel);
      p.push(g);
      const a = (i * Math.PI) / 4;
      sphere(p, 0.09, Math.cos(a) * 1.15, 2.45 + Math.sin(a) * 1.15, 0.16, C.magenta);
    }
    sphere(p, 0.13, 0, 2.45, 0, C.gold);
    return merge(p);
  },
  // 合肥「人造太阳」：全超导托卡马克装置——石座钢架托着一枚金色聚变环
  fusion() {
    const p: THREE.BufferGeometry[] = [];
    cyl(p, 0.95, 1.1, 0.5, 0, 0, 0, 20, C.stone);
    for (const sx of [-0.62, 0.62]) {
      cyl(p, 0.06, 0.09, 1.5, sx, 0.5, 0, 8, C.steel);
    }
    const torus = new THREE.TorusGeometry(0.78, 0.24, 14, 44);
    torus.translate(0, 2.0, 0);
    zeroUV(torus); tag(torus, C.gold);
    p.push(torus);
    sphere(p, 0.4, 0, 2.0, 0, C.lionFace);
    return merge(p);
  },
  // 成都 IFS 爬墙熊猫：玻璃幕墙上一只向上爬的大熊猫
  panda() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 1.8, h: 3.4, d: 0.16, y: 1.7, color: C.glassL });
    const body = new THREE.SphereGeometry(0.5, 24, 18);
    body.scale(1, 1.25, 0.72);
    body.translate(0, 1.35, 0.22);
    zeroUV(body); tag(body, C.white);
    p.push(body);
    sphere(p, 0.34, 0, 2.25, 0.26, C.white);
    for (const sx of [-0.22, 0.22]) sphere(p, 0.1, sx, 2.52, 0.2, C.darkSteel);
    for (const sx of [-0.13, 0.13]) sphere(p, 0.07, sx, 2.3, 0.55, C.darkSteel);
    sphere(p, 0.05, 0, 2.17, 0.6, C.darkSteel);
    for (const sx of [-0.38, 0.38]) {
      const g = new THREE.CylinderGeometry(0.1, 0.12, 0.8, 10);
      g.rotateZ(sx > 0 ? -0.55 : 0.55);
      g.translate(sx, 2.05, 0.24);
      zeroUV(g); tag(g, C.darkSteel);
      p.push(g);
    }
    for (const sx of [-0.3, 0.3]) {
      const g = new THREE.SphereGeometry(0.16, 14, 12);
      g.scale(1, 1.4, 0.8);
      g.translate(sx, 0.72, 0.26);
      zeroUV(g); tag(g, C.darkSteel);
      p.push(g);
    }
    return merge(p);
  },
  // 长沙 IFS：两座收分塔楼，高塔顶上蹲着那尊金色雕塑
  ifs() {
    const p: THREE.BufferGeometry[] = [];
    box(p, { w: 2.9, h: 0.3, d: 1.7, color: C.concrete });
    box(p, { w: 0.8, h: 5.4, d: 0.8, x: -0.6, y: 0.3, taper: 0.8, segs: 4, color: C.glass, win: 1, bay: 0.22, floor: 0.24 });
    box(p, { w: 0.8, h: 4.5, d: 0.8, x: 0.6, y: 0.3, taper: 0.8, segs: 4, color: C.glass, win: 1, bay: 0.22, floor: 0.24 });
    sphere(p, 0.32, -0.6, 6.0, 0, C.gold);
    sphere(p, 0.17, -0.44, 6.28, 0.06, C.gold);
    return merge(p);
  },
};

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  // 顶面略提亮、底面略压暗；真正的明暗交给灯光与阴影
  const n = out.attributes.normal as THREE.BufferAttribute;
  const c = out.attributes.color as THREE.BufferAttribute;
  const tmp = new THREE.Color();
  for (let i = 0; i < n.count; i++) {
    const ny = n.getY(i);
    if (Math.abs(ny) < 0.6) continue;
    tmp.fromBufferAttribute(c, i).multiplyScalar(ny > 0 ? 1.08 : 0.85);
    c.setXYZ(i, tmp.r, tmp.g, tmp.b);
  }
  return out;
}

/** 按名字取一个地标几何体（未知名字回退为带冠冕的塔） */
export function buildLandmark(kind: string): THREE.BufferGeometry {
  return (BUILDERS[kind] ?? BUILDERS.crown)();
}

/** 地标在城里的落位（本地坐标）：第一件坐正中，其余分列东西；r 为街廓避让半径 */
export const LANDMARK_SPOTS: { x: number; z: number; r: number }[] = [
  { x: 0, z: 0.2, r: 2.3 }, { x: 2.8, z: -1.0, r: 2.2 }, { x: -2.8, z: -0.6, r: 2.2 }, { x: 0.3, z: 2.8, r: 2.0 },
];

/**
 * 一座城的全部地标：同一座城共用一套材质（透明度一起动），每件单独一个 Mesh 便于描边与投影。
 * bridge 给出时，「桥」不占城里的落位，而是沿这条线跨河摆放（x/z 为河道中点，ry 为桥的朝向）。
 */
export function buildLandmarks(kinds: string[], bridge?: { x: number; z: number; ry: number }): THREE.Group {
  const g = new THREE.Group();
  const { map, em } = getWinTexture();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, map, emissiveMap: em, emissive: new THREE.Color('#ffd9a3'), emissiveIntensity: 0.3,
    roughness: 0.6, metalness: 0.04, transparent: true, opacity: 0,
  });
  const edgeMat = new THREE.LineBasicMaterial({ color: '#3a3330', transparent: true, opacity: 0 });
  kinds.forEach((kind, i) => {
    const geo = buildLandmark(kind);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 22), edgeMat));
    if (kind === 'bridge' && bridge) {
      mesh.position.set(bridge.x, 0, bridge.z);
      mesh.rotation.y = bridge.ry;
      mesh.scale.setScalar(0.6);
    } else {
      const spot = LANDMARK_SPOTS[i % LANDMARK_SPOTS.length];
      const s = i === 0 ? 0.7 : 0.6;
      mesh.position.set(spot.x, 0, spot.z);
      mesh.scale.setScalar(s);
    }
    g.add(mesh);
  });
  return g;
}
