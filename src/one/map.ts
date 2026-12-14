import * as THREE from 'three';
import { gsap } from 'gsap';
import { assembleChina, type ChinaBuffers, loadChina, buildChinaSoftly, MAP_W, type ChinaMap } from '../geo';
import { buildCity, layoutCities, ENT_PALETTE, type CityView } from '../cities';
import { CITIES } from '../data';
import { Orbit } from '../controls';
import { UI } from '../ui';
import { buildArcs, FLOWS, type ArcField } from '../arcs';
import { buildNeighbors, NEIGHBOR_MAT, NEIGHBOR_EDGE_MAT } from '../neighbors';
import type { Rect } from '../handoff/geom';
import { Globe } from './globe';
import { RESUMES } from '../resumes';
import { buildResumePins, type ResumePins } from './resumePins';
import { ResumeViewer } from './resumeViewer';

// 逐字段线性：两种取景之间补间
const lerpGoal = (a: Record<string, number>, b: Record<string, number>, k: number) => ({
  theta: a.theta + (b.theta - a.theta) * k,
  phi: a.phi + (b.phi - a.phi) * k,
  radius: a.radius + (b.radius - a.radius) * k,
  tx: a.tx + (b.tx - a.tx) * k,
  ty: a.ty + (b.ty - a.ty) * k,
  tz: a.tz + (b.tz - a.tz) * k,
});

// 地图这一幕（照地图页 src/main.ts，只移植装配、取景与每帧状态，不碰滚动与页面切换）。
// 合成一页多出来的两件事：
//   画在盒子里——环中心是屏幕正中一块正方形，展开途中长成整屏；相机画幅跟着盒子走，所以「俯视的球 → 纵深的全景」是一条连续的补间
//   就绪态就是地图页「从故事页回来」的终态：纸板与城市都是长好的，弧线已在，相机停在球里的取景

export type ViewMode = 'top' | 'persp';
export type Mode = 'cand' | 'ent' | 'all';

// 地图页的 UI 一构造就把三只 pill 各摆一遍（写死了「故事 | 地图」那只）。这一页一只 pill 都没有
// （12-06 删了页头切换，12-08 连筛选控件也删了——右上角只留 01–05 章节导航），照摆会在构造函数里
// 抛错、整张地图建不起来——全部跳过
class OneUI extends UI {
  placePill() {}
}

const VIEW = {
  top: { phi: 0.08, radius: 128, theta: 0 },
  persp: { phi: 0.94, radius: 104, theta: -0.1 },
};
const FOV = 30;

const k = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);

// 让主线程喘口气：把续跑排到下一个 task。正在播的动画（帧循环）先走完它这一帧，
// 后台构建的每一块都不再与帧挤在一起——没有几百毫秒的长任务，翻页途中不再突然冻住
const breathe = (): Promise<void> =>
  new Promise((r) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      r();
    };
    ch.port2.postMessage(null);
  });

// 兼容尚未实现 AbortSignal.throwIfAborted 的 WebView。
function checkMapLoad(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('地图加载已取消', 'AbortError');
}

async function prepareChina(url: string, signal: AbortSignal): Promise<ChinaMap> {
  let worker: Worker | undefined;
  let cancel: (() => void) | undefined;
  try {
    worker = new Worker(new URL('./china.worker.ts', import.meta.url), { type: 'module' });
    const thread = worker;
    const buffers = await new Promise<ChinaBuffers | null>((resolve) => {
      cancel = () => resolve(null);
      signal.addEventListener('abort', cancel, { once: true });
      thread.onmessage = e => resolve(e.data);
      thread.onerror = thread.onmessageerror = () => resolve(null);
      thread.postMessage(new URL(url, document.baseURI).href);
    });
    if (buffers) return assembleChina(buffers);
  } catch {
    // 禁用 Worker 的内嵌浏览器仍可分批构建。
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel);
    worker?.terminate();
  }
  checkMapLoad(signal);
  return buildChinaSoftly(await loadChina(url, signal), async () => {
    await breathe();
    checkMapLoad(signal);
  });
}

