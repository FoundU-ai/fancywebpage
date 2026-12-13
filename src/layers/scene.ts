import * as THREE from 'three';
import atlasUrl from '../../layers/brands/atlas.webp';
import { ATLAS_ITEMS } from './brands';
import { buildEmbers, buildHero, type EmberItem, type EmberSet, type GlowState, type HeroGlow } from './glow';
import { buildLogos, type LogoSet } from './logos';
import { buildPlan, type PlanSet } from './plan';
import { buildTower, type TowerSet } from './tower';
import { ballAt, cameraAt, dotsFade, heroAt, logosAt, neighborGlow, planAt, spinSpeed, towerAt, type LogoState } from './story';
import { mulberry32, neighborsOf, scatterDots, type Dot } from './layout';

const PAPER = '#faf6ef';
export const FIELD_COUNT = 4200;
// 背景里零星的散点：银河是带，散点让整张纸都是星——个头比带上的星小，多数很弱、少数亮一点
const SCATTER_COUNT = 560;
// 地球页自己的银河（见 buildGlobeSky）：均匀的底场 + 一条宽宽的斜带 + 几团绷紧的星云，三部分各给多少颗。
// 满屏摊开比 journey 那两条带稀得多，量要给足才撑得起「稠密」（约 5500 颗 + 散点 560）
const GLOBE_BASE = 1800;
const GLOBE_SWATH = 2000;
const GLOBE_CLUMPS = 1700;
// 地球页银河的亮度分量：core/halo 各乘多少（GL 与 2D 两边共用，见 one/divesky.ts，改一起改）
export const GLOBE_GLOW_CORE = 0.62;
export const GLOBE_GLOW_HALO = 0.22;
// 品牌环的入场聚拢走这么久：出现那一刻更大更宽更散（见 logos.ts 的 GATHER_*），到品牌段后边公转边收成带
const GATHER_DUR = 2.8;
// 上墙的风暴走这么久（时间驱动，与聚拢同一个语言——滚到位后也继续走完）：像龙卷风从中心卷开——
// 前段环收紧着加速转（酝酿）、中段各块错峰甩出去（半径在长、角速度大 = 螺旋轨迹）、尾巴缓缓铺满
const WALL_DUR = 5.0;
// 风暴中段的额外转速（rad/s，叠加在公转的慢速上）：小环快转 → 大墙慢转，角动量守恒的观感
const STORM_SPIN = 0.65;

// 一页里三种画法：
//   独立打开：自己的渲染器，清屏色就是纸
//   合成一页（传 renderer）：共享的渲染器清成透明，纸底由场景里的一块纸色四边形垫出来——
//   因为 logo 用正片叠底，底下必须是实心的纸；而接力那一段要透出后面旅程页的画面，纸底得能淡入
export interface SceneOptions {
  renderer?: THREE.WebGLRenderer;
}

const paperVert = /* glsl */ `
  void main() { gl_Position = vec4(position.xy, 0.999, 1.0); }
`;

/** 背景银河：旅程那两条带的点按屏幕位置给过来（见 src/one/journey.ts 的 skyDots） */
export interface SkyDots {
  x: Float32Array; // NDC
  y: Float32Array;
  size: Float32Array; // 个头 ÷ 在旅程镜头前的深度
  along: Float32Array;
  w: Float32Array; // 分量 0–1
}

// 背景银河贴在镜头前这么远：只是个换算基准（它在镜头坐标系里，不随镜头移动——远景星）
export const SKY_DEPTH = 200;
// 本幕镜头的视场角（度）：银河的屏幕换算（个头、位置）两边都要用（见 one/divesky.ts）
export const SKY_FOV = 30;

