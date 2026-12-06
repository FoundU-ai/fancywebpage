import * as THREE from 'three';
import { Scroll, SEGS, layerPits, posAt, rideWarp, segStart, segmentsAt, stops, totalSpan, trackHeight, type SegName } from './scroll';
import { BACK, DIVE, JourneyAct, PULL } from './journey';
import { MapAct } from './map';
import { Scene as LayersScene } from '../layers/scene';
import { HERO_START_Y, ORBIT_Y, SECTIONS, ballAt, clamp01, copyAt, hintFade, sectionIndex, sectionRest, smoothstep } from '../layers/story';
import { lineAlpha, dragT } from '../journey/story';
import { Overlay } from '../journey/overlay';
import { easeInOut, fullRect, mixRect, radiusOf, type Rect } from '../handoff/geom';

// 一页：光的旅程 → 接力 → 三层故事（环里一颗地球）→ 展开 → 候选人地图。
// 三幕各一个 three.js 场景，共用一块画布、一个渲染循环、一条滚动线；所有状态从滚动位置派生，往回滚也成立。

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const q = new URLSearchParams(location.search);
const debug = import.meta.env.DEV || q.has('debug');

const $ = (id: string) => document.getElementById(id)!;
const stage = $('stage');
const canvas = $('scene') as HTMLCanvasElement;
const card = $('card');
const globeHit = $('globeHit');
const copyEls = [...document.querySelectorAll<HTMLElement>('#copy section')];
const chapterEls = [...document.querySelectorAll<HTMLElement>('#copy .chapter')];
// 打字机：金句/说明逐字跟着右边动效出——章 0 用墙钟（进场淡入完成后起打，停在个人页也打得完），
// 章 1/2 用长镜头的位置轴（tl）：窗口跨过业务的减速坑（坑里字也慢）、章 2 的终点 = 组织停靠点，到站正好打完。
// 字按 span 拆开（折行也安全），每帧只把亮灭数量变了的那几行重写一遍。
// 拆的时候按子节点走（纯文本就地拆、元素递归进去拆）：文案里嵌的 <span class="en it"> 才不会把样式拆丢
const splitChars = (root: Element | null): HTMLSpanElement[] => {
  const spans: HTMLSpanElement[] = [];
  const walk = (el: Element) => {
    [...el.childNodes].forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const frag = document.createDocumentFragment();
        for (const c of n.textContent ?? '') {
          const s = document.createElement('span');
          s.className = 'ch';
          s.textContent = c;
          frag.append(s);
          spans.push(s);
        }
        n.replaceWith(frag);
      } else if (n.nodeType === Node.ELEMENT_NODE) walk(n as Element);
    });
  };
  if (root) walk(root);
  return spans;
};
const typeSpans = chapterEls.map((ch) => {
  const parts = { k: ch.querySelector('.kicker'), b: ch.querySelector('.body') };
  return { k: splitChars(parts.k), b: splitChars(parts.b), acc: 0, started: false, kOn: -1, bOn: -1 };
});
// 品牌段的两行大字：球凝出来、文案块淡入到位后起打（墙钟，1.7s 打完），往回滚再回来不重打（与章 0 一致）
const brandEl = copyEls[1];
const brandCapsEl = brandEl.querySelector<HTMLElement>('.caps')!;
const brandType = { chars: splitChars(brandEl.querySelector('.headline')), acc: 0, started: false, on: -1, capsOn: -1 };
// 自动续播：进到个人页、章 0 打完、顿一下（AUTO_HOLD），自己进长镜头——01→02 也像 02→03 那样自动播；
// 组织页仍停住等手动翻。只对真实访客的第一次正向进场生效：带 ?debug/?at（截图、验收）不自动，
// reduced-motion 不自动，导航点 01 是显式点名、也不自动（见 nav 的 handler）
const TYPE_DUR = 1.5;
const AUTO_HOLD = 0.7;
const AUTO_PLAY = !debug && !q.has('at') && !reduced;
let autoArmed = false;
let autoFired = false;
let autoElapsed = 0;
let autoPrevPos = -1;
const navEls = [...document.querySelectorAll<HTMLElement>('#nav a')];
const hintEl = $('hint');
const hint2El = $('hint2');
const ambientEl = $('ambient');
const trackEl = $('track');
const px = (n: number) => `${Math.round(n * 100) / 100}px`;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const dampTo = (cur: number, goal: number, dt: number, rate: number) => goal - (goal - cur) * Math.exp(-dt * rate);