export class MapAct {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 800);
  readonly orbit: Orbit;
  readonly globe: Globe;
  readonly ready = { value: false };
  /** 预热时用的环里那个盒子：窗口尺寸变了之后球面用的离屏纹理要按它重新分到最大 */
  private restRect: Rect | null = null;
  /** 画过多少次（验收脚本用） */
  draws = 0;
  views: CityView[] = [];
  ui: UI | null = null;
  private map!: ChinaMap;
  private renderer: THREE.WebGLRenderer;
  private canvas: HTMLCanvasElement;
  private sun: THREE.DirectionalLight;
  private fog: THREE.Fog;
  private neighbors: THREE.Group | null = null;
  private arcs!: ArcField;
  private arcIn = { value: 1 };
  // 取景与筛选的开关原本在页头控件里（12-08 删了，右上角只留章节导航）：两者恒为默认——纵深取景、候选人+企业同显
  private curView: ViewMode = 'persp';
  private mode: Mode = 'all';
  private hoverCanvas = -1;
  private hoverLabel = -1;
  private focusIdx = -1;
  private introDone = true;
  private activeIdx = -1; // 当前「所在」的城市：聚焦的那座，或手动缩放时离相机最近的一座
  private pick: (cx: number, cy: number) => number = () => -1;
  private hoverTick = () => {};
  /** 简历样本钉：首次深入某城才构建（贴在 v.root 下），key = 城市序号 */
  private pins = new Map<number, ResumePins>();
  private viewer!: ResumeViewer;
  private hoverPin = -1;
  private panelResume = document.getElementById('panelResume')!;
  private drawer = matchMedia('(max-width: 720px)');
  private panelShift = 0;
  private viewShift = 0;

  constructor(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement) {
    this.renderer = renderer;
    this.canvas = canvas;
    // 纸色雾：默认推到很远等于关闭；深入城市时拉近，让远处的地图溶进纸里
    this.fog = new THREE.Fog('#fffcf8', 600, 900);
    this.scene.fog = this.fog;
    // 纸雕质感的光：顶部柔和日光、侧面暖沙反光，勾出清晰干净的几何体块
    const hemi = new THREE.HemisphereLight('#fffdf8', '#e1e5f2', 1.65);
    const sun = new THREE.DirectionalLight('#fff8ec', 1.85);
    sun.position.set(36, 68, 32);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 220;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.04;
    const fill = new THREE.DirectionalLight('#dceaff', 0.65);
    fill.position.set(-45, 28, -28);
    this.scene.add(hemi, sun, sun.target, fill);
    this.sun = sun;
    this.orbit = new Orbit(canvas);
    this.orbit.enabled = false;
    this.globe = new Globe(renderer);
  }

  // 视野宽度 = 2·d·tan(fov/2)·aspect：算出让整幅中国地图（含南海诸岛）完整入镜的最小距离
  private fitRadiusFor = (aspect: number) => (MAP_W * 1.12) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) * aspect);
  private narrow = () => innerWidth / innerHeight < 0.8 || this.drawer.matches;
  // 宽度是否是取景的瓶颈（竖屏时是）：此时以包围盒中心居中，而不是偏东的 map.center
  private widthBound = (aspect: number) => this.fitRadiusFor(aspect) > VIEW[this.curView].radius;
  /** 全景取景（整屏时的画幅） */
  overview = (aspect: number = innerWidth / innerHeight) => ({
    phi: aspect < 0.8 && this.curView === 'persp' ? 0.78 : VIEW[this.curView].phi,
    radius: Math.max(VIEW[this.curView].radius, this.fitRadiusFor(aspect)), theta: VIEW[this.curView].theta,
    tx: this.widthBound(aspect) ? 0 : this.map.center.x, ty: 0, tz: this.map.center.z,
  });
  /** 环里那颗球的取景：从正上方俯视整幅地图、北朝上，装进正方形的画幅里——留足边，连南海诸岛也在圆内 */
  ballView = () => ({ ...this.overview(1), phi: 0.1, theta: 0, radius: this.fitRadiusFor(1) * 1.22 });

  // 聚焦一座城时相机最终停下的距离：桌面端贴近天际线，窄屏拉远一截把街区收进 header 与抽屉之间
  private focusRadius = () => (this.narrow() ? 54 : 34);
  // 街区生长曲线：相机到城市的距离从 farD 收到 nearD 的过程里 0→1
  private diveCurve = (dist: number) => {
    const nearD = this.focusRadius() * 1.02, farD = nearD + 40;
    const t = THREE.MathUtils.clamp((farD - dist) / (farD - nearD), 0, 1);
    return t * t * (3 - 2 * t);
  };

  /** 建地图：在故事播到一半时后台做，不打断滚动——整段构建逐块让出主线程（buildChinaSoftly + 每城一块），动画照常播 */
  async boot(signal: AbortSignal): Promise<void> {
    // 数据用 BASE_URL 拼（部署在 GitHub Pages 项目站的 /fancywebpage/ 子路径下，写死 / 会 404；本地 dev 下 BASE_URL 就是 /）
    this.map = await prepareChina(`${import.meta.env.BASE_URL}data/china.json`, signal);
    this.scene.add(this.map.group);
    // 周边的陆地只在球里出现：到了再淡进去
    void buildNeighbors(`${import.meta.env.BASE_URL}data/neighbors.json`, this.map).then((m) => { if (m) { this.neighbors = m; this.scene.add(m); } });

    const spots = layoutCities(CITIES, this.map.project);
    // 一座城一块：挤楼、合并、勾边各几毫秒
    for (let i = 0; i < CITIES.length; i++) {
      this.views.push(buildCity(CITIES[i], i, spots[i]));
      await breathe();
      checkMapLoad(signal);
    }
    this.views.forEach((v) => this.scene.add(v.root));
    this.views.forEach((v) => (v.ptsMat.uniforms.uPR.value = this.renderer.getPixelRatio()));
    this.map.slab.receiveShadow = true;
    this.views.forEach((v) => v.bld.children.forEach((m) => (m.castShadow = true)));
    this.arcs = buildArcs(this.views.map((v) => v.pos), FLOWS);
    this.scene.add(this.arcs.group);

    this.ui = new OneUI(this.views);
    this.bindUI();
    this.viewer = new ResumeViewer();

    // 就绪态：纸板与城市直接是终态（球里装着的正是这张图），不重演地图页的开场
    this.arcIn.value = 1;
    this.map.group.scale.y = 1;
    this.map.edgesMat.opacity = 0.36;
    this.views.forEach((v) => { v.bld.scale.y = 1; v.ptsMat.uniforms.uIntro.value = 1; });
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.resize(false);
    this.orbit.goal = this.ballView();
    this.orbit.cur = { ...this.orbit.goal };
    this.ready.value = true;

    // 测试钩子：?resume=<城市> 直落该城的简历弹层（截图/验收用），&rsample=<0|1> 选第几份样本
    const wantResume = new URLSearchParams(location.search).get('resume');
    if (wantResume && RESUMES[wantResume]) {
      const idx = this.views.findIndex((v) => v.data.name === wantResume);
      const rIdx = Number(new URLSearchParams(location.search).get('rsample') ?? 0);
      if (idx >= 0) setTimeout(() => { this.focus(idx); setTimeout(() => this.viewer.open(wantResume, RESUMES[wantResume], rIdx), 900); }, 300);
    }
  }

  /** 预热：编译着色器、按盒子的尺寸把球面用的离屏纹理建好——展开途中不卡在第一次用到的时刻 */
  async warmup(rect: Rect, canDraw: () => boolean): Promise<void> {
    // 即使已跳到品牌墙或打开表单，也先算好以后需要的尺寸。reserve 不分配纹理。
    this.restRect = rect;
    this.globe.reserve(rect);
    if (!canDraw()) return;
    // 编译期间其它章节还在共用渲染器，不能跨 await 持有球面的裁剪区域。
    this.camera.aspect = rect.width / rect.height;
    this.camera.updateProjectionMatrix();
    this.orbit.apply(this.camera);
    try { await this.renderer.compileAsync(this.scene, this.camera); } catch { /* 不支持并行编译的老浏览器：首次渲染时再编 */ }
    await breathe(); // RT 分配（几十 MB）与离屏首渲染（含阴影一遍）在 prepare 里，是一块几十毫秒的同步活——与编译之间也喘口气
    if (!canDraw()) return;
    const auto = this.renderer.autoClear;
    try {
      this.globe.prepare(this.scene, this.camera, rect, () => {});
    } finally {
      this.renderer.setRenderTarget(null);
      this.renderer.autoClear = auto;
      this.applyViewport(null);
    }
  }

  // ---------- 交互 ----------
  private bindUI() {
    const ui = this.ui!;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const mouse = { x: -1, y: -1, dirty: false };
    const hitMeshes = this.views.map((v) => v.hit);

    // 画布始终是整屏缓冲，拾取直接按窗口坐标换算（只在地图铺满时拾取）
    this.pick = (cx, cy) => {
      ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const found = ray.intersectObjects(hitMeshes, false);
      return found.length ? this.views.findIndex((v) => v.hit === found[0].object) : -1;
    };

    this.canvas.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') return; mouse.x = e.clientX; mouse.y = e.clientY; mouse.dirty = true; });
    // 轻点钉在 pointerup 时已打开简历。阻止随后的合成 click 落到刚出现的遮罩上。
    this.canvas.addEventListener('touchend', (e) => {
      if (this.resumeOpen && e.cancelable) e.preventDefault();
    }, { passive: false });
    this.orbit.onInteract = () => { gsap.killTweensOf(this.orbit.goal); };
    this.orbit.onDrag = (d) => {
      this.canvas.classList.toggle('dragging', d);
      ui.setDragging(d);
      if (!d) mouse.dirty = true; // 松手后立刻重算一次悬停
    };
    // 钉的命中按屏幕坐标现算：onTap 与悬停共用。不能靠 hoverPin 缓存——按下到松手之间
    // 帧循环见 isDragging 会把它清掉，靠缓存会「点了没反应」
    const pickPin = (cx: number, cy: number): number => {
      if (this.focusIdx < 0) return -1;
      const p = this.pins.get(this.focusIdx);
      if (!p) return -1;
      ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(p.sprites, false);
      return hits.length ? (hits[0].object as THREE.Sprite).userData.pin as number : -1;
    };
    this.orbit.onTap = (x, y, touch) => {
      // 简历钉只在聚焦城市里可点：点中钉 → 打开样本预览，不再走城市的拾取
      const pin = pickPin(x, y);
      if (pin >= 0) {
        const v = this.views[this.focusIdx];
        const rs = RESUMES[v.data.name];
        if (rs) { this.viewer.open(v.data.name, rs, pin); return; }
      }
      if (touch || matchMedia('(pointer: coarse)').matches) {
        const label = ui.touchLabel(x, y);
        if (label >= 0) { this.focus(label); return; }
      }
      let i = this.pick(x, y);
      if (touch && i < 0 && this.focusIdx < 0) {
        // 细小楼群附近的触点归最近的城市，空白处仍留给地图。
        const point = new THREE.Vector3();
        let best = 22;
        this.views.forEach((v, index) => {
          point.copy(v.pos).project(this.camera);
          if (Math.abs(point.z) > 1) return;
          const d = Math.hypot((point.x + 1) * innerWidth / 2 - x, (1 - point.y) * innerHeight / 2 - y);
          if (d < best) { best = d; i = index; }
        });
      }
      if (i >= 0) this.focus(i);
      else if (this.focusIdx >= 0 || ui.panelOpen) this.unfocus();
    };
    ui.onPickCity = (i) => this.focus(i);
    ui.onHoverCity = (i) => { this.hoverLabel = i; };

    document.getElementById('panelClose')!.addEventListener('click', () => this.unfocus());
    this.panelResume.addEventListener('click', () => {
      const city = this.views[this.focusIdx]?.data.name;
      if (city && RESUMES[city]?.length) this.viewer.open(city, RESUMES[city], 0);
    });
    // 回故事走滚轮、键盘与左上角品牌（外层绑）；点空白处 / Esc 退出聚焦（unfocus）。
    // 预览弹层开着时 Esc 只关弹层；留资卡开着（可从城市面板的钩子翻出）时 Esc 只关卡，不把聚焦一起退掉
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.viewer.isOpen) this.viewer.close();
      else if (document.getElementById('partner')?.classList.contains('on')) return;
      else if (this.focusIdx >= 0) this.unfocus();
    });

    this.hoverTick = () => {
      if (this.orbit.isDragging) { this.hoverCanvas = -1; this.hoverLabel = -1; this.hoverPin = -1; return; }
      if (!mouse.dirty) return;
      mouse.dirty = false;
      this.hoverCanvas = this.pick(mouse.x, mouse.y);
      // 聚焦中的城市里，钉优先于城市本身：悬停钉给手型光标
      this.hoverPin = pickPin(mouse.x, mouse.y);
      this.canvas.classList.toggle('hover', this.hoverCanvas >= 0 || this.hoverPin >= 0);
    };
  }

  /** 离开地图回故事（铺满状态下往上滚）：聚焦着某座城就先退回全景、留在地图；否则交给外层往回滚 */
  leave(): boolean {
    gsap.killTweensOf(this.orbit.goal);
    this.viewer?.close();
    if (this.focusIdx >= 0) { this.unfocus(); return false; }
    this.hoverCanvas = this.hoverLabel = -1;
    this.canvas.classList.remove('hover', 'dragging');
    return true;
  }

  /** 样本弹层开着吗（滚动弹层闸用；boot 之前 viewer 还没建，按没开算） */
  get resumeOpen(): boolean {
    return !!this.viewer?.isOpen;
  }

  /** 地图不再铺满（展开段往回走）：收起面板、停掉在途的取景补间——展开段自己接管相机 */
  resetView(): void {
    gsap.killTweensOf(this.orbit.goal);
    this.focusIdx = -1;
    this.panelShift = this.viewShift = 0;
    this.camera.clearViewOffset();
    this.ui?.closePanel();
    this.viewer?.close();
    this.hoverCanvas = this.hoverLabel = -1;
    this.canvas.classList.remove('hover', 'dragging');
  }

  /** 球里的取景 → 全景取景的补间（展开段每帧调用；k 0..1）。zoom：球里取景的推近倍率（<1 = 相机更近，
   *  球里的中国大陆跟着膨胀——俯冲冲段用它演「由远及近」；穿段从压近的取景一路补间回全景，zoom 冻在冲段终值） */
  poseBetween(k: number, zoom = 1): void {
    const from = this.ballView();
    if (zoom !== 1) from.radius *= zoom;
    Object.assign(this.orbit.goal, lerpGoal(from, this.overview(innerWidth / innerHeight), k));
  }

  /** 铺满后相机交给用户：目标取景落在全景上。从展开段滚过来时已经在附近；直接钉在终态（?at=map）时也从全景开始 */
  snapOverview(): void {
    if (!this.ready.value) return; // 地图还没建好：建好后由外层再调一次
    gsap.killTweensOf(this.orbit.goal);
    Object.assign(this.orbit.goal, this.overview());
  }

  // 统一的相机移动：先清掉在途补间（含时间线里尚未开始的分段），避免两段动画抢同一组 goal
  private moveGoal(vars: object, duration: number, ease = 'power3.inOut') {
    gsap.killTweensOf(this.orbit.goal);
    gsap.to(this.orbit.goal, { ...vars, duration, ease });
  }

  focus(i: number) {
    this.focusIdx = i;
    const v = this.views[i];
    this.panelResume.hidden = !RESUMES[v.data.name]?.length;
    this.ui!.openPanel(v.data);
    this.measurePanel();
    // 俯冲进城市：目标点先跟上、半径随后压低、视角压平并顺势转一点——三条曲线错峰叠加，
    // 街区沿路由相机距离驱动生长，所以整个过程里是同一批物体在连续变化，没有切换
    const mobile = this.narrow();
    // 无论从哪个角度飞进来，最终都落在略偏东南的固定视角上，不会越转越远
    const theta = THREE.MathUtils.lerp(THREE.MathUtils.clamp(this.orbit.goal.theta, -0.6, 0.6), 0.2, 0.7);
    gsap.killTweensOf(this.orbit.goal);
    const tl = gsap.timeline();
    if (mobile) tl.timeScale(1.6);
    // 窄屏抬高压平视角，让街区从抽屉上方露出来
    tl.to(this.orbit.goal, { tx: v.pos.x + (mobile ? 0 : 1.6), tz: v.pos.z, ty: mobile ? 1.2 : 3.6, duration: 1.7, ease: 'power3.inOut' }, 0);
    tl.to(this.orbit.goal, { radius: this.focusRadius(), duration: 2.1, ease: 'power2.inOut' }, 0.15);
    tl.to(this.orbit.goal, { phi: mobile ? 0.84 : 1.02, duration: 1.8, ease: 'power2.inOut' }, 0.3);
    tl.to(this.orbit.goal, { theta: theta + 0.3, duration: 2.2, ease: 'power2.inOut' }, 0);
  }

  private unfocus(animate = true) {
    this.focusIdx = -1;
    this.panelShift = 0;
    this.ui?.closePanel();
    if (!animate) { gsap.killTweensOf(this.orbit.goal); Object.assign(this.orbit.goal, this.overview()); return; }
    this.moveGoal(this.overview(), 1.4);
  }

  /** 竖向抽屉上方留给城市。offsetTop 不受抽屉滑入动画影响，包含实际安全区和短面板的差异。 */
  private measurePanel() {
    this.panelShift = 0;
    if (this.focusIdx < 0 || !this.drawer.matches) return;
    const top = document.getElementById('top')!.offsetHeight;
    const bottom = document.getElementById('panel')!.offsetTop;
    // 默认俯角下，样本钉约在画幅高度的 40% 处。平移投影保留原有景深及拾取坐标。
    this.panelShift = Math.max(0, innerHeight * 0.4 - (top + bottom) / 2);
  }

  /** 画布的视口：有盒子就只画盒子那一块（相机画幅也按盒子算），没有就整屏 */
  private applyViewport(r: Rect | null): void {
    const rd = this.renderer;
    if (r) {
      const y = innerHeight - r.top - r.height; // WebGL 视口的 y 轴向上
      rd.setViewport(r.left, y, r.width, r.height);
      rd.setScissor(r.left, y, r.width, r.height);
      rd.setScissorTest(true);
      this.camera.aspect = r.width / r.height;
    } else {
      rd.setViewport(0, 0, innerWidth, innerHeight);
      rd.setScissorTest(false);
      this.camera.aspect = innerWidth / innerHeight;
    }
    this.camera.updateProjectionMatrix();
  }

  /** 窗口尺寸变了：缩放上限与全景取景按新画幅重算（铺满且没在交互时才重新取景） */
  resize(live: boolean): void {
    const aspect = innerWidth / innerHeight;
    this.measurePanel();
    this.views.forEach((v) => (v.ptsMat.uniforms.uPR.value = this.renderer.getPixelRatio()));
    this.orbit.limits.radius[1] = Math.max(175, this.fitRadiusFor(aspect) * 1.65);
    this.globe.reset(); // 球面用的离屏纹理跟着缓冲尺寸走
    if (this.restRect) this.globe.reserve(this.restRect); // 预热过的按新的缓冲尺寸重新分到最大
    if (this.ready.value && live && this.focusIdx < 0 && !this.orbit.isDragging && !gsap.isTweening(this.orbit.goal)) {
      Object.assign(this.orbit.goal, this.overview());
    }
  }

  /**
   * 把地图画进画布上的 rect 盒子里。s：球面量；depth：按这个深度参与深度测试并写深度（夹在环的前后排之间），
   * null = 不测深度盖在上面；clear：先清掉整块画布（展开途中底下没有别的画面）；夹在环里时不清，底下是三层页的画
   */
  draw(rect: Rect | null, s: number, depth: number | null, clear: boolean): void {
    this.draws++; // 画过多少次（验收脚本数：旅程段里不该变）
    const rd = this.renderer;
    rd.setRenderTarget(null);
    rd.setViewport(0, 0, innerWidth, innerHeight);
    rd.setScissorTest(false);
    if (clear) rd.clear();
    const auto = rd.autoClear;
    rd.autoClear = false;
    if (rect && s > 0.002 && this.globe.fits(this.globe.deviceRect(rect))) {
      // 走球面：先离屏画进只装得下盒子的纹理，再按正交球面重采样画回同一块
      this.applyViewport(rect);
      this.globe.prepare(this.scene, this.camera, rect, () => this.applyViewport(null));
      this.globe.blit(depth);
    } else {
      // 球面量归零后映射恒等，直接渲染（两种画法一模一样）
      if (rect) this.applyViewport(rect);
      rd.render(this.scene, this.camera);
      this.applyViewport(null);
    }
    rd.autoClear = auto;
  }

  /** 每帧的状态：s 是球面量（球里的光点收小、周边陆地与阴影随之进出）；live 时才做悬停拾取与标签 */
  update(dt: number, time: number, s: number, live: boolean): void {
    if (!this.ready.value) return;
    this.orbit.update(dt);
    this.orbit.apply(this.camera);
    if (live && (this.panelShift || this.viewShift)) {
      this.viewShift += (this.panelShift - this.viewShift) * k(dt, 5);
      if (Math.abs(this.viewShift - this.panelShift) < 0.1) this.viewShift = this.panelShift;
      if (this.viewShift) this.camera.setViewOffset(innerWidth, innerHeight, 0, this.viewShift, innerWidth, innerHeight);
      else this.camera.clearViewOffset();
    }
    if (live) this.hoverTick();
    const views = this.views;
    const map = this.map;
    const camera = this.camera;

    const hoverIdx = this.hoverLabel >= 0 ? this.hoverLabel : this.hoverCanvas;

    // 当前「所在」的城市：聚焦的那座；没聚焦时取离相机最近的一座——滚轮/双指手动缩放也能走进某座城
    const camPos = camera.position;
    let nearest = -1, nd = Infinity;
    for (let i = 0; i < views.length; i++) {
      const d = camPos.distanceTo(views[i].pos);
      if (d < nd) { nd = d; nearest = i; }
    }
    this.activeIdx = this.focusIdx >= 0 ? this.focusIdx : nd < this.focusRadius() * 1.02 + 40 ? nearest : -1;

    if (this.neighbors) { this.neighbors.visible = s > 0.002; NEIGHBOR_MAT.opacity = s; NEIGHBOR_EDGE_MAT.opacity = 0.36 * s; }
    // 球上中国的投影淡一些（底下没有「整张纸」，只有垫着一层的邻国陆地），摊开后回到原来的浓度
    map.shadowMat.opacity = 0.14 * (1 - 0.4 * s);

    const dimCand = this.mode === 'ent' ? 0.05 : 1;
    const dimEnt = this.mode === 'cand' ? 0.05 : 1;
    const anyFocus = this.focusIdx >= 0;
    const activeDetail = this.activeIdx >= 0 ? views[this.activeIdx].detail : 0;
    let maxDetail = 0;
    views.forEach((v, i) => {
      const u = v.ptsMat.uniforms;
      u.uTime.value = time;
      u.uGlobe.value = s; // 球里的光点收小：同一个点在球边被压扁，按原尺寸会糊成一团
      // 深入程度由相机距离决定（长出来快一点、收回去慢一点），聚焦中的城市才长，其它城市让位
      const dist = camPos.distanceTo(v.pos);
      // 镜头推进时提前分帧准备街区，未就绪前保留全景楼群。
      if (i === this.activeIdx && !v.scene3d) v.prepareSceneStep();
      const dTarget = i === this.activeIdx && v.scene3d ? this.diveCurve(dist) : 0;
      v.detail += (dTarget - v.detail) * k(dt, dTarget > v.detail ? 4.5 : 3.2);
      // 简历样本钉：俯冲过半才建、才显（first build 借 scene3d 的地面躲水系），detail 收回时随之沉没
      let pin = this.pins.get(i);
      if (!pin && v.detail > 0.45 && RESUMES[v.data.name]) {
        pin = buildResumePins(RESUMES[v.data.name].map((r) => r.score), v.scene3d);
        v.root.add(pin.group);
        this.pins.set(i, pin);
      }
      if (pin) pin.update(THREE.MathUtils.clamp((v.detail - 0.45) / 0.4, 0, 1), time);
      maxDetail = Math.max(maxDetail, v.detail);

      const isOn = i === hoverIdx || i === this.focusIdx;
      const cleared = this.activeIdx >= 0 && i !== this.activeIdx && activeDetail > 0.3;
      const isOff = anyFocus ? i !== this.focusIdx : hoverIdx >= 0 && i !== hoverIdx;
      v.hover += ((isOn ? 1 : 0) - v.hover) * k(dt, 10);
      v.dim += ((cleared ? 0 : isOff ? 0.3 : 1) - v.dim) * k(dt, 10);
      u.uHover.value = v.hover;
      u.uDim.value = v.dim * dimCand;
      u.uFlow.value = v.detail;
      // 全景里那组象征性的天际线在近景里溶解，市中心交给地标与街区
      const ct = THREE.MathUtils.clamp((v.detail - 0.45) / 0.45, 0, 1);
      const coreA = 1 - ct * ct * (3 - 2 * ct);
      v.bldMat.opacity = v.dim * dimEnt * coreA;
      v.bldEdgeMat.opacity = ENT_PALETTE.edgeOpacity * v.dim * dimEnt * coreA;
      // 透明度为 0 的楼仍会写深度挡住后面的东西，趋零时干脆不画
      v.bld.visible = v.bldMat.opacity > 0.02;
      v.ringMat.opacity = (0.6 + 0.4 * v.hover) * v.dim * dimCand * (1 - 0.85 * v.detail);
      const rs = 1 + 0.22 * v.hover;
      v.ring.scale.set(rs, rs, 1);
      // 深入后核心楼群压矮并向外散开，把市中心让给地标
      v.bld.scale.y += ((1 + 0.14 * v.hover - 0.55 * v.detail) - v.bld.scale.y) * k(dt, 10);
      const spread = 1 + 0.6 * v.detail;
      v.bld.scale.x = spread;
      v.bld.scale.z = spread;

      // 街区场景：地面先浮现，街廓楼群从地面长出来，树木与车流跟上，地标随后升起
      const sc = v.scene3d;
      if (sc) {
        const on = v.detail > 0.004 && v.dim * dimEnt > 0.02;
        sc.ground.mesh.visible = on;
        sc.ground.streams.visible = on;
        sc.ring2.visible = on;
        sc.lm.visible = on;
        sc.ground.mat.opacity = Math.min(1, v.detail * 1.4);
        sc.ground.streamMat.uniforms.uTime.value = time;
        sc.ground.streamMat.uniforms.uOpacity.value = v.detail * v.dim * dimCand;
        sc.ring2.scale.y = Math.max(0.001, v.detail);
        sc.ring2Mat.opacity = Math.min(1, v.detail * 2) * v.dim * dimEnt;
        sc.ring2EdgeMat.opacity = 0.12 * Math.min(1, v.detail * 2) * v.dim * dimEnt;
        sc.trees.visible = on;
        sc.trees.scale.y = Math.max(0.001, v.detail);
        sc.treeMat.opacity = Math.min(1, v.detail * 1.6) * v.dim * dimEnt;
        sc.cars.visible = on && v.detail > 0.25;
        sc.carMat.opacity = THREE.MathUtils.clamp((v.detail - 0.25) * 2, 0, 1) * v.dim * dimEnt;
        if (sc.cars.visible) sc.updateCars(time);
        sc.lm.scale.y = Math.max(0.001, Math.pow(v.detail, 0.7));
        const lo = Math.min(1, v.detail * 2.5) * v.dim * dimEnt;
        sc.lmMats.forEach((m) => (m.opacity = lo));
        sc.lmEdgeMats.forEach((m) => (m.opacity = 0.22 * lo));
      }
    });

    // 日光投影只照顾「所在」的那座城：阴影相机跟着活动城市走，全景时罩住整张地图；影子随深入程度变实
    const sun = this.sun;
    const sv = this.activeIdx >= 0 ? views[this.activeIdx] : null;
    const sr = sv ? sv.R + 8 : 40;
    const sx = sv ? sv.pos.x : map.center.x, sz = sv ? sv.pos.z : map.center.z;
    const shCam = sun.shadow.camera;
    if (shCam.right !== sr) { shCam.left = -sr; shCam.right = sr; shCam.top = sr; shCam.bottom = -sr; shCam.updateProjectionMatrix(); }
    sun.target.position.set(sx, 0, sz);
    sun.position.set(sx + 36, 68, sz + 32);
    sun.shadow.intensity = 0.2 + 0.55 * maxDetail;

    // 人才流动弧线：全景里的语言，深入城市或只看企业时退场；
    // 悬停某座城时，连着它的弧亮起（含 3–4 人的小流），连着别处的弧让位——这样看流向不会乱
    const arcFade = this.arcIn.value * (1 - maxDetail) * (this.mode === 'ent' ? 0.45 : 1);
    this.arcs.group.visible = arcFade > 0.005;
    this.arcs.mats.forEach((m, j) => {
      const [a, b] = this.arcs.ends[j];
      const touch = hoverIdx >= 0 && (hoverIdx === a || hoverIdx === b);
      this.arcs.hi[j] += ((touch ? 1 : 0) - this.arcs.hi[j]) * k(dt, 10);
      this.arcs.other[j] += ((hoverIdx >= 0 && !touch ? 1 : 0) - this.arcs.other[j]) * k(dt, 10);
      m.uniforms.uTime.value = time;
      m.uniforms.uFade.value = arcFade;
      m.uniforms.uHi.value = this.arcs.hi[j];
      m.uniforms.uOther.value = this.arcs.other[j];
    });

    // 纸色雾随深入程度拉近：城市留在清晰里，远处的纸板与别的城市溶进纸里
    this.fog.near = THREE.MathUtils.lerp(600, 28, maxDetail);
    this.fog.far = THREE.MathUtils.lerp(900, 95, maxDetail);
    // 纸板墨线是全景的语言，近景里淡掉（小岛的挤出边缘在近处像针）
    map.edgesMat.opacity = 0.36 * (1 - 0.85 * maxDetail);

    if (live && this.ui) this.ui.updateLabels(camera, views, hoverIdx, this.focusIdx, innerWidth, innerHeight);
  }

  // 调试与测试用
  get focusIndex() { return this.focusIdx; }
  get active() { return this.activeIdx; }
  get china() { return this.map; }
}
