import * as THREE from 'three';
import gsap from 'gsap';
import { Scroll } from './scroll';
import { Overlay } from './overlay';
import { buildFlowLines, buildPaperSheet, buildRibbon } from './ribbon';
import { buildDots, buildLinks, type DotLayers } from './points';
import { buildBuildings, type BuildingSet } from './buildings';
import { buildParticles, type Particles } from './particles';
import { BANDS, BAND_COMPANY, BAND_TALENT, cityAnchor, heroIndex, mulberry32, neighborsOf, placeBuildings, scatter, type Building, type Dot } from './layout';
import {
  HERO_ALONG, allOn, buildingWarmth, cameraAt, damp, doorsAlpha, dragT, headAlong, heroOn, lineAlpha, pointGlow, waveOn,
  type CamGoal, type Glow,
} from './story';
import { Scrubber } from './scrubber';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.5, 800);

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const scroll = new Scroll(document.getElementById('track')!, reduced);
const overlay = new Overlay(document.body);

// 两条带拼成一只 U（左橙 = 人、右黄 = 企业），杯底一段交叠；每条带 320 个点。
// 主角取整条 U 上最接近 HERO_ALONG 的那个，细线连到它最近的 4 个邻居
const sheet = buildPaperSheet();
const bands = BANDS.map((s) => ({ ribbon: buildRibbon(s), flow: buildFlowLines(s) }));
const dots = [...scatter(BAND_TALENT, 320, mulberry32(1), 0), ...scatter(BAND_COMPANY, 320, mulberry32(2), 1)];
const hero = heroIndex(dots, HERO_ALONG);
const dotLayers = buildDots(dots);
const links = buildLinks(dots, neighborsOf(dots, hero, 4).map((j): [number, number] => [hero, j]));
scene.add(sheet.mesh, sheet.border, dotLayers.halo, dotLayers.core, links.lines);
for (const b of bands) scene.add(b.ribbon.mesh, b.flow.group);
const glows: Glow[] = dots.map(() => ({ core: 0, halo: 0 }));

// 楼群：企业带外侧，光沿右臂路过时变暖、浮起
const city = placeBuildings(cityAnchor(), 14, mulberry32(3), 0, 8);
const buildings = buildBuildings(city);
scene.add(buildings.group);

// 星图：悬在纸面上方的 80 个点与连线。点从开场 5s 淡入；连线只在「到处」一拍随 allOn 浮现——近景时连线会横穿画面
const particles = buildParticles(80, mulberry32(21));
particles.group.visible = false;
scene.add(particles.group);
const starK = { v: 0 };
function intro() {
  if (reduced || scroll.pinned) {
    starK.v = 1;
    return;
  }
  gsap.to(starK, { v: 1, duration: 5, ease: 'power1.in' });
}
intro();
overlay.intro(reduced);

// 相机：目标由 t 派生，当前值指数逼近——和滚动阻尼叠成两层，滚动才顺
const cur: CamGoal = { ...cameraAt(scroll.ts, camera.aspect) };
function applyCamera(c: CamGoal) {
  const sp = Math.sin(c.phi);
  camera.position.set(
    c.tx + c.radius * sp * Math.sin(c.theta),
    c.ty + c.radius * Math.cos(c.phi),
    c.tz + c.radius * sp * Math.cos(c.theta),
  );
  camera.lookAt(c.tx, c.ty, c.tz);
}
applyCamera(cur);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  // 点的大小按世界单位给，换算成像素要在 resize 时重算
  const h = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
  const px = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  dotLayers.setScale(px);
}
addEventListener('resize', resize);
resize();

// 两种拖拽：底部进度条；画面上横向拖（拖满一屏走 0.6）。竖向触摸仍交给浏览器滚动（#scene 的 touch-action: pan-y）
const scrubber = new Scrubber(document.getElementById('scrub')!, scroll);
let drag: { x: number; t: number } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  drag = { x: e.clientX, t: scroll.t };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (drag) scroll.seek(dragT(drag.t, e.clientX - drag.x, innerWidth));
});
const endDrag = () => {
  drag = null;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

const clock = new THREE.Clock();
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, clock.getDelta());
  // 降级：时间驱动的动画（光泽、流线脉冲、星图漂移）全部冻结在第一帧
  const time = reduced ? 0 : clock.elapsedTime;
  scroll.update(dt);
  const t = scroll.ts;

  // 哪个点亮、亮多少——按整条 U 上的进度算，光从左臂一路走过杯底到右臂
  const state = { heroOn: heroOn(t), head: headAlong(t), waveOn: waveOn(t), all: allOn(t) };
  for (let i = 0; i < dots.length; i++) glows[i] = pointGlow(dots[i].u, state, i === hero);
  dotLayers.setState(glows);

  links.mat.opacity = state.heroOn * 0.5 * (1 - state.waveOn);
  links.lines.visible = links.mat.opacity > 0.01;

  for (const b of bands) {
    b.ribbon.mat.uniforms.uTime.value = time;
    b.ribbon.mat.uniforms.uFlow.value = state.waveOn;
    b.flow.group.visible = state.waveOn > 0.01;
    b.flow.mats.forEach((m) => {
      m.uniforms.uTime.value = time;
      m.uniforms.uFlow.value = state.waveOn;
    });
  }

  for (let i = 0; i < city.length; i++) buildings.setState(i, buildingWarmth(t, city[i].order, city.length));

  const on = state.all;
  const points = starK.v;
  const lines = points * on;
  particles.group.visible = points > 0.005;
  if (particles.group.visible) {
    for (const f of particles.pointFades) f.mat.opacity = f.to * points;
    for (const f of particles.lineFades) f.mat.opacity = f.to * lines;
    particles.update(time);
  }

  const goal = cameraAt(t, camera.aspect);
  if (reduced) {
    Object.assign(cur, goal);
  } else {
    cur.phi = damp(cur.phi, goal.phi, dt, 12);
    cur.theta = damp(cur.theta, goal.theta, dt, 12);
    cur.radius = damp(cur.radius, goal.radius, dt, 9);
    cur.tx = damp(cur.tx, goal.tx, dt, 8);
    cur.ty = damp(cur.ty, goal.ty, dt, 8);
    cur.tz = damp(cur.tz, goal.tz, dt, 8);
  }
  applyCamera(cur);

  overlay.setLines([0, lineAlpha(t, 1), lineAlpha(t, 2), lineAlpha(t, 3), lineAlpha(t, 4), lineAlpha(t, 5)]);
  overlay.setDoors(doorsAlpha(t));
  scrubber.setT(scroll.t);
  renderer.render(scene, camera);
}
tick();

// 调试钩子：开发模式或带 ?debug 时暴露，供自动化截图/验收脚本读取状态
if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) {
  (globalThis as unknown as { __dbg: unknown }).__dbg = {
    THREE, scene, camera, renderer, scroll, dots: dotLayers, list: dots, hero, city, buildings, bands, links, particles,
    setT: (v: number) => scroll.setT(v),
  };
}
