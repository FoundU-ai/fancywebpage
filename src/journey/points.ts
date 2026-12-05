import * as THREE from 'three';
import type { Dot } from './layout';
import type { Glow } from './story';

const vert = /* glsl */ `
  attribute float aSize;
  attribute float aAlong;
  attribute float aGlow;
  uniform float uScale;
  uniform float uBase;
  uniform float uGrow;
  varying float vGlow;
  varying float vAlong;
  void main() {
    vGlow = aGlow;
    vAlong = aAlong;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // 世界尺寸换算成像素；没亮的点直接画成 0 大小
    float on = step(0.002, aGlow);
    gl_PointSize = aSize * (uBase + uGrow * aGlow) * uScale / -mv.z * on;
    gl_Position = projectionMatrix * mv;
  }
`;
const frag = /* glsl */ `
  uniform vec3 uC0;
  uniform vec3 uC1;
  uniform vec3 uHot;
  uniform float uSoft;
  varying float vGlow;
  varying float vAlong;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float fall = 1.0 - smoothstep(0.0, 1.0, d);
    float a = vGlow * mix(fall, fall * fall, uSoft);
    // 淡点是带子的暗影，点亮后泛白黄——橙上画橙是看不见的
    vec3 dim = mix(uC0, uC1, vAlong) * 0.5;
    vec3 col = mix(dim, uHot, smoothstep(0.08, 0.6, vGlow));
    gl_FragColor = vec4(col, a);
  }
`;

export interface DotLayers {
  halo: THREE.Points;
  core: THREE.Points;
  setState(glows: Glow[]): void;
  setScale(pxPerUnit: number): void;
}

// 两层 Points 共用位置：柔光大而淡（uSoft=1）、芯小而实；普通混合——纸底上 additive 会发白看不见
export function buildDots(dots: Dot[]): DotLayers {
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
    size[i] = 0.8 + dots[i].seed * 0.5;
  }
  const mk = (soft: number, base: number, grow: number, order: number) => {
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
        uScale: { value: 1000 },
        uBase: { value: base },
        uGrow: { value: grow },
        uSoft: { value: soft },
        uC0: { value: new THREE.Color('#f46213') },
        uC1: { value: new THREE.Color('#ffe047') },
        uHot: { value: new THREE.Color('#fff8e0') },
      },
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = order;
    return pts;
  };
  const halo = mk(1, 0.9, 2.0, 2);
  const core = mk(0, 0.22, 0.34, 3);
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