/**
 * 地球页银河的点表：满幅、密疏结合——均匀的底场 + 一条宽宽的斜带（浓度的走向，不是一条边线）+ 几团绷得紧的星云（亮结）。
 * 位置在屏幕空间（NDC，x、y 各 -1..1）+ 个头（世界单位）+ 分量 + 闪烁种子；固定种子，每次撒出来都一样。
 * 两处共用同一份：GL 里贴给本幕镜头（buildGlobeSky）、画幅外那张 2D 画布（one/divesky.ts）——
 * 俯冲时 #stage 的 clip-path 把 GL 画布裁进画幅，星靠 2D 那份在画幅外续上，同一片星在原地换手
 */
export function globeGalaxy(): { x: number; y: number; size: number; w: number; along: number; seed: number }[] {
  const rnd = mulberry32(11);
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.73; // 四个均匀数叠出来的近正态（σ≈1）
  const dots: { x: number; y: number; size: number; w: number; along: number; seed: number }[] = [];
  // 少量亮星：个头翻倍、分量拉满，稀稀拉拉垫在整幅里（密疏结合的「疏」那一头也有看头）
  const push = (x: number, y: number, size: number, w: number, along: number): void => {
    const bright = rnd() < 0.05;
    dots.push({ x, y, size: bright ? size + 0.7 : size, w: bright ? 1 : w, along, seed: rnd() });
  };
  // 底场：整幅均匀的细尘，多数偏弱、少数亮一点
  for (let i = 0; i < GLOBE_BASE; i++) {
    const s = rnd();
    push(rnd() * 2 - 1, rnd() * 2 - 1, 0.3 + 0.7 * s * s, 0.25 + 0.55 * s * s, rnd());
  }
  // 宽斜带：绕屏幕中心斜搭一条宽带（横着离带中心高斯 σ 0.3），顺着带密、离带远就稀——银河浓度的走向
  const ca = Math.cos(0.42);
  const sa = Math.sin(0.42);
  for (let i = 0; i < GLOBE_SWATH; i++) {
    const s = rnd();
    const u = rnd() * 3 - 1.5; // 顺着带
    const v = gauss() * 0.3; // 横着离带中心的距离
    push(u * ca - v * sa, u * sa + v * ca, 0.3 + 0.8 * s * s, 0.3 + 0.6 * s * s, rnd());
  }
  // 星云：几团绷得紧的亮结，松紧混着——团里更密更亮，是「稠密」的落点
  for (let c = 0; c < 7; c++) {
    const cx = (rnd() * 2 - 1) * 0.88;
    const cy = (rnd() * 2 - 1) * 0.82;
    const sig = c % 3 === 0 ? 0.05 : 0.12 + rnd() * 0.1;
    const n = Math.round((GLOBE_CLUMPS / 7) * (c % 3 === 0 ? 0.8 : 1.2));
    for (let i = 0; i < n; i++) {
      const s = rnd();
      push(cx + gauss() * sig, cy + gauss() * sig, 0.35 + 0.9 * s * s, 0.45 + 0.55 * s * s, 0.5 + 0.5 * rnd());
    }
  }
  return dots;
}

/**
 * 散点表：整幅均匀的细尘，比银河更弱一层（个头/分量都偏小）。位置同为 NDC；固定种子，每次一样。
 * 取数顺序必须与旧 setSky 里的写法一致（先撒 seed、再逐颗先 x 后 y）——GL 那份就是这条序列撒出来的，
 * 换成吃这张表后画面不能变。两处共用：GL（setSky）、画幅外那张 2D 画布（one/divesky.ts）
 */
export function scatterGalaxy(): { x: number; y: number; size: number; w: number; along: number; seed: number }[] {
  const rnd = mulberry32(7);
  const seeds = Array.from({ length: SCATTER_COUNT }, () => rnd());
  const ws = seeds.map((s) => 0.3 + 0.7 * s * s);
  return seeds.map((s, i) => ({
    x: rnd() * 2 - 1,
    y: rnd() * 2 - 1,
    size: 0.28 + 0.5 * s * s,
    w: ws[i],
    along: s,
    seed: (1 - s) % 1,
  }));
}

