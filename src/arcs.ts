import * as THREE from 'three';
import { SLAB_DEPTH } from './geo';

// 城市之间的人才流动：一条条从 A 城升起、落到 B 城的弧线，颜色沿弧从橙到黄，
// 一颗光沿弧跑过去——DOROT 彩带的「弧度 + 渐变 + 流动」在地图上的版本。
// 颜色直接按「印在纸上」算好（纸底 × 橙黄），再用普通透明度叠加，视觉上等同 multiply。

/**
 * 真实口径的流向：1,023 份档案里「现在所在城市 → 意向城市」的跨城人数（仅城市级聚合，无个人信息）。
 * 同城不动的 430 人不画；73 对跨城里只取 ≥3 人的 23 对（前 14 对 ≥5 人占了 65% 的人次），
 * 1–2 人的长尾与「全球可飞 / 均可」这类非城市意向不画——否则才是真的乱。
 * 城市下标见 data.ts 顺序。
 */
export interface Flow { a: number; b: number; n: number }
// 下标对应 data.ts 的新顺序（海外城市在末尾，不参与流向）
export const FLOWS: Flow[] = [
  { a: 1, b: 5, n: 54 }, { a: 1, b: 0, n: 28 }, { a: 1, b: 2, n: 28 }, { a: 2, b: 0, n: 18 },
  { a: 3, b: 0, n: 18 }, { a: 2, b: 5, n: 15 }, { a: 0, b: 2, n: 14 }, { a: 0, b: 5, n: 14 },
  { a: 3, b: 5, n: 11 }, { a: 4, b: 2, n: 7 }, { a: 3, b: 2, n: 7 }, { a: 2, b: 4, n: 6 },
  { a: 0, b: 1, n: 5 }, { a: 12, b: 0, n: 5 },
  // 3–4 人的小流：全景里不画，悬停到它的起点或终点城市时才亮
  { a: 8, b: 5, n: 4 }, { a: 6, b: 0, n: 3 }, { a: 3, b: 1, n: 3 }, { a: 4, b: 0, n: 3 }, { a: 8, b: 0, n: 3 },
  { a: 7, b: 0, n: 3 }, { a: 7, b: 2, n: 3 }, { a: 4, b: 5, n: 3 }, { a: 3, b: 4, n: 3 },
];
/** 全景里直接画出来的最小人数；低于它的只在悬停时亮 */
export const FLOW_MAJOR = 5;
const FLOW_MAX = 54;

export interface ArcField {
  group: THREE.Group;
  mats: THREE.ShaderMaterial[];
  hi: number[];       // 每条弧的高亮程度（两端有悬停/聚焦城市时亮起）
  other: number[];    // 悬停的是别的城市：这条弧稍微让位
  ends: [number, number][];
}

export function buildArcs(pos: THREE.Vector3[], flows: Flow[]): ArcField {
  const group = new THREE.Group();
  const mats: THREE.ShaderMaterial[] = [];
  const hi: number[] = [];
  const other: number[] = [];
  flows.forEach((f, i) => {
    const A = pos[f.a], B = pos[f.b];
    const d = Math.hypot(B.x - A.x, B.z - A.z);
    const lift = SLAB_DEPTH + Math.min(14, 3 + d * 0.32);
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(A.x, SLAB_DEPTH + 0.3, A.z),
      new THREE.Vector3((A.x + B.x) / 2, lift, (A.z + B.z) / 2),
      new THREE.Vector3(B.x, SLAB_DEPTH + 0.3, B.z),
    );
    // 线宽随人数开方增长：54 人的上海→苏州最粗，5 人的细得像一根线
    const tube = 0.11 + 0.16 * Math.sqrt(f.n / FLOW_MAX);
    const geo = new THREE.TubeGeometry(curve, 48, tube, 6, false);
    const mat = new THREE.ShaderMaterial({
      vertexShader: ARC_VERT,
      fragmentShader: ARC_FRAG,
      uniforms: {
        uTime: { value: 0 }, uFade: { value: 0 }, uHi: { value: 0 }, uSeed: { value: (i * 0.618034) % 1 },
        uOther: { value: 0 }, uMajor: { value: f.n >= FLOW_MAJOR ? 1 : 0 },
      },
      transparent: true,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(geo, mat));
    mats.push(mat);
    hi.push(0);
    other.push(0);
  });
  return { group, mats, hi, other, ends: flows.map((f) => [f.a, f.b]) };
}

const ARC_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// uv.x 沿弧 0→1；光头在 p，后面拖一条指数衰减的尾巴
const ARC_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uHi;      // 两端连着悬停/聚焦城市：亮起
  uniform float uOther;   // 悬停的是别的城市：让位
  uniform float uSeed;
  uniform float uMajor;   // 1 = 人数够多，全景里直接画；0 = 小流，悬停才出现
  varying vec2 vUv;
  void main() {
    float speed = 0.38 + fract(uSeed * 7.31) * 0.17;
    float p = fract(uTime * speed + uSeed);
    float dist = vUv.x - p;
    float tail = step(dist, 0.0) * exp(dist * 7.0);
    float lead = smoothstep(0.04, 0.0, dist) * step(0.0, dist);
    float pulse = max(tail, lead * 0.5);
    // 纸底 #faf6ef × (#f46213 → #ffd928) 已经乘好
    vec3 col = mix(vec3(0.938, 0.370, 0.070), vec3(0.980, 0.821, 0.147), vUv.x);
    col = mix(col, vec3(1.0, 0.97, 0.86), pulse * 0.45);
    float ends = smoothstep(0.0, 0.07, vUv.x) * (1.0 - smoothstep(0.93, 1.0, vUv.x));
    float show = max(uMajor, smoothstep(0.15, 0.7, uHi));
    float k = (0.72 + 0.28 * pulse + 0.2 * uHi) * (1.0 - 0.45 * uOther) * uFade * ends * show;
    gl_FragColor = vec4(col, clamp(k, 0.0, 1.0));
  }
`;
