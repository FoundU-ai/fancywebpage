import * as THREE from 'three';
import { bandHalf, curveNormal, curvePoint, type RibbonSpec } from './layout';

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
  uniform float uTipAt;
  uniform vec3 uC0;
  uniform vec3 uC1;
  varying vec2 vUv;
  void main() {
    vec3 col = mix(uC0, uC1, vUv.x);
    // 横向：亮在中线，往两侧慢慢透掉——星云的截面，不是一条实线
    float e = smoothstep(0.0, 0.5, vUv.y) * smoothstep(1.0, 0.5, vUv.y);
    float edge = pow(e, 1.6);
    // 两端收笔
    float cap = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
    // 开口那一头整段更淡
    float tip = mix(vUv.x, 1.0 - vUv.x, uTipAt);
    float fade = 1.0 - 0.6 * tip;
    // 一道慢慢往前走的高光
    float sheen = pow(max(0.0, sin((vUv.x * 2.0 - uTime * 0.06) * 3.14159)), 8.0) * 0.18;
    col = mix(col, vec3(1.0, 0.98, 0.9), sheen);
    col = mix(col, vec3(1.0, 0.92, 0.6), uFlow * 0.12);
    gl_FragColor = vec4(col, uOpacity * edge * cap * fade);
  }
`;

// 星云：点底下的那层薄雾。宽度跟着 bandHalf——杯底收拢、开口端散开；颜色按 along 从 s.c0 到 s.c1；
// uOpacity 默认 0.17（带子是点组成的，这层只是托底的雾），uFlow 为流动拍的整体提亮
export function buildRibbon(s: RibbonSpec, segments = 160): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const along = i / segments;
    const half = bandHalf(s, along);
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
      uOpacity: { value: 0.17 },
      uFlow: { value: 0 },
      uTipAt: { value: s.tip },
      uC0: { value: new THREE.Color(s.c0) },
      uC1: { value: new THREE.Color(s.c1) },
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