// 整页只有一个 three.js 场景、一台相机、一镜到底；每帧从 t 派生全部状态，帧与帧之间不互相依赖
export class Scene {
  private renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.5, 600);

  private dots: Dot[];
  private neighbors: Set<number>;
  private field: EmberSet;
  private glows: GlowState[];
  private sky: EmberSet | null = null;
  private skyGlows: GlowState[] = [];
  private skyW: Float32Array<ArrayBufferLike> = new Float32Array(0);
  private scatter: EmberSet | null = null;
  private scatterGlows: GlowState[] = [];
  private scatterW: Float32Array = new Float32Array(0);
  /** 散点撒下去那刻的画面比例 */
  private scatterAspect = 1;
  private skyFade = 0;
  /** 地球页自己的银河（满幅那幅，见 buildGlobeSky）：接力段用的还是旅程那两条带（sky） */
  private globeSky: EmberSet | null = null;
  private globeSkyGlows: GlowState[] = [];
  private globeSkyW: Float32Array = new Float32Array(0);
  /** 地球页银河撒下去那刻的画面比例（x 里揉进了比例，转屏要按比例摊开/收拢） */
  private globeSkyAspect = 1;
  private globeSkyFade = 0;
  /** 俯冲冲段的星空后撤倍率（setDiveZoom；1 = 不动）。resize 重算 uScale 时要带着它 */
  private diveZoom = 1;
  /** 俯冲冲段的 GL 纸面压暗倍率（setPaperDim；1 = 不动） */
  private paperDim = 1;
  private hero: HeroGlow;
  private plan: PlanSet;
  private tower: TowerSet;
  private logos: LogoSet;
  private paper: THREE.Mesh | null = null;
  private spin = 0;
  private liftAge = 0;
  private lifting = false;
  /** 上墙风暴的起表/复位（setWall）：true 时风暴在走 */
  private wallOn = false;
  /** 风暴的起表时刻（墙钟）：按真实时间走满 WALL_DUR——dt 累加在软渲染/掉帧下会被封顶拉长十倍（踩过） */
  private wallT0 = 0;
  private fade = 1;
  /** 主角光的单独缩放（合成一页的 ring 段用）：球淡出后把环中心的暖光一起熄掉，品牌墙正中不留光——
   *  不能用 setFade 压它，fade 同时乘着 logo 的可见度（踩过：fade=0 把整面 logo 墙一起擦掉了） */
  private heroScale = 1;
  private holeK = 1;
  /** 外面覆盖进来的 logo 态（setLogos）：不置时 update 按 logosAt(t) 算 */
  private logoState: LogoState | null = null;
  /** 覆盖进来的环心净空半径（px，setHoleRadius）：品牌墙竖屏时给居中的大字留 readable 净空；
   *  不置时按环里地球的半径算（ballAt），行为不变 */
  private holeROverride: number | null = null;
  /** 竖屏下环绕段镜头退远的倍数（见 story.ts 的 cameraAt） */
  orbitPull: number | undefined;
  /** 画面尺寸（CSS px），resize 时记下 */
  private viewW = 1;
  private viewH = 1;

  constructor(canvas: HTMLCanvasElement, opts: SceneOptions = {}) {
    if (opts.renderer) {
      this.renderer = opts.renderer;
      // 纸底：只在 logo 快出来时才垫上（之前底下是透明的，看得到旅程页的画面）
      const mat = new THREE.ShaderMaterial({
        vertexShader: paperVert,
        fragmentShader: `uniform float uA; void main() { gl_FragColor = vec4(0.9804, 0.9647, 0.9373, uA); }`,
        uniforms: { uA: { value: 0 } },
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      this.paper = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      this.paper.frustumCulled = false;
      this.paper.renderOrder = -10;
      this.paper.visible = false;
      this.scene.add(this.paper);
    } else {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      this.renderer.setClearColor(new THREE.Color(PAPER), 1);
    }

    // 万点：地面上的一片圆盘，靠中心密、往外疏；平面图脚下留空
    this.dots = scatterDots(FIELD_COUNT, 11);
    this.field = buildEmbers(
      this.dots.map((d) => ({ x: d.x, y: 0.05, z: d.z, size: d.size, along: d.along, seed: d.seed })),
      0.2,
    );
    this.neighbors = new Set(neighborsOf(this.dots, 14, 9));
    this.glows = this.dots.map(() => ({ core: 0, halo: 0 }));
    this.hero = buildHero();
    this.plan = buildPlan();
    this.tower = buildTower();
    this.logos = buildLogos(atlasUrl, ATLAS_ITEMS, this.renderer.capabilities.getMaxAnisotropy());
    // 合成一页：logo 环单独放在第 1 层，场景分两遍画，环里的地球夹在中间按深度互相遮挡（见 renderSplit）
    if (this.paper) this.logos.mesh.layers.set(1);

    // 画序：logo（写深度，挡住它后面的线）→ 楼板 → 线稿 → 炭火点（不测深度，永远在上面）
    this.scene.add(this.logos.mesh, this.tower.group, this.plan.group, this.field.halo, this.field.core, this.hero.group);
    this.resize();
  }

  resize(): void {
    const w = Math.max(1, innerWidth);
    const h = Math.max(1, innerHeight);
    this.viewW = w;
    this.viewH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.logos.setSize(w, h);
    // 点的尺寸按世界单位给，换算成像素要在 resize 时重算
    const px = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    this.field.setScale(px);
    this.sky?.setScale(px);
    this.scatter?.setScale(px);
    this.globeSky?.setScale(px);
    this.plan.stations.setScale(px);
    if (this.diveZoom !== 1) this.setDiveZoom(this.diveZoom); // 俯冲途中转屏：uScale 重算要把后撤倍率带上
    // 散点是按贴上去那刻的画面比例撒的：比例变了（转屏）横向按比例摊开/收拢，仍然铺满整幅
    if (this.scatter && this.camera.aspect !== this.scatterAspect) {
      const k = this.camera.aspect / this.scatterAspect;
      this.scatterAspect = this.camera.aspect;
      for (const geo of [this.scatter.halo.geometry, this.scatter.core.geometry]) {
        const pos = geo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) * k);
        pos.needsUpdate = true;
      }
    }
    // 地球页的银河同理：撒的时候 x 里揉进了比例，转屏横向按比例摊开/收拢，仍然铺满整幅
    if (this.globeSky && this.camera.aspect !== this.globeSkyAspect) {
      const k = this.camera.aspect / this.globeSkyAspect;
      this.globeSkyAspect = this.camera.aspect;
      for (const geo of [this.globeSky.halo.geometry, this.globeSky.core.geometry]) {
        const pos = geo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) * k);
        pos.needsUpdate = true;
      }
    }
  }

  /** 整段的淡入淡出（接力那一段用）：万点、主角的光与 logo 按它缩放（背景银河不归它管，见 setSkyFade） */
  setFade(f: number): void {
    this.fade = f;
  }

  /** 主角光的单独缩放 0–1（见字段注释） */
  setHeroScale(k: number): void {
    this.heroScale = k;
  }

  /**
   * 背景银河：旅程的星按屏幕位置贴在本幕镜头前（挂在镜头上：镜头动了它也不动，是远景）。
   * 个头按旅程里的像素个头来——旅程那边的像素 = 个头 ÷ 深度，这边深度是 SKY_DEPTH，所以乘回去
   */
  setSky(dots: SkyDots): void {
    const n = dots.w.length;
    this.skyW = dots.w;
    if (!this.sky || this.skyGlows.length !== n) {
      const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
      const items = Array.from({ length: n }, (_, i) => ({
        x: dots.x[i] * SKY_DEPTH * tan * this.camera.aspect,
        y: dots.y[i] * SKY_DEPTH * tan,
        z: -SKY_DEPTH,
        size: dots.size[i] * SKY_DEPTH,
        along: dots.along[i],
        seed: (i * 0.618033988749895) % 1,
      }));
      this.sky = buildEmbers(items, 0.3);
      // 画在纸底之后、万点之前：它永远是背景
      this.sky.halo.renderOrder = this.sky.core.renderOrder = -5;
      this.skyGlows = Array.from({ length: n }, () => ({ core: 0, halo: 0 }));
      // 零星的散点：整幅均匀撒（点表见 scatterGalaxy，与 2D 那份共用），个头按这边的像素给
      const scatter = scatterGalaxy();
      const specks = scatter.map((d) => ({
        x: d.x * SKY_DEPTH * tan * this.camera.aspect,
        y: d.y * SKY_DEPTH * tan,
        z: -SKY_DEPTH,
        size: d.size,
        along: d.along,
        seed: d.seed,
      }));
      this.scatterW = Float32Array.from(scatter, (d) => d.w);
      this.scatter = buildEmbers(specks, 0.3);
      this.scatter.halo.renderOrder = this.scatter.core.renderOrder = -5;
      this.scatterGlows = Array.from({ length: SCATTER_COUNT }, () => ({ core: 0, halo: 0 }));
      this.scatterAspect = this.camera.aspect;
      this.scene.add(this.camera);
      this.camera.add(this.sky.halo, this.sky.core, this.scatter.halo, this.scatter.core);
      const px = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
      this.sky.setScale(px);
      this.scatter.setScale(px);
      return;
    }
    // halo 与 core 两份几何各有一套属性对象、却共用同一个数组：只给一份打 needsUpdate，另一份的 GPU 缓冲永远停在第一次上传的内容
    //（three 的上传缓存按属性对象各记各的 version）。两份都要打
    const geos = [this.sky.halo.geometry, this.sky.core.geometry];
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const ax = SKY_DEPTH * tan * this.camera.aspect, ay = SKY_DEPTH * tan;
    for (const geo of geos) {
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      const size = geo.getAttribute('aSize') as THREE.BufferAttribute;
      const along = geo.getAttribute('aAlong') as THREE.BufferAttribute;
      for (let i = 0; i < n; i++) {
        pos.setXYZ(i, dots.x[i] * ax, dots.y[i] * ay, -SKY_DEPTH);
        size.setX(i, dots.size[i] * SKY_DEPTH);
        along.setX(i, dots.along[i]);
      }
      pos.needsUpdate = size.needsUpdate = along.needsUpdate = true;
    }
  }

  /** 背景银河亮多少（0–1）：接力时从旅程的银河手里接过来，镜头抬到俯视前退掉 */
  setSkyFade(f: number): void {
    this.skyFade = f;
  }

  /** 地球页自己的银河亮多少（0–1）：满幅、密疏结合，不借旅程那两条带的形状（见 buildGlobeSky） */
  setGlobeSkyFade(f: number): void {
    if (!this.globeSky) this.buildGlobeSky();
    this.globeSkyFade = f;
  }

  /**
   * 俯冲冲段的「星星往后飞」：贴镜头的银河（globeSky）与散点（scatter）整体从画面中心放大、个头跟着长——
   * 镜头在冲向地球，星海向后掠。个头走 uScale（与 setScale 同一条管线，uMin 的保底不受影响），
   * 位置走物体自身的 scale（银河是相机的子物体，缩放就是在相机空间里从画面中心摊开）。
   * 画幅外那张 2D（one/divesky.ts）用同一个数做同样的变换，里外才接得上
   */
  setDiveZoom(zk: number): void {
    this.diveZoom = zk;
    if (!this.globeSky && !this.scatter) return;
    const px = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    if (this.globeSky) {
      this.globeSky.halo.scale.set(zk, zk, 1);
      this.globeSky.core.scale.set(zk, zk, 1);
      this.globeSky.setScale(px * zk);
    }
    if (this.scatter) {
      this.scatter.halo.scale.set(zk, zk, 1);
      this.scatter.core.scale.set(zk, zk, 1);
      this.scatter.setScale(px * zk);
    }
  }

  /** 俯冲冲段把 GL 纸面（paper）压暗的倍率：冲段镜头在冲向地球，画幅角上不能留着一块不透明的
   *  GL 纸（把 #ambient 的暖晕盖住，画幅一放大就是一块「方板」）——淡出后画幅里外都是 body 纸 + 暖晕 */
  setPaperDim(k: number): void {
    this.paperDim = k;
  }

  /** 调试读数（__dbg）：两段银河各自的 fade、地球页银河的颗数与上一帧点亮总量 */
  get skyReadout(): { sky: number; globe: number; globeN: number; globeGlow: number } {
    let g = 0;
    for (let i = 0; i < this.globeSkyGlows.length; i++) g += this.globeSkyGlows[i].core;
    return { sky: this.skyFade, globe: this.globeSkyFade, globeN: this.globeSkyW.length, globeGlow: g };
  }

  /**
   * 地球页的银河：不按旅程那两条带（那是旅程的形状，地球页该是「到处都是星」）——满幅撒开、密疏结合（点表见 globeGalaxy）。
   * 位置贴在本幕镜头前不动（远景星）；画幅外的续接在 one/divesky.ts 那张 2D 画布上
   */
  private buildGlobeSky(): void {
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const ax = SKY_DEPTH * tan * this.camera.aspect;
    const ay = SKY_DEPTH * tan;
    const dots = globeGalaxy();
    const items: EmberItem[] = dots.map((d) => ({ x: d.x * ax, y: d.y * ay, z: -SKY_DEPTH, size: d.size, along: d.along, seed: d.seed }));
    this.globeSky = buildEmbers(items, 0.3);
    // 画在纸底之后、万点之前：它永远是背景
    this.globeSky.halo.renderOrder = this.globeSky.core.renderOrder = -5;
    this.globeSkyGlows = Array.from({ length: items.length }, () => ({ core: 0, halo: 0 }));
    this.globeSkyW = Float32Array.from(dots, (d) => d.w);
    this.globeSkyAspect = this.camera.aspect;
    this.scene.add(this.camera);
    this.camera.add(this.globeSky.halo, this.globeSky.core);
    const px = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    this.globeSky.setScale(px);
  }

  /** 环中心要不要给标题/地球留洞：合成一页时地球自己会挡住后面的 logo，洞不要 */
  setHole(k: number): void {
    this.holeK = k;
  }

  /**
   * 覆盖 logo 的状态（合成一页的 ring 段用）：品牌墙的升起不再跟着三层段的滚动进度（logosAt）走，
   * 而是由外面的翻页进度派生（地图收拢、球淡出、环聚拢散开，见 one/main.ts）。不覆盖时照旧按 logosAt(t)
   */
  setLogos(ls: LogoState | null): void {
    this.logoState = ls;
  }

  /** 覆盖环心净空的半径（px）：null 交还给地球半径（ballAt）。合成一页的 ring 段按帧传（见 one/main.ts） */
  setHoleRadius(r: number | null): void {
    this.holeROverride = r;
  }

  /**
   * 上墙风暴的起表/复位（合成一页的 ring 段用）：true 起表——wall 进度按墙钟走 WALL_DUR（见 update），
   * 翻页滚到位风暴也继续走完（与入场聚拢同一个语言，参考站的过渡态就是这么播的）；
   * false 复位（倒滚回地图再翻回来就重走一遍风暴）。进度本身不给外面定位——「卷开」要按它自己的节奏慢慢展开
   */
  setWall(on: boolean): void {
    if (on && !this.wallOn) this.wallT0 = performance.now(); // 只在 false→true 的沿起表：ring 段每帧都传 true，不能反复重置
    this.wallOn = on;
  }

  /** 验收看：logo 当前的三个进度（setLogos 覆盖态与 logosAt 自动态最终都落在这三个 uniform 上） */
  get logoProgress(): { appear: number; mode: number; wall: number } {
    const u = (this.logos.mesh.material as THREE.ShaderMaterial).uniforms;
    return { appear: u.uAppear.value, mode: u.uMode.value, wall: u.uWall.value };
  }

  // t：滚动进度；time：页面加载后的秒数（开场点亮、闪烁、公转用）；dt：距上一帧
  update(t: number, time: number, dt: number, reduced: boolean): void {
    const cam = cameraAt(t, this.camera.aspect, this.orbitPull);
    this.camera.position.set(cam.px, cam.py, cam.pz);
    this.camera.lookAt(cam.lx, cam.ly, cam.lz);
    this.camera.updateMatrixWorld();

    // 主角
    const h = heroAt(t, time, reduced);
    this.hero.group.position.set(h.x, h.y, h.z);
    this.hero.setState({ core: h.core * this.fade * this.heroScale, halo: h.halo * this.fade * this.heroScale }, h.size);

    // 万点：暗着的是饱和的橙黄细尘；开场主角旁边几颗跟着亮一下；进了楼就退下去，品牌段让位给 logo
    const df = dotsFade(t) * this.fade;
    const nb = neighborGlow(t);
    this.field.halo.visible = this.field.core.visible = df > 0.001;
    if (this.field.halo.visible) {
      for (let i = 0; i < this.glows.length; i++) {
        const k = this.neighbors.has(i) ? nb : 0;
        this.glows[i].halo = (0.42 + 0.4 * k) * df;
        this.glows[i].core = (0.26 + 0.34 * k) * df;
      }
      this.field.setState(this.glows);
      this.field.setTime(time);
    }

    // 背景银河：很弱的暗星——带色的芯、一点光晕，按分量亮；不随整段淡入淡出走，只看 skyFade
    const sf = this.skyFade;
    if (this.sky) {
      this.sky.halo.visible = this.sky.core.visible = sf > 0.001;
      if (this.sky.halo.visible) {
        for (let i = 0; i < this.skyGlows.length; i++) {
          const w = this.skyW[i];
          this.skyGlows[i].core = 0.36 * w * sf;
          this.skyGlows[i].halo = 0.1 * w * sf;
        }
        this.sky.setState(this.skyGlows);
        this.sky.setTime(time);
      }
    }
    // 地球页自己的银河：满幅、密疏结合（buildGlobeSky）——只跟自己的 fade，接力段看不到它
    const gf = this.globeSkyFade;
    if (this.globeSky) {
      this.globeSky.halo.visible = this.globeSky.core.visible = gf > 0.001;
      if (this.globeSky.halo.visible) {
        for (let i = 0; i < this.globeSkyGlows.length; i++) {
          const w = this.globeSkyW[i];
          // 满屏摊开、颗与颗不重叠，比 journey 那边（挤在带里、光晕互相叠）每颗要给得更亮才看得见
          this.globeSkyGlows[i].core = GLOBE_GLOW_CORE * w * gf;
          this.globeSkyGlows[i].halo = GLOBE_GLOW_HALO * w * gf;
        }
        this.globeSky.setState(this.globeSkyGlows);
        this.globeSky.setTime(time);
      }
    }
    // 零星的散点：比银河更弱一点，接力与地球页两边都跟着亮（谁的 fade 大跟谁）
    const scf = Math.max(sf, gf);
    if (this.scatter) {
      this.scatter.halo.visible = this.scatter.core.visible = scf > 0.001;
      if (this.scatter.halo.visible) {
        for (let i = 0; i < this.scatterGlows.length; i++) {
          const w = this.scatterW[i];
          this.scatterGlows[i].core = 0.4 * w * scf;
          this.scatterGlows[i].halo = 0.12 * w * scf;
        }
        this.scatter.setState(this.scatterGlows);
        this.scatter.setTime(time);
      }
    }

    this.plan.setState(planAt(t));
    this.tower.setState(towerAt(t, h.y));

    // 客户 logo：到品牌段那一刻环更大更宽更散，之后约 2.8 秒里边公转边聚拢成带（时间驱动——滚到位后
    // 也继续走完，这正是参考站录屏里的过渡态）；升起来那一下环转得快、然后慢下来。
    // 合成一页的品牌墙由外面覆盖状态（setLogos），时间驱动的聚拢照旧
    const ls = this.logoState ?? logosAt(t, this.holeK);
    if (ls.mode > 0.001) {
      if (!this.lifting) {
        this.lifting = true;
        this.liftAge = 0;
      }
      this.liftAge += dt;
      // 风暴的钟：起表后按墙钟走 WALL_DUR；额外转速在中段最大（起表收尾都归零，不与聚拢的快转、墙态的慢转打架）
      const wallAge = this.wallOn ? Math.min((performance.now() - this.wallT0) / 1000, WALL_DUR) : 0;
      const storm = Math.sin(Math.PI * Math.min(1, wallAge / WALL_DUR));
      this.spin += (spinSpeed(this.liftAge, reduced) + (reduced ? 0 : STORM_SPIN * storm)) * dt;
    } else {
      this.lifting = false;
      this.liftAge = 0;
    }
    // 聚拢缓动 easeOutCubic：开头收得快（散态一眼就是「还没成形」），尾巴慢慢对齐；reduced 直接落终态
    const gk = Math.min(1, this.liftAge / GATHER_DUR);
    const gather = reduced ? 1 : 1 - Math.pow(1 - gk, 3);
    // 上墙：缓动 easeInOut——前段环收紧着转（酝酿，半径几乎没动）、中段各块错峰甩开、尾巴缓缓铺满；
    // 风暴的「卷开」交给 shader 按 uWall 给每块带滞后（见 logos.ts 的 wk），这里只给一个干净的进度。
    // 钟是墙钟（见 wallT0）：mode=0 的帧风暴不在走（logo 不可见也不转），wallOn 的脏状态由表达式兜底归零
    const wallAge = this.wallOn && ls.mode > 0.001 ? Math.min((performance.now() - this.wallT0) / 1000, WALL_DUR) : 0;
    const wk = Math.min(1, wallAge / WALL_DUR);
    const wall = reduced ? 1 : wk < 0.5 ? 4 * wk * wk * wk : 1 - Math.pow(-2 * wk + 2, 3) / 2;
    this.logos.setWall(wall);
    // 洞按环里那颗地球此刻的半径留（独立打开时洞里是替身图；合成一页不留洞，这个数不生效；
    // 竖屏品牌墙由外面覆盖成大字净空的半径，见 setHoleRadius）
    this.logos.setState(ls, this.spin, this.fade, this.holeROverride ?? ballAt(t, this.viewW, this.viewH).r, gather);
    this.logos.setCamera(this.camera);

    if (this.paper) {
      this.paper.visible = t > 0.72 && this.paperDim > 0.001;
      if (this.paper.visible) {
        const a = smooth(0.74, 0.8, t) * this.paperDim;
        (this.paper.material as THREE.ShaderMaterial).uniforms.uA.value = a;
      }
    }
  }

  /** 把这一帧画出来（独立打开时用；合成一页时由外层决定画在哪一层） */
  render(t: number, time: number, dt: number, reduced: boolean): void {
    this.update(t, time, dt, reduced);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * 合成一页时的画法：先画第 0 层（纸底、万点、主角、楼、平面图），调用 between——环里的地球在这里按环中心的
   * 深度画进来并写进深度缓冲——再画第 1 层（logo 环）。logo 用正片叠底且整块四边形都写深度，所以不能先画 logo
   * 再画球（前排 logo 四边形的白边会在地球上咬出缺口）；先球后 logo，前排 logo 压在球上、后排被球挡住
   */
  renderSplit(between: () => void): void {
    this.camera.layers.set(0);
    this.renderer.render(this.scene, this.camera); // 清不清屏由外层定（旅程没画时由这一遍清）
    // 后两遍不能再清：正片叠底的 logo 要压在第 0 层垫好的实心纸上，清成透明后乘出来什么都不剩
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    between();
    this.camera.layers.set(1);
    this.renderer.render(this.scene, this.camera);
    this.renderer.autoClear = auto;
    this.camera.layers.set(0);
  }
}

const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
