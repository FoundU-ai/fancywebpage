import * as THREE from 'three';

export interface FadeMat {
  mat: THREE.PointsMaterial | THREE.LineBasicMaterial;
  to: number;
}

export interface Particles {
  group: THREE.Group;
  /** 点与线分开淡入：点从开场就在，连线到「到处」一拍才浮现 */
  pointFades: FadeMat[];
  lineFades: FadeMat[];
  update(time: number): void;
}

const COLORS = ['#ffbe28', '#ff641f', '#619cff'];
const POINT_TO = 0.55;
const LINE_TO = 0.18;
const LINK_DIST = 50;

interface Layer {
  pos: THREE.BufferAttribute;
  linePos: THREE.BufferAttribute | null;
  base: Float32Array;
  seed: Float32Array;
  count: number;
  pairs: [number, number][];
}

// 悬在纸面上方的星图：n 个 3px 点分三色，每点连到 50 单位内最近的两个同色点；整组极慢漂移，线跟着端点走
export function buildParticles(n: number, rng: () => number): Particles {
  const group = new THREE.Group();
  const pointFades: FadeMat[] = [];
  const lineFades: FadeMat[] = [];
  const layers: Layer[] = [];

  for (let c = 0; c < COLORS.length; c++) {
    const base: number[] = [];
    const seed: number[] = [];
    for (let i = c; i < n; i += COLORS.length) {
      base.push(-70 + rng() * 140, 4 + rng() * 22, -45 + rng() * 90);
      seed.push(rng() * Math.PI * 2);
    }
    const count = seed.length;
    const baseArr = new Float32Array(base);
    const seedArr = new Float32Array(seed);
    const pos = new THREE.BufferAttribute(new Float32Array(baseArr), 3);
    pos.setUsage(THREE.DynamicDrawUsage);

    const dotMat = new THREE.PointsMaterial({ color: COLORS[c], size: [2.5, 4, 3][c], sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false });
    const pts = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', pos), dotMat);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    group.add(pts);
    pointFades.push({ mat: dotMat, to: POINT_TO });

    const pairs: [number, number][] = [];
    const seen = new Set<number>();
    for (let i = 0; i < count; i++) {
      const near: { j: number; d: number }[] = [];
      for (let j = 0; j < count; j++) {
        if (j === i) continue;
        const d = Math.hypot(baseArr[i * 3] - baseArr[j * 3], baseArr[i * 3 + 1] - baseArr[j * 3 + 1], baseArr[i * 3 + 2] - baseArr[j * 3 + 2]);
        if (d < LINK_DIST) near.push({ j, d });
      }
      near.sort((a, b) => a.d - b.d);
      for (const { j } of near.slice(0, 2)) {
        const key = i < j ? i * count + j : j * count + i;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push([i, j]);
      }
    }

    let linePos: THREE.BufferAttribute | null = null;
    if (pairs.length) {
      const lineMat = new THREE.LineBasicMaterial({ color: COLORS[c], transparent: true, opacity: 0, depthWrite: false });
      linePos = new THREE.BufferAttribute(new Float32Array(pairs.length * 6), 3);
      linePos.setUsage(THREE.DynamicDrawUsage);
      const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', linePos), lineMat);
      lines.frustumCulled = false;
      lines.renderOrder = 5;
      group.add(lines);
      lineFades.push({ mat: lineMat, to: LINE_TO });
    }
    layers.push({ pos, linePos, base: baseArr, seed: seedArr, count, pairs });
  }

  return {
    group,
    pointFades,
    lineFades,
    update(time) {
      for (const L of layers) {
        const arr = L.pos.array as Float32Array;
        for (let i = 0; i < L.count; i++) {
          const s = L.seed[i] + time * 0.32;
          arr[i * 3] = L.base[i * 3] + 1.5 * Math.sin(s);
          arr[i * 3 + 1] = L.base[i * 3 + 1] + 0.85 * Math.sin(s + 2.1);
          arr[i * 3 + 2] = L.base[i * 3 + 2] + 0.6 * Math.sin(s + 4.2);
        }
        L.pos.needsUpdate = true;
        if (L.linePos) {
          const la = L.linePos.array as Float32Array;
          L.pairs.forEach(([i, j], k) => {
            for (let axis = 0; axis < 3; axis++) {
              la[k * 6 + axis] = arr[i * 3 + axis];
              la[k * 6 + 3 + axis] = arr[j * 3 + axis];
            }
          });
          L.linePos.needsUpdate = true;
        }
      }
    },
  };
}
