import * as THREE from 'three';
import { PLAN_D, PLAN_W, ROUTE_PTS, STATIONS, WALLS, deskSegs, drawOrder, nearestRoute } from './layout';
import { buildEmbers, type EmberSet } from './glow';

export const INK = '#1f1b16';
export const WARM = '#f46213';
export const YELLOW = '#ffd928';

const lineVert = /* glsl */ `
  attribute float aKey;
  attribute float aT;
  attribute float aDist;
  uniform float uHead;
  varying float vKey;
  varying float vT;
  varying float vDist;
  void main() {
    vKey = aKey;
    vT = aT;
    vDist = aDist;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// 墙线：离路线最近的点的参数 aKey 决定它什么时候亮——光点走到哪，附近的墙线就亮到哪
const lineFrag = /* glsl */ `
  uniform float uHead;
  uniform float uDraw;
  uniform float uFade;
  uniform vec3 uInk;
  uniform vec3 uHot0;
  uniform vec3 uHot1;
  uniform vec3 uCore;
  varying float vKey;
  varying float vT;
  varying float vDist;
  void main() {
    float vis = smoothstep(vDist * 0.75, vDist * 0.75 + 0.25, uDraw);
    float lit = 1.0 - smoothstep(uHead - 0.03, uHead + 0.015, vKey);
    lit = max(lit * step(0.001, uHead), step(0.999, uHead));
    vec3 col = mix(uInk, mix(uHot0, uHot1, vKey), lit);
    float a = mix(0.4, 0.95, lit);
    if (vT >= 0.0) {
      // 路线：光点身后拖一段彗尾
      float d = uHead - vT;
      float comet = exp(-max(d, 0.0) * 16.0) * step(0.0, d) * step(0.001, uHead);
      col = mix(col, uCore, comet);
      a += comet * 0.9;
    }
    gl_FragColor = vec4(col, a * vis * uFade);
    #include <colorspace_fragment>
  }
`;

export interface PlanState3D {
  draw: number;
  head: number;
  fade: number;
}

export interface PlanSet {
  group: THREE.Group;
  slab: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  stations: EmberSet;
  setState(s: PlanState3D): void;
}

export function buildPlan(): PlanSet {
  const pos: number[] = [];
  const key: number[] = [];
  const tarr: number[] = [];
  const dist: number[] = [];
  // 路线最先画出来（aDist = 0）；aT ≥ 0 标记这是路线，才有彗尾
  for (let i = 0; i < ROUTE_PTS.length - 1; i++) {
    const a = ROUTE_PTS[i];
    const b = ROUTE_PTS[i + 1];
    pos.push(a.x, 0.08, a.z, b.x, 0.08, b.z);
    key.push(a.u, b.u);
    tarr.push(a.u, b.u);
    dist.push(0, 0);
  }
  const walls: [number, number, number, number][] = [...WALLS, ...deskSegs()];
  for (const [x0, z0, x1, z1] of walls) {
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    const u = nearestRoute(mx, mz);
    pos.push(x0, 0.08, z0, x1, 0.08, z1);
    key.push(u, u);
    tarr.push(-1, -1);
    const d = drawOrder(mx, mz);
    dist.push(d, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aKey', new THREE.Float32BufferAttribute(key, 1));
  geo.setAttribute('aT', new THREE.Float32BufferAttribute(tarr, 1));
  geo.setAttribute('aDist', new THREE.Float32BufferAttribute(dist, 1));
  const mat = new THREE.ShaderMaterial({
    vertexShader: lineVert,
    fragmentShader: lineFrag,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uHead: { value: 0 },
      uDraw: { value: 0 },
      uFade: { value: 1 },
      uInk: { value: new THREE.Color(INK) },
      uHot0: { value: new THREE.Color(WARM) },
      uHot1: { value: new THREE.Color(YELLOW) },
      uCore: { value: new THREE.Color('#fff1c2') },
    },
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.renderOrder = 2;
  lines.frustumCulled = false;

  // 这一层的一块暖色地面：光点走过的地方渐渐铺上
  const slab = new THREE.Mesh(
    new THREE.PlaneGeometry(PLAN_W, PLAN_D),
    new THREE.MeshBasicMaterial({ color: WARM, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
  );
  slab.rotation.x = -Math.PI / 2;
  slab.position.y = 0.06;
  slab.renderOrder = 1;

  // 路过的工位：一颗小炭火，光点到就着
  const stations = buildEmbers(
    STATIONS.map((s) => ({ x: s.x, y: 0.2, z: s.z, size: 0.6, along: s.u, seed: s.u })),
    0.15,
  );

  const group = new THREE.Group();
  group.add(slab, lines, stations.halo, stations.core);
  return {
    group,
    slab,
    stations,
    setState(s) {
      mat.uniforms.uHead.value = s.head;
      mat.uniforms.uDraw.value = s.draw;
      mat.uniforms.uFade.value = s.fade;
      const glows = STATIONS.map((st) => {
        const lit = THREE.MathUtils.smoothstep(s.head, st.u - 0.015, st.u + 0.01);
        return { halo: 0.8 * lit * s.fade, core: 0.55 * lit * s.fade };
      });
      stations.setState(glows);
      slab.material.opacity = 0.08 * s.head * s.fade;
      group.visible = s.fade > 0.001;
    },
  };
}
