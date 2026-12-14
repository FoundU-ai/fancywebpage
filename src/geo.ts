import * as THREE from 'three';
import { canvas2D } from './canvas2d';
import { geoConicEqualArea } from 'd3-geo';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// 中国地图：DataV GeoAtlas 省级完整版（含台湾、港澳、南海诸岛），
// 等积圆锥投影（与国内标准地图一致），按真实顶点包围盒归一化后挤成薄纸雕层板。
type Feature = { properties: { name?: string }; geometry: { type: string; coordinates: unknown } };
type FC = { features: Feature[] };

export const SLAB_DEPTH = 0.78;
export const MAP_W = 64;

export interface ChinaMap {
  group: THREE.Group;
  project: (lng: number, lat: number) => { x: number; z: number };
  center: THREE.Vector3;
  radius: number;
  edgesMat: THREE.LineBasicMaterial;
  slab: THREE.Mesh;             // 纸板本体（接收楼群投影）
  shadowMat: THREE.MeshBasicMaterial; // 纸板底下的柔和投影（小纸球里淡掉：球面上没有「纸面」可落影）
}

export async function loadChina(url: string, signal?: AbortSignal): Promise<FC> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`GeoJSON 加载失败 ${res.status}`);
  return (await res.json()) as FC;
}

/**
 * 建中国纸雕的全部步骤。每步之间 yield 一次——同步的 buildChina 一口气跑完（旧地图页照旧），
 * one 页用 buildChinaSoftly 逐块跑、块间把主线程还给正在播的动画：整段构建不再把页面冻住近一秒
 */
function* chinaBuild(fc: FC): Generator<void, ChinaBuffers, void> {
  // 直接以 2D 投影后的顶点包围盒定标，不受 GeoJSON 环绕方向（顺/逆时针）影响
  const raw = projection();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const scan = (coords: unknown) => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === 'number') {
      const p = raw(coords as [number, number]);
      if (!p) return;
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    } else {
      for (const item of coords) scan(item);
    }
  };
  // 第 1 遍：逐省扫投影包围盒
  for (const f of fc.features) {
    if (f.geometry) scan(f.geometry.coordinates);
    yield;
  }

  const w = maxX - minX;
  const h = maxY - minY;
  const scale = MAP_W / w;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const project = makeProject(cx, cy, scale);

  const parts: THREE.BufferGeometry[] = [];
  const dashPts: number[] = [];
  // 第 2 遍：逐省挤出纸雕（earcut 三角化是整段构建里最重的一步，一省一块）
  for (const f of fc.features) {
    if (!f.geometry) continue;
    const polys: number[][][][] =
      f.geometry.type === 'Polygon'
        ? [f.geometry.coordinates as number[][][]]
        : f.geometry.type === 'MultiPolygon'
          ? (f.geometry.coordinates as number[][][][])
          : [];
    // 无名要素 = 南海诸岛与十段线：作为贴在纸面的墨线，不挤厚度
    const isDash = !f.properties.name;
    for (const poly of polys) {
      if (poly[0].length < 3) continue;
      if (isDash) {
        for (const ring of poly) {
          for (let i = 0; i < ring.length - 1; i++) {
            const a = project(ring[i][0], ring[i][1]);
            const b = project(ring[i + 1][0], ring[i + 1][1]);
            dashPts.push(a.x, SLAB_DEPTH + 0.012, a.z, b.x, SLAB_DEPTH + 0.012, b.z);
          }
        }
        continue;
      }
      const shape = toShape(poly[0], project);
      for (let i = 1; i < poly.length; i++) shape.holes.push(toPath(poly[i], project));
      // 小岛：按面积把挤出厚度压低，顶面仍与大陆齐平——深入城市时它们不再像一根根针
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [lng, lat] of poly[0]) {
        const p = project(lng, lat);
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      }
      const area = (maxX - minX) * (maxZ - minZ);
      const depth = area < 0.8 ? SLAB_DEPTH * 0.3 : SLAB_DEPTH;
      const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
      g.rotateX(-Math.PI / 2);
      if (depth !== SLAB_DEPTH) g.translate(0, SLAB_DEPTH - depth, 0);
      parts.push(g);
    }
    yield;
  }

  let merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  yield;

  // 让挤出的侧面沿轮廓线获得平滑法线（避免近景时侧面出现明暗条纹），
  // 同时保持顶面与侧面之间的 90° 硬边：先按「顶面 / 侧面」打标签再合并顶点。
  // 合并顶点与算法线各自是一块重活，拆开让（原 smoothSlab 内联于此）
  const slabRaw = merged;
  slabRaw.deleteAttribute('uv');
  const slabN = slabRaw.attributes.normal;
  const part = new Float32Array(slabN.count);
  for (let i = 0; i < slabN.count; i++) part[i] = Math.abs(slabN.getY(i)) > 0.5 ? 1 : 0;
  slabRaw.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
  slabRaw.deleteAttribute('normal');
  merged = mergeVertices(slabRaw, 1e-4);
  merged.deleteAttribute('aPart');
  yield;
  merged.computeVertexNormals();
  slabRaw.dispose();
  yield;

  // 按法线区分顶面（奶油纸白）与侧面（温润纸卡阴影）
  const norm = merged.attributes.normal;
  const colors = new Float32Array(norm.count * 3);
  const topCol = new THREE.Color('#fbf6ee');
  const sideCol = new THREE.Color('#dadde3');
  for (let i = 0; i < norm.count; i++) {
    const col = norm.getY(i) > 0.5 ? topCol : sideCol;
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  return {
    cx, cy, scale, h,
    position: merged.attributes.position.array,
    normal: norm.array,
    color: colors,
    index: merged.index!.array,
    edges: new THREE.EdgesGeometry(merged, 28).attributes.position.array,
    dashes: new Float32Array(dashPts),
  };
}

