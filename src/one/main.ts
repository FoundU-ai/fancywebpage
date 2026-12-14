import * as THREE from 'three';
import type { mountPartner } from './partner';
import { Scroll, SEGS, ORG_PAGE, DIVE_DUR, DIVE_PIT_A, DIVE_PIT_SIGMA, divePit, layerPits, posAt, rideWarp, segStart, segmentsAt, stops, totalSpan, trackHeight, type SegName } from './scroll';
import { mountDiveSky } from './divesky';
import { mountMist } from './mist';
import { BACK, DIVE, JourneyAct, PULL } from './journey';
import { MapAct } from './map';
import { Scene as LayersScene } from '../layers/scene';
import { HERO_START_Y, ORBIT_Y, SECTIONS, ballAt, clamp01, hintFade, narrowOf, sectionIndex, smoothstep } from '../layers/story';
import { lineAlpha, dragT } from '../journey/story';
import { Overlay } from '../journey/overlay';
import { easeInOut, fullRect, mixRect, radiusOf, type Rect } from '../handoff/geom';
import { beginIntro, INTRO_S, intro, shouldPlayIntro, skipIntro } from './intro';

// 一页：光的旅程 → 接力 → 三层故事（环里一颗地球）→ 展开 → 候选人地图。
// 三幕各一个 three.js 场景，共用一块画布、一个渲染循环、一条滚动线；所有状态从滚动位置派生，往回滚也成立。

const q = new URLSearchParams(location.search);
const debug = import.meta.env.DEV || q.has('debug');

const $ = (id: string) => document.getElementById(id)!;
const stage = $('stage');
const canvas = $('scene') as HTMLCanvasElement;

