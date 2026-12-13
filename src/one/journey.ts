import * as THREE from 'three';
import gsap from 'gsap';
import { buildPaperSheet, buildRibbon } from '../journey/ribbon';
import { buildDots, buildLinks, type DotLayers } from '../journey/points';
import { buildBuildings, type BuildingSet } from '../journey/buildings';
import { buildParticles, type Particles } from '../journey/particles';
import {
  BANDS, BAND_COMPANY, BAND_TALENT, cityAnchor, mulberry32, neighborsOf, pickHero, placeBuildings, scatter,
  type Building, type Dot,
} from '../journey/layout';
import {
  DIM, HERO_ALONG, allOn, buildingWarmth, cameraAt, damp, headAlong, heroOn, pointGlow, weighGlow, waveOn,
  type CamGoal, type Glow,
} from '../journey/story';
import { buildHero, type HeroGlow } from '../layers/glow';
import type { SkyDots } from '../layers/scene';

// 旅程这一幕的装配（照 src/journey/main.ts，只装配、不碰滚动与 DOM）：两条银河点状带拼成 U、主角、楼群、星图。
// 合成一页多出来的三件事：
//   整段淡出——接力那一段，所有元素按 fade 缩放，给三层页的画面让位；楼群与星图另给一个 city，先退
//   镜头纵深——接力里镜头从全景推进主角那一段带的里面（满画面银河），再退出来、目标留在主角上（见 relayCam）
//   接力光点——在带里亮在主角上，拉远时个头不减反增（像被带到镜头前），再沿屏幕飞到三层页主角的位置（见 setRelay）
//   背景银河——两条带的点按此刻的屏幕位置交给三层页（skyDots），接力时那边原位接住，旅程的画面退了、星还在

const RIBBON_ALPHA = 0.17;
const SHEET_ALPHA = 0.18;
const SHEET_BORDER_ALPHA = 0.8;
// 接力光点放在镜头前这么多个单位处：它的个头按像素给，深度只是换算基准
const RELAY_DEPTH = 30;
const FOV_K = 2 * Math.tan(THREE.MathUtils.degToRad(15));

// 接力（进度 r）里镜头的三段，光点的节拍（main.ts）用同一组数：
//   纵深进去 DIVE——全景 → 带里；在带里停一停；拉远 PULL——退到主角前方，目标留在主角上；
//   回全景 BACK——光点飞走的同时镜头回到旅程终点的位姿，背景银河也跟着从一段带拉回整只 U
export const DIVE = { from: 0.1, to: 0.46 };
export const PULL = { from: 0.64, to: 0.82 };
export const BACK = { from: 0.82, to: 1 };
// 带里的位姿：目标 = 主角，角度同全景（纯推进去、不绕弯），只把半径缩短——
// 画面纵深深远、横过带的宽度，被这一段带填满；再近（20 上下）众星就成了一个个大圆片，不像星海。竖屏画面窄，退远一点
const INSIDE = { radius: 36, pRadius: 40 };
// 拉远后的停泊位：角度同全景，半径回到全景的四分之三上下——带往远处退，主角留在画面正中
const PULLED = { radius: 130, pRadius: 300 };
// 主角那颗在带里时的颜色：饱和的金——满画面都是星，靠个头和颜色认出它；飞行途中渐变回主角本来的暖白
const GAZE_HALO = new THREE.Color('#ffb64a');
const GAZE_CORE = new THREE.Color('#ffd27a');

export interface RelayState {
  x: number; // 光点此刻的屏幕位置（CSS px）
  y: number;
  px: number; // 光晕直径（CSS px）
  on: number; // 0..1 亮起多少
  warm?: number; // 1 = 带里时的饱和金色，0 = 主角本来的暖白（飞行途中渐变回去）
}

/** 接力里旅程这一幕的额外状态 */
export interface RelayLook {
  /** 接力段的进度 0–1（镜头按它纵深、拉远、回全景） */
  r: number;
  /** 众人压暗多少（乘在点亮的部分上；1 = 照常）：拉远时众星退暗，选中的那颗留在前面 */
  crowd: number;
  /** 主角增亮多少（0–1）：选中它的那一下 */
  heroBoost: number;
}

const easeInOut = (k: number): number => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, k)))) / 2;
const smoothstep = (a: number, b: number, x: number): number => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const mixGoal = (a: CamGoal, b: CamGoal, k: number): CamGoal => ({
  phi: a.phi + (b.phi - a.phi) * k,
  radius: a.radius + (b.radius - a.radius) * k,
  tx: a.tx + (b.tx - a.tx) * k,
  ty: a.ty + (b.ty - a.ty) * k,
  tz: a.tz + (b.tz - a.tz) * k,
  theta: a.theta + (b.theta - a.theta) * k,
});

