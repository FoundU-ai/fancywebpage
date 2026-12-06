import * as THREE from 'three';
import { gsap } from 'gsap';
import { loadChina, buildChina, MAP_W } from './geo';
import { buildCity, layoutCities, ENT_PALETTE, type CityView } from './cities';
import { CITIES } from './data';
import { Orbit } from './controls';
import { UI } from './ui';
import { buildArcs, FLOWS, type ArcField } from './arcs';
import { Handoff } from './handoff';
import { Globe } from './globe';
import { buildNeighbors, NEIGHBOR_MAT, NEIGHBOR_EDGE_MAT } from './neighbors';

type ViewMode = 'top' | 'persp';
type Mode = 'cand' | 'ent' | 'all';

const VIEW = {
  top: { phi: 0.08, radius: 128, theta: 0 },
  persp: { phi: 0.94, radius: 104, theta: -0.1 },
};

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
// 楼群在纸面上投下柔和的影子：深入城市后才有「实景」的体积感
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
// 纸色雾：默认推到很远等于关闭；深入城市时拉近，让远处的地图溶进纸里
const fog = new THREE.Fog('#faf6ef', 600, 900);
scene.fog = fog;
const FOV = 30;
const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.5, 800);

// 纸雕质感的光：顶部柔和日光、侧面暖沙反光，勾出清晰干净的几何体块
const hemi = new THREE.HemisphereLight('#fffdf8', '#dfd0b4', 1.65);
const sun = new THREE.DirectionalLight('#fff8ec', 1.85);
sun.position.set(36, 68, 32);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 5;
sun.shadow.camera.far = 220;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.04;
const fill = new THREE.DirectionalLight('#ffe4be', 0.65);
fill.position.set(-45, 28, -28);
scene.add(hemi, sun, sun.target, fill);

const orbit = new Orbit(canvas);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

let curView: ViewMode = 'persp';
let mode: Mode = 'all';
let hoverCanvas = -1;
let hoverLabel = -1;
let focusIdx = -1;
let introDone = false;
let activeIdx = -1; // 当前「所在」的城市：聚焦的那座，或手动缩放时离相机最近的一座
let arcs: ArcField;
const arcIn = { value: reduced ? 1 : 0 }; // 人才流动弧线的入场进度

let views: CityView[];
let ui: UI;
let map: Awaited<ReturnType<typeof buildChina>>;
let pick: (cx: number, cy: number) => number = () => -1;
let hoverTick = () => {};

// 视野宽度 = 2·d·tan(fov/2)·aspect：算出让整幅中国地图（含南海诸岛）完整入镜的最小距离，
// 竖屏时相机自动拉远，桌面端仍用 VIEW 里调好的更近的取景
const fitRadiusFor = (aspect: number) => (MAP_W * 1.12) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) * aspect);
const fitRadius = () => fitRadiusFor(camera.aspect);
const narrow = () => camera.aspect < 0.8;
// 宽度是否是取景的瓶颈（竖屏时是）：此时以包围盒中心居中，而不是偏东的 map.center
const widthBound = (aspect: number) => fitRadiusFor(aspect) > VIEW[curView].radius;
// 全景取景；aspect 可显式传入——小纸球收起 / 展开的过程中画幅还在变，要按最终的画幅算
const overview = (aspect: number = camera.aspect) => ({
  phi: aspect < 0.8 && curView === 'persp' ? 0.78 : VIEW[curView].phi,
  radius: Math.max(VIEW[curView].radius, fitRadiusFor(aspect)), theta: VIEW[curView].theta,
  tx: widthBound(aspect) ? 0 : map.center.x, ty: 0, tz: map.center.z,
});

