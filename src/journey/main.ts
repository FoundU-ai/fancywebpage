import * as THREE from 'three';
import gsap from 'gsap';
import { Scroll } from './scroll';
import { Overlay } from './overlay';
import { buildFlowLines, buildPaperSheet, buildRibbon } from './ribbon';
import { buildDots, buildLinks, type DotLayers } from './points';
import { buildBuildings, type BuildingSet } from './buildings';
import { buildParticles, type Particles } from './particles';
import {
  FAR_RIBBONS, MAIN_RIBBON, curveBeyond, heroIndex, mulberry32, neighborsOf, placeBuildings, scatter, type Building, type Dot,
} from './layout';
import {
  HERO_ALONG, allOn, buildingWarmth, cameraAt, damp, doorsAlpha, headAlong, heroOn, lineAlpha, pointGlow, waveOn,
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

// 远处的两条带：同样的带 + 流线 + 点 + 楼，到「到处」一拍才整体浮现
interface FarGroup {
  ribbon: ReturnType<typeof buildRibbon>;
  flow: ReturnType<typeof buildFlowLines>;
  dots: DotLayers;
  list: Dot[];
  glows: Glow[];
  city: Building[];
  buildings: BuildingSet;
}
const farGroups: FarGroup[] = FAR_RIBBONS.map((r, k) => {
  const list = scatter(r, 240, mulberry32(11 + k * 2), 1);
  const city = placeBuildings(curveBeyond(r, 10), 10, mulberry32(11 + k * 2), 1, 8);
  const g: FarGroup = {
    ribbon: buildRibbon(r),
    flow: buildFlowLines(r),
    dots: buildDots(list),
    list,
    glows: list.map(() => ({ core: 0, halo: 0 })),
    city,
    buildings: buildBuildings(city),
  };
  g.ribbon.mesh.visible = false;
  g.flow.group.visible = false;
  g.dots.halo.visible = false;
  g.dots.core.visible = false;
  g.buildings.setAlpha(0);
  scene.add(g.ribbon.mesh, g.flow.group, g.dots.halo, g.dots.core, g.buildings.group);
  return g;
});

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
  // 点的大小按世界单位给，换算成像素要在 resize 时重算——远组的点也要，否则停在默认值
  const h = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
  const px = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  dotLayers.setScale(px);
  for (const g of farGroups) g.dots.setScale(px);
}
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, clock.getDelta());
  // 降级：时间驱动的动画（光泽、流线脉冲、星图漂移）全部冻结在第一帧
  const time = reduced ? 0 : clock.elapsedTime;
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

  // 远组：随 allOn 整体浮现。点是「已走过」的状态（head=1）；楼里 order<4 的暖到 0.85，其余仍冷蓝
  // 每帧都派生、不门控：ts 一帧就能从 0.74 衰到 0.66，门控会让最后一次 setAlpha(0.03) 留下可见=true
  const on = state.all;
  const far = { heroOn: 0, head: 1, waveOn: on, all: on };
  for (const g of farGroups) {
    g.ribbon.mesh.visible = on > 0.005;
    g.flow.group.visible = on > 0.01;
    g.dots.halo.visible = on > 0.005;
    g.dots.core.visible = on > 0.005;
    if (on > 0) {
      for (let i = 0; i < g.list.length; i++) {
        const gl = pointGlow(g.list[i].along, far);
        g.glows[i] = { core: gl.core * on, halo: gl.halo * on };
      }
      g.dots.setState(g.glows);
      g.ribbon.mat.uniforms.uTime.value = time;
      g.flow.mats.forEach((m) => {
        m.uniforms.uTime.value = time;
      });
      for (let i = 0; i < g.city.length; i++) g.buildings.setState(i, g.city[i].order < 4 ? on * 0.85 : 0);
    }
    g.ribbon.mat.uniforms.uOpacity.value = 0.62 * on;
    g.ribbon.mat.uniforms.uFlow.value = on;
    g.flow.mats.forEach((m) => {
      m.uniforms.uFlow.value = on;
    });
    g.buildings.setAlpha(on);
  }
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
  renderer.render(scene, camera);
}
tick();

// 调试钩子：开发模式或带 ?debug 时暴露，供自动化截图/验收脚本读取状态
if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) {
  (globalThis as unknown as { __dbg: unknown }).__dbg = {
    THREE, scene, camera, renderer, scroll, dots: dotLayers, hero, city, buildings, farGroups, links, ribbon, particles,
    setT: (v: number) => scroll.setT(v),
  };
}