// ---------- 渲染器：整页只有这一个 ----------
let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch {
  // 没有 WebGL：文案层摊开成静态页（见 style.css 的 body.no-webgl）
  document.body.classList.add('no-webgl');
  throw new Error('WebGL 不可用');
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
// 楼群在纸面上投下柔和的影子：深入城市后才有「实景」的体积感
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.autoClear = false;

// ---------- 三幕 ----------
const journey = new JourneyAct(reduced, q.has('t') || q.has('at'));
const layers = new LayersScene(canvas, { renderer });
layers.setHole(0); // 环中心不留洞：真的地球画在那里，自己会挡住后面的 logo
layers.orbitPull = 0.85; // 竖屏：环绕段再退远一点，前排 logo 不压到底下的提示
const map = new MapAct(renderer, canvas);
map.globe.shade = 0.62; // 环里的球当背景用：哑光明暗收轻——边缘不再压得那么黑，与纸、与环融在一起
const overlay = new Overlay(document.body);

let mapReady = false;
let mapBooted = false;
let live = false;
// 背景银河贴好了没有：跳过接力直接进三层（?at=、导航）时，按旅程终点的镜头补贴一次
let skySet = false;

// ---------- 滚动 ----------
const scroll: Scroll = new Scroll(reduced, {
  atEnd: () => scroll.pos >= totalSpan() - 0.5,
  leaveMap: (dy) => dy < 0 && map.leave(),
  limit: () => (mapReady ? totalSpan() : posAt('hold', 1)),
});
// ?at=journey:0.4 | relay:0.5 | layers:0.5 | hold | morph:0.3 | map：钉在某一段的某个进度
const parseAt = (raw: string | null): number | null => {
  if (!raw) return null;
  const [name, tt] = raw.split(':');
  if (name === 'hold') return posAt('hold', 0);
  if (name === 'map') return totalSpan();
  return name in SEGS ? posAt(name as SegName, Number(tt ?? 0)) : null;
};
const atPos = parseAt(q.get('at'));
if (atPos !== null) scroll.pin(atPos / totalSpan());

// ---------- 地图：故事播到一半时在后台建 ----------
const restRect = (): Rect => {
  const b = ballAt(1, innerWidth, innerHeight);
  return { left: b.x - b.r, top: b.y - b.r, width: 2 * b.r, height: 2 * b.r };
};
function bootMap() {
  if (mapBooted) return;
  mapBooted = true;
  map.boot()
    .then(() => map.warmup(restRect()))
    .then(() => {
      mapReady = true;
      if (live) map.snapOverview(); // 一打开就钉在地图上（?at=map）：建好后直接落在全景
    })
    .catch((err) => console.error('[one] 地图加载失败', err));
}
// 左上角品牌：地图上回环里那颗球（合作品牌那页），故事里回到开头
$('brand').addEventListener('click', (e) => {
  e.preventDefault();
  scroll.goTo(live ? segStart.morph() : 0);
});
if (scroll.pos > posAt('layers', 0.9)) bootMap();
else if (!(debug && q.has('deferMap'))) {
  // 地图在后台建。构建已逐块让出主线程（buildChinaSoftly + breathe），放早点开始：
  // 落在开场第 1 页的淡入里（这时只有开场动画在播，最不容易察觉），用户开始翻页之前基本就建完了。
  // ?debug&deferMap 时不自动建，等 __dbg.bootMap()——验收要先截一张「建好之前」的开场
  //（软渲染下等开场走稳就要四五秒，地图早建好了）
  setTimeout(() => bootMap(), 300);
}

// ---------- 尺寸 ----------
function resize() {
  layers.resize(); // 画布尺寸由它统一设
  const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
  journey.resize(buf.y, innerHeight, innerWidth / innerHeight);
  trackEl.style.height = `${trackHeight()}px`;
  scroll.reflow();
  map.resize(live);
  if (live) map.placePills();
  skySet = false; // 背景银河按屏幕位置贴的：尺寸变了要重贴
}
addEventListener('resize', resize);
resize();

// ---------- 交互 ----------
// 旅程画面上横向拖（鼠标）：拖满一屏走 0.6，跟手；松手吸到最近的一页
let dragFrom: { x: number; t: number } | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || scroll.pos >= segStart.relay()) return;
  dragFrom = { x: e.clientX, t: segmentsAt(scroll.pos).journey };
  canvas.setPointerCapture?.(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!dragFrom) return;
  const tj = dragT(dragFrom.t, e.clientX - dragFrom.x, innerWidth);
  scroll.seek((tj * segStart.relay()) / totalSpan());
});
const endDrag = () => {
  if (!dragFrom) return;
  dragFrom = null;
  const pos = scroll.pos;
  const list = stops();
  const near = list.reduce((a, p) => (Math.abs(p - pos) < Math.abs(a - pos) ? p : a), list[0]);
  scroll.goTo(near);
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// 环里的地球：拖着转，松手有一点惯性（往右拖 = 球往右转；往下拖 = 低头看）
const user = { yaw: 0, tilt: 0, vyaw: 0, vtilt: 0 };
let globeDrag: { x: number; y: number; t: number } | null = null;
globeHit.addEventListener('pointerdown', (e) => {
  globeDrag = { x: e.clientX, y: e.clientY, t: performance.now() };
  user.vyaw = user.vtilt = 0;
  globeHit.setPointerCapture?.(e.pointerId);
  globeHit.classList.add('drag');
});
globeHit.addEventListener('pointermove', (e) => {
  if (!globeDrag) return;
  const dx = e.clientX - globeDrag.x, dy = e.clientY - globeDrag.y;
  const now = performance.now();
  const dt = Math.max(1, now - globeDrag.t) / 1000;
  user.yaw = clamp(user.yaw + dx * 0.0065, -0.9, 0.9);
  user.tilt = clamp(user.tilt - dy * 0.0065, -0.2, 0.75);
  user.vyaw = user.vyaw * 0.5 + ((dx * 0.0065) / dt) * 0.5;
  user.vtilt = user.vtilt * 0.5 + ((-dy * 0.0065) / dt) * 0.5;
  globeDrag.x = e.clientX; globeDrag.y = e.clientY; globeDrag.t = now;
});
const endGlobe = () => { globeDrag = null; globeHit.classList.remove('drag'); };
globeHit.addEventListener('pointerup', endGlobe);
globeHit.addEventListener('pointercancel', endGlobe);

// 导航：01 落到三层那页（章节清单的第一行在的那页）；02 落到长镜头里业务的展示点、03 落到组织那页
// （goTo 可落在任意位置，画面全由滚动位置派生，从那里滚轮照常去往下一个停靠点）；04 合作品牌、05 地图
navEls.forEach((a) => {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    if (a.hasAttribute('data-map')) return scroll.goTo(totalSpan());
    const i = Number(a.dataset.i);
    if (i === 0) { autoFired = true; return scroll.goTo(stops()[4]); } // 显式点名个人页：不自动续播
    if (i === 2) return scroll.goTo(stops()[5]);
    if (i === 3) return scroll.goTo(segStart.morph());
    scroll.goTo(layerPits()[0]);
  });
});