// ---------- 两个界面的交棒：地图 ↔ 故事 ----------
// 「故事」是另一个页面（/journey/，品牌理念与故事线在那里长），装在画幅下面的 iframe 里，两页之间不跳页：
// 地图收拢成右下角一颗「小纸球」就停在故事页上，把纸球拖向屏幕中央（或点一下）它又长大铺满成地图。
// 节奏与几何都在 src/handoff.ts；这里只提供两种取景，并按画幅盒子裁剪渲染视口
const stage = document.getElementById('stage')!;
const ball = document.createElement('button');
ball.id = 'ball'; ball.type = 'button'; ball.setAttribute('aria-label', '展开地图'); ball.tabIndex = -1;
document.body.append(ball);
const storyBtn = document.querySelector<HTMLElement>('#pagePill button[data-page="story"]')!;
const mapBtn = document.querySelector<HTMLElement>('#pagePill button[data-page="map"]')!;
// 小纸球里的取景：从正上方俯视整幅地图、北朝上，装进圆里——圆形裁切会吃掉四角，所以留足边，连南海诸岛也在圆内。
// 它是个「球」不是一张圆片：立体感不靠相机斜着看，而是下面把这幅俯视图裹到球面上重新采样（见 globe.ts 与主循环）
const ballView = () => ({ ...overview(1), phi: 0.1, theta: 0, radius: fitRadiusFor(1) * 1.22 });
const globe = new Globe(renderer);
let neighbors: THREE.Group | null = null; // 周边的陆地：只在小纸球里出现

const handoff = new Handoff(stage, ball, {
  orbit, reduced, ballView,
  overview: () => overview(innerWidth / innerHeight),
  onRect: () => applyViewport(),
  onLeaveMap: () => {
    gsap.killTweensOf(orbit.goal);
    focusIdx = -1;
    ui.closePanel();
    hoverCanvas = hoverLabel = -1;
    canvas.classList.remove('hover', 'dragging');
  },
  onPage: (page) => ui.setPill('pagePill', page === 'story' ? storyBtn : mapBtn),
});

// 聚焦一座城时相机最终停下的距离：桌面端贴近天际线，窄屏拉远一截把街区收进 header 与抽屉之间
const focusRadius = () => (narrow() ? 54 : 34);
// 街区生长曲线：相机到城市的距离从 farD 收到 nearD 的过程里 0→1
const diveCurve = (dist: number) => {
  const nearD = focusRadius() * 1.02, farD = nearD + 40;
  const t = THREE.MathUtils.clamp((farD - dist) / (farD - nearD), 0, 1);
  return t * t * (3 - 2 * t);
};

// ---------- 启动 ----------
async function boot() {
  const fc = await loadChina('/data/china.json');
  map = buildChina(fc);
  scene.add(map.group);
  // 周边的陆地不挡启动：到了再淡进小纸球
  void buildNeighbors('/data/neighbors.json', map).then((m) => { if (m) { neighbors = m; scene.add(m); } });

  const spots = layoutCities(CITIES, map.project);
  views = CITIES.map((c, i) => buildCity(c, i, spots[i]));
  views.forEach((v) => scene.add(v.root));
  views.forEach((v) => (v.ptsMat.uniforms.uPR.value = renderer.getPixelRatio()));
  map.slab.receiveShadow = true;
  views.forEach((v) => v.bld.children.forEach((m) => (m.castShadow = true)));
  arcs = buildArcs(views.map((v) => v.pos), FLOWS);
  scene.add(arcs.group);

  ui = new UI(views);
  bindUI();

  const q = new URLSearchParams(location.search);
  // 从独立打开的故事页回来（点了「进入地图」或拖着纸球过来）：首屏的静态纸球已由内联脚本摆好；
  // 纸板与城市直接是终态（纸球里装着的正是这张图），不再重演开场，展开交给 handoff
  if (q.get('from') === 'story' || /\/journey/.test(document.referrer)) {
    document.getElementById('intro')?.remove();
    introDone = true;
    arrivalPending = true;
    arcIn.value = 1;
    map.group.scale.y = 1;
    map.edgesMat.opacity = 0.36;
    views.forEach((v) => { v.bld.scale.y = 1; v.ptsMat.uniforms.uIntro.value = 1; });
    handoff.arrive(q);
    ['from', 'p', 'x', 'y', 'w', 'h', 't0'].forEach((k) => q.delete(k));
    history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : ''));
    gsap.delayedCall(2, () => handoff.preload());
  } else {
    orbit.goal = { ...overview() };
    orbit.cur = { ...orbit.goal };
    intro();
  }
  resize();

  // 调试钩子：开发模式或带 ?debug 时暴露，供自动化截图/排查
  if (import.meta.env.DEV || q.has('debug')) {
    (globalThis as unknown as { __dbg: unknown }).__dbg = { THREE, gsap, scene, camera, renderer, orbit, views, map, ui, focus, unfocus, handoff, ballView, globe, get activeIdx() { return activeIdx; } };
  }
  tick();
}

