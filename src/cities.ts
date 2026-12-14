import * as THREE from 'three';
import { canvas2D } from './canvas2d';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SLAB_DEPTH } from './geo';
import { buildGround, pickStreet, riverPointAt, type Ground } from './ground';
import { buildLandmarks, LANDMARK_SPOTS, getWinTexture, scaleBoxUV, zeroUV } from './landmarks';
import { buildCountrySlab } from './overseas';
import type { City } from './data';

export const COLOR_CAND_A = new THREE.Color('#f46213');
export const COLOR_CAND_B = new THREE.Color('#ffe047');
/** 全景里企业剪影的配色：象牙白纸模——顶面近白、侧面暖灰、墨线勾边、暗面微微提亮。
 *  与纸底、街区纸模是同一族材质，橙黄光点因此成为画面里唯一的颜色 */
export const ENT_PALETTE = {
  top: '#fdfcf9',
  side: '#ebe8e1',
  edge: '#4a4238',
  edgeOpacity: 0.38,
  lift: '#fff8ec',
  liftIntensity: 0.11,
} as const;
export const COLOR_ENT = new THREE.Color(ENT_PALETTE.side);

const MAX_C = 505;  // 真实库单城最多：北京
const MAX_E = 119;  // 真实库单城名企背景最多：北京

/** 深入城市后才会看到的街区：街道地面、街廓楼群、树木、车流、地标（首次靠近时才构建） */
export interface CityScene {
  ground: Ground;
  ring2: THREE.Group;         // 街廓楼群的枢轴
  ring2Mat: THREE.MeshStandardMaterial;
  ring2EdgeMat: THREE.LineBasicMaterial;
  lm: THREE.Group;            // 地标
  lmMats: THREE.MeshStandardMaterial[];
  lmEdgeMats: THREE.LineBasicMaterial[];
  trees: THREE.InstancedMesh; // 行道树
  treeMat: THREE.MeshStandardMaterial;
  cars: THREE.InstancedMesh;  // 沿街道跑的小汽车
  carMat: THREE.MeshStandardMaterial;
  updateCars: (t: number) => void;
}

export interface CityView {
  data: City;
  root: THREE.Group;          // 世界坐标下的锚点（城市中心）
  bld: THREE.Group;           // 企业剪影的枢轴（整体沿 y 长出来）
  bldMat: THREE.MeshStandardMaterial;
  bldEdgeMat: THREE.LineBasicMaterial;
  ring: THREE.Mesh;           // 脚下柔光基座圈
  ringMat: THREE.MeshBasicMaterial;
  pts: THREE.Points;          // 候选人光点
  ptsMat: THREE.ShaderMaterial;
  hit: THREE.Mesh;            // 拾取用圆柱
  pos: THREE.Vector3;
  top: number;                // 光点柱顶部高度
  R: number;                  // 街区地面半径
  hover: number;              // 0..1 平滑后的悬停状态
  dim: number;                // 1 正常 / 0.3 淡出
  detail: number;             // 0..1 深入城市的程度（平滑后）
  scene3d: CityScene | null;
  prepareSceneStep: () => void;
}

// 可复现的随机数，保证每次刷新剪影一致
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const colHeight = (c: City) => 3.2 + Math.sqrt(c.stats.candidates / MAX_C) * 6.4;
const hitRadius = (c: City) => 1.2 + Math.sqrt(c.stats.candidates / MAX_C) * 1.3;

/**
 * 相邻城市在地图上只差零点几个单位（深圳-香港、上海-苏州），
 * 做一轮轻量互斥排布让每座城的集群与拾取区互不重叠；大城市基本不动，小城市让路。
 */
export function layoutCities(cities: City[], project: (lng: number, lat: number) => { x: number; z: number }): { x: number; z: number }[] {
  const pos = cities.map((c) => (c.at ? { ...c.at } : { ...project(c.lng, c.lat) }));
  const r = cities.map(hitRadius);
  for (let iter = 0; iter < 24; iter++) {
    for (let i = 0; i < cities.length; i++) {
      for (let j = i + 1; j < cities.length; j++) {
        let dx = pos[j].x - pos[i].x;
        let dz = pos[j].z - pos[i].z;
        let d = Math.hypot(dx, dz);
        if (d < 1e-3) { dx = 0.3; dz = 0.2; d = Math.hypot(dx, dz); }
        const min = (r[i] + r[j]) * 0.92;
        if (d >= min) continue;
        const push = (min - d);
        const ux = dx / d, uz = dz / d;
        const wj = cities[i].stats.candidates / (cities[i].stats.candidates + cities[j].stats.candidates); // j 让路的比例
        pos[i].x -= ux * push * (1 - wj); pos[i].z -= uz * push * (1 - wj);
        pos[j].x += ux * push * wj; pos[j].z += uz * push * wj;
      }
    }
  }
  return pos;
}