// 键盘：在页与页之间跳（与滚轮同一套停靠点）。补间没走完时再按，目标不变就不打断它
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if ((e.key === ' ' || e.key === 'Enter') && (tag === 'BUTTON' || tag === 'A')) return;
  const next = e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ';
  const prev = e.key === 'ArrowUp' || e.key === 'PageUp';
  if (!next && !prev && e.key !== 'Home' && e.key !== 'End') return;
  e.preventDefault();
  if (e.key === 'Home') return scroll.goTo(0);
  if (e.key === 'End') return scroll.goTo(totalSpan());
  const list = stops();
  const s = next ? list.find((p) => p > scroll.pos + 1) : [...list].reverse().find((p) => p < scroll.pos - 1);
  if (s !== undefined && Math.abs(s - scroll.target) > 1) scroll.goTo(s);
});

// ---------- 画幅与状态类 ----------
function paint(rect: Rect | null, m: number) {
  if (!rect || m <= 0 || m >= 0.98) {
    stage.style.clipPath = 'none';
    card.style.display = 'none';
    return;
  }
  const r = radiusOf(rect, m);
  const ins = [rect.top, innerWidth - rect.left - rect.width, innerHeight - rect.top - rect.height, rect.left]
    .map((n) => px(Math.max(0, n)));
  stage.style.clipPath = `inset(${ins.join(' ')} round ${px(r)})`;
  const s = card.style;
  s.display = 'block';
  s.left = px(rect.left); s.top = px(rect.top); s.width = px(rect.width); s.height = px(rect.height);
  s.borderRadius = px(r);
  // 投影：一离开环就长出来，长到整张纸的投影；铺满时没有
  s.setProperty('--shadow', String(smoothstep(0.02, 0.3, m) * (0.5 + 0.5 * easeInOut(Math.min(1, m * 4)))));
}