// ---------- 开场 ----------
function intro() {
  const introEl = document.getElementById('intro')!;
  if (reduced) {
    introDone = true;
    introEl.remove();
    views.forEach((v) => { v.bld.scale.y = 1; v.ptsMat.uniforms.uIntro.value = 1; });
    handoff.preload();
    return;
  }
  map.group.scale.y = 0.001;
  map.edgesMat.opacity = 0;
  // 开场结束后闲一会儿，再把故事页在看不见的地方跑起来——第一次去故事页就不用等它加载
  const tl = gsap.timeline({ onComplete: () => { introDone = true; gsap.delayedCall(1.2, () => handoff.preload()); } });
  // 纸板立起、墨线浮现、剪影自北向南依次长出、人群落下；城市都长出来之后，人才流动的弧线才浮现
  const grow = (t0: number) => {
    tl.to(map.group.scale, { y: 1, duration: 1.15, ease: 'power3.out' }, t0);
    tl.to(map.edgesMat, { opacity: 0.36, duration: 1.1, ease: 'power1.inOut' }, t0 + 0.45);
    const byLat = views.map((_, i) => i).sort((a, b) => views[b].data.lat - views[a].data.lat);
    byLat.forEach((i, k) => {
      tl.to(views[i].bld.scale, { y: 1, duration: 0.85, ease: 'back.out(1.4)' }, t0 + 0.65 + k * 0.045);
      tl.to(views[i].ptsMat.uniforms.uIntro, { value: 1, duration: 1.4, ease: 'power2.out' }, t0 + 0.9 + k * 0.045);
    });
    tl.to(arcIn, { value: 1, duration: 1.6, ease: 'power1.inOut' }, t0 + 1.9);
  };
  // 相机从高空俯冲到纵深视角（驱动 goal，用户随时拖拽可直接接管）
  orbit.goal.phi = 0.1;
  orbit.goal.radius = overview().radius * 1.55;
  orbit.goal.theta = 0;
  orbit.cur = { ...orbit.goal };
  tl.to(orbit.goal, { ...overview(), duration: 2.5, ease: 'power2.inOut' }, 0.35);
  tl.to(introEl, { opacity: 0, duration: 0.7, ease: 'power1.out', onComplete: () => introEl.remove() }, 0.4);
  grow(0.5);
}

// ---------- 交互 ----------
function bindUI() {
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const mouse = { x: -1, y: -1, dirty: false };
  const hitMeshes = views.map((v) => v.hit);

  // 画布始终是整屏缓冲（小纸球 / 纸片只是裁出来的视口），拾取直接按窗口坐标换算
  pick = (cx, cy) => {
    ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const found = ray.intersectObjects(hitMeshes, false);
    return found.length ? views.findIndex((v) => v.hit === found[0].object) : -1;
  };

  canvas.addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.dirty = true; });
  orbit.onInteract = () => { gsap.killTweensOf(orbit.goal); };
  orbit.onDrag = (d) => {
    canvas.classList.toggle('dragging', d);
    ui.setDragging(d);
    if (!d) mouse.dirty = true; // 松手后立刻重算一次悬停
  };
  orbit.onTap = (x, y) => {
    const i = pick(x, y);
    if (i >= 0) focus(i);
    else if (focusIdx >= 0 || ui.panelOpen) unfocus();
  };
  ui.onPickCity = (i) => focus(i);
  ui.onHoverCity = (i) => { hoverLabel = i; };

  document.getElementById('panelClose')!.addEventListener('click', () => unfocus());
  document.getElementById('resetBtn')!.addEventListener('click', () => unfocus());
  // 两页之间的入口：顶部「故事 | 地图」——点「故事」、或把它往屏幕中央拖，地图收成纸球；「地图」把纸球展开。
  // 点品牌 logo 也回故事页
  storyBtn.addEventListener('click', () => handoff.toStory());
  storyBtn.addEventListener('pointerenter', () => handoff.preload());
  handoff.attachFoldHandle(storyBtn);
  mapBtn.addEventListener('click', () => handoff.toMap());
  document.getElementById('brand')!.addEventListener('click', (e) => { e.preventDefault(); handoff.toStory(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && focusIdx >= 0) unfocus(); });

  document.querySelectorAll<HTMLButtonElement>('#viewPill button').forEach((b) => {
    b.addEventListener('click', () => { setView(b.dataset.view as ViewMode); ui.setPill('viewPill', b); });
  });
  document.querySelectorAll<HTMLButtonElement>('#modePill button').forEach((b) => {
    b.addEventListener('click', () => { mode = b.dataset.mode as Mode; ui.setPill('modePill', b); });
  });

  hoverTick = () => {
    if (orbit.isDragging) { hoverCanvas = -1; hoverLabel = -1; return; }
    if (!mouse.dirty) return;
    mouse.dirty = false;
    hoverCanvas = pick(mouse.x, mouse.y);
    canvas.classList.toggle('hover', hoverCanvas >= 0);
  };
}