const dotsVert = /* glsl */ `
  attribute float aPhase;
  attribute float aSize;
  attribute float aT;
  attribute vec4 aStreet;   // pos, from, to, axis（本地坐标）
  attribute vec3 aFlow;     // speed, offset, lane
  uniform float uTime;
  uniform float uPR;
  uniform float uIntro;
  uniform float uHover;
  uniform float uFlow;      // 0 = 环绕光柱 / 1 = 沿街道流动
  uniform float uGlobe;     // 1 = 地图正裹在小纸球上：光点收小，像城市夜里的一点灯，不在球上摊成光团
  varying float vT;
  varying float vA;
  varying float vFade;
  void main() {
    vT = aT;
    vec3 p = position;
    p.y += sin(uTime * 1.15 + aPhase) * 0.3 + (1.0 - uIntro) * 14.0;
    p.x += cos(uTime * 0.72 + aPhase * 1.7) * 0.12;
    p.z += sin(uTime * 0.65 + aPhase * 1.3) * 0.12;
    // 街道模式：沿所属街道匀速流动，两端淡入淡出
    float len = aStreet.z - aStreet.y;
    float prog = fract(uTime * aFlow.x + aFlow.y);
    float along = aStreet.y + prog * len;
    vec3 sp = aStreet.w < 0.5 ? vec3(along, ${ (SLAB_DEPTH + 0.14).toFixed(2) }, aStreet.x + aFlow.z) : vec3(aStreet.x + aFlow.z, ${ (SLAB_DEPTH + 0.14).toFixed(2) }, along);
    sp.y += 0.06 * sin(uTime * 3.0 + aPhase);
    float fade = smoothstep(0.0, 0.12, prog) * (1.0 - smoothstep(0.88, 1.0, prog));
    p = mix(p, sp, uFlow);
    vFade = mix(1.0, fade, uFlow);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float sz = aSize * (1.0 + uHover * 0.35) * mix(1.0, 0.6, uFlow) * mix(1.0, 0.34, uGlobe) * uPR * (150.0 / -mv.z);
    gl_PointSize = clamp(sz, mix(2.5, 1.3, uGlobe) * uPR, 15.0 * uPR);
    vA = uIntro;
  }
`;

const dotsFrag = /* glsl */ `
  uniform vec3 uA;
  uniform vec3 uB;
  uniform float uDim;
  varying float vT;
  varying float vA;
  varying float vFade;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    // 外圈柔焦 + 内核温润亮金，通透轻盈不浑浊
    float halo = smoothstep(0.5, 0.16, d);
    float core = smoothstep(0.3, 0.0, d);
    vec3 base = mix(uA, uB, vT);
    vec3 col = mix(base, vec3(1.0, 0.96, 0.8), core * 0.45);
    float alpha = (halo * 0.78 + core * 0.22) * vA * uDim * vFade;
    gl_FragColor = vec4(col, alpha);
  }
`;

let ringTex: THREE.Texture | null = null;
function getRingTexture(): THREE.Texture | null {
  if (ringTex) return ringTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = canvas2D(c);
  if (!ctx) return null;
  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 126);
  g.addColorStop(0, 'rgba(110, 104, 92, 0.12)');
  g.addColorStop(0.5, 'rgba(244, 98, 19, 0.1)');
  g.addColorStop(0.72, 'rgba(244, 98, 19, 0.3)');
  g.addColorStop(0.86, 'rgba(255, 180, 40, 0.14)');
  g.addColorStop(1, 'rgba(255, 180, 40, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  ringTex = new THREE.CanvasTexture(c);
  ringTex.colorSpace = THREE.SRGBColorSpace;
  return ringTex;
}

