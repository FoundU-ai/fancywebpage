import * as THREE from 'three';
import { canvas2D, roundedRect } from '../canvas2d';
import { SLAB_DEPTH } from '../geo';
import { LANDMARK_SPOTS } from '../landmarks';
import type { CityScene } from '../cities';

// 简历坐标钉：深入一座城后（detail 过半），市中心浮起的两枚「样本简历」钉——
// 一枚钉 = 脚下橙色落点 + 一条细光柱 + 顶端一张小程序纸卡（文档图标 + 该份样本的评分）。
// 点击钉（map.ts 里 raycast sprites）弹出 pdf.js 预览弹层（resumeViewer）。
// 城市没有样本（RESUMES 里查不到）就不建钉，地图上完全无感。

export interface ResumePins {
  group: THREE.Group;
  sprites: THREE.Sprite[];
  /** t：显隐 0..1（由城市的 detail 驱动）；time：秒，管轻微的浮动呼吸 */
  update: (t: number, time: number) => void;
}

const CARD_W = 1.06;
const CARD_H = 1.26;
const CARD_LIFT = 0.9; // 卡底离地高度（光柱长度）：抬到楼群腰线以上，读得清

// 卡面：象牙纸 + 橙色文档图标 + 评分大字。每份样本一张（分数不同）
function makeCardTexture(score: number): THREE.CanvasTexture | null {
  const c = document.createElement('canvas');
  c.width = 220;
  c.height = 264;
  const ctx = canvas2D(c);
  if (!ctx) return null;
  // 阴影画在纸卡外沿，贴着纸面才不会在透明画布里糊成一团
  ctx.shadowColor = 'rgba(31, 27, 22, .18)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;
  const r = 26;
  ctx.beginPath();
  roundedRect(ctx, 14, 14, 192, 236, r);
  ctx.fillStyle = '#fffdf8';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(74, 66, 56, .38)';
  ctx.stroke();

  // 文档图标：橙色圆角纸 + 折角 + 三条白线
  const dx = 78, dy = 44, dw = 64, dh = 80;
  ctx.fillStyle = '#f46213';
  ctx.beginPath();
  roundedRect(ctx, dx, dy, dw, dh, 10);
  ctx.fill();
  ctx.fillStyle = '#fffdf8';
  ctx.beginPath();
  ctx.moveTo(dx + dw - 18, dy);
  ctx.lineTo(dx + dw, dy + 18);
  ctx.lineTo(dx + dw - 18, dy + 18);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#fffdf8';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (const [y, w] of [[38, 34], [50, 34], [62, 22]] as [number, number][]) {
    ctx.beginPath();
    ctx.moveTo(dx + 12, dy + y);
    ctx.lineTo(dx + 12 + w, dy + y);
    ctx.stroke();
  }

  // 评分
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1f1b16';
  ctx.font = '700 62px InstrumentSans, sans-serif';
  ctx.fillText(String(Math.round(score)), 110, 196);
  ctx.fillStyle = '#f46213';
  ctx.font = '600 21px "MiSans", "PingFang SC", sans-serif';
  ctx.fillText('简历样本', 110, 230);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// 候选落位：避开 LANDMARK_SPOTS 的固定地标footprint（地标落位与 buildLandmarks 同源），
// 再按街区的实际地面（buildScene 后才有）躲开水系
const SPOT_CANDS: [number, number][] = [
  [-1.7, 2.5], [3.1, 1.3], [-3.1, 1.5], [2.0, 3.1], [-1.6, -3.2], [3.3, -1.9], [-2.4, -2.2], [1.2, -3.4],
];

export function buildResumePins(scores: number[], sc: CityScene | null): ResumePins {
  const group = new THREE.Group();
  group.position.y = SLAB_DEPTH;

  // 海外小纸形装不下常规落位：地标整体收过（cities.ts 里 ks = min(1, R/2.6)），钉也按同一比例收
  const R = sc ? sc.ground.R : 5.2;
  const ks = Math.min(1, R / 2.6);
  const lm = LANDMARK_SPOTS.map((s) => ({ x: s.x * ks, z: s.z * ks, r: s.r * ks }));
  const spots = SPOT_CANDS
    .map(([x0, z0]) => ({ x: x0 * ks, z: z0 * ks }))
    .map((s) => {
      let score = Math.min(...lm.map((l) => Math.hypot(s.x - l.x, s.z - l.z) - l.r));
      if (sc && sc.ground.isWater(s.x, s.z)) score -= 2;
      return { ...s, score };
    })
    .sort((a, b) => b.score - a.score);
  // 取相互错开的样本（判断必须放在 push 前：单样本城市 picked 起步就是 1，
  // 若先 push 再数长度会一路挑满候选位、分数越界渲染成 NaN）
  const picked = [spots[0]];
  for (const s of spots.slice(1)) {
    if (picked.length >= scores.length) break;
    if (picked.every((p) => Math.hypot(s.x - p.x, s.z - p.z) > 2.4 * ks)) picked.push(s);
  }

  const sprites: THREE.Sprite[] = [];
  const beams: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>[] = [];
  const dots: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>[] = [];
  const beamGeo = new THREE.CylinderGeometry(0.02, 0.02, CARD_LIFT, 6);
  const dotGeo = new THREE.CircleGeometry(0.24, 24);
  picked.forEach((s, i) => {
    // 贴图失败只跳过当前样本。保留原始下标，面板仍可访问全部简历。
    const texture = makeCardTexture(scores[i]);
    if (!texture) return;
    // 三件套都关掉深度测试：楼群、地标再近也不挡钉——简历样本是这一幕里最该被看见的东西。
    // fog 一并关掉：纸雾拉近时不让钉跟着溶进纸里
    const card = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      fog: false,
    }));
    card.scale.set(CARD_W, CARD_H, 1);
    card.position.set(s.x, CARD_LIFT + CARD_H / 2, s.z);
    card.renderOrder = 6;
    card.userData.pin = i;
    group.add(card);
    sprites.push(card);

    const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: '#f46213', transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }));
    beam.position.set(s.x, CARD_LIFT / 2, s.z);
    beam.renderOrder = 5;
    group.add(beam);
    beams.push(beam);

    const dot = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color: '#f46213', transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false }));
    dot.rotation.x = -Math.PI / 2;
    dot.position.set(s.x, 0.02, s.z);
    dot.renderOrder = 5;
    group.add(dot);
    dots.push(dot);
  });

  const update = (t: number, time: number) => {
    group.visible = t > 0.004;
    if (!group.visible) return;
    sprites.forEach((card, i) => {
      const m = card.material;
      m.opacity = t;
      const rise = (1 - t) * 0.5;
      card.position.y = CARD_LIFT + CARD_H / 2 + rise + Math.sin(time * 1.3 + i * 2.1) * 0.05;
      const s = 0.85 + 0.15 * t;
      card.scale.set(CARD_W * s, CARD_H * s, 1);
      beams[i].material.opacity = 0.55 * t;
      beams[i].scale.y = t;
      beams[i].position.y = (CARD_LIFT * t) / 2;
      dots[i].material.opacity = 0.5 * t;
      const ds = 0.5 + 0.5 * t;
      dots[i].scale.set(ds, ds, 1);
    });
  };

  return { group, sprites, update };
}
