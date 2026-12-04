import * as THREE from 'three';
import type { Building } from './layout';

export const COOL = '#4c7be8';
export const WARM = '#ff9a2e';

const EDGE_ALPHA = 0.75;
const TOP_ALPHA = 0.22;
const LIFT = 1.2;

export interface BuildingSet {
  group: THREE.Group;
  setState(i: number, warmth: number): void;
  setAlpha(a: number): void;
}

interface Item {
  node: THREE.Group;
  edges: THREE.LineBasicMaterial;
  top: THREE.MeshBasicMaterial;
  warmth: number;
  alpha: number;
}

// 每栋楼 = 线稿盒子 + 一块顶面 + 留在地上的 footprint。warmth 0→1：线色 COOL→WARM、顶面浮现、盒子离地 LIFT（footprint 不动，才看得出升起）
export function buildBuildings(list: Building[]): BuildingSet {
  const group = new THREE.Group();
  const cool = new THREE.Color(COOL);
  const warm = new THREE.Color(WARM);
  const items: Item[] = list.map((b) => {
    const edges = new THREE.LineBasicMaterial({ transparent: true, opacity: EDGE_ALPHA, depthWrite: false });
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(b.w, b.h, b.d)), edges);
    box.position.y = b.h / 2;
    box.renderOrder = 1;
    const top = new THREE.MeshBasicMaterial({ color: WARM, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.d), top);
    roof.rotation.x = -Math.PI / 2;
    roof.position.y = b.h;
    // footprint 复用同一份线材质：盒子没升时与底边重合，升起来才露出来
    const foot = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-b.w / 2, 0, -b.d / 2),
        new THREE.Vector3(b.w / 2, 0, -b.d / 2),
        new THREE.Vector3(b.w / 2, 0, b.d / 2),
        new THREE.Vector3(-b.w / 2, 0, b.d / 2),
      ]),
      edges,
    );
    foot.position.set(b.x, 0.02, b.z);
    foot.renderOrder = 1;
    group.add(foot);
    const node = new THREE.Group();
    node.position.set(b.x, 0, b.z);
    node.add(box, roof);
    group.add(node);
    return { node, edges, top, warmth: 0, alpha: 1 };
  });
  const apply = (it: Item) => {
    it.edges.color.copy(cool).lerp(warm, it.warmth);
    it.edges.opacity = EDGE_ALPHA * it.alpha;
    it.top.opacity = TOP_ALPHA * it.warmth * it.alpha;
    it.node.position.y = LIFT * it.warmth;
  };
  return {
    group,
    setState(i, warmth) {
      const it = items[i];
      if (!it) return;
      it.warmth = warmth;
      apply(it);
    },
    setAlpha(a) {
      for (const it of items) {
        it.alpha = a;
        apply(it);
      }
      group.visible = a > 0.01;
    },
  };
}