export interface ChinaBuffers {
  cx: number; cy: number; scale: number; h: number;
  position: THREE.TypedArray; normal: THREE.TypedArray; color: Float32Array;
  index: THREE.TypedArray; edges: THREE.TypedArray; dashes: Float32Array;
}

const projection = () => geoConicEqualArea().parallels([25, 47]).rotate([-105, 0]).scale(1).translate([0, 0]);
function makeProject(cx: number, cy: number, scale: number) {
  const raw = projection();
  return (lng: number, lat: number) => {
    const p = raw([lng, lat])!;
    return { x: (p[0] - cx) * scale, z: (p[1] - cy) * scale };
  };
}

// Worker 只传递几何缓冲区，材质与 Canvas 纹理留在主线程。
export function assembleChina(data: ChinaBuffers): ChinaMap {
  const { cx, cy, scale, h } = data;
  const project = makeProject(cx, cy, scale);
  const merged = new THREE.BufferGeometry();
  for (const key of ['position', 'normal', 'color'] as const) {
    merged.setAttribute(key, new THREE.BufferAttribute(data[key], 3));
  }
  merged.setIndex(new THREE.BufferAttribute(data.index, 1));
  const lines = (array: THREE.TypedArray) =>
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(array, 3));
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0,
    flatShading: false,
  });
  const slab = new THREE.Mesh(merged, mat);

  const edgesMat = new THREE.LineBasicMaterial({ color: '#818998', transparent: true, opacity: 0.36 });
  const edges = new THREE.LineSegments(lines(data.edges), edgesMat);
  edges.position.y = 0.008;

  const dashes = new THREE.LineSegments(
    lines(data.dashes),
    new THREE.LineBasicMaterial({ color: '#818998', transparent: true, opacity: 0.5 }),
  );

  // 纸板下方柔和的投影光晕（主要落在大陆重心下，克制不发脏）
  const shadowMat = new THREE.MeshBasicMaterial({ map: makeShadowTexture(), transparent: true, opacity: 0.1, depthWrite: false });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(MAP_W * 1.15, h * scale * 0.95), shadowMat);
  shadow.visible = !!shadowMat.map;
  shadow.renderOrder = 1; // 画在周边陆地（小纸球里才有）之上、中国纸板之下
  shadow.rotation.x = -Math.PI / 2;
  const mainland = project(104.5, 36);
  shadow.position.set(mainland.x, -0.06, mainland.z);

  const group = new THREE.Group();
  group.add(shadow, slab, edges, dashes);

  // 相机默认视觉重心：略偏中东部一点，让大陆主体与东部城市群在宽屏中舒展平衡
  const c = project(106.5, 33.5);
  return {
    group,
    project,
    center: new THREE.Vector3(c.x, 0, c.z),
    radius: Math.max(MAP_W, h * scale) * 0.5,
    edgesMat,
    slab,
    shadowMat,
  };
}

/** 旧地图页同款：同步一口气建完（签名与产物分毫不变） */
export function buildChina(fc: FC): ChinaMap {
  return assembleChina(buildChinaBuffers(fc));
}

export function buildChinaBuffers(fc: FC): ChinaBuffers {
  const it = chinaBuild(fc);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

/** one 页用：逐块建，块间 breathe 让出主线程。碎块攒到 ~6ms 才让一次：太碎的块不值得每个都交还一帧 */
export async function buildChinaSoftly(fc: FC, breathe: () => Promise<void>): Promise<ChinaMap> {
  const it = chinaBuild(fc);
  let r = it.next();
  let acc = 0;
  while (!r.done) {
    const t0 = performance.now();
    r = it.next();
    acc += performance.now() - t0;
    if (acc > 6) {
      await breathe();
      acc = 0;
    }
  }
  return assembleChina(r.value);
}

function toShape(ring: number[][], project: (lng: number, lat: number) => { x: number; z: number }) {
  const shape = new THREE.Shape();
  ring.forEach(([lng, lat], i) => {
    const p = project(lng, lat);
    // 形状坐标 y 取反，旋转到 XZ 平面后：北 = -z，南 = +z
    if (i === 0) shape.moveTo(p.x, -p.z);
    else shape.lineTo(p.x, -p.z);
  });
  shape.closePath();
  return shape;
}

function toPath(ring: number[][], project: (lng: number, lat: number) => { x: number; z: number }) {
  const path = new THREE.Path();
  ring.forEach(([lng, lat], i) => {
    const p = project(lng, lat);
    if (i === 0) path.moveTo(p.x, -p.z);
    else path.lineTo(p.x, -p.z);
  });
  path.closePath();
  return path;
}

function makeShadowTexture(): THREE.Texture | null {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = canvas2D(c);
  if (!ctx) return null;
  const g = ctx.createRadialGradient(128, 128, 16, 128, 128, 128);
  g.addColorStop(0, 'rgba(92, 74, 52, 0.7)');
  g.addColorStop(0.5, 'rgba(92, 74, 52, 0.25)');
  g.addColorStop(1, 'rgba(92, 74, 52, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