// 统一的相机移动：先清掉在途补间（含时间线里尚未开始的分段），避免两段动画抢同一组 goal
function moveGoal(vars: object, duration: number, ease = 'power3.inOut') {
  gsap.killTweensOf(orbit.goal);
  gsap.to(orbit.goal, { ...vars, duration, ease });
}

function focus(i: number) {
  focusIdx = i;
  const v = views[i];
  ui.openPanel(v.data);
  // 俯冲进城市：目标点先跟上、半径随后压低、视角压平并顺势转一点——三条曲线错峰叠加，
  // 街区沿路由相机距离驱动生长，所以整个过程里是同一批物体在连续变化，没有切换
  const mobile = narrow();
  // 无论从哪个角度飞进来，最终都落在略偏东南的固定视角上，不会越转越远
  const theta = THREE.MathUtils.lerp(THREE.MathUtils.clamp(orbit.goal.theta, -0.6, 0.6), 0.2, 0.7);
  gsap.killTweensOf(orbit.goal);
  const tl = gsap.timeline();
  // 窄屏抬高压平视角，让街区从抽屉上方露出来
  tl.to(orbit.goal, { tx: v.pos.x + (mobile ? 0 : 1.6), tz: v.pos.z, ty: mobile ? 1.2 : 3.6, duration: 1.7, ease: 'power3.inOut' }, 0);
  tl.to(orbit.goal, { radius: focusRadius(), duration: 2.1, ease: 'power2.inOut' }, 0.15);
  tl.to(orbit.goal, { phi: mobile ? 0.84 : 1.02, duration: 1.8, ease: 'power2.inOut' }, 0.3);
  tl.to(orbit.goal, { theta: theta + 0.3, duration: 2.2, ease: 'power2.inOut' }, 0);
}

function unfocus(animate = true) {
  focusIdx = -1;
  ui.closePanel();
  if (!animate) { gsap.killTweensOf(orbit.goal); Object.assign(orbit.goal, overview()); return; }
  moveGoal(overview(), 1.4);
}

function setView(v: ViewMode) {
  curView = v;
  focusIdx = -1;
  ui.closePanel();
  moveGoal(overview(), 1.4);
}

// ---------- 尺寸 ----------
let bufW = 0, bufH = 0;
// 画布尺寸只在真的变了时才改：重设 canvas.width 会重建绘图缓冲，窗口拖动途中每帧都做会卡
const setBuffer = (w: number, h: number) => { if (w !== bufW || h !== bufH) { bufW = w; bufH = h; renderer.setSize(w, h, false); } };

// 渲染视口跟着画幅盒子走：缓冲始终是整屏（收展途中零重分配），小纸球 / 纸片只在盒子里渲染，
// 其余部分由 #stage 的 clip-path 裁掉；整张纸时恢复全视口
function applyViewport() {
  const r = handoff.rect;
  if (r) {
    const y = innerHeight - r.top - r.height; // WebGL 视口的 y 轴向上
    renderer.setViewport(r.left, y, r.width, r.height);
    renderer.setScissor(r.left, y, r.width, r.height);
    renderer.setScissorTest(true);
    camera.aspect = r.width / r.height;
  } else {
    renderer.setViewport(0, 0, innerWidth, innerHeight);
    renderer.setScissorTest(false);
    camera.aspect = innerWidth / innerHeight;
  }
  camera.updateProjectionMatrix();
}

