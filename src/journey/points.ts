import * as THREE from 'three';
import type { Dot } from './layout';
import type { Glow } from './story';

const vert = /* glsl */ `
  attribute float aSize;
  attribute float aAlong;
  attribute float aGlow;
  uniform float uScale;
  uniform vec4 uPointer; // 屏幕坐标、宽高比、交互强度
  uniform float uBase;
  uniform float uGrow;
  uniform float uMin;
  varying float vGlow;
  varying float vAlong;
  void main() {
    vGlow = aGlow;
    vAlong = aAlong;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // 世界尺寸换算成像素，但不小于 uMin——拉远（宽景、竖屏）时带子还得看得出是点；没亮的点直接画成 0 大小
    float on = step(0.002, aGlow);
    float px = aSize * (uBase + uGrow * aGlow) * uScale / -mv.z;
    gl_PointSize = max(uMin, px) * on;
    gl_Position = projectionMatrix * mv;
    if (uPointer.w > 0.001 && gl_Position.w > 0.0) {
      vec2 delta = gl_Position.xy / gl_Position.w - uPointer.xy;
      vec2 p = delta * vec2(uPointer.z, 1.0);
      float push = 1.0 - smoothstep(0.0, 0.044, dot(p,p));
      gl_Position.xy += delta * (push * push * uPointer.w * gl_Position.w);
    }
  }
`;
const frag = /* glsl */ `
  uniform vec3 uC0;
  uniform vec3 uC1;
  uniform vec3 uHot;
  uniform float uSoft;
  uniform float uAmp;
  varying float vGlow;
  varying float vAlong;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float fall = 1.0 - smoothstep(0.0, 1.0, d);
    float a = vGlow * mix(fall, fall * fall, uSoft) * uAmp;
    // 暗的星用饱和的带色（淡透明度叠在米色纸上会发灰，色要足）。点亮后像炭火：芯的中心泛暖白、边缘留带色——
    // 只混 72%，左带亮了偏橙、右带亮了偏黄，两条带还是两条带；光晕整颗泛暖色
    vec3 dim = mix(uC0, uC1, vAlong) * 0.85;
    float lit = 0.72 * smoothstep(0.08, 0.6, vGlow);
    vec3 col = mix(dim, uHot, lit * mix(fall * fall, 1.0, uSoft));
    gl_FragColor = vec4(col, a);
  }
`;

export interface DotLayers {
  halo: THREE.Points;
  core: THREE.Points;
  setState(glows: Glow[]): void;
  pointer: THREE.Vector4;
  setScale(pxPerUnit: number): void;
}

// 两层 Points 共用位置：柔光大而淡（uSoft=1）、芯小而实；普通混合——纸底上 additive 会发白看不见
export function buildDots(dots: Dot[]): DotLayers {
  const pointer = new THREE.Vector4(0, 0, 1, 0);
  const n = dots.length;
  const pos = new Float32Array(n * 3);
  const along = new Float32Array(n);
  const size = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = dots[i].x;
    pos[i * 3 + 1] = 0.05;
    pos[i * 3 + 2] = dots[i].z;
    // 暗点的底色按整条 U 上的进度从橙到黄——左带的点偏橙、右带的点偏黄
    along[i] = dots[i].u;
    // 个头由 layout 定：多数是细尘，少数是大星
    size[i] = dots[i].size;
  }
  // hot：点亮后的颜色；amp：这层的透明度上限。米色纸上近白看不出在发光——光晕用浅金、芯用淡黄；
  // 光晕密集处会叠成团，所以压低上限，让芯（星）成为主角
  const mk = (soft: number, base: number, grow: number, order: number, hot: string, amp: number) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const glow = new THREE.BufferAttribute(new Float32Array(n), 1);
    glow.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aGlow', glow);
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uPointer: { value: pointer },
        uScale: { value: 1000 },
        uBase: { value: base },
        uGrow: { value: grow },
        uMin: { value: 1.5 },
        uSoft: { value: soft },
        uC0: { value: new THREE.Color('#f46213') },
        uC1: { value: new THREE.Color('#ffe047') },
        uHot: { value: new THREE.Color(hot) },
        uAmp: { value: amp },
      },
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = order;
    return pts;
  };
  const halo = mk(1, 1.3, 1.6, 2, '#ffcd6e', 0.55);
  const core = mk(0, 0.36, 0.5, 3, '#fff6d0', 1);
  const haloAttr = halo.geometry.getAttribute('aGlow') as THREE.BufferAttribute;
  const coreAttr = core.geometry.getAttribute('aGlow') as THREE.BufferAttribute;
  return {
    halo,
    core,
    setState(glows) {
      for (let i = 0; i < n; i++) {
        haloAttr.array[i] = glows[i].halo;
        coreAttr.array[i] = glows[i].core;
      }
      haloAttr.needsUpdate = true;
      coreAttr.needsUpdate = true;
    },
    pointer,
    setScale(px) {
      halo.material.uniforms.uScale.value = px;
      core.material.uniforms.uScale.value = px;
    },
  };
}

// 「看见」时主角与邻居之间的细线
export function buildLinks(dots: Dot[], pairs: [number, number][]): { lines: THREE.LineSegments; mat: THREE.LineBasicMaterial } {
  const pos: number[] = [];
  for (const [a, b] of pairs) pos.push(dots[a].x, 0.06, dots[a].z, dots[b].x, 0.06, dots[b].z);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({ color: '#7a3a0e', transparent: true, opacity: 0, depthWrite: false });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.renderOrder = 4;
  lines.visible = false;
  return { lines, mat };
}