export function buildCity(city: City, index: number, at: { x: number; z: number }): CityView {
  const x = at.x;
  const z = at.z;
  const rand = rng(1000 + index * 7919);

  // 企业剪影：以该城名企背景人数定天际线的密度与高度（真实库口径）
  const elite = city.stats.bigTech + city.stats.unicorn + city.stats.f500 + city.stats.listed;
  const n = Math.min(15, Math.max(3, 3 + Math.round(elite / 8)));
  const hScale = 0.55 + Math.sqrt(elite / MAX_E) * 1.2;
  const boxes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const r = i === 0 ? 0 : 0.52 * Math.sqrt(i + 0.5);
    const a = i * 2.3996 + rand() * 0.45;
    const w = 0.36 + rand() * 0.34;
    const d = 0.36 + rand() * 0.34;
    let h = (1.0 + Math.pow(rand(), 1.9) * 2.6) * hScale;
    if (i < 2) h *= 1.45 + rand() * 0.3;
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(Math.cos(a) * r, SLAB_DEPTH + h / 2, Math.sin(a) * r);
    boxes.push(g);
  }
  const bldGeo = mergeGeometries(boxes, false)!;
  boxes.forEach((b) => b.dispose());

  // 顶面象牙白、侧面暖灰，墨线勾边：纸模石膏质感，不与橙黄光点抢颜色
  bldGeo.computeVertexNormals();
  const bn = bldGeo.attributes.normal;
  const bCols = new Float32Array(bn.count * 3);
  const bTop = new THREE.Color(ENT_PALETTE.top);
  const bSide = new THREE.Color(ENT_PALETTE.side);
  for (let i = 0; i < bn.count; i++) {
    const col = bn.getY(i) > 0.5 ? bTop : bSide;
    bCols[i * 3] = col.r;
    bCols[i * 3 + 1] = col.g;
    bCols[i * 3 + 2] = col.b;
  }
  bldGeo.setAttribute('color', new THREE.BufferAttribute(bCols, 3));

  const bldMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.7,
    metalness: 0,
    flatShading: true,
    transparent: true,
    opacity: 1,
    // 纸模的暗面是透光的灰而不是黑：一点自发光把背光面托住，柱子不压纸面
    emissive: new THREE.Color(ENT_PALETTE.lift),
    emissiveIntensity: ENT_PALETTE.liftIntensity,
  });
  const bld = new THREE.Mesh(bldGeo, bldMat);
  const bldEdgeMat = new THREE.LineBasicMaterial({ color: ENT_PALETTE.edge, transparent: true, opacity: ENT_PALETTE.edgeOpacity });
  const bldEdges = new THREE.LineSegments(new THREE.EdgesGeometry(bldGeo, 20), bldEdgeMat);
  bld.add(bldEdges);

  const bldPivot = new THREE.Group();
  bldPivot.position.y = SLAB_DEPTH;
  bld.position.y = -SLAB_DEPTH;
  bldPivot.add(bld);
  bldPivot.scale.y = 0.001;

  // ---- 城市脚下柔光基座圈（属于候选人一侧的视觉） ----
  const ringR = 1.5 + Math.sqrt(city.stats.candidates / MAX_C) * 2.1;
  const ringMat = new THREE.MeshBasicMaterial({
    map: getRingTexture(),
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(ringR * 2, ringR * 2), ringMat);
  ring.visible = !!ringMat.map;
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = SLAB_DEPTH + 0.015;

  // ---- 候选人光点：环绕剪影升腾的橙黄微光人群 ----
  const count = Math.min(230, Math.max(26, Math.round(city.stats.candidates / 9)));
  const colH = colHeight(city);
  const discR = 0.8 + Math.sqrt(city.stats.candidates / MAX_C) * 1.75;
  const pos = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  const size = new Float32Array(count);
  const tArr = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const ang = rand() * Math.PI * 2;
    const t = Math.pow(rand(), 1.55);
    // 底部稍宽环绕建筑，往上微收成轻盈光柱
    const rr = discR * Math.sqrt(rand()) * (1.05 - t * 0.3);
    pos[i * 3] = Math.cos(ang) * rr;
    pos[i * 3 + 1] = SLAB_DEPTH + 0.8 + t * colH;
    pos[i * 3 + 2] = Math.sin(ang) * rr;
    phase[i] = rand() * Math.PI * 2;
    size[i] = 4.2 + rand() * 3.4;
    tArr[i] = Math.min(1, t * 0.85 + rand() * 0.25);
  }
  const ptsGeo = new THREE.BufferGeometry();
  ptsGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  ptsGeo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  ptsGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  ptsGeo.setAttribute('aT', new THREE.BufferAttribute(tArr, 1));
  // 街道属性先占位（0），真正深入城市时由 buildScene 按街道几何填入
  ptsGeo.setAttribute('aStreet', new THREE.BufferAttribute(new Float32Array(count * 4), 4));
  ptsGeo.setAttribute('aFlow', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  ptsGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, SLAB_DEPTH + colH / 2, 0), colH + 6);
  const ptsMat = new THREE.ShaderMaterial({
    vertexShader: dotsVert,
    fragmentShader: dotsFrag,
    uniforms: {
      uTime: { value: 0 },
      uPR: { value: 1 },
      uIntro: { value: 0 },
      uHover: { value: 0 },
      uFlow: { value: 0 },
      uGlobe: { value: 0 },
      uDim: { value: 1 },
      uA: { value: COLOR_CAND_A.clone() },
      uB: { value: COLOR_CAND_B.clone() },
    },
    transparent: true,
    depthWrite: false,
  });
  const pts = new THREE.Points(ptsGeo, ptsMat);
  pts.renderOrder = 3;

  // ---- 拾取区域 ----
  const hitR = hitRadius(city);
  const hitH = SLAB_DEPTH + colH + 3.5;
  const hit = new THREE.Mesh(
    new THREE.CylinderGeometry(hitR, hitR, hitH, 12),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.position.y = hitH / 2;
  hit.visible = false;

  const root = new THREE.Group();
  root.position.set(x, 0, z);
  ring.renderOrder = 2;
  root.add(ring, bldPivot, pts, hit);

  // ---- 街区场景（懒构建）：第一次靠近这座城市时才生成，不必都常驻显存 ----
  // 海外城市不在大陆纸板上：整座城托在一块按国家轮廓剪出来的小纸形上（纽约=美国、
  // 悉尼/墨尔本=澳大利亚……纸拼贴），街区圆盘按纸形尺寸收着放
  let R = 5.2 + Math.sqrt(city.stats.candidates / MAX_C) * 3.8;
  if (city.overseas && city.shape) {
    const slab = buildCountrySlab(city.shape);
    root.add(slab.group);
    R = Math.min(R, slab.w * 0.38, slab.h * 0.38);
  }
  let scene3d: CityScene | null = null;
  function* prepareScene() {
    if (scene3d) return;
    const rnd = rng(3000 + index * 7919);
    const spots = city.landmarks.map((_, i) => LANDMARK_SPOTS[i % LANDMARK_SPOTS.length]);

    // 桥不占城里的落位：沿河道找一处离所有地标都最远的地方，让桥沿法线跨过江
    const bridgeIdx = city.landmarks.indexOf('bridge');
    let bridge: { x: number; z: number; ry: number } | undefined;
    const bridgeKeep: { x: number; z: number; r: number }[] = [];
    const exclude = spots.map((s) => ({ ...s }));
    if (bridgeIdx >= 0 && city.water === 'river') {
      let best = -Infinity, bestT = 0.5;
      const others = spots.filter((_, i) => i !== bridgeIdx);
      for (let t = 0.1; t <= 0.9; t += 0.02) {
        const p = riverPointAt(R, t);
        const d = Math.hypot(p.x, p.z);
        if (d > R * 0.72) continue; // 桥要落在城区里，不悬在纸边
        const clear = Math.min(...others.map((s) => Math.hypot(s.x - p.x, s.z - p.z)));
        const score = Math.min(clear, 2.4) - d * 0.4; // 离地标够远就行，越靠中心越好
        if (score > best) { best = score; bestT = t; }
      }
      const p = riverPointAt(R, bestT);
      bridge = { x: p.x, z: p.z, ry: Math.atan2(-p.nz, p.nx) };
      // 桥身两侧的引道下不盖楼、不种树
      for (const s of [-3.1, -2.2, -1.3, 1.3, 2.2, 3.1]) bridgeKeep.push({ x: p.x + p.nx * s, z: p.z + p.nz * s, r: 0.8 });
      exclude.splice(bridgeIdx, 1, ...bridgeKeep);
    }

    const ground = buildGround(R, city.water, rnd, exclude);
    if (!ground) return; // 无法创建街区画布时保留原来的城市剪影
    root.add(ground.mesh, ground.streams);
    yield;

    // 街廓楼群：内城一圈是较高的楼，越往外越矮，像真实的城市剖面。
    // 不再是一片蓝：高楼多是玻璃与灰色，矮楼多是米色、砖色；每栋都贴窗格，高的带退台，屋顶有电梯机房与天线
    const rnd2 = rng(4000 + index * 104729);
    const { map: winMap, em: winEm } = getWinTexture();
    const paint = (g: THREE.BufferGeometry, top: string, side: string) => {
      const n = g.attributes.normal as THREE.BufferAttribute;
      const cols = new Float32Array(n.count * 3);
      const ct = new THREE.Color(top), cs = new THREE.Color(side);
      for (let i = 0; i < n.count; i++) {
        const c = n.getY(i) > 0.5 ? ct : cs;
        cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    };
    const winBox = (g: THREE.BufferGeometry, w: number, h: number, d: number) => scaleBoxUV(g, w, h, d, 1, 0.2, 0.24);
    const PALS = {
      tall: [['#b6d6fb', '#d0e3fc'], ['#8bb0f0', '#a9c8f7'], ['#a9c4e6', '#c6dbf3'], ['#c4c7cc', '#d8dade']] as [string, string][],
      mid: [['#d9cfbb', '#e9e0cd'], ['#cfc5b0', '#ded5c1'], ['#ebe6dc', '#f4f0e8'], ['#c9cbcf', '#d9dbdf'], ['#b6d6fb', '#d0e3fc']] as [string, string][],
      low: [['#d9cfbb', '#e9e0cd'], ['#d7b094', '#e6c7ae'], ['#c9a98c', '#dcc0a6'], ['#ebe6dc', '#f4f0e8'], ['#cfc5b0', '#ded5c1']] as [string, string][],
    };
    const boxes: THREE.BufferGeometry[] = [];
    for (const b of ground.blocks) {
      if (rnd2() < 0.14) continue; // 留出公园与广场
      const dc = Math.hypot(b.x, b.z);
      const d = dc / R;
      const w = b.s * (0.4 + rnd2() * 0.18);
      const dd = b.s * (0.4 + rnd2() * 0.18);
      const h = dc < 4.2
        ? (0.9 + Math.pow(rnd2(), 1.8) * 2.2) * (0.75 + 0.45 * (1 - d))
        : (0.45 + Math.pow(rnd2(), 2.2) * 2.4) * (0.6 + 0.8 * (1 - d));
      const pal = (h > 1.9 ? PALS.tall : h > 0.8 ? PALS.mid : PALS.low)[Math.floor(rnd2() * (h > 1.9 ? 4 : 5))];
      const cx = b.x + (rnd2() - 0.5) * 0.12, cz = b.z + (rnd2() - 0.5) * 0.12;
      const g = new THREE.BoxGeometry(w, h, dd);
      winBox(g, w, h, dd);
      g.translate(cx, h / 2, cz);
      paint(g, pal[1], pal[0]);
      boxes.push(g);
      let top = h;
      if (h > 2.2 && rnd2() < 0.6) { // 高楼收一层退台
        const h2 = h * 0.3, w2 = w * 0.62, d2 = dd * 0.62;
        const g2 = new THREE.BoxGeometry(w2, h2, d2);
        winBox(g2, w2, h2, d2);
        g2.translate(cx, h * 0.7 + h2 / 2, cz);
        paint(g2, pal[1], pal[0]);
        boxes.push(g2);
        top = h * 0.7 + h2;
      }
      if (h > 1.1 && rnd2() < 0.55) { // 屋顶电梯机房
        const g3 = new THREE.BoxGeometry(w * 0.32, 0.1, dd * 0.32);
        zeroUV(g3);
        g3.translate(cx + (rnd2() - 0.5) * w * 0.3, top + 0.05, cz + (rnd2() - 0.5) * dd * 0.3);
        paint(g3, '#d4d0c8', '#bdb8ae');
        boxes.push(g3);
      }
      if (h > 2.6 && rnd2() < 0.4) { // 天线
        const g4 = new THREE.BoxGeometry(0.025, 0.32, 0.025);
        zeroUV(g4);
        g4.translate(cx, top + 0.16, cz);
        paint(g4, '#8d939c', '#8d939c');
        boxes.push(g4);
      }
    }
    const ring2Geo = boxes.length ? mergeGeometries(boxes, false)! : new THREE.BoxGeometry(0.01, 0.01, 0.01);
    boxes.forEach((b) => b.dispose());
    yield;
    const ring2Mat = new THREE.MeshStandardMaterial({
      vertexColors: true, map: winMap, emissiveMap: winEm, emissive: new THREE.Color('#ffd9a3'), emissiveIntensity: 0.25,
      roughness: 0.76, metalness: 0, flatShading: true, transparent: true, opacity: 0,
    });
    const ring2EdgeMat = new THREE.LineBasicMaterial({ color: '#4a4238', transparent: true, opacity: 0 });
    const ring2 = new THREE.Group();
    ring2.position.y = SLAB_DEPTH;
    const ring2Mesh = new THREE.Mesh(ring2Geo, ring2Mat);
    ring2Mesh.castShadow = true;
    ring2Mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(ring2Geo, 20), ring2EdgeMat));
    ring2.add(ring2Mesh);
    ring2.visible = false;
    root.add(ring2);
    yield;

    // 地标
    const lm = buildLandmarks(city.landmarks, bridge);
    lm.position.y = SLAB_DEPTH;
    // 海外小纸形装不下常规落位（±2.8）：地标落位按街区尺寸整体收紧（高度不动，每帧只改 scale.y）
    if (city.overseas) {
      const ks = Math.min(1, R / 2.6);
      lm.scale.x = ks;
      lm.scale.z = ks;
    }
    lm.visible = false;
    root.add(lm);
    yield;
    const lmMats: THREE.MeshStandardMaterial[] = [];
    const lmEdgeMats: THREE.LineBasicMaterial[] = [];
    lm.children.forEach((m) => {
      lmMats.push((m as THREE.Mesh).material as THREE.MeshStandardMaterial);
      m.children.forEach((e) => lmEdgeMats.push((e as THREE.LineSegments).material as THREE.LineBasicMaterial));
    });

    // ---- 行道树：沿街道两侧人行道撒，实例化一次绘制 ----
    const paintPart = (g: THREE.BufferGeometry, color: string) => {
      const n = g.attributes.position.count;
      const c = new THREE.Color(color);
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    };
    const canopy = new THREE.IcosahedronGeometry(0.17, 0);
    canopy.translate(0, 0.27, 0);
    paintPart(canopy, '#6f9c5f');
    const trunk = new THREE.CylinderGeometry(0.022, 0.032, 0.14, 5).toNonIndexed(); // 与二十面体同为非索引，才能合并
    trunk.translate(0, 0.07, 0);
    paintPart(trunk, '#7a5a3c');
    const treeGeo = mergeGeometries([canopy, trunk], false)!;
    canopy.dispose(); trunk.dispose();
    const treeSpots: { x: number; z: number }[] = [];
    for (const st of ground.streets) {
      const off = st.major ? 0.29 : 0.22;
      for (const side of [-1, 1]) {
        for (let a = st.from + 0.5 + rnd2() * 0.4; a < st.to - 0.4; a += 1.0 + rnd2() * 0.5) {
          if (rnd2() < 0.38) continue;
          const x = st.axis === 0 ? a : st.pos + side * off;
          const z = st.axis === 0 ? st.pos + side * off : a;
          const d = Math.hypot(x, z);
          if (d < 2.6 || d > R * 0.88) continue;
          if (ground.ringRoads.some((rr) => Math.abs(d - rr) < 0.5)) continue;
          if (ground.isWater(x, z)) continue;
          if (exclude.some((e) => Math.hypot(x - e.x, z - e.z) < e.r + 0.1)) continue;
          treeSpots.push({ x, z });
        }
      }
    }
    const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, flatShading: true, transparent: true, opacity: 0 });
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, treeSpots.length);
    const dummy = new THREE.Object3D();
    treeSpots.forEach((p, i) => {
      dummy.position.set(p.x, SLAB_DEPTH, p.z);
      dummy.rotation.set(0, rnd2() * Math.PI * 2, 0);
      dummy.scale.setScalar(0.8 + rnd2() * 0.45);
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
    });
    trees.castShadow = true;
    trees.frustumCulled = false;
    trees.visible = false;
    root.add(trees);

    // ---- 小汽车：沿街道右侧车道跑，实例化 + 逐实例颜色 ----
    const body = new THREE.BoxGeometry(0.2, 0.07, 0.1);
    body.translate(0, 0.035, 0);
    const cabin = new THREE.BoxGeometry(0.1, 0.045, 0.085);
    cabin.translate(-0.01, 0.09, 0);
    const carGeo = mergeGeometries([body, cabin], false)!;
    body.dispose(); cabin.dispose();
    const CAR_COLORS = ['#f4f1ea', '#2b2b2e', '#c9ccd1', '#b5352c', '#e8b84a', '#3e5f9a', '#5b8f6b'];
    const N_CARS = Math.min(72, ground.streets.length * 4);
    const carMat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.1, transparent: true, opacity: 0 });
    const cars = new THREE.InstancedMesh(carGeo, carMat, N_CARS);
    type Car = { st: Ground['streets'][number]; lane: number; dir: number; speed: number; offset: number };
    const carList: Car[] = [];
    const carCol = new THREE.Color();
    for (let i = 0; i < N_CARS; i++) {
      const st = ground.streets[Math.floor(rnd2() * ground.streets.length)];
      const lane = (st.major ? 0.085 : 0.055) * (rnd2() < 0.5 ? 1 : -1);
      carList.push({ st, lane, dir: lane > 0 ? 1 : -1, speed: 0.8 + rnd2() * 0.8, offset: rnd2() });
      cars.setColorAt(i, carCol.set(CAR_COLORS[Math.floor(rnd2() * CAR_COLORS.length)]));
    }
    cars.frustumCulled = false;
    cars.visible = false;
    root.add(cars);
    const updateCars = (t: number) => {
      for (let i = 0; i < carList.length; i++) {
        const c = carList[i];
        const L = c.st.to - c.st.from;
        const prog = (t * c.speed + c.offset * L) % L;
        const along = c.dir > 0 ? c.st.from + prog : c.st.to - prog;
        if (c.st.axis === 0) {
          dummy.position.set(along, SLAB_DEPTH + 0.02, c.st.pos + c.lane);
          dummy.rotation.set(0, c.dir > 0 ? 0 : Math.PI, 0);
        } else {
          dummy.position.set(c.st.pos + c.lane, SLAB_DEPTH + 0.02, along);
          dummy.rotation.set(0, c.dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
        }
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        cars.setMatrixAt(i, dummy.matrix);
      }
      cars.instanceMatrix.needsUpdate = true;
    };
    updateCars(0);

    // 光点分配街道：按街道长度加权
    const stArr = ptsGeo.attributes.aStreet as THREE.BufferAttribute;
    const flArr = ptsGeo.attributes.aFlow as THREE.BufferAttribute;
    const streets = ground.streets.length ? ground.streets : [{ axis: 0 as const, pos: 0, from: -R, to: R, major: true }];
    for (let i = 0; i < count; i++) {
      const st = pickStreet(streets, rnd2);
      stArr.setXYZW(i, st.pos, st.from, st.to, st.axis);
      flArr.setXYZ(i, 0.08 + rnd2() * 0.1, rnd2(), (rnd2() - 0.5) * 0.26);
    }
    stArr.needsUpdate = true;
    flArr.needsUpdate = true;

    scene3d = { ground, ring2, ring2Mat, ring2EdgeMat, lm, lmMats, lmEdgeMats, trees, treeMat, cars, carMat, updateCars };
  }
  let pendingScene: Generator | null | undefined;

  return {
    data: city,
    root,
    bld: bldPivot,
    bldMat,
    bldEdgeMat,
    ring,
    ringMat,
    pts,
    ptsMat,
    hit,
    pos: new THREE.Vector3(x, SLAB_DEPTH, z),
    top: SLAB_DEPTH + 1.0 + colH,
    R,
    hover: 0,
    dim: 1,
    detail: 0,
    get scene3d() { return scene3d; },
    prepareSceneStep() {
      if (pendingScene === null) return; // 构建已结束，避免资源不足时逐帧重试
      pendingScene ??= prepareScene();
      if (pendingScene.next().done) pendingScene = null;
    },
  };
}
