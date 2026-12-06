import * as THREE from 'three';
import atlasUrl from '../../layers/brands/atlas.webp';
import { ATLAS_ITEMS } from './brands';
import { buildEmbers, buildHero, type EmberSet, type GlowState, type HeroGlow } from './glow';
import { buildLogos, type LogoSet } from './logos';
import { buildPlan, type PlanSet } from './plan';
import { buildTower, type TowerSet } from './tower';
import { ballAt, cameraAt, dotsFade, heroAt, logosAt, neighborGlow, planAt, spinSpeed, towerAt } from './story';
import { mulberry32, neighborsOf, scatterDots, type Dot } from './layout';

const PAPER = '#faf6ef';
export const FIELD_COUNT = 4200;
// 背景里零星的散点：银河是带，散点让整张纸都是星——个头比带上的星小，多数很弱、少数亮一点
const SCATTER_COUNT = 560;
// 品牌环的入场聚拢走这么久：出现那一刻更大更宽更散（见 logos.ts 的 GATHER_*），到品牌段后边公转边收成带
const GATHER_DUR = 2.8;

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
const SKY_DEPTH = 200;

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
  private hero: HeroGlow;
  private plan: PlanSet;
  private tower: TowerSet;
  private logos: LogoSet;
  private paper: THREE.Mesh | null = null;
  private spin = 0;
  private liftAge = 0;
  private lifting = false;
  private fade = 1;
  private holeK = 1;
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
    this.plan.stations.setScale(px);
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
  }

  /** 整段的淡入淡出（接力那一段用）：万点与主角的光按它缩放（背景银河不归它管，见 setSkyFade） */
  setFade(f: number): void {
    this.fade = f;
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
      // 零星的散点：整幅均匀撒（固定种子），个头按这边的像素给——多数是细尘、少数大一点；分量多数很弱
      const rnd = mulberry32(7);
      const seeds = Array.from({ length: SCATTER_COUNT }, () => rnd());
      this.scatterW = Float32Array.from(seeds, (s) => 0.3 + 0.7 * s * s);
      const specks = seeds.map((s) => ({
        x: (rnd() * 2 - 1) * SKY_DEPTH * tan * this.camera.aspect,
        y: (rnd() * 2 - 1) * SKY_DEPTH * tan,
        z: -SKY_DEPTH,
        size: 0.28 + 0.5 * s * s,
        along: s,
        seed: (1 - s) % 1,
      }));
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

  /** 环中心要不要给标题/地球留洞：合成一页时地球自己会挡住后面的 logo，洞不要 */
  setHole(k: number): void {
    this.holeK = k;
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
    this.hero.setState({ core: h.core * this.fade, halo: h.halo * this.fade }, h.size);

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
    // 零星的散点：比银河更弱一点，跟着同一个 fade
    if (this.scatter) {
      this.scatter.halo.visible = this.scatter.core.visible = sf > 0.001;
      if (this.scatter.halo.visible) {
        for (let i = 0; i < this.scatterGlows.length; i++) {
          const w = this.scatterW[i];
          this.scatterGlows[i].core = 0.4 * w * sf;
          this.scatterGlows[i].halo = 0.12 * w * sf;
        }
        this.scatter.setState(this.scatterGlows);
        this.scatter.setTime(time);
      }
    }

    this.plan.setState(planAt(t));
    this.tower.setState(towerAt(t, h.y));

    // 客户 logo：到品牌段那一刻环更大更宽更散，之后约 2.8 秒里边公转边聚拢成带（时间驱动——滚到位后
    // 也继续走完，这正是参考站录屏里的过渡态）；升起来那一下环转得快、然后慢下来
    const ls = logosAt(t, this.holeK);
    if (ls.mode > 0.001) {
      if (!this.lifting) {
        this.lifting = true;
        this.liftAge = 0;
      }
      this.liftAge += dt;
      this.spin += spinSpeed(this.liftAge, reduced) * dt;
    } else {
      this.lifting = false;
      this.liftAge = 0;
    }
    // 聚拢缓动 easeOutCubic：开头收得快（散态一眼就是「还没成形」），尾巴慢慢对齐；reduced 直接落终态
    const gk = Math.min(1, this.liftAge / GATHER_DUR);
    const gather = reduced ? 1 : 1 - Math.pow(1 - gk, 3);
    // 洞按环里那颗地球此刻的半径留（独立打开时洞里是替身图；合成一页不留洞，这个数不生效）
    this.logos.setState(ls, this.spin, this.fade, ballAt(t, this.viewW, this.viewH).r, gather);
    this.logos.setCamera(this.camera);

    if (this.paper) {
      this.paper.visible = t > 0.72;
      if (this.paper.visible) {
        const a = smooth(0.74, 0.8, t);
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
