import * as THREE from 'three';
import type { ChinaMap } from './geo';

// 中国周边的陆地（Natural Earth 110m，公有领域，裁到小纸球视野那一块：public/data/neighbors.json）。
// 只出现在小纸球里：地图裹在隐形球面上，邻国的陆地贴到球边，纸球才有轮廓——参考站的小地球靠整张世界地图做到这点。
// 回到整张地图时它们随球面量一起淡出：地图页上只有中国。
type Ring = [number, number][];
type Polys = { o: Ring; h: Ring[] }[];

// 浅一档的纸色填充 + 与中国省界同一支墨的勾边：纸雕的语言，靠海岸线在球边弯过去看出是个球
export const NEIGHBOR_MAT = new THREE.MeshBasicMaterial({ color: '#eee4d0', transparent: true, opacity: 0, depthWrite: false });
export const NEIGHBOR_EDGE_MAT = new THREE.LineBasicMaterial({ color: '#8e7e67', transparent: true, opacity: 0 });

export async function buildNeighbors(url: string, map: ChinaMap): Promise<THREE.Group | null> {
  let polys: Polys;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    polys = (await res.json()) as Polys;
  } catch {
    return null; // 没有邻国也能用：纸球只是少了贴边的那一圈陆地
  }
  const toPath = (ring: Ring, path: THREE.Path) => {
    ring.forEach(([lng, lat], i) => {
      const p = map.project(lng, lat);
      if (i === 0) path.moveTo(p.x, -p.z);
      else path.lineTo(p.x, -p.z);
    });
    path.closePath();
  };
  const shapes: THREE.Shape[] = [];
  for (const { o, h } of polys) {
    const s = new THREE.Shape();
    toPath(o, s);
    for (const ring of h) { const p = new THREE.Path(); toPath(ring, p); s.holes.push(p); }
    shapes.push(s);
  }
  const geo = new THREE.ShapeGeometry(shapes);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -0.1, 0); // 垫在中国纸板的投影之下、纸面之上：中国是「抬起来」的一块
  const fill = new THREE.Mesh(geo, NEIGHBOR_MAT);
  // 平面三角形之间没有折角，EdgesGeometry 只留外轮廓与洞（即海岸线）
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 5), NEIGHBOR_EDGE_MAT);
  edge.position.y = 0.05;
  const group = new THREE.Group();
  group.renderOrder = 0;
  group.add(fill, edge);
  return group;
}