export class JourneyAct {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.5, 800);
  readonly hero: number;
  private dots: Dot[];
  private cursor = new THREE.Vector2();
  private hovering = false;

  hover(event?: PointerEvent) {
    this.hovering = !!event;
    if (event) this.cursor.set(event.clientX / innerWidth * 2 - 1, 1 - event.clientY / innerHeight * 2);
  }
  private dotLayers: DotLayers;
  private links: ReturnType<typeof buildLinks>;
  private sheet: ReturnType<typeof buildPaperSheet>;
  private bands: { ribbon: ReturnType<typeof buildRibbon> }[];
  private city: Building[];
  private buildings: BuildingSet;
  private particles: Particles;
  private glows: Glow[];
  private starK = { v: 0 };
  private cur: CamGoal;
  private relay: HeroGlow;
  private relayHaloHot = new THREE.Color();
  private relayCoreHot = new THREE.Color();
  private cssH = 1;
  private tmp = new THREE.Vector3();
  private sky: SkyDots;

  constructor(reduced: boolean, pinned: boolean, starDelay = 0) {
    this.sheet = buildPaperSheet();
    this.bands = BANDS.map((s) => ({ ribbon: buildRibbon(s) }));
    this.dots = [...scatter(BAND_TALENT, 1400, mulberry32(1), 0), ...scatter(BAND_COMPANY, 1400, mulberry32(2), 1)];
    this.hero = pickHero(this.dots, HERO_ALONG);
    this.dotLayers = buildDots(this.dots);
    this.links = buildLinks(this.dots, neighborsOf(this.dots, this.hero, 4, 2.5, 0.4).map((j): [number, number] => [this.hero, j]));
    this.scene.add(this.sheet.mesh, this.sheet.border, this.dotLayers.halo, this.dotLayers.core, this.links.lines);
    for (const b of this.bands) this.scene.add(b.ribbon.mesh);
    this.glows = this.dots.map(() => ({ core: 0, halo: 0 }));
    const n = this.dots.length;
    this.sky = { x: new Float32Array(n), y: new Float32Array(n), size: new Float32Array(n), along: new Float32Array(n), w: new Float32Array(n) };

    this.city = placeBuildings(cityAnchor(), 14, mulberry32(3), 0, 8);
    this.buildings = buildBuildings(this.city);
    this.scene.add(this.buildings.group);

    this.particles = buildParticles(80, mulberry32(21));
    this.particles.group.visible = false;
    this.scene.add(this.particles.group);

    // 接力光点：三层页主角的那套画法（正对镜头的四边形，个头按世界单位给）
    this.relay = buildHero();
    this.relayHaloHot.copy((this.relay.halo.material.uniforms.uHot.value as THREE.Color));
    this.relayCoreHot.copy((this.relay.core.material.uniforms.uHot.value as THREE.Color));
    this.relay.group.visible = false;
    this.scene.add(this.relay.group);

    this.cur = { ...cameraAt(0, 1) };
    if (reduced || pinned) this.starK.v = 1;
    // starDelay：开屏（intro.ts）揭走之前页面在幕布后面，星图的第一颗点亮等揭走再开始——
    // 「先看见一个人」的那个瞬间要被看见，不能播在开屏背后
    else gsap.to(this.starK, { v: 1, duration: 5, ease: 'power1.in', delay: starDelay });
  }

  /** bufH：绘图缓冲的高（设备像素，点的尺寸换算用）；cssH：视口的高（CSS px，接力光点的尺寸换算用） */
  resize(bufH: number, cssH: number, aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.dotLayers.setScale(bufH / FOV_K);
    this.cssH = cssH;
  }

  /**
   * 开场两段按墙钟走的动效直接走完：镜头落到 t=0 的位姿（不再从初始位姿阻尼过来）、星图淡入到底。
   * 验收用——建好前后两张开场要比的只是「地图有没有画」，不能掺着开场自己的运动
   */
  settle(): void {
    gsap.killTweensOf(this.starK);
    this.starK.v = 1;
    Object.assign(this.cur, cameraAt(0, this.camera.aspect));
  }

  /**
   * 接力进度 r 时镜头该在哪（update 里的 goal；r 还没开始纵深时返回 null = 照旅程自己的镜头）。
   * 三个位姿都是球坐标：全景（旅程终点的）→ 带里（目标 = 主角，角度同全景、近）→ 停泊位（目标还是主角，退远）→ 全景。
   * 目标从带里到停泊位一直留在主角上，所以拉远的全程主角都在画面正中——接力光点从那儿飞出去
   */
  relayCam(r: number): CamGoal | null {
    if (r <= DIVE.from) return null;
    const narrow = this.camera.aspect <= 0.5;
    const base = cameraAt(1, this.camera.aspect);
    const h = this.dots[this.hero];
    const inside: CamGoal = { ...base, radius: narrow ? INSIDE.pRadius : INSIDE.radius, tx: h.x, ty: 0, tz: h.z };
    const pulled: CamGoal = { ...base, radius: narrow ? PULLED.pRadius : PULLED.radius, tx: h.x, ty: 0, tz: h.z };
    if (r < DIVE.to) {
      // 纵深进去：角度不变、半径缩短；目标比半径先落到主角上——推进去的中途起画面就以它为中心，带从正中迎面而来
      const k = smoothstep(DIVE.from, DIVE.to, r);
      const kt = smoothstep(DIVE.from, DIVE.from + 0.55 * (DIVE.to - DIVE.from), r);
      return { ...mixGoal(base, inside, k), tx: base.tx + (inside.tx - base.tx) * kt, tz: base.tz + (inside.tz - base.tz) * kt };
    }
    if (r < PULL.from) return inside;
    if (r < BACK.from) return mixGoal(inside, pulled, easeInOut((r - PULL.from) / (PULL.to - PULL.from)));
    return mixGoal(pulled, base, smoothstep(BACK.from, BACK.to, r));
  }

  /**
   * 背景银河：每颗粒按此刻的镜头投到屏幕（NDC 坐标）、像素个头（个头 ÷ 深度，三层页再乘上它那边的深度）、
   * 带上的位置（定色）与分量（定亮度）。在镜头背后的分量记 0。相机矩阵要是最新的，update 之后调
   */
  skyDots(): SkyDots {
    const s = this.sky;
    for (let i = 0; i < this.dots.length; i++) {
      const d = this.dots[i];
      this.tmp.set(d.x, 0.05, d.z).applyMatrix4(this.camera.matrixWorldInverse);
      const depth = -this.tmp.z;
      if (depth <= 0.5) {
        s.w[i] = 0;
        continue;
      }
      this.tmp.set(d.x, 0.05, d.z).project(this.camera);
      s.x[i] = this.tmp.x;
      s.y[i] = this.tmp.y;
      s.size[i] = d.size / depth;
      s.along[i] = d.u;
      s.w[i] = d.weight;
    }
    return s;
  }

  /**
   * t：旅程段的进度；time：页面加载后的秒数；fade：整段淡出（接力）；
   * city：楼群与星图的淡出（接力里它们先退，银河随后）；楼群状态照旧按 t 算；
   * relay：接力里的镜头纵深与拉远（见 relayCam）、众人压暗、主角增亮（见 RelayLook）
   */
  update(t: number, time: number, dt: number, reduced: boolean, fade: number, city = fade, relay: RelayLook | null = null): void {
    const state = { heroOn: heroOn(t), head: headAlong(t), waveOn: waveOn(t), all: allOn(t) };
    const crowd = relay?.crowd ?? 1;
    const boost = relay?.heroBoost ?? 0;
    for (let i = 0; i < this.dots.length; i++) {
      const isHero = i === this.hero;
      const w = isHero ? 1 : this.dots[i].weight;
      const g = weighGlow(pointGlow(this.dots[i].u, state, isHero), w);
      // 众人压暗只压点亮的部分（暗态不变）；主角选中那一下抬到最亮
      const core = DIM * w + (g.core - DIM * w) * crowd;
      this.glows[i].core = Math.max(core, isHero ? boost : 0) * fade;
      this.glows[i].halo = Math.max(g.halo * crowd, isHero ? boost : 0) * fade;
    }
    this.dotLayers.setState(this.glows);

    this.links.mat.opacity = state.heroOn * 0.5 * (1 - state.waveOn) * city;
    this.links.lines.visible = this.links.mat.opacity > 0.01;

    for (const b of this.bands) {
      b.ribbon.mat.uniforms.uTime.value = time;
      b.ribbon.mat.uniforms.uFlow.value = state.waveOn;
      b.ribbon.mat.uniforms.uOpacity.value = RIBBON_ALPHA * fade;
    }

    this.buildings.setAlpha(city);
    for (let i = 0; i < this.city.length; i++) this.buildings.setState(i, buildingWarmth(t, this.city[i].order, this.city.length));

    // 接力前收回位移，让星点和下一幕逐点对齐。
    const pointer = this.dotLayers.pointer;
    const ease = 1 - Math.exp(-12 * dt);
    pointer.x += (this.cursor.x - pointer.x) * ease;
    pointer.y += (this.cursor.y - pointer.y) * ease;
    pointer.z = this.camera.aspect;
    const strength = this.hovering && !reduced && t < .7 ? .46 : 0;
    pointer.w += (strength - pointer.w) * ease;
    if (t >= .78) pointer.w = 0;
    const points = this.starK.v * city;
    const lines = points * state.all;
    this.particles.group.visible = points > 0.005;
    if (this.particles.group.visible) {
      for (const f of this.particles.pointFades) f.mat.opacity = f.to * points;
      for (const f of this.particles.lineFades) f.mat.opacity = f.to * lines;
      this.particles.update(time);
    }

    (this.sheet.mesh.material as THREE.MeshBasicMaterial).opacity = SHEET_ALPHA * fade;
    (this.sheet.border.material as THREE.LineBasicMaterial).opacity = SHEET_BORDER_ALPHA * fade;
    this.sheet.mesh.visible = fade > 0.002;
    this.sheet.border.visible = fade > 0.002;

    // 接力里镜头按接力进度纵深、拉远、回全景（relayCam）；其余时候照旅程自己的镜头。下面阻尼逼近：
    // 推进去有惯性、到了带里缓缓停住，退出来也一样
    const goal = (relay && this.relayCam(relay.r)) || cameraAt(t, this.camera.aspect);
    if (reduced) {
      Object.assign(this.cur, goal);
    } else {
      this.cur.phi = damp(this.cur.phi, goal.phi, dt, 12);
      this.cur.theta = damp(this.cur.theta, goal.theta, dt, 12);
      this.cur.radius = damp(this.cur.radius, goal.radius, dt, 9);
      this.cur.tx = damp(this.cur.tx, goal.tx, dt, 9);
      this.cur.ty = damp(this.cur.ty, goal.ty, dt, 9);
      this.cur.tz = damp(this.cur.tz, goal.tz, dt, 9);
    }
    const c = this.cur;
    const sp = Math.sin(c.phi);
    this.camera.position.set(
      c.tx + c.radius * sp * Math.sin(c.theta),
      c.ty + c.radius * Math.cos(c.phi),
      c.tz + c.radius * sp * Math.cos(c.theta),
    );
    this.camera.lookAt(c.tx, c.ty, c.tz);
    this.camera.updateMatrixWorld();
  }

  /** 接力光点：放在屏幕 (x, y) 处、光晕直径 px，亮起多少 on；on 为 0 时不画 */
  setRelay(s: RelayState): void {
    this.relay.group.visible = s.on > 0.002;
    if (!this.relay.group.visible) return;
    // 屏幕点 → 镜头前 RELAY_DEPTH 处的世界点
    const ndcX = (s.x / innerWidth) * 2 - 1;
    const ndcY = -(s.y / innerHeight) * 2 + 1;
    this.tmp.set(ndcX, ndcY, 0.5).unproject(this.camera).sub(this.camera.position).normalize();
    const fwd = this.fwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const k = RELAY_DEPTH / Math.max(1e-3, this.tmp.dot(fwd));
    this.relay.group.position.copy(this.camera.position).addScaledVector(this.tmp, k);
    // 四边形的 uSize 是世界单位：直径 px 的光晕在 RELAY_DEPTH 处对应多大
    const haloSize = (s.px * (FOV_K * RELAY_DEPTH) / this.cssH) / (1.3 + 1.6);
    const warm = s.warm ?? 0;
    (this.relay.halo.material.uniforms.uHot.value as THREE.Color).lerpColors(this.relayHaloHot, GAZE_HALO, warm);
    (this.relay.core.material.uniforms.uHot.value as THREE.Color).lerpColors(this.relayCoreHot, GAZE_CORE, warm);
    // 在带里时：光晕更密、芯更大——满画面都是星，这一颗要压得住
    this.relay.halo.material.uniforms.uAmp.value = 0.55 + 0.4 * warm;
    this.relay.setState({ core: s.on, halo: s.on }, haloSize);
    this.relay.core.material.uniforms.uSize.value *= 1 + 0.6 * warm;
  }

  private fwd = new THREE.Vector3();
}