function setLive(on: boolean) {
  if (on === live) return;
  live = on;
  document.body.classList.toggle('map-live', on);
  map.orbit.enabled = on;
  if (on) {
    map.snapOverview();
    map.placePills();
  } else {
    map.resetView();
  }
}

// ---------- 主循环 ----------
const clock = new THREE.Clock();
const tmp = new THREE.Vector3();
let layersExtra = 0;
let shownLines = '';
let shownChapter = -2;
let shownNav = -2;
let shownHint = '';
let shownAmb = -1;
let copyHidden = true;
// 接力光点落到三层主角的接力进度：镜头回全景（BACK，0.82–1）还在走，光点先到
const FLY_END = 0.98;
const swayAt = (t: number) => ({ yaw: 0.08 + 0.32 * Math.sin(t * 0.46), tilt: 0.27 + 0.06 * Math.sin(t * 0.29 + 1.3) });

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, clock.getDelta());
  const time = reduced ? 0 : clock.elapsedTime;
  scroll.update(dt);
  const pos = scroll.pos;
  const sg = segmentsAt(pos);
  const J = segStart.relay();
  const r = sg.relay, tl = sg.layers, m = sg.morph;
  const inJourney = pos < segStart.layers();
  const inLayers = pos >= J && m < 0.5;
  const isLive = m >= 1;

  // 三层页的「页面时间」：接力光点快到时才开始走——主角的点亮跟着光点到达
  if (r >= 0.999) layersExtra += dt;
  const layersTime = 1.2 * smoothstep(0.94, 1, r) + layersExtra;

  // ---------- 自动续播（见 AUTO_PLAY 注释）：正向翻进个人页才武装、被用户带走就撤；计时从章 0 起打那一刻对齐 ----------
  if (AUTO_PLAY) {
    const personStop = stops()[4];
    const arrived = Math.abs(pos - personStop) < 2;
    // 正向跨越判定：上一帧还在下方、这一帧已到位 = 向上翻页到达（补间一步能跳几百 px，不能用「某帧落在窗口内」检测）
    if (!autoArmed && !autoFired && autoPrevPos >= 0 && autoPrevPos < personStop - 2 && pos >= personStop - 2) autoArmed = true;
    if (autoArmed && !arrived) autoArmed = false;
    if (autoArmed && smoothstep(0.25, 0.9, layersTime) > 0.95) {
      autoElapsed += dt;
      if (autoElapsed >= TYPE_DUR + AUTO_HOLD) {
        autoArmed = false;
        autoFired = true;
        scroll.goTo(stops()[5]);
      }
    }
    autoPrevPos = pos;
  }
  // ?e2e：验收诊断钩子（不影响 AUTO_PLAY 的判断条件——?debug/?at 才关续播）
  if (q.has('e2e')) (globalThis as unknown as { __auto: unknown }).__auto = {
    on: AUTO_PLAY, armed: autoArmed, fired: autoFired, elapsed: autoElapsed, prev: autoPrevPos,
    pos, personStop: stops()[4], arrived: Math.abs(pos - stops()[4]) < 2, r, layersTime, y: scrollY,
  };

  // ---------- 旅程 ----------
  // 接力（2 屏，至少 4.6s）的次序——从一片银河里抽出一颗（镜头的三段见 journey.relayCam）：
  //   0–0.1    旅程最后一屏停一停（全貌、大字退场）
  //   0.05–0.25 楼群与星图先退
  //   0.1–0.46 纵深进去：镜头从全景推进主角那一段带的里面，画面被银河填满
  //   0.46–0.64 在带里停一停；0.48–0.56 主角那颗亮起饱和的金——满画面里看到它
  //   0.64–0.82 拉远：镜头退出来，目标留在主角上——它在画面正中、光点个头不减反增，其余的星往远处退、压暗，
  //             像把它从银河里带了出来
  //   0.82–0.98 飞行：光点从画面正中飞到三层主角的位置（弧线、胀大），镜头回到全景，银河与纸淡出，三层淡入
  //   0.98–1   落地：光点落进三层主角，文案出来
  const lines = [0, 0, 0, 0, 0, 0];
  if (inJourney) {
    const fadeJ = 1 - smoothstep(0.84, 0.99, r);
    const cityFade = 1 - smoothstep(0.05, 0.25, r);
    // 众人：纵深进去时略收一点（满画面但不糊成一片橙），拉远时退暗——选中的那颗留在前面
    const crowd = 1 - 0.18 * smoothstep(DIVE.from, DIVE.to, r) - 0.47 * smoothstep(PULL.from, PULL.to, r);
    const heroBoost = smoothstep(0.48, 0.56, r) * (1 - smoothstep(0.9, 1, r));
    journey.update(sg.journey, time, dt, reduced, fadeJ, cityFade, { r, crowd, heroBoost });
    for (let i = 1; i <= 3; i++) lines[i] = lineAlpha(sg.journey, i);
    lines[4] = smoothstep(0.72, 0.747, sg.journey) * (1 - smoothstep(0.03, 0.1, r));
    // 接力光点：在带里亮在主角上（拉远的全程主角在画面正中——目标就是它），拉远时长大一点像跟着镜头出来，
    // 再从正中飞到三层主角的位置
    if (r > 0 && r < 1) {
      const k = easeInOut(clamp((r - BACK.from) / (FLY_END - BACK.from), 0, 1));
      const arc = Math.sin(Math.PI * k);
      tmp.set(0, HERO_START_Y, 0).applyMatrix4(layers.camera.matrixWorldInverse);
      const depth = Math.max(1e-3, -tmp.z);
      // 三层主角开场时的光晕直径（px）：个头 1，光晕亮满
      const toPx = (2.9 * innerHeight) / (2 * Math.tan(THREE.MathUtils.degToRad(15)) * depth);
      tmp.set(0, HERO_START_Y, 0).project(layers.camera);
      const toX = ((tmp.x + 1) / 2) * innerWidth, toY = ((1 - tmp.y) / 2) * innerHeight;
      const cx = innerWidth / 2, cy = innerHeight / 2;
      // 飞行弧线的拱高：起点在画面正中、路短（往下走），只轻轻拱一下——拱大了反而像先往上跳
      const lift = Math.min(0.1 * innerHeight, 0.5 * Math.hypot(toX - cx, toY - cy) + 0.03 * innerHeight);
      // 在带里 / 拉远后的光晕直径：拉远时长一点（像被带到镜头前）；竖屏按宽度封顶
      const big = Math.min(0.17 * innerHeight, 0.3 * innerWidth);
      const px = big * (0.85 + 0.15 * smoothstep(PULL.from, PULL.to, r));
      journey.setRelay({
        x: lerp(cx, toX, k),
        y: lerp(cy, toY, k) - arc * lift,
        px: lerp(px, toPx, k) * (1 + 1.2 * arc), // 飞行途中胀大一倍多，看得清它在飞
        on: smoothstep(0.48, 0.56, r) * (1 - smoothstep(0.96, 1, r)),
        warm: 1 - k, // 在带里是饱和的金，飞过去变回主角的暖白
      });
    } else {
      journey.setRelay({ x: 0, y: 0, px: 0, on: 0 });
    }
  }
  // 背景银河：接力里每帧按旅程此刻的镜头重贴（旅程镜头还在阻尼中），星在屏幕上原位不动；
  // 跳过接力直接进三层的话按终点镜头补贴一次
  if (inJourney && r > 0) {
    layers.setSky(journey.skyDots());
    skySet = true;
  } else if (!skySet && pos >= J) {
    journey.update(1, time, dt, true, 0, 0);
    layers.setSky(journey.skyDots());
    skySet = true;
  }

  // ---------- 三层 ----------
  let ringDepth = 0.99;
  if (inLayers) {
    layers.setFade(smoothstep(0.86, 1, r) * (1 - smoothstep(0, 0.22, m)));
    // 背景银河：光点飞行途中从旅程的银河手里接过来（0.88–1，旅程镜头正在回全景，银河跟着从一段带拉回整只 U），
    // 镜头抬到俯视前退掉（个人 → 业务）
    layers.setSkyFade(smoothstep(0.88, 1, r) * (1 - smoothstep(0.18, 0.3, tl)));
    layers.update(tl, layersTime, dt, reduced);
    // 环中心的深度：地球按它写进深度缓冲，前排 logo 比它近、后排比它远
    tmp.set(0, ORBIT_Y, 0).project(layers.camera);
    ringDepth = (tmp.z + 1) / 2;
  }

  // ---------- 地图：盒子、球面量、朝向 ----------
  const ball = ballAt(tl, innerWidth, innerHeight);
  const ballAlpha = smoothstep(0.94, 0.985, tl);
  const rest: Rect = { left: ball.x - ball.r, top: ball.y - ball.r, width: 2 * ball.r, height: 2 * ball.r };
  const rect: Rect | null = m <= 0 ? rest : m >= 1 ? null : mixRect(rest, fullRect(), easeInOut(m));
  // 球面量按住晚一点才放（0.22–0.55）：进入地图先是一颗球慢慢长大盖过环、文字随之淡出，然后才摊平成纸
  const s = 1 - smoothstep(0.22, 0.55, m);
  setLive(isLive);
  if (mapReady) {
    if (!isLive) map.poseBetween(easeInOut(m));
    if (!globeDrag) {
      user.yaw = clamp(user.yaw + user.vyaw * dt, -0.9, 0.9);
      user.tilt = clamp(user.tilt + user.vtilt * dt, -0.2, 0.75);
      const decay = Math.exp(-dt * 2.2);
      user.vyaw *= decay;
      user.vtilt *= decay;
    }
    const sw = swayAt(time);
    map.globe.yaw = dampTo(map.globe.yaw, (sw.yaw + user.yaw) * s, dt, 7);
    map.globe.tilt = dampTo(map.globe.tilt, clamp(sw.tilt + user.tilt, 0.08, 1) * s, dt, 7);
    map.globe.sphere = s;
    map.globe.alpha = ballAlpha;
    map.update(dt, time, s, isLive);
  }

  // ---------- 画 ----------
  if (inJourney) {
    renderer.autoClear = true;
    renderer.render(journey.scene, journey.camera);
  }
  if (inLayers) {
    renderer.autoClear = !inJourney; // 旅程没画时由这一遍清屏
    if (mapReady && ballAlpha > 0.001) {
      // 球夹在两遍之间：前排 logo 压在它上面、后排被它挡住（凝现的前半程不写深度，后排 logo 不会突然消失）
      layers.renderSplit(() => map.draw(rect, s, ballAlpha >= 0.5 ? ringDepth : null, false));
    } else {
      renderer.render(layers.scene, layers.camera);
    }
  } else if (mapReady && m >= 0.5) {
    // 展开后半程到铺满：画幅里只剩地图。旅程段永远不归这里——地图在后台建好之后也不能盖到旅程上
    //（之前写成「有盒子就画」，旅程段每一帧都是「先画银河、再清屏画一张平铺的地图」，踩过）
    map.draw(isLive ? null : rect, 0, null, true);
  }
  renderer.autoClear = true;

  // ---------- 纸上的东西 ----------
  paint(rect, m);
  const lineKey = lines.map((a) => a.toFixed(3)).join(',');
  if (lineKey !== shownLines) { shownLines = lineKey; overlay.setLines(lines); }

  if (pos >= J) {
    copyHidden = false;
    // 文案跟着光点落地才出来
    const gate = smoothstep(FLY_END, 1, r) * (1 - smoothstep(0, 0.25, m));
    // 章节清单：开场由时间淡入（与原个人段同一支），跟着光点落地进来；到合作品牌前淡出。
    // 长镜头播到哪一章，哪一行全墨、其余淡——清单本身就是进度
    const intro = reduced ? 1 : smoothstep(0.25, 0.9, layersTime);
    const listO = intro * gate * (1 - smoothstep(0.7, 0.79, tl));
    const listEl = copyEls[0];
    listEl.style.setProperty('--o', listO.toFixed(3));
    listEl.style.setProperty('--y', `${((1 - intro) * 36).toFixed(1)}px`);
    listEl.style.visibility = listO > 0.002 ? 'visible' : 'hidden';
    const chapter = tl < 0.78 ? sectionIndex(tl) : -1;
    if (chapter !== shownChapter) {
      shownChapter = chapter;
      chapterEls.forEach((c, i) => {
        c.classList.toggle('on', i === chapter);
        c.classList.toggle('past', i !== chapter && tl >= SECTIONS[i].a);
      });
    }
    // 打字进度：章 0 在清单淡入完成后起打（墙钟，停在个人页也打得完）；章 1/2 按长镜头的位置轴——
    // 业务窗口跨过减速坑（字跟着「顿一拍」），组织窗口到停靠点收尾（播完停住时全文正好打完）
    typeSpans.forEach((ts, i) => {
      let beat: number;
      if (i === 0) {
        if (!ts.started && intro > 0.95 && tl < SECTIONS[1].a) { ts.started = true; ts.acc = 0; }
        if (!ts.started) return;
        ts.acc += dt;
        beat = ts.acc / TYPE_DUR;
      } else {
        const a = i === 1 ? 0.3 : 0.555;
        const b = i === 1 ? 0.42 : sectionRest(2);
        beat = clamp01((tl - a) / (b - a));
      }
      const kOn = Math.round(ts.k.length * clamp01(beat / 0.55));
      const bOn = Math.round(ts.b.length * clamp01((beat - 0.45) / 0.55));
      if (kOn !== ts.kOn) { ts.kOn = kOn; for (let j = 0; j < ts.k.length; j++) ts.k[j].style.opacity = j < kOn ? '1' : '0'; }
      if (bOn !== ts.bOn) { ts.bOn = bOn; for (let j = 0; j < ts.b.length; j++) ts.b[j].style.opacity = j < bOn ? '1' : '0'; }
    });
    // 合作品牌：整块（小字/大字/英文小字 + 纸色蒙版）等环绕成形后才淡入；两行大字逐字打出来——
    // 文案淡入到位（brandO 满）才起打（墙钟 1.7s，停在合作品牌那页打得完），滚向地图时随 gate 整块淡出、地球放大接管。
    // 打过就不重打（与章 0 一致）；不接事件，球心点下去还是把手
    const brand = copyAt(tl, layersTime, reduced)[3];
    const brandO = brand.o * gate;
    brandEl.style.setProperty('--o', brandO.toFixed(3));
    brandEl.style.setProperty('--y', `${brand.y.toFixed(1)}px`);
    brandEl.style.visibility = brandO > 0.002 ? 'visible' : 'hidden';
    if (!brandType.started && brandO > 0.9 && m < 0.02) { brandType.started = true; brandType.acc = 0; }
    if (brandType.started) brandType.acc += dt;
    const brandBeat = brandType.started ? clamp01(brandType.acc / 1.7) : 0;
    const brandOn = Math.round(brandType.chars.length * brandBeat);
    if (brandOn !== brandType.on) {
      brandType.on = brandOn;
      for (let j = 0; j < brandType.chars.length; j++) brandType.chars[j].style.opacity = j < brandOn ? '1' : '0';
    }
    const brandCaps = Math.round(clamp01((brandBeat - 0.8) / 0.2) * 100) / 100;
    if (brandCaps !== brandType.capsOn) { brandType.capsOn = brandCaps; brandCapsEl.style.opacity = String(brandCaps); }
  } else if (!copyHidden) {
    copyHidden = true;
    copyEls.forEach((el) => { el.style.setProperty('--o', '0'); el.style.visibility = 'hidden'; });
  }

  const navOn = pos < J ? -1 : m > 0.5 ? 4 : sectionIndex(tl);
  if (navOn !== shownNav) {
    shownNav = navOn;
    navEls.forEach((a, i) => a.classList.toggle('on', i === navOn));
  }

  const hint = Math.max(1 - smoothstep(0, 0.03, sg.journey), pos >= J ? hintFade(tl) * smoothstep(FLY_END, 1, r) : 0);
  const hint2 = smoothstep(0.985, 1, tl) * (1 - smoothstep(0, 0.06, m));
  const hintKey = `${hint.toFixed(2)}|${hint2.toFixed(2)}`;
  if (hintKey !== shownHint) {
    shownHint = hintKey;
    hintEl.style.opacity = hint.toFixed(3);
    hintEl.style.visibility = hint > 0.01 ? 'visible' : 'hidden';
    hint2El.style.opacity = hint2.toFixed(3);
    hint2El.style.visibility = hint2 > 0.01 ? 'visible' : 'hidden';
  }
  const amb = clamp01(1 - smoothstep(0.82, 0.98, r) + smoothstep(0.3, 0.9, m));
  if (Math.abs(amb - shownAmb) > 0.002) { shownAmb = amb; ambientEl.style.opacity = amb.toFixed(3); }

  // 地球的把手：停在环里那一段才显示
  const hit = mapReady && tl >= 0.999 && m <= 0;
  globeHit.style.display = hit ? 'block' : 'none';
  if (hit) {
    globeHit.style.left = px(rest.left); globeHit.style.top = px(rest.top);
    globeHit.style.width = px(rest.width); globeHit.style.height = px(rest.height);
  }
}
frame();

document.addEventListener('visibilitychange', () => { clock.getDelta(); });

if (debug) {
  (globalThis as unknown as { __dbg: unknown }).__dbg = {
    THREE, renderer, journey, layers, map, scroll, clock, bootMap,
    get pos() { return scroll.pos; }, get live() { return live; }, get mapReady() { return mapReady; },
    ballAt, segmentsAt, posAt, stops, layerPits, rideWarp, totalSpan,
  };
}