function resize() {
  setBuffer(innerWidth, innerHeight);
  globe.reset(); // 球面用的离屏纹理跟着缓冲尺寸走
  handoff.reflow(); // 停在故事页 / 收展途中：画幅按新尺寸重摆
  applyViewport();
  orbit.limits.radius[1] = Math.max(175, fitRadius() * 1.65);
  // 窗口大小/屏幕方向变化后，若正在全景则重新取景，保证整幅地图完整可见
  // （停在故事页或收展途中，取景由 handoff 负责，这里不插手）
  if (introDone && focusIdx < 0 && !orbit.isDragging && handoff.isMap && !gsap.isTweening(orbit.goal)) Object.assign(orbit.goal, overview());
}
addEventListener('resize', resize);

// ---------- 主循环 ----------
const clock = new THREE.Clock();
const k = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);
// 从故事页回来：第一帧画出来之后才换掉首屏的静态纸球
let arrivalPending = false;

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, clock.getDelta());
  const t = clock.elapsedTime;

  hoverTick();
  handoff.tick(dt);
  orbit.update(dt);
  orbit.apply(camera);

  const hoverIdx = hoverLabel >= 0 ? hoverLabel : hoverCanvas;

  // 当前「所在」的城市：聚焦的那座；没聚焦时取离相机最近的一座——滚轮/双指手动缩放也能走进某座城
  const camPos = camera.position;
  let nearest = -1, nd = Infinity;
  for (let i = 0; i < views.length; i++) {
    const d = camPos.distanceTo(views[i].pos);
    if (d < nd) { nd = d; nearest = i; }
  }
  activeIdx = focusIdx >= 0 ? focusIdx : nd < focusRadius() * 1.02 + 40 ? nearest : -1;

  // 小纸球是一颗「球」：收展的前半程把俯视图裹到球面上（球面量 s），拖开时球摊平成地图；
  // s 归零后映射恒等，回到直接渲染。朝向跟着 handoff 的慢摆走，弹回等情况下朝向会跳，这里做阻尼
  const rect = handoff.rect;
  const s = rect ? 1 - THREE.MathUtils.smoothstep(handoff.t, 0.1, 0.5) : 0;
  const sw = handoff.sway;
  globe.yaw += (sw.yaw * s - globe.yaw) * k(dt, 7);
  globe.tilt += (sw.tilt * s - globe.tilt) * k(dt, 7);
  globe.sphere = s;
  if (neighbors) { neighbors.visible = s > 0.002; NEIGHBOR_MAT.opacity = s; NEIGHBOR_EDGE_MAT.opacity = 0.36 * s; }
  // 纸球上中国的投影淡一些（底下没有「整张纸」，只有垫着一层的邻国陆地），摊开后回到原来的浓度
  map.shadowMat.opacity = 0.14 * (1 - 0.4 * s);

  const dimCand = mode === 'ent' ? 0.05 : 1;
  const dimEnt = mode === 'cand' ? 0.05 : 1;
  const anyFocus = focusIdx >= 0;
  const activeDetail = activeIdx >= 0 ? views[activeIdx].detail : 0;
  let maxDetail = 0;
  views.forEach((v, i) => {
    const u = v.ptsMat.uniforms;
    u.uTime.value = t;
    u.uGlobe.value = s; // 球里的光点收小：同一个点在球边被压扁，按原尺寸会糊成一团
    // 深入程度由相机距离决定（长出来快一点、收回去慢一点），聚焦中的城市才长，其它城市让位
    const dist = camPos.distanceTo(v.pos);
    const dTarget = i === activeIdx ? diveCurve(dist) : 0;
    v.detail += (dTarget - v.detail) * k(dt, dTarget > v.detail ? 4.5 : 3.2);
    if (v.detail > 0.004 && !v.scene3d) v.buildScene();
    maxDetail = Math.max(maxDetail, v.detail);

    const isOn = i === hoverIdx || i === focusIdx;
    const cleared = activeIdx >= 0 && i !== activeIdx && activeDetail > 0.3;
    const isOff = anyFocus ? i !== focusIdx : hoverIdx >= 0 && i !== hoverIdx;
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
    v.bld.visible = !introDone || v.bldMat.opacity > 0.02;
    v.ringMat.opacity = (0.6 + 0.4 * v.hover) * v.dim * dimCand * (1 - 0.85 * v.detail);
    const rs = 1 + 0.22 * v.hover;
    v.ring.scale.set(rs, rs, 1);
    // 深入后核心楼群压矮并向外散开，把市中心让给地标
    if (introDone) v.bld.scale.y += ((1 + 0.14 * v.hover - 0.55 * v.detail) - v.bld.scale.y) * k(dt, 10);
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
      sc.ground.streamMat.uniforms.uTime.value = t;
      sc.ground.streamMat.uniforms.uOpacity.value = v.detail * v.dim * dimCand;
      sc.ring2.scale.y = Math.max(0.001, v.detail);
      sc.ring2Mat.opacity = Math.min(1, v.detail * 2) * v.dim * dimEnt;
      sc.ring2EdgeMat.opacity = 0.12 * Math.min(1, v.detail * 2) * v.dim * dimEnt;
      sc.trees.visible = on;
      sc.trees.scale.y = Math.max(0.001, v.detail);
      sc.treeMat.opacity = Math.min(1, v.detail * 1.6) * v.dim * dimEnt;
      sc.cars.visible = on && v.detail > 0.25;
      sc.carMat.opacity = THREE.MathUtils.clamp((v.detail - 0.25) * 2, 0, 1) * v.dim * dimEnt;
      if (sc.cars.visible) sc.updateCars(t);
      sc.lm.scale.y = Math.max(0.001, Math.pow(v.detail, 0.7));
      const lo = Math.min(1, v.detail * 2.5) * v.dim * dimEnt;
      sc.lmMats.forEach((m) => (m.opacity = lo));
      sc.lmEdgeMats.forEach((m) => (m.opacity = 0.22 * lo));
    }
  });

  // 日光投影只照顾「所在」的那座城：阴影相机跟着活动城市走，全景时罩住整张地图；影子随深入程度变实
  const sv = activeIdx >= 0 ? views[activeIdx] : null;
  const sr = sv ? sv.R + 8 : 40;
  const sx = sv ? sv.pos.x : map.center.x, sz = sv ? sv.pos.z : map.center.z;
  const shCam = sun.shadow.camera;
  if (shCam.right !== sr) { shCam.left = -sr; shCam.right = sr; shCam.top = sr; shCam.bottom = -sr; shCam.updateProjectionMatrix(); }
  sun.target.position.set(sx, 0, sz);
  sun.position.set(sx + 36, 68, sz + 32);
  sun.shadow.intensity = 0.2 + 0.55 * maxDetail;

  // 人才流动弧线：全景里的语言，深入城市或只看企业时退场；
  // 悬停某座城时，连着它的弧亮起（含 3–4 人的小流），连着别处的弧让位——这样看流向不会乱
  const arcFade = arcIn.value * (1 - maxDetail) * (mode === 'ent' ? 0.45 : 1);
  arcs.mats.forEach((m, j) => {
    const [a, b] = arcs.ends[j];
    const touch = hoverIdx >= 0 && (hoverIdx === a || hoverIdx === b);
    arcs.hi[j] += ((touch ? 1 : 0) - arcs.hi[j]) * k(dt, 10);
    arcs.other[j] += ((hoverIdx >= 0 && !touch ? 1 : 0) - arcs.other[j]) * k(dt, 10);
    m.uniforms.uTime.value = t;
    m.uniforms.uFade.value = arcFade;
    m.uniforms.uHi.value = arcs.hi[j];
    m.uniforms.uOther.value = arcs.other[j];
  });

  // 纸色雾随深入程度拉近：城市留在清晰里，远处的纸板与别的城市溶进纸里
  fog.near = THREE.MathUtils.lerp(600, 28, maxDetail);
  fog.far = THREE.MathUtils.lerp(900, 95, maxDetail);
  // 纸板墨线是全景的语言，近景里淡掉（小岛的挤出边缘在近处像针）
  if (introDone) map.edgesMat.opacity = 0.36 * (1 - 0.85 * maxDetail);

  ui.updateLabels(camera, views, hoverIdx, focusIdx, innerWidth, innerHeight);

  globe.draw(scene, camera, rect, applyViewport);
  if (arrivalPending) { arrivalPending = false; handoff.arrived(); }
}

boot();
