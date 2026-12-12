import * as THREE from 'three';
import { SLAB_DEPTH } from './geo';

// 海外城市的底板：一块按国家轮廓剪出来的小纸形（与大陆纸板同族材质——奶油纸白顶面、
// 温润纸卡侧面、墨线勾边）。轮廓是手工简化的粗描（十几个顶点，"大致像"即可），
// 本地用等距圆柱投影展开后按 span 归一化到画幅尺寸，整体居中：城市标记落在纸形中央。
export type CountryShape = 'singapore' | 'korea' | 'usa' | 'australia' | 'germany';

// 简化轮廓（[经度, 纬度] 闭合多边形）+ 最长边在画幅里的目标尺寸（世界单位）
const OUTLINES: Record<CountryShape, { pts: [number, number][]; span: number }> = {
  // 新加坡主岛
  singapore: { span: 4.4, pts: [
    [103.62, 1.26], [103.72, 1.16], [103.86, 1.15], [104.0, 1.3], [104.04, 1.46],
    [103.88, 1.47], [103.72, 1.42], [103.6, 1.35],
  ] },
  // 朝鲜半岛（韩国）
  korea: { span: 5.2, pts: [
    [126.2, 38.7], [127.5, 38.9], [128.5, 38.5], [129.3, 37.7], [129.5, 36.8], [129.1, 35.6],
    [128.7, 34.9], [128.0, 34.7], [127.3, 34.4], [126.6, 34.3], [126.2, 35.0], [126.0, 35.7],
    [126.2, 36.5], [126.0, 37.2], [126.2, 38.0],
  ] },
  // 美国本土
  usa: { span: 7.0, pts: [
    [-124.7, 48.4], [-124.0, 46.0], [-124.4, 42.8], [-122.3, 37.8], [-120.6, 34.6], [-118.2, 33.7], [-117.1, 32.6],
    [-114.7, 32.7], [-111.0, 31.3], [-108.2, 31.3], [-106.3, 31.8], [-104.0, 29.6], [-102.3, 29.9], [-101.4, 29.8],
    [-99.5, 27.5], [-97.4, 25.9], [-97.2, 27.8], [-95.0, 29.0], [-93.8, 29.7], [-91.0, 29.2], [-89.4, 29.2],
    [-89.0, 30.3], [-85.0, 29.7], [-84.0, 30.1], [-82.8, 27.9], [-82.7, 25.2], [-81.8, 26.0], [-81.1, 25.2],
    [-80.4, 25.3], [-80.1, 26.9], [-80.5, 28.5], [-81.2, 29.7], [-80.6, 32.0], [-79.1, 33.1], [-77.9, 34.2],
    [-75.9, 35.3], [-75.5, 37.0], [-75.0, 38.5], [-74.0, 39.7], [-74.0, 41.2], [-71.9, 41.3], [-70.0, 41.8],
    [-70.0, 43.6], [-68.9, 44.2], [-67.1, 45.2], [-67.8, 47.1], [-71.0, 45.3], [-76.5, 44.2], [-79.5, 43.5],
    [-83.2, 42.0], [-84.5, 45.8], [-88.4, 48.3], [-95.2, 49.0], [-123.0, 49.0],
  ] },
  // 澳大利亚
  australia: { span: 6.0, pts: [
    [142.2, -10.8], [143.2, -13.8], [145.2, -15.0], [146.8, -18.8], [148.6, -20.0], [150.6, -23.2],
    [152.8, -25.6], [153.6, -28.4], [153.1, -31.0], [151.6, -33.0], [150.9, -34.6], [150.3, -35.6],
    [150.0, -37.4], [148.0, -37.9], [146.4, -38.8], [145.0, -38.5], [143.6, -38.7], [142.0, -38.4],
    [140.5, -38.0], [139.8, -36.7], [139.7, -34.9], [138.6, -33.5], [137.8, -32.6], [136.8, -33.8],
    [135.4, -34.6], [134.2, -32.7], [132.2, -32.0], [130.2, -31.6], [128.2, -32.1], [126.0, -32.4],
    [124.0, -33.2], [122.0, -34.0], [119.5, -34.5], [117.0, -35.1], [115.2, -34.2], [114.6, -31.8],
    [113.6, -28.6], [113.2, -25.6], [113.8, -22.5], [115.0, -21.0], [116.7, -20.6], [118.6, -20.2],
    [120.8, -19.6], [122.4, -17.8], [124.2, -16.4], [126.0, -14.4], [128.2, -14.9], [129.8, -13.6],
    [130.8, -12.4], [132.6, -11.4], [134.6, -12.2], [136.4, -12.2], [137.9, -13.4], [139.0, -14.5],
    [140.2, -17.4], [141.3, -15.2],
  ] },
  // 德国
  germany: { span: 4.8, pts: [
    [9.0, 54.6], [10.4, 54.4], [12.1, 54.5], [13.6, 54.2], [14.4, 53.4], [14.2, 52.8], [13.2, 52.5],
    [12.6, 52.1], [12.9, 51.4], [13.6, 51.0], [12.4, 50.4], [13.0, 48.8], [12.2, 47.9], [10.2, 47.4],
    [8.8, 47.8], [7.8, 48.0], [6.6, 49.0], [6.1, 49.6], [6.2, 50.4], [6.8, 51.3], [6.1, 51.8],
    [7.1, 52.4], [6.9, 53.3], [7.9, 53.6], [8.9, 54.1],
  ] },
};

export interface CountrySlab {
  group: THREE.Group;
  /** 纸形的世界尺寸（宽 x、高 z），供街区收着放 */
  w: number;
  h: number;
}

export function buildCountrySlab(kind: CountryShape): CountrySlab {
  const { pts, span } = OUTLINES[kind];
  // 等距圆柱本地展开：x 按中纬度做 cos 修正，纬度直接当纵轴（北在上）
  const midLat = pts.reduce((s, [, la]) => s + la, 0) / pts.length;
  const kx = Math.cos((midLat * Math.PI) / 180);
  const local = pts.map(([lng, lat]) => ({ x: lng * kx, y: lat }));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of local) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const w0 = maxX - minX;
  const h0 = maxY - minY;
  const scale = span / Math.max(w0, h0);
  // 包围盒中心挪到原点：城市标记落在纸形中央，街区圆盘因此能整块落在纸形内
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const shape = new THREE.Shape();
  local.forEach((p, i) => {
    const x = (p.x - cx) * scale;
    const y = (p.y - cy) * scale;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: SLAB_DEPTH, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);

  // 与大陆纸板同族的配色：顶面奶油纸白、侧面纸卡阴影
  const norm = geo.attributes.normal;
  const cols = new Float32Array(norm.count * 3);
  const top = new THREE.Color('#f4ecdc');
  const side = new THREE.Color('#dcccaf');
  for (let i = 0; i < norm.count; i++) {
    const c = norm.getY(i) > 0.5 ? top : side;
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const edgeMat = new THREE.LineBasicMaterial({ color: '#8e7e67', transparent: true, opacity: 0.36 });
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), edgeMat);
  edges.position.y = 0.008;

  const group = new THREE.Group();
  group.add(mesh, edges);
  return { group, w: w0 * scale, h: h0 * scale };
}
