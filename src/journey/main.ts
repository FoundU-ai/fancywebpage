import * as THREE from 'three';
import { Scroll } from './scroll';
import { Overlay } from './overlay';
import { buildFlowLines, buildPaperSheet, buildRibbon } from './ribbon';
import { buildDots, buildLinks } from './points';
import { buildBuildings } from './buildings';
import { MAIN_RIBBON, curveBeyond, heroIndex, mulberry32, neighborsOf, placeBuildings, scatter } from './layout';
import {
  HERO_ALONG, allOn, buildingWarmth, cameraAt, damp, headAlong, heroOn, lineAlpha, pointGlow, waveOn,
  type CamGoal, type Glow,
} from './story';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.5, 800);

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const scroll = new Scroll(document.getElementById('track')!, reduced);
const overlay = new Overlay(document.body);

// 主带 + 320 个点；主角取最接近 HERO_ALONG 的那个，细线连到它最近的 4 个邻居
const sheet = buildPaperSheet();
const ribbon = buildRibbon(MAIN_RIBBON);
const flow = buildFlowLines(MAIN_RIBBON);
const dots = scatter(MAIN_RIBBON, 320, mulberry32(1), 0);
const hero = heroIndex(dots, HERO_ALONG);
const dotLayers = buildDots(dots);
const links = buildLinks(dots, neighborsOf(dots, hero, 4).map((j): [number, number] => [hero, j]));
scene.add(sheet.mesh, sheet.border, ribbon.mesh, flow.group, dotLayers.halo, dotLayers.core, links.lines);
const glows: Glow[] = dots.map(() => ({ core: 0, halo: 0 }));

// 楼群：带子终点外扩 10 处放 14 栋，光到了就变暖、浮起
const city = placeBuildings(curveBeyond(MAIN_RIBBON, 10), 14, mulberry32(3), 0, 10);
const buildings = buildBuildings(city);
scene.add(buildings.group);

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
  dotLayers.setScale(h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)));
}
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, clock.getDelta());
  const time = clock.elapsedTime;
  scroll.update(dt);
  const t = scroll.ts;

  // 哪个点亮、亮多少
  const state = { heroOn: heroOn(t), head: headAlong(t), waveOn: waveOn(t), all: allOn(t) };
  for (let i = 0; i < dots.length; i++) glows[i] = pointGlow(dots[i].along, state, i === hero);
  dotLayers.setState(glows);

  links.mat.opacity = state.heroOn * 0.5 * (1 - state.waveOn);
  links.lines.visible = links.mat.opacity > 0.01;

  ribbon.mat.uniforms.uTime.value = time;
  ribbon.mat.uniforms.uFlow.value = state.waveOn;
  flow.group.visible = state.waveOn > 0.01;
  flow.mats.forEach((m) => {
    m.uniforms.uTime.value = time;
    m.uniforms.uFlow.value = state.waveOn;
  });

  for (let i = 0; i < city.length; i++) buildings.setState(i, buildingWarmth(t, city[i].order, city.length));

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
  renderer.render(scene, camera);
}
tick();

// 调试钩子：开发模式或带 ?debug 时暴露，供自动化截图/排查
if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) {
  (globalThis as unknown as { __dbg: unknown }).__dbg = {
    THREE, scene, camera, renderer, scroll, dots: dotLayers, hero,
    setT: (v: number) => scroll.setT(v),
  };
}
