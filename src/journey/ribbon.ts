import * as THREE from 'three';
import { curveNormal, curvePoint, type RibbonSpec } from './layout';

export const RIBBON_C0 = '#f46213';
export const RIBBON_C1 = '#ffe047';

const stripVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const stripFrag = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uFlow;
  uniform vec3 uC0;
  uniform vec3 uC1;
  varying vec2 vUv;
  void main() {
    vec3 col = mix(uC0, uC1, vUv.x);
    // 横向从中心往两侧慢慢透掉，两端收笔——带子像一笔画出来的
    float edge = smoothstep(0.0, 0.5, vUv.y) * smoothstep(1.0, 0.5, vUv.y);
    float cap = smoothstep(0.0, 0.03, vUv.x) * smoothstep(1.0, 0.97, vUv.x);
    // 一道慢慢往前走的高光
    float sheen = pow(max(0.0, sin((vUv.x * 2.0 - uTime * 0.06) * 3.14159)), 8.0) * 0.18;
    col = mix(col, vec3(1.0, 0.98, 0.9), sheen);
    col = mix(col, vec3(1.0, 0.92, 0.6), uFlow * 0.12);
    gl_FragColor = vec4(col, uOpacity * edge * cap);
  }
`;

// 沿曲线的条带：颜色按 along 从 C0 到 C1；uOpacity 默认 0.62（纸底上要透），uFlow 为流动拍的整体提亮
export function buildRibbon(s: RibbonSpec, segments = 160): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const half = s.width / 2;
  for (let i = 0; i <= segments; i++) {
    const along = i / segments;
    const p = curvePoint(s, along);
    const n = curveNormal(s, along);
    pos.push(p.x + n.x * half, 0, p.z + n.z * half, p.x - n.x * half, 0, p.z - n.z * half);
    uv.push(along, 0, along, 1);
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    vertexShader: stripVert,
    fragmentShader: stripFrag,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.62 },
      uFlow: { value: 0 },
      uC0: { value: new THREE.Color(RIBBON_C0) },
      uC1: { value: new THREE.Color(RIBBON_C1) },
    },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, mat };
}

// 纸面：一大张暖纸、一圈发丝边（账本起飞前裁决 c）。第五拍镜头抬起来时，远端那条边进画，看得出是一张纸被立起来
export function buildPaperSheet(): { mesh: THREE.Mesh; border: THREE.LineLoop } {
  const x0 = -140;
  const x1 = 140;
  const z0 = -80;
  const z1 = 80;
  const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ color: '#f8f1e4', transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }),
  );
  mesh.position.set((x0 + x1) / 2, -0.08, (z0 + z1) / 2);
  mesh.renderOrder = -1;
  const border = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x0, -0.08, z0),
      new THREE.Vector3(x1, -0.08, z0),
      new THREE.Vector3(x1, -0.08, z1),
      new THREE.Vector3(x0, -0.08, z1),
    ]),
    new THREE.LineBasicMaterial({ color: '#e9e1d0', transparent: true, opacity: 0.8, depthWrite: false }),
  );
  border.renderOrder = -1;
  return { mesh, border };
}

const lineVert = /* glsl */ `
  attribute float aAlong;
  varying float vAlong;
  void main() {
    vAlong = aAlong;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const lineFrag = /* glsl */ `
  uniform float uTime;
  uniform float uFlow;
  uniform vec3 uColor;
  varying float vAlong;
  void main() {
    // 三个光脉冲沿带走，周期 4s；亮度乘 uFlow
    float p = cos((vAlong * 3.0 - uTime * 0.25) * 6.28318);
    float pulse = pow(max(p, 0.0), 12.0);
    float a = (0.08 + 0.92 * pulse) * uFlow;
    gl_FragColor = vec4(uColor, a);
  }
`;

// 带内 count 条细线，横向各占一个位置；片元里沿 along 跑光脉冲
export function buildFlowLines(s: RibbonSpec, count = 4): { group: THREE.Group; mats: THREE.ShaderMaterial[] } {
  const group = new THREE.Group();
  const mats: THREE.ShaderMaterial[] = [];
  for (let k = 0; k < count; k++) {
    const off = ((k + 0.5) / count - 0.5) * s.width * 0.62;
    const segments = 160;
    const pos: number[] = [];
    const along: number[] = [];
    for (let i = 0; i <= segments; i++) {
      const a = i / segments;
      const p = curvePoint(s, a);
      const n = curveNormal(s, a);
      pos.push(p.x + n.x * off, 0.02, p.z + n.z * off);
      along.push(a);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: lineVert,
      fragmentShader: lineFrag,
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uFlow: { value: 0 }, uColor: { value: new THREE.Color('#fff6d6') } },
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    line.renderOrder = 1;
    group.add(line);
    mats.push(mat);
  }
  return { group, mats };
}