// ---------- 渲染器：整页只有这一个 ----------
export function start(partner: ReturnType<typeof mountPartner>, reduced: boolean, session: AbortController) {
  const mobileGPU = matchMedia('(pointer: coarse)').matches;
  let renderer: THREE.WebGLRenderer;
  try {
    const options: WebGLContextAttributes = { antialias: !mobileGPU, alpha: true, powerPreference: 'high-performance' };
    const context = canvas.getContext('webgl2', options);
    if (!context) throw new Error('WebGL 2 不可用');
    renderer = new THREE.WebGLRenderer({ canvas, context, ...options });
  } catch {
    // 维持默认的静态页面，不接管滚动。
    return;
  }
  document.body.classList.remove('no-webgl');
  renderer.setPixelRatio(Math.min(devicePixelRatio, mobileGPU ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  // 楼群在纸面上投下柔和的影子：深入城市后才有「实景」的体积感
  renderer.shadowMap.enabled = !mobileGPU;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.autoClear = false;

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
  // 打完之后收口：钩子（beat 1.0–1.25）与留资按钮（beat 1.15–1.4）各停半拍淡入，按钮翻出留资纸卡
  const brandEl = copyEls[1];
  const brandCapsEl = brandEl.querySelector<HTMLElement>('.caps')!;
  const brandHookEl = brandEl.querySelector<HTMLElement>('.hook')!;
  const brandCtaEl = brandEl.querySelector<HTMLElement>('.cta')!;
  const brandType = { chars: splitChars(brandEl.querySelector('.headline')), acc: 0, started: false, on: -1, capsOn: -1, hookOn: -1, ctaOn: -1 };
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
  // 自动俯冲：正向翻进地球页（球凝现）就武装，顿一拍（DIVE_HOLD——银河回来、看一眼悬在太空里的球）自己
  // 进俯冲——地球页 → 地图也像 01→02 那样自动播，不再依赖手动翻页。拖过地球（在玩它）、往回翻过都不自动；
  // 只对真实访客的第一次正向进场生效（与 AUTO_PLAY 同一个开关，?debug/?at、reduced-motion 都不自动）
  const DIVE_HOLD = 1.1;
  let diveArmed = false;
  let diveFired = false;
  let diveElapsed = 0;
  let divePrevPos = -1;
  // 自动旅程：开屏自然播完（没被跳过、揭幕落回旅程第 1 页）才武装——顿一拍自己一页页翻完整条 U：
  // 看见一个人 → 交汇（这一翻自带减速坑，光走过杯底要看清）→ 22 年·500+ 的全貌 → 接力落到个人页
  // （RELAY_DUR 那一翻，到站后 01→02 的自动续播接手）。旅程从此不用手动翻页。
  // 途中用户翻了一页（滚轮/键盘）不定格：改从翻到的那页接着播，把这条 U 播完；拖画面、点了导航才算接管。
  // 取消不看「有没有输入」而看「有没有真的离开旅程」——聚焦窗口的点一下、几像素的滚轮噪动也不杀自动（踩过：
  // 任何输入都取消，真机上一点就停在半路等人；后来「翻一页就取消」，访客按一下又定格在「看见一个人」）。
  // 开屏被跳过也一样自动：跳过只是想快点进正片（踩过：开屏期间滑了一下 = skipped，自动被永久锁死，
  // 停在「看见一个人」再也不动）。与 AUTO_PLAY 同一开关：
  // ?debug/?at、reduced-motion 不自动；?t/?e2e 开屏不播、intro.done 永远不立、也就不会武装（验收不被打扰）
  const J_HOLD = 2; // 揭走后在第 1 页停一拍：空纸上的整条银河带先看一眼
  const J_PAGE_HOLD = 1.5; // 每一拍到站后的顿拍：这一页的文案读得完
  const J_END_HOLD = 1.8; // 全貌那页多停半拍：数字比一句话长
  const J_STALL = 8; // 看门狗：这一翻最久 3s 出头，8s 还没到站就是哪里卡住了，重新发车
  const J_ARM_WAIT = 4; // 开屏结束后等多久落稳：跳过时那一翻还在飞，落定在旅程哪页就从哪页接着播
  let jAuto = false; // 自动旅程进行中（武装且没被取消）
  let jStep = 0; // 当前停的页（stops() 的下标，0 = 揭幕落回的第 1 页）
  let jWait = 0; // 到站后的顿拍计时
  let jStall = 0; // 没到站的累计时长（看门狗用）
  let jDoneAt = 0; // 开屏结束（含被跳过）的时刻：落稳窗口从这里起算
  let jFired = false; // 播完或被取消：本次会话不再自动
  const cancelJourney = (): void => {
    if (jAuto) {
      jAuto = false;
      jFired = true;
    }
  };
  const navEls = [...document.querySelectorAll<HTMLElement>('#nav a')];
  const hintEl = $('hint');
  const hint2El = $('hint2');
  const hint3El = $('hint3');
  const ambientEl = $('ambient');
  const trackEl = $('track');
  const px = (n: number) => `${Math.round(n * 100) / 100}px`;
  const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
  const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
  const dampTo = (cur: number, goal: number, dt: number, rate: number) => goal - (goal - cur) * Math.exp(-dt * rate);
  // 从中心收拢/放大一个矩形（球心不动）：ring 段里球一路缩到停泊位的一多半
  const shrinkRect = (r: Rect, k: number): Rect => ({
    left: r.left + (r.width * (1 - k)) / 2,
    top: r.top + (r.height * (1 - k)) / 2,
    width: r.width * k,
    height: r.height * k,
  });

  // ---------- 开屏（intro.ts） ----------
  // 只给真实访客播：?debug/?at/?t/?e2e、reduced-motion、无 WebGL 都不播（?intro=1 可在 debug 下强制）
  const playIntro = shouldPlayIntro();
  if (playIntro) beginIntro();
  else document.getElementById('opening')?.remove();

  // ---------- 三幕 ----------
  // 开屏揭走之前页面在幕布后面：星图的第一颗点亮等揭走再开始（「先看见一个人」要被看见，不播在开屏背后）
  const journey = new JourneyAct(reduced, q.has('t') || q.has('at'), playIntro ? Math.max(0, INTRO_S - 0.9) : 0);
  const layers = new LayersScene(canvas, { renderer });
  layers.setHole(0); // 环中心不留洞：真的地球画在那里，自己会挡住后面的 logo
  layers.orbitPull = 0.85; // 竖屏：环绕段再退远一点，前排 logo 不压到底下的提示
  const map = new MapAct(renderer, canvas);
  map.globe.shade = 0.62; // 环里的球当背景用：哑光明暗收轻——边缘不再压得那么黑，与纸、与环融在一起
  const overlay = new Overlay(document.body);
  if (!reduced && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    const action = document.getElementById('partnerBtn')!;
    action.addEventListener('pointermove', e => {
      const rect = action.getBoundingClientRect();
      action.style.translate = `${(e.clientX - rect.left - rect.width / 2) * .09}px ${(e.clientY - rect.top - rect.height / 2) * .14}px`;
    });
    action.addEventListener('pointerleave', () => action.style.translate = '');
  }
  // 俯冲途中画幅外面的银河（2D 那份，见 divesky.ts）：地球页时藏在 GL 纸底下，clip 一合它在原地续上
  const diveSky = mountDiveSky();
  // 俯冲的「进入大气层」那层纱（样式见 style.css 的 #veil，云雾画在 mist.ts）：冲段结尾罩住全屏，
  // 把换画法藏在纱后。纸底渐变还在 CSS 里（保证盖住换刀），云团一层层画在画布上——不是一块白
  const veil = mountMist();

  let mapReady = false;
  let mapBooted = false;
  let mapFailed = false;
  let paused = false;
  let contextLost = false;
  let live = false;
  // 背景银河贴好了没有：跳过接力直接进三层（?at=、导航）时，按旅程终点的镜头补贴一次
  let skySet = false;

  // ---------- 滚动 ----------
  const scroll: Scroll = new Scroll(reduced, {
    // 停在地图上（展开段终点、ring 段之前）：滚轮与触摸先交给地图（缩放、旋转）；
    // 往上滚回故事、停稳后往下滚翻去品牌墙，都是 Scroll 里的规则
    atEnd: () => mapReady && scroll.pos >= segStart.ring() - 0.5 && scroll.pos < totalSpan() - 0.5,
    leaveMap: (dy) => dy < 0 && map.leave(),
    mapReady: () => mapReady,
  });
  session.signal.addEventListener('abort', () => scroll.dispose(), { once: true });
  // 弹层闸：简历样本开着时滚轮/触摸先归卡内内容（读到头、顶才关卡），关卡=关弹层并退回全景（回地图好点别的城）；
  scroll.sheets = [partner, { sel: '#resume .pages', open: () => map.resumeOpen, close: () => map.leave() }];
  // ?at=journey:0.4 | relay:0.5 | layers:0.5 | hold（地球页） | morph:0.3 | map（地图） | ring:0.6 | brands（品牌墙）：钉在某一段的某个进度
  const parseAt = (raw: string | null): number | null => {
    if (!raw) return null;
    const [name, tt] = raw.split(':');
    if (name === 'hold') return posAt('hold', 0);
    if (name === 'map') return segStart.ring();
    if (name === 'brands') return totalSpan();
    return name in SEGS ? posAt(name as SegName, Number(tt ?? 0)) : null;
  };
  const atPos = parseAt(q.get('at'));
  if (atPos !== null) scroll.pin(atPos / totalSpan());
  // 开屏期间按住滚轮与触摸（任何输入会先跳过开屏、同一下滚轮就能接着用——见 intro.ts 的捕获监听）
  if (intro.playing) {
    scroll.lockFor(Math.ceil((INTRO_S + 0.5) * 1000));
    intro.onRelease = () => scroll.unlock();
  }

  // ---------- 地图：故事播到一半时在后台建 ----------
  const restRect = (): Rect => {
    const b = ballAt(1, innerWidth, innerHeight);
    return { left: b.x - b.r, top: b.y - b.r, width: 2 * b.r, height: 2 * b.r };
  };
  const mapStatus = $('mapStatus');
  const MAP_TIMEOUT_MS = 15_000;
  function showBrandsWithoutMap() {
    scroll.seek(1);
    mapStatus.classList.remove('loading');
    mapStatus.textContent = '候选人地图暂时无法加载，已打开合作品牌。';
    mapStatus.hidden = false;
  }
  async function bootMap() {
    if (mapBooted || session.signal.aborted) return;
    mapBooted = true;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    session.signal.addEventListener('abort', cancel);
    const fail = (err: unknown) => {
      if (mapFailed || session.signal.aborted) return;
      mapFailed = true;
      controller.abort();
      console.warn('[one] 地图暂不可用', err);
      // 仅在访客还停在地图相关页面时跳转。正在阅读业务介绍或填表的人留在原处。
      if (!paused && scroll.target >= segStart.hold() && scroll.target < totalSpan() - 1) showBrandsWithoutMap();
    };
    const timeout = window.setTimeout(() => fail('加载超时'), MAP_TIMEOUT_MS);
    try {
      await map.boot(controller.signal);
      const canWarm = () => !paused && !contextLost && !controller.signal.aborted && scroll.target < totalSpan() - 1;
      await map.warmup(restRect(), canWarm);
      if (!mapFailed) mapReady = true;
    } catch (err) {
      fail(err);
    } finally {
      clearTimeout(timeout);
      session.signal.removeEventListener('abort', cancel);
    }
  }
  // 左上角品牌：地图上回地球那一页（球停泊位），故事里回到开头
  $('brand').addEventListener('click', (e) => {
    if (session.signal.aborted) return;
    e.preventDefault();
    if (intro.playing) { skipIntro(); return; }
    scroll.goTo(live ? segStart.morph() : 0);
  });
  if (scroll.target > posAt('layers', 0.9)) void bootMap();
  else if (!(debug && q.has('deferMap'))) {
    // 地图在后台建。构建已逐块让出主线程（buildChinaSoftly + breathe），放早点开始：
    // 落在开场第 1 页的淡入里（这时只有开场动画在播，最不容易察觉），用户开始翻页之前基本就建完了。
    // ?debug&deferMap 时不自动建，等 __dbg.bootMap()——验收要先截一张「建好之前」的开场
    //（软渲染下等开场走稳就要四五秒，地图早建好了）
    setTimeout(bootMap, 300);
  }

  // ---------- 尺寸 ----------
  // 主画布和两张辅助画布在创建时已按视口初始化。变化合并到下一帧，填表期间完全不动场景。
  let sceneWidth = innerWidth;
  let sceneHeight = innerHeight;
  let resizePending = false;
  function resize(initial = false) {
    resizePending = false;
    if (!initial) {
      if (sceneWidth === innerWidth && sceneHeight === innerHeight) return;
      sceneWidth = innerWidth;
      sceneHeight = innerHeight;
      layers.resize();
      diveSky.resize();
      veil.resize();
    }
    const buf = renderer.getDrawingBufferSize(new THREE.Vector2());
    journey.resize(buf.y, innerHeight, innerWidth / innerHeight);
    trackEl.style.height = `${trackHeight()}px`;
    scroll.reflow();
    map.resize(live);
    skySet = false;
  }
  addEventListener('resize', () => { resizePending = true; });
  resize(true);

  // ---------- 交互 ----------
  // 旅程画面上横向拖（鼠标）：拖满一屏走 0.6，跟手；松手吸到最近的一页
  let dragFrom: { x: number; t: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (intro.playing) { skipIntro(); return; }
    if (e.pointerType !== 'mouse' || e.button !== 0 || scroll.pos >= segStart.relay()) return;
    dragFrom = { x: e.clientX, t: segmentsAt(scroll.pos).journey };
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointerleave', () => journey.hover());
  canvas.addEventListener('pointermove', (e) => {
    if (!reduced && e.pointerType === 'mouse') {
      journey.hover(!dragFrom && scroll.pos < segStart.relay() ? e : undefined);
    }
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
    // 在玩地球：这一趟不再自动俯冲（看点自己挑，翻页照旧手动）
    diveArmed = false;
    diveFired = true;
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

  // 导航（右上角三项）：点哪一项就立刻落到那一页——不补间、不把中间几页的动画播一遍，落点即那一页的
  // 开场状态，之后从那一页自己的动画接着播（打字机、上墙风暴都是墙钟/位置驱动，落定就开始）。
  //   01 业务介绍 → 三层故事的开头（章节清单在的那页，个人页）
  //   02 候选人地图 → live 地图停的那页；03 合作品牌 → 品牌墙（最后一页）。
  // 品牌墙随时可达。地图仍在加载时先落在地图位置，切到其它页后不会被异步回调拉回。
  const seekStop = (pos: number): void => {
    scroll.seek(pos / totalSpan());
  };
  navEls.forEach((a) => {
    a.addEventListener('click', (e) => {
      if (session.signal.aborted) return;
      e.preventDefault();
      if (intro.playing) { skipIntro(); return; }
      const i = Number(a.dataset.i);
      if (i === 0) { autoFired = true; return seekStop(stops()[4]); } // 显式点名业务介绍：不自动续播
      if (i === 1) {
        if (mapFailed) return showBrandsWithoutMap();
        void bootMap();
        return seekStop(segStart.ring());
      }
      seekStop(totalSpan());
    });
  });

  // 键盘：在页与页之间跳（与滚轮同一套停靠点）。补间没走完时再按，目标不变就不打断它
  addEventListener('keydown', (e) => {
    if (session.signal.aborted || e.metaKey || e.ctrlKey || e.altKey) return;
    if (intro.playing) { skipIntro(); return; }
    // 简历样本/留资卡开着：方向键/空格是卡内交互（选选项、滚内容），不翻页；城市面板开着同理
    // （面板上怎么滚都不翻页，见 Scroll 的滚轮闸）——退出聚焦先 Esc
    if (scroll.sheetOpen || map.ui?.panelOpen) return;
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
  function paint(rect: Rect | null, m: number, shadowK = 1) {
    if (!rect || m <= 0 || m >= 0.98) {
      stage.style.clipPath = 'none';
      card.style.display = 'none';
      return;
    }
    const r = radiusOf(rect, m);
    const ins = [rect.top, innerWidth - rect.left - rect.width, innerHeight - rect.top - rect.height, rect.left]
      .map((n) => px(Math.max(0, n)));
    stage.style.clipPath = `inset(${ins.join(' ')} round ${px(r)})`;
    // shadowK：冲段（镜头冲进地球）不给卡纸投影——球影由球面画法自己的影遍背着（与地球页同一颗影），
    // 卡纸的方角影子会以「方板」包住圆球，穿帮。画幅本身照裁（GL 星靠它收进画幅、画幅外由 #dive 接手）
    if (shadowK <= 0.001) {
      card.style.display = 'none';
      return;
    }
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
  let hint3V = 0; // 地图页「往下滚」的可见度：live 挂上/摘下都走阻尼，不硬切
  let shownAmb = -1;
  let copyHidden = true;
  // 接力光点落到三层主角的接力进度：镜头回全景（BACK，0.82–1）还在走，光点先到
  const FLY_END = 0.98;
  const swayAt = (t: number) => ({ yaw: 0.08 + 0.32 * Math.sin(t * 0.46), tilt: 0.27 + 0.06 * Math.sin(t * 0.29 + 1.3) });

  let frameId = 0;
  let restoreTimer = 0;
  const renderStatus = $('renderStatus');
  function resumeFrames() {
    if (paused || contextLost || session.signal.aborted) return;
    resizePending = true;
    clock.oldTime = performance.now();
    frameId = requestAnimationFrame(frame);
  }

  function fallBack() {
    session.abort();
    cancelAnimationFrame(frameId);
    clearTimeout(restoreTimer);
    partner.onPause = partner.onResume = undefined;
    setLive(false);
    document.body.classList.add('no-webgl');
    document.getElementById('opening')?.remove();
    renderStatus.textContent = '动画暂时无法显示，已切换到静态页面。';
    renderStatus.hidden = false;
    if (!partner.open()) scrollTo(0, 0);
  }

  // Three.js 自行重建 GPU 资源。等待期间暂停绘制，表单仍由独立入口管理。
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    if (contextLost || session.signal.aborted) return;
    contextLost = true;
    cancelAnimationFrame(frameId);
    // 在旧上下文仍处于丢失状态时释放离屏缓冲，避免在新上下文删除旧句柄。
    map.globe.reset();
    renderStatus.textContent = '画面中断，正在恢复…';
    renderStatus.hidden = false;
    restoreTimer = window.setTimeout(fallBack, 5000);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    if (!contextLost || session.signal.aborted) return;
    clearTimeout(restoreTimer);
    contextLost = false;
    renderStatus.hidden = true;
    resumeFrames();
  });

  partner.onPause = () => {
    paused = true;
    cancelAnimationFrame(frameId);
  };
  partner.onResume = () => {
    paused = false;
    resumeFrames();
  };

  function frame() {
    try {
      render();
      frameId = requestAnimationFrame(frame);
    } catch (error) {
      console.warn('[one] 渲染中断', error);
      fallBack();
    }
  }

  function render() {
    if (resizePending) resize();
    const dt = Math.min(0.1, clock.getDelta());
    const time = reduced ? 0 : clock.elapsedTime;
    scroll.update(dt);
    const pos = scroll.pos;
    const sg = segmentsAt(pos);
    const J = segStart.relay();
    const r = sg.relay, tl = sg.layers, m = sg.morph, ring = sg.ring;
    const inJourney = pos < segStart.layers();
    // 俯冲的冲段（m 0–0.62）跟三层段共用一套画法：renderSplit（银河在画幅里、球夹在中间）——
    // 0.62 之后大气纱已罩满全屏，才换成地图独画（clear），那一刀藏在纱后
    const inLayers = pos >= J && m < 0.62;
    // 地图 → 品牌墙的翻页（ring 段）：地图收拢重新裹回球、球缩小淡出、环聚拢后散开上墙
    const inRing = ring > 0;
    // 上墙风暴每帧都给起表/复位：品牌墙翻回地图后 inRing 和 inLayers 都不成立（m≥0.62），
    // ring 段留下的 true 会被冻结、满墙悬在地图上空（踩过）——出 ring 段（或退回阈值下）自动收
    layers.setWall(inRing && ring >= 0.45);
    const isLive = mapReady && m >= 1 && !inRing;
    const waiting = !mapReady && !mapFailed && m >= 1 && !inRing;
    if (waiting && mapStatus.hidden) {
      mapStatus.textContent = '正在加载候选人地图…';
      mapStatus.classList.add('loading');
      mapStatus.hidden = false;
    } else if (!waiting && !mapStatus.hidden && (!mapFailed || ring < 0.95)) {
      mapStatus.hidden = true;
    }

    // 三层页的「页面时间」：接力光点快到时才开始走——主角的点亮跟着光点到达
    if (r >= 0.999) layersExtra += dt;
    const layersTime = 1.2 * smoothstep(0.94, 1, r) + layersExtra;

    // ---------- 自动续播（见 AUTO_PLAY 注释）：正向翻进个人页才武装、被用户带走就撤；计时从章 0 起打那一刻对齐 ----------
    if (AUTO_PLAY) {
      const personStop = stops()[4];
      const arrived = Math.abs(pos - personStop) < 2;
      // 正向跨越判定：上一帧还在下方、这一帧已到位 = 向上翻页到达（补间一步能跳几百 px，不能用「某帧落在窗口内」检测）。
      // 边界用闭区间：easeInOut 尾步会缩小到恰好 2px，倒数第二帧可能正好停在 stop−2 上——开区间就把跨越窗口整个跳过（竖屏三连挂的根因）
      if (!autoArmed && !autoFired && autoPrevPos >= 0 && autoPrevPos <= personStop - 2 && pos >= personStop - 2) autoArmed = true;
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
    // ---------- 自动俯冲（见 DIVE_HOLD 注释）：正向翻进地球页才武装、被带走就撤；球凝现到位才开始顿拍 ----------
    if (AUTO_PLAY && !diveFired) {
      const globeStop = segStart.morph();
      // 正向跨越判定与个人页同一套（边界同为闭区间，理由同上）
      if (!diveArmed && divePrevPos >= 0 && divePrevPos <= globeStop - 2 && pos >= globeStop - 2) diveArmed = true;
      if (diveArmed && Math.abs(pos - globeStop) > 2) diveArmed = false;
      if (diveArmed && m <= 0 && tl >= 0.985) {
        diveElapsed += dt;
        if (diveElapsed >= DIVE_HOLD) {
          diveArmed = false;
          diveFired = true;
          scroll.goTo(segStart.ring());
        }
      }
      divePrevPos = pos;
    }
    // ---------- 自动旅程（见 J_HOLD 注释）：开屏播完（含被跳过）才武装，逐页翻完整条 U ----------
    if (AUTO_PLAY && !jFired) {
      if (intro.done && jDoneAt === 0) jDoneAt = performance.now();
      if (!jAuto && intro.done) {
        // 开屏被跳过时那一翻可能还在飞、人可能已经翻到第 2/3 页：滚动在旅程某页落稳（4s 窗口内）
        // 就从那页接着播；窗口过了还没落稳（访客自己在连续翻、或停在两页之间）就视为接管，不再自动
        const list = stops();
        for (let i = 0; i <= 3; i++) {
          if (Math.abs(pos - list[i]) < 2 && Math.abs(scroll.target - list[i]) < 2) {
            jAuto = true;
            jStep = i;
            jWait = 0;
            jStall = 0;
            break;
          }
        }
        if (!jAuto && jDoneAt > 0 && performance.now() - jDoneAt > J_ARM_WAIT * 1000) jFired = true;
      }
      if (jAuto) {
        const list = stops();
        const goal = list[Math.min(jStep, list.length - 1)];
        // 目标漂移检测：用户翻了一页（滚轮/键盘跳到某个停靠点）不算取消——从翻到的那页接着播，
        // 把这条 U 播完（踩过：一翻就永久取消，访客点一下就定格在「看见一个人」再也不动）；
        // 只有真的离开旅程（拖画面跟手、导航去后面几幕、翻出旅程范围）才交给用户
        if (Math.abs(scroll.target - goal) > 2) {
          const ni = list.findIndex((p, i) => i <= 3 && Math.abs(p - scroll.target) < 2);
          if (ni >= 0) {
            jStep = ni;
            jWait = 0;
            jStall = 0;
          } else {
            cancelJourney();
          }
        }
        // 到站判定用闭区间（±2px）：补间一步能跳几百 px，不能用「某帧落在窗口内」检测
        else if (Math.abs(pos - goal) < 2) {
          jStall = 0;
          jWait += dt;
          if (jWait >= (jStep === 0 ? J_HOLD : jStep === 3 ? J_END_HOLD : J_PAGE_HOLD)) {
            jWait = 0;
            // 全貌之后是最后一翻：旅程末 → 个人页的接力（RELAY_DUR），到站后 01→02 的自动续播接手
            if (jStep >= 3) { jAuto = false; jFired = true; scroll.goTo(list[4]); }
            else { jStep += 1; scroll.goTo(list[jStep]); }
          }
        } else {
          jWait = 0; // 还在翻的路上
          jStall += dt;
          // 看门狗：翻页途中被什么卡住（比如翻页中点一下让 endDrag 吸去了半途又没走）——重新发车去这一拍的目标
          if (jStall >= J_STALL) { jStall = 0; scroll.goTo(goal); }
        }
      }
    }
    // ?e2e：验收诊断钩子（不影响 AUTO_PLAY 的判断条件——?debug/?at 才关续播）
    if (q.has('e2e')) (globalThis as unknown as { __auto: unknown }).__auto = {
      on: AUTO_PLAY, armed: autoArmed, fired: autoFired, elapsed: autoElapsed, prev: autoPrevPos,
      diveArmed, diveFired, diveElapsed,
      jAuto, jStep, jWait, jStall, jDoneAt, jFired,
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
    // 三层与 ring 都不在的段（旅程、地图 live）：环必须全隐。不显式归零的话，ring 段/三层段留下的覆盖态
    // 会冻结在最后一帧——软渲染补间帧稀，「途经洗刷」不保证发生（踩过：满墙悬在地图上空、uWall=1）
    if (!inLayers && !inRing) layers.setLogos({ appear: 0, mode: 0, hole: 0 });
    let ringDepth = 0.99;
    if (inLayers) {
      // 章节清单淡出（tl 0.78）之后就是地球页：环不再跟着三层的终点升起（logosAt(1) 是独立 layers 页的
      // 品牌段）——这里压掉，楼退场、球凝现的入场才干净；品牌墙的 logo 由 ring 段派生（见 inRing）
      layers.setLogos(tl >= 0.78 ? { appear: 0, mode: 0, hole: 0 } : null);
      layers.setHeroScale(1); // 倒滚回地球页：球心的暖光恢复（ring 段把它熄掉了）
      layers.setFade(smoothstep(0.86, 1, r) * (1 - smoothstep(0, 0.22, m)));
      // 背景银河：光点飞行途中从旅程的银河手里接过来（0.88–1，旅程镜头正在回全景，银河跟着从一段带拉回整只 U），
      // 进三层就退掉（tl 0.18–0.3）——那两条带的形状是旅程的，地球页不给它看
      layers.setSkyFade(smoothstep(0.88, 1, r) * (1 - smoothstep(0.18, 0.3, tl)));
      // 地球页自己的银河（点亮窗口、俯冲冲段的后撤与画幅外那份的续接）挪到下面的地图段统一驱动——
      // 冲段后半（m 0.5–0.62）也走 renderSplit 这套画法，银河要一直陪跑到大气纱罩满
      layers.update(tl, layersTime, dt, reduced);
      // 环中心的深度：地球按它写进深度缓冲，前排 logo 比它近、后排比它远
      tmp.set(0, ORBIT_Y, 0).project(layers.camera);
      ringDepth = (tmp.z + 1) / 2;
    }

    // ---------- 品牌墙（ring 段）：纸底跟着画幅收拢回来，logo 态由 ring 派生（升起不再跟三层的 tl 走），
    // 聚拢的时间轴在 scene 里照旧走完（2.8s 边公转边收拢，滚到位也继续）；聚拢成形、球淡出过半，风暴起表——
    // 环像龙卷风一样从中心卷开上墙（时间驱动走 5s，见 scene.ts 的 WALL_DUR），倒滚过阈值就复位、回来重走
    if (inRing) {
      // 段前半给球位一点炭火式的余亮（环聚拢时像个舞台灯）；球淡出后把它单独熄掉（heroScale——
      // 不能用 setFade，fade 同时乘着 logo 的可见度，压到 0 会把整面 logo 墙一起擦掉）——
      // 品牌墙正中不留光，大字直接落在纸面上（参考站 partner 页正中没有光）
      layers.setFade(smoothstep(0.05, 0.3, ring));
      layers.setHeroScale(1 - smoothstep(0.7, 0.9, ring));
      // logo 等纸裹回球（wrap 到 0.55 完成）前后才淡入：纸还铺着的时候环进来会被画幅裁得七零八落
      // 竖屏：大字居中落在旋转中心（与横屏同一构图），环心按大字的占位留出一片淡出的净空——
      // 满墙 logo 横穿中部，不净空的话字就压在 logo 上读不了（横屏字底有纸色 text-shadow 就够，墙稀）
      const narrowK = narrowOf(innerWidth / innerHeight) > 0.35;
      layers.setHoleRadius(narrowK ? Math.min(innerWidth, innerHeight) * 0.46 : null);
      layers.setLogos({ appear: smoothstep(0.3, 0.55, ring), mode: smoothstep(0.35, 0.6, ring), hole: narrowK ? 1 : 0 });
      layers.update(1, layersTime, dt, reduced);
      tmp.set(0, ORBIT_Y, 0).project(layers.camera);
      ringDepth = (tmp.z + 1) / 2;
    }

    // ---------- 地图：盒子、球面量、朝向 ----------
    const ball = ballAt(tl, innerWidth, innerHeight);
    const ballAlpha = smoothstep(0.94, 0.985, tl);
    const rest: Rect = { left: ball.x - ball.r, top: ball.y - ball.r, width: 2 * ball.r, height: 2 * ball.r };
    // ring 段的「纸裹回球」走前半程（0–0.55）：画幅从整幅收回到一路缩小的球位（球心不动）、纸重新裹上球面、
    // 相机退回球的正面。0.55 之后纸退役（clip 与投影撤掉，paint 的 m 落 0）——墙态的环横跨 1.4 倍屏宽，
    // 再挂着画幅裁剪就只剩球周围一小圈 logo 了（踩过）；球以完整球形继续缩小淡出（0.55–0.85），把场子交给环
    const wrap = easeInOut(Math.min(1, ring / 0.55));
    const restQ = shrinkRect(rest, 1 - 0.45 * wrap);
    // 俯冲的编排（镜头由远及近，冲进地球）：三拍，倒着翻走同一条曲线（节奏对称）——
    // 冲（m 0–0.56）：画幅从球位向外加速膨胀（easeIn，越来越快），球面量一路按住不放（始终是球）；
    //   同时镜头往球里压（poseBetween 的 zoom，球里的中国大陆跟着膨胀）+ 银河往后飞（setDiveZoom /
    //   diveSky 同一个数）——「从宇宙冲进去」；画幅放大到球面画法的预算上限（globe budget 0.75，midRect）为止。
    // 穿（0.5–0.62）：暖纱（#veil）漫上来罩住全屏——「进入大气层」；纱后面悄悄换画法：球面量归零（0.6–0.66）、
    //   画幅落到整幅（0.62–0.76）、相机从压近的取景回到全景（0.62–0.8）——观众看不见换的那一刀。
    // 现（0.76 之后）：画幅撤掉（铺满 == 整幅，clip 早撤掉免得圆角裁屏），纱退掉（0.78–0.95），中国大陆铺满全幅
    const diveU = Math.min(1, Math.max(0, m / 0.56));
    const rush = inRing ? 0 : diveU * diveU * (0.4 + 0.6 * diveU); // 冲段的加速曲线（easeIn，尾巴越来越快）
    const midW = Math.min(innerWidth, innerHeight) * 0.75; // 球面画法装得下的最大方画幅（globe 的 budget）
    const midRect: Rect = { left: (innerWidth - midW) / 2, top: (innerHeight - midW) / 2, width: midW, height: midW };
    const settle = inRing ? 0 : smoothstep(0.62, 0.76, m);
    const rect: Rect | null = inRing
      ? mixRect(fullRect(), restQ, wrap)
      : m <= 0 ? rest
      : m >= 0.76 ? null
      : settle > 0 ? mixRect(midRect, fullRect(), settle)
      : mixRect(rest, midRect, rush);
    // 球面量：冲段一路是球（s=1），大气纱罩住才在纱后归零（0.6–0.66）；
    // ring 段反过来，纸在收拢的后半程重新裹回球面（比画幅收拢稍晚起步、稍早完成）
    const s = inRing ? smoothstep(0.2, 0.5, ring) : 1 - smoothstep(0.6, 0.66, m);
    // 俯冲的银河陪跑：地球页自己的那份满幅银河（GL，贴在镜头上）+ 画幅外续接的那份（#dive，2D），
    // 冲段一起往后飞（同一个 zoom，里外接得上），进大气层随纱淡掉（0.5–0.62）。
    // 地球页（m=0）#dive 还在 GL 纸底之下不用画；clip 一合它才落到纸上
    const diveZoom = 1 + 1.5 * rush;
    layers.setDiveZoom(diveZoom);
    // 冲段把 GL 纸面淡出：画幅角上不能留一块不透明的 GL 纸（盖住 #ambient 的暖晕，画幅一放大就是一块「方板」）；
    // 淡出后画幅里外都是 body 纸 + 暖晕，球影照旧。hold（m=0）与品牌段照旧要纸
    layers.setPaperDim(inRing ? 1 : 1 - smoothstep(0.05, 0.25, m));
    const gf = smoothstep(0.9, 0.985, tl) * (1 - smoothstep(0.5, 0.62, m));
    layers.setGlobeSkyFade(gf);
    diveSky.draw(!inRing && m > 0 ? gf : 0, time, diveZoom);
    const veilOp = inRing ? 0 : smoothstep(0.5, 0.62, m) * (1 - smoothstep(0.78, 0.95, m));
    veil.el.style.opacity = String(veilOp);
    veil.draw(veilOp, inRing ? 0 : m, time); // 云雾只认 m：穿段掠过、揭幕散开，停半途按墙钟慢漂
    // 球（连同裹在球面的地图）在环散开前淡出：品牌墙上不呈现地球
    const globeAlpha = ballAlpha * (1 - smoothstep(0.55, 0.85, ring));
    setLive(isLive);
    map.globe.alpha = globeAlpha;
    const drawMap = mapReady && globeAlpha > 0.001;
    if (drawMap) {
      if (inRing) map.poseBetween(1 - wrap); // 相机从全景退回球的正面取景
      // 俯冲：冲段相机压向球心（zoom<1，球里的中国大陆跟着膨胀），穿段从压近的取景一路补间回全景
      else if (!isLive) map.poseBetween(smoothstep(0.62, 0.8, m), 1 - 0.45 * rush);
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
      map.update(dt, time, s, isLive);
    }

    // ---------- 画 ----------
    if (inJourney) {
      renderer.autoClear = true;
      renderer.render(journey.scene, journey.camera);
    }
    if (inLayers) {
      renderer.autoClear = !inJourney; // 旅程没画时由这一遍清屏
      if (drawMap) {
        // 球夹在两遍之间：前排 logo 压在它上面、后排被它挡住（凝现的前半程不写深度，后排 logo 不会突然消失）
        layers.renderSplit(() => map.draw(rect, s, ballAlpha >= 0.5 ? ringDepth : null, false));
      } else {
        renderer.render(layers.scene, layers.camera);
      }
    } else if (inRing) {
      // 地图 → 品牌墙：纸底回来垫住收拢的画幅，球夹在两遍之间交给环。球淡出后两遍照画——
      // 正片叠底的 logo 要压在第 0 层垫好的实心纸上，中间那一遍空着就是了
      renderer.autoClear = true;
      layers.renderSplit(() => {
        if (drawMap) map.draw(rect, s, globeAlpha >= 0.5 ? ringDepth : null, false);
      });
    } else if (waiting) {
      renderer.clear();
    } else if (drawMap && m >= 0.62) {
      // 纱罩满之后到铺满：画幅里只剩地图（球面量已在纱后归零）。旅程段永远不归这里——地图在后台建好之后
      // 也不能盖到旅程上（之前写成「有盒子就画」，旅程段每一帧都是「先画银河、再清屏画一张平铺的地图」，踩过）
      map.draw(isLive ? null : rect, s, null, true);
    }
    renderer.autoClear = true;

    // ---------- 纸上的东西 ----------
    // ring 段的「展开程度」倒着走，前半程（0–0.55）画幅收拢、圆角回圆，裹完就撤（clip 与投影都不要了，
    // 后半程环要散开上墙）；到站正好退成无卡（球已淡出，环与字直接落在纸面上）
    // 冲段的画幅裁剪加一圈余量：球影（球面画法的影遍伸出盘外约 0.2r）不被裁出方痕，纸底在这一圈里随
    // paperDim 过渡回 body 纸——正是地球页「纸 + 影 + 球」的构图跟着画幅一起长大。铺满段（settle）与 ring 照旧
    const paintRect = !inRing && settle <= 0 && rect ? shrinkRect(rect, 1.16) : rect;
    paint(paintRect, inRing ? 1 - wrap : m, inRing || settle > 0 ? 1 : 0);
    const lineKey = lines.map((a) => a.toFixed(3)).join(',');
    if (lineKey !== shownLines) { shownLines = lineKey; overlay.setLines(lines); }

    if (pos >= J) {
      copyHidden = false;
      // 文案跟着光点落地才出来
      const gate = smoothstep(FLY_END, 1, r) * (1 - smoothstep(0, 0.25, m));
      // 章节清单：开场由时间淡入（与原个人段同一支），跟着光点落地进来；到合作品牌前淡出。
      // 长镜头播到哪一章，哪一行全墨、其余淡——清单本身就是进度
      const intro = reduced ? 1 : smoothstep(0.25, 0.9, layersTime);
      const listO = intro * gate * (1 - smoothstep(0.74, 0.79, tl));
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
          const b = i === 1 ? 0.42 : ORG_PAGE;
          beat = clamp01((tl - a) / (b - a));
        }
        const kOn = Math.round(ts.k.length * clamp01(beat / 0.55));
        const bOn = Math.round(ts.b.length * clamp01((beat - 0.45) / 0.55));
        if (kOn !== ts.kOn) { ts.kOn = kOn; for (let j = 0; j < ts.k.length; j++) ts.k[j].style.opacity = j < kOn ? '1' : '0'; }
        if (bOn !== ts.bOn) { ts.bOn = bOn; for (let j = 0; j < ts.b.length; j++) ts.b[j].style.opacity = j < bOn ? '1' : '0'; }
      });
      // 合作品牌：环散开过半、球淡出之后整块（小字/大字/英文小字）才淡入（0.75–0.94），
      // 到站（ring ≥ 0.95）起打（墙钟 1.7s 打得完）；往回滚随 ring 整块淡出。
      // 打过就不重打（与章 0 一致）；不接事件
      const brandO = smoothstep(0.75, 0.94, ring);
      brandEl.style.setProperty('--o', brandO.toFixed(3));
      brandEl.style.setProperty('--y', `${((1 - brandO) * 36).toFixed(1)}px`);
      brandEl.style.visibility = brandO > 0.002 ? 'visible' : 'hidden';
      if (!brandType.started && ring >= 0.95) { brandType.started = true; brandType.acc = 0; }
      if (brandType.started) brandType.acc += dt;
      const brandBeat = brandType.started ? clamp01(brandType.acc / 1.7) : 0;
      const brandOn = Math.round(brandType.chars.length * brandBeat);
      if (brandOn !== brandType.on) {
        brandType.on = brandOn;
        for (let j = 0; j < brandType.chars.length; j++) brandType.chars[j].style.opacity = j < brandOn ? '1' : '0';
      }
      const brandCaps = Math.round(clamp01((brandBeat - 0.8) / 0.2) * 100) / 100;
      if (brandCaps !== brandType.capsOn) { brandType.capsOn = brandCaps; brandCapsEl.style.opacity = String(brandCaps); }
      // 收口节拍：英文小字落定（beat 1.0）停半拍 → 钩子 → 再半拍 → 按钮（墙钟继续走，beat 可以超过 1）
      const bb = brandType.started ? brandType.acc / 1.7 : 0;
      const brandHook = Math.round(clamp01((bb - 1) / 0.25) * 100) / 100;
      if (brandHook !== brandType.hookOn) { brandType.hookOn = brandHook; brandHookEl.style.opacity = String(brandHook); }
      const brandCta = Math.round(clamp01((bb - 1.15) / 0.25) * 100) / 100;
      if (brandCta !== brandType.ctaOn) { brandType.ctaOn = brandCta; brandCtaEl.style.opacity = String(brandCta); }
    } else if (!copyHidden) {
      copyHidden = true;
      copyEls.forEach((el) => { el.style.setProperty('--o', '0'); el.style.visibility = 'hidden'; });
    }

    // 高亮跟着页序走：三层故事（个人/业务/组织都在里面）亮 01 业务介绍；摊开亮 02 地图；ring 段与品牌墙亮 03
    const navOn = pos < J ? -1 : inRing || pos >= totalSpan() - 1 ? 2 : m > 0.5 ? 1 : 0;
    if (navOn !== shownNav) {
      shownNav = navOn;
      navEls.forEach((a, i) => a.classList.toggle('on', i === navOn));
    }

    // 旅程第 1 页的「往下滚」只在不自动旅程时出现（这一趟会自己出发，提示就成了噪音；被取消后照旧显示）
    const hint =
      Math.max((1 - smoothstep(0, 0.03, sg.journey)) * (AUTO_PLAY && jAuto ? 0 : 1),
        pos >= J ? hintFade(tl) * smoothstep(FLY_END, 1, r) : 0);
    // 地球页的提示只在不自动俯冲时出现（这一趟会自己出发，提示「往下滚」就成了噪音；拖过地球、
    // 降级模式这些手动路径照旧显示）
    const hint2 = Number(mapReady) * smoothstep(0.985, 1, tl) * (1 - smoothstep(0, 0.06, m)) * (AUTO_PLAY && !diveFired ? 0 : 1);
    // 阅读城市详情时，上滑只滚动面板，收起面板后再提示翻去品牌墙。
    hint3V = dampTo(hint3V, isLive && !map.ui?.panelOpen ? 1 : 0, dt, 4.5);
    const hintKey = `${hint.toFixed(2)}|${hint2.toFixed(2)}|${hint3V.toFixed(2)}`;
    if (hintKey !== shownHint) {
      shownHint = hintKey;
      hintEl.style.opacity = hint.toFixed(3);
      hintEl.style.visibility = hint > 0.01 ? 'visible' : 'hidden';
      hint2El.style.opacity = hint2.toFixed(3);
      hint2El.style.visibility = hint2 > 0.01 ? 'visible' : 'hidden';
      hint3El.style.opacity = hint3V.toFixed(3);
      hint3El.style.visibility = hint3V > 0.01 ? 'visible' : 'hidden';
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

  document.addEventListener('visibilitychange', () => { clock.oldTime = performance.now(); });

  if (debug) {
    (globalThis as unknown as { __dbg: unknown }).__dbg = {
      THREE, renderer, journey, layers, map, scroll, clock, bootMap, intro,
      get pos() { return scroll.pos; }, get live() { return live; }, get mapReady() { return mapReady; },
      ballAt, segmentsAt, posAt, stops, layerPits, rideWarp, totalSpan, divePit, DIVE_DUR, DIVE_PIT_A, DIVE_PIT_SIGMA,
    };
  }
}
