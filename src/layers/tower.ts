import * as THREE from 'three';
import { FLOOR_H, TOWER_FLOORS, type FloorState } from './story';
import { PLAN_D, PLAN_W, WALLS } from './layout';
import { INK, WARM } from './plan';

const LINE_ALPHA = 0.3;
const LIT_ALPHA = 0.9;
const SLAB_ALPHA = 0.045;

// 上面几层的墙比第 0 层简洁：外框 + 两道竖墙 + 核心——四层叠在一起才不糊
const UPPER_WALLS = WALLS.filter((w) => !(w[1] === 0 && w[3] === 0));

interface Floor {
  group: THREE.Group;
  lines: THREE.LineBasicMaterial;
  verts: THREE.LineSegments;
  slab: THREE.MeshBasicMaterial;
}

export interface TowerSet {
  group: THREE.Group;
  setState(states: FloorState[]): void;
}

// 平面图是第 0 层；1..4 层各自一组（墙线 + 暖色楼板 + 四根角柱）。
// rise 0→1：从地面长到自己的高度，角柱跟着从地面拔起；lit 0→1：线色墨→橙、楼板浮现
export function buildTower(): TowerSet {
  const ink = new THREE.Color(INK);
  const warm = new THREE.Color(WARM);

  const wallPts: number[] = [];
  for (const [x0, z0, x1, z1] of UPPER_WALLS) wallPts.push(x0, 0, z0, x1, 0, z1);
  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPts, 3));

  const slabGeo = new THREE.PlaneGeometry(PLAN_W, PLAN_D);
  const cx = PLAN_W / 2;
  const cz = PLAN_D / 2;
  const vertPts: number[] = [];
  for (const [x, z] of [[-cx, -cz], [cx, -cz], [cx, cz], [-cx, cz]]) vertPts.push(x, -FLOOR_H, z, x, 0, z);
  const vertGeo = new THREE.BufferGeometry();
  vertGeo.setAttribute('position', new THREE.Float32BufferAttribute(vertPts, 3));

  const group = new THREE.Group();
  const floors: Floor[] = [];
  for (let i = 1; i <= TOWER_FLOORS; i++) {
    const lines = new THREE.LineBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const walls = new THREE.LineSegments(wallGeo, lines);
    walls.renderOrder = 2;
    const slabMat = new THREE.MeshBasicMaterial({ color: WARM, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.rotation.x = -Math.PI / 2;
    slab.renderOrder = 1;
    const verts = new THREE.LineSegments(vertGeo, lines);
    verts.renderOrder = 2;
    const fg = new THREE.Group();
    fg.add(slab, walls, verts);
    group.add(fg);
    floors.push({ group: fg, lines, verts, slab: slabMat });
  }

  return {
    group,
    setState(states) {
      group.visible = false;
      for (let i = 1; i <= TOWER_FLOORS; i++) {
        const st = states[i];
        const f = floors[i - 1];
        if (!st || !f) continue;
        const on = st.rise > 0.001 && st.alpha > 0.001;
        f.group.visible = on;
        if (!on) continue;
        group.visible = true;
        f.group.position.y = i * FLOOR_H * st.rise + 0.02;
        f.verts.scale.y = st.rise;
        f.lines.color.copy(ink).lerp(warm, st.lit);
        f.lines.opacity = (LINE_ALPHA + (LIT_ALPHA - LINE_ALPHA) * st.lit) * st.rise * st.alpha;
        f.slab.opacity = SLAB_ALPHA * st.lit * st.rise * st.alpha;
      }
    },
  };
}
