import { clamp01, parseT, sectionRest } from '../layers/story';

// 一页的滚动：按页翻。body 不滚；滚轮一格 = 翻一页，按固定时长补间到下一个停靠点（距离越长越慢、有上限）——
// 页与页之间的衔接动画不跟着手的速度走，每次都按同一个速度完整播完。真值只有 window.scrollY；
// 三段（旅程 → 接力 → 三层）加一个停顿段、一段展开，全部从这一个位置派生。
// 三层合成一页：中间三拍（个人/业务/组织）只有一页停靠，到合作品牌的一翻是带减速坑的长镜头（见 layerPits）。
// 停在地图上时滚轮与触摸交给地图（缩放、旋转）；往上滚就回到上一页（聚焦着某座城时先退回全景）。

// 触控板一小步只有几到几十像素：凑够这么多才算一步（鼠标一格 100+，一下就够）
const STEP_PX = 50;
// 两次滚轮隔了这么久就算新一串（触控板惯性是一串一串来的）
const GESTURE_GAP = 250;

// 各段长度（单位：屏）。旅程与三层各自仍是原来的 6 屏；接力 2 屏——旅程末尾到「个人」的衔接要长、要看得清；
// 地球在环里停一停可以拖着转；展开 1.6 屏
export const SEGS = { journey: 6, relay: 2, layers: 6, hold: 0.6, morph: 1.6 } as const;
export type SegName = keyof typeof SEGS;

export interface SegmentAt {
  journey: number; // 旅程段的进度 0..1
  relay: number; // 接力段的进度 0..1
  layers: number; // 三层段的进度 0..1
  hold: number; // 停顿段的进度 0..1
  morph: number; // 展开段的进度 0..1
}

export const vh = () => Math.max(1, innerHeight);

/** 可滚动的总长度（px）：等于各段长度之和，取整——scrollY 只会是整数，滚到底时位置要正好等于它（地图才算铺满） */
export const totalSpan = () => Math.round((SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold + SEGS.morph) * vh());
/** 轨道元素的高度：可滚动的长度加一屏 */
export const trackHeight = () => totalSpan() + vh();

/** 各段起点的滚动位置（px）。都取整：scrollY 只会是整数，停靠点落在整数上，补间到位时才不会多出一丝、滑进下一段（竖屏 844 高时 14.6 屏是小数） */
export const segStart = {
  journey: () => 0,
  relay: () => Math.round(SEGS.journey * vh()),
  layers: () => Math.round((SEGS.journey + SEGS.relay) * vh()),
  hold: () => Math.round((SEGS.journey + SEGS.relay + SEGS.layers) * vh()),
  morph: () => Math.round((SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold) * vh()),
};

const seg = (x: number, a: number, b: number) => (a === b ? (x < a ? 0 : 1) : clamp01((x - a) / (b - a)));

/** 滚动位置 → 各段进度（起点同样取整，和 segStart 一致） */
export function segmentsAt(pos: number, h = vh()): SegmentAt {
  const r = (screens: number) => Math.round(screens * h);
  const a = r(SEGS.journey), b = r(SEGS.journey + SEGS.relay), c = r(SEGS.journey + SEGS.relay + SEGS.layers), d = r(SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold);
  return {
    journey: seg(pos, 0, a),
    relay: seg(pos, a, b),
    layers: seg(pos, b, c),
    hold: seg(pos, c, d),
    morph: seg(pos, d, r(SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold + SEGS.morph)), // 终点与 totalSpan() 同样取整
  };
}

const STARTS: Record<SegName, number> = {
  journey: 0,
  relay: SEGS.journey,
  layers: SEGS.journey + SEGS.relay,
  hold: SEGS.journey + SEGS.relay + SEGS.layers,
  morph: SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold,
};
const LENGTHS: Record<SegName, number> = SEGS;

/** 「到某一段的某个进度」→ 滚动位置（?at=、导航与键盘落点用），取整 */
export function posAt(name: SegName, t: number, h = vh()): number {
  return Math.round((STARTS[name] + LENGTHS[name] * clamp01(t)) * h);
}

// 页（滚轮、键盘、导航都停在它们上面）在各段里的进度：
//   旅程 4 页：开场 / 看见一个人 / 从一个一个被找到到组织因此年轻（中间在交汇停一停，见 CROSS_T）/ 22 年·500+·10,000+ 的全貌
//   三层两页：个人（主角还在地面上，接力光点的落点）→ 一翻长镜头（在业务的展示点放慢一拍，见 layerPits）→
//   组织（sectionRest(2)：组织的动作播完、03 亮起，在这里停住等手动翻页）→ 合作品牌、地图各自一页
const JOURNEY_PAGES = [0, 0.18, 0.62, 0.95];
// 旅程第 3 页是一口气翻过去的：正好在中点的「交汇」放慢这么久——两条带怎么叠在一起要看清，但不再单独算一页。
// 放慢不是停住：过交汇的那一小步（占这一翻路程的 CROSS_DRIFT）以恒定慢速挪过去，前后两段再把速度接上——一个平滑的减速坑
const CROSS_T = 0.4;
const CROSS_HOLD = 650;
const CROSS_DRIFT = 0.05;
// 旅程末尾 → 个人那一翻至少走这么久：接力里镜头要纵深进银河、停一停、再拉远（见 main.ts 的接力段）
const RELAY_DUR = 4.6;
const PERSON_PAGE = 0.06;
// 三层：个人 → 组织的一翻是长镜头，至少走这么久——俯冲、平面、长楼、业务的顿拍、组织落定都要看得清
const LAYERS_DUR = 6.8;
// 组织 → 合作品牌这一翻（升轴、进环）至少走这么久：它不再搭长镜头的车，自己也要从容
const LAYERS_STEP_DUR = 2.6;
// 长镜头的减速坑（业务的展示点）：坑附近的时间密度倍数与宽度（占这一翻的比例）。
// 放慢不是停住：位置对时间的导数在坑附近变小，前后用一条平滑的密度曲线接起来（见 rideWarp）
const PIT_A = 4.6;
const PIT_SIGMA = 0.085;

/** 全部停靠点（px），从小到大。三层两页：个人（PERSON_PAGE）、组织（sectionRest(2)，播完停住等翻页）；
 *  合作品牌停在展开段的起点（停顿段里画面不变，不必单独停）；最后一页是地图 */
export function stops(): number[] {
  const J = segStart.relay(), L0 = segStart.layers(), L = segStart.hold() - L0;
  return [
    ...JOURNEY_PAGES.map((t) => Math.round(t * J)),
    Math.round(L0 + PERSON_PAGE * L),
    Math.round(L0 + sectionRest(2) * L),
    segStart.morph(),
    totalSpan(),
  ];
}

/** 三层各章的展示点（px）：「业务」是长镜头的减速坑（见 rideWarp），「组织」同时是停靠页（stops()[5]）。
 *  导航 02/03 也落在它们上面 */
export function layerPits(): number[] {
  const L0 = segStart.layers(), L = segStart.hold() - L0;
  return [Math.round(L0 + sectionRest(1) * L), Math.round(L0 + sectionRest(2) * L)];
}

/** p 落在哪一页（最后一个不大于 p 的停靠点的序号；在两页之间算前一页） */
const pageAt = (list: number[], p: number): number => {
  let i = 0;
  while (i < list.length - 1 && list[i + 1] <= p + 1) i++;
  return i;
};

/** 补间的缓动：两头都软，起速比三次方的快一点（不然翻页开头像没反应），尾巴长（阻尼感） */
const ease = (k: number): number => (1 - Math.cos(Math.PI * clamp01(k))) / 2;

/** 起步缓动：从速度 0 加速到归一化斜率 s（终点不停，正好接到慢行段的速度上） */
const easeInto = (k: number, s: number): number => {
  const x = clamp01(k);
  return (3 - s) * x * x + (s - 2) * x * x * x;
};
/** 收尾缓动：以归一化斜率 s 起步（慢行段交过来的速度），减速到终点停住 */
const easeOutOf = (k: number, s: number): number => 1 - easeInto(1 - clamp01(k), s);

/**
 * 长镜头的时间密度（减速坑）：在坑附近「每走一寸画面花更多时间」，位置对时间的导数变小、但不停。
 * 返回 已缓动的时间 e∈0..1 → 位置比例 x∈0..1 的单调映射，两头仍是 0 与 1。
 * 做法：在位置轴上铺一条密度（1 + 每个坑一朵高斯），积出「时间随位置」的累积，再反过来查表。
 * 正着翻、倒着翻都用同一条曲线（坑的位置按区间归一化算），所以倒放的节奏一样。导出供验收直接验曲线
 */
export function rideWarp(from: number, to: number, pits: number[]): (e: number) => number {
  const dist = to - from;
  const N = 256;
  const xs: number[] = [];
  const w: number[] = [];
  for (let i = 0; i <= N; i++) {
    const x = i / N;
    let density = 1;
    for (const p of pits) {
      const u = dist === 0 ? 0 : (p - from) / dist;
      const d = (x - u) / PIT_SIGMA;
      density += PIT_A * Math.exp(-d * d);
    }
    xs.push(x);
    w.push(density);
  }
  const acc: number[] = [0];
  for (let i = 1; i <= N; i++) acc.push(acc[i - 1] + ((w[i] + w[i - 1]) / 2) * (xs[i] - xs[i - 1]));
  const total = acc[N];
  return (e: number): number => {
    const t = clamp01(e) * total;
    let i = 1;
    while (i < N && acc[i] < t) i++;
    const span = acc[i] - acc[i - 1];
    return xs[i - 1] + (span > 0 ? ((t - acc[i - 1]) / span) * (xs[i] - xs[i - 1]) : 0);
  };
}

/** 进行中的补间：从 from 到 to、走 dur 毫秒；via = 中途过 at 那一小步放慢 hold 毫秒（enter/exit 是慢行段的进出口，前后两段各走 first / second 毫秒，s1/s2 是两段起收的接速斜率）；
 *  warp = 长镜头的时间密度（三层页 ↔ 合作品牌的一翻，在业务/组织的展示点附近放慢，见 rideWarp） */
interface Anim {
  from: number;
  to: number;
  t0: number;
  dur: number;
  via?: { at: number; hold: number; first: number; second: number; enter: number; exit: number; s1: number; s2: number };
  warp?: (e: number) => number;
}

export class Scroll {
  /** 全页进度 0..1 */
  t = 0;
  /** 当前滚动位置（px），每帧从 scrollY 读回 */
  pos = 0;
  pinned = false;
  private reduced: boolean;
  private cur = 0;
  /** 要去的停靠点（px）：补间没走完时它与 pos 不等 */
  target = 0;
  /** 进行中的补间：从 from 到 to，dur 毫秒 */
  private anim: Anim | null = null;
  private lockedUntil = 0;
  private touchStartY = 0;
  private touchLastY = 0;
  private touchScroll = 0;
  private touchV = 0;
  private touchLastT = 0;
  private touchOnGlobe = false;
  /** 这一划能在哪两页之间跟手 */
  private touchLo = 0;
  private touchHi = 0;
  /** 滚动停稳的时刻（0 = 还在动）：地图上滚轮归不归地图看它 */
  private restAt = 0;
  /** 上一格滚轮的时刻：地图上判断这一格是不是同一串滚动的尾巴 */
  private lastWheelAt = -1e9;
  /** 这一串滚轮累加的像素；这一串里有没有翻过页、什么时候翻的 */
  private wheelAcc = 0;
  private wheelEvents = 0;
  private stepFired = false;
  private lastStepAt = -1e9;
  /** 这一串滚轮最近 120ms 的量、以及它到过的峰值：用来分辨「还在接着滑」与「触控板的惯性尾巴」（越滚越小） */
  private wheelTrail: { t: number; d: number }[] = [];
  private wheelPeak = 0;
  /** 触控板/鼠标只给了一两像素的一格（Safari 的鼠标滚轮）：等一下看后面还有没有，没有也当一步 */
  private tinyTimer = 0;
  /** 停在地图上：滚轮与触摸不归滚动 */
  private atEnd: () => boolean;
  /** 已经在地图上时，这一下滚轮要不要离开地图回到故事（往上滚就回；聚焦中则先退回全景） */
  private leaveMap: (dy: number) => boolean;
  /** 地图还没建好之前不许走进展开段 */
  private limit: () => number;

  constructor(reduced: boolean, deps: { atEnd: () => boolean; leaveMap: (dy: number) => boolean; limit: () => number }) {
    this.reduced = reduced;
    this.atEnd = deps.atEnd;
    this.leaveMap = deps.leaveMap;
    this.limit = deps.limit;
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

    const param = parseT(new URLSearchParams(location.search).get('t'));
    const start = param ?? 0;
    this.pinned = param !== null;
    this.t = start;
    this.cur = this.target = start * totalSpan();
    scrollTo(0, this.cur);
    // 开场 0.6s 不许滚：先看见第一颗点亮
    this.lockedUntil = performance.now() + (reduced || this.pinned ? 0 : 600);
    if (start > 0) requestAnimationFrame(() => this.pinned && scrollTo(0, this.cur));

    // 滚轮用捕获阶段：停在地图上时先判断这一下归谁，再决定要不要放行给地图
    addEventListener('wheel', this.onWheel, { passive: false, capture: true });
    addEventListener('touchstart', this.onTouchStart, { passive: false });
    addEventListener('touchmove', this.onTouchMove, { passive: false });
    addEventListener('touchend', this.onTouchEnd, { passive: true });
    addEventListener('touchcancel', this.onTouchEnd, { passive: true });
  }

  /** 窗口尺寸变了：位置按比例留在原地 */
  reflow(): void {
    this.anim = null;
    this.cur = this.target = this.t * totalSpan();
    scrollTo(0, this.cur);
  }

  /** 钉在全页进度的某处（?at=）：不响应滚轮，帧循环按进度派生画面 */
  pin(t: number): void {
    this.pinned = true;
    this.lockedUntil = 0;
    this.t = clamp01(t);
    this.anim = null;
    this.cur = this.target = this.t * totalSpan();
    scrollTo(0, this.cur);
  }

  private release(): void {
    if (!this.pinned) return;
    this.pinned = false;
    this.cur = this.target = scrollY;
  }

  private onWheel = (e: WheelEvent): void => {
    let d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (e.deltaMode === 1) d *= 16;
    else if (e.deltaMode === 2) d *= innerHeight;
    const now = performance.now();
    // 这一格还属于刚才那一串滚动吗（触控板的惯性会一串一串地来）
    const gesturing = now - this.lastWheelAt < 600;
    const fresh = now - this.lastWheelAt > GESTURE_GAP;
    if (fresh) {
      this.wheelAcc = 0;
      this.wheelEvents = 0;
      this.stepFired = false;
      this.wheelTrail.length = 0;
      this.wheelPeak = 0;
    }
    this.lastWheelAt = now;
    this.wheelEvents++;
    this.wheelTrail.push({ t: now, d: Math.abs(d) });
    let recent = 0;
    for (let i = this.wheelTrail.length - 1; i >= 0 && this.wheelTrail[i].t > now - 120; i--) recent += this.wheelTrail[i].d;
    this.wheelPeak = Math.max(this.wheelPeak, recent);
    if (this.atEnd()) {
      // 刚滚到底、页面还在走，或者还是同一串滚动：往下的这几下吃掉，不交给地图——
      // 不然冲过来的最后几格、惯性尾巴会把地图一下缩出去；往上的是要回故事，照常
      if (d > 0 && (this.restAt === 0 || gesturing)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!this.leaveMap(d)) return; // 留在地图上：不拦，交给地图缩放
      // 离开地图：拦下这一下（地图不再收到），回到上一页
      e.preventDefault();
      e.stopPropagation();
      this.back();
      return;
    }
    e.preventDefault();
    this.release();
    if (now < this.lockedUntil) return;
    this.wheelAcc += d;
    if (Math.abs(this.wheelAcc) < STEP_PX) {
      // 只给了一两像素、后面又没有跟上来（一两下就没了，是鼠标不是触控板）：也当一步
      clearTimeout(this.tinyTimer);
      this.tinyTimer = window.setTimeout(() => {
        if (performance.now() - this.lastWheelAt < GESTURE_GAP || this.atEnd()) return;
        if (this.stepFired || this.wheelEvents > 3 || Math.abs(this.wheelAcc) < 0.5) return;
        this.stepFired = true;
        this.lastStepAt = performance.now();
        this.step(this.wheelAcc > 0 ? 1 : -1);
      }, GESTURE_GAP + 40);
      return;
    }
    clearTimeout(this.tinyTimer);
    // 同一串里（含触控板的惯性尾巴）只翻一页；停了 650ms 还在接着滑（量没衰减下去），才允许再翻
    if (this.stepFired && (now - this.lastStepAt < 650 || recent < 0.5 * this.wheelPeak)) return;
    this.stepFired = true;
    this.lastStepAt = now;
    this.wheelAcc = 0;
    this.step(d > 0 ? 1 : -1);
  };

  private max(): number {
    return Math.min(totalSpan(), this.limit());
  }

  private onTouchStart = (e: TouchEvent): void => {
    if (e.touches.length !== 1) return;
    if (this.atEnd()) return;
    const el = e.touches[0].target as HTMLElement | null;
    this.touchOnGlobe = !!el?.closest?.('#globeHit');
    if (this.touchOnGlobe) return;
    this.release();
    const y0 = scrollY;
    this.touchScroll = y0;
    // 跟手只在前后两页之间：从某一页往下一页拖，拖不过头
    const list = stops();
    const k = list.findIndex((p) => Math.abs(p - y0) <= 2);
    const i = k >= 0 ? k : pageAt(list, y0);
    this.touchLo = list[Math.max(0, k >= 0 ? k - 1 : i)];
    this.touchHi = list[Math.min(list.length - 1, i + 1)];
    this.touchStartY = this.touchLastY = e.touches[0].clientY;
    this.anim = null;
    this.cur = this.target = y0;
    this.touchV = 0;
    this.touchLastT = performance.now();
  };

  // 触摸 1:1 跟手（夹在前后两页之间）
  private onTouchMove = (e: TouchEvent): void => {
    if (e.touches.length !== 1 || this.touchOnGlobe || this.atEnd()) return;
    e.preventDefault();
    if (performance.now() < this.lockedUntil) return;
    const y = e.touches[0].clientY;
    const now = performance.now();
    const dt = (now - this.touchLastT) / 1000;
    if (dt > 0) this.touchV = (this.touchLastY - y) / dt;
    this.touchLastY = y;
    this.touchLastT = now;
    this.cur = this.target = Math.min(Math.max(this.touchScroll + (this.touchStartY - y), this.touchLo, 0), this.touchHi, this.max());
    scrollTo(0, this.cur);
  };

  // 松手：拖过一成屏、或者划得够快，就翻到那一页；否则回到出发的那一页
  private onTouchEnd = (): void => {
    if (this.touchOnGlobe) {
      this.touchOnGlobe = false;
      return;
    }
    const list = stops();
    const moved = this.cur - this.touchScroll;
    const forward = moved > 0.12 * innerHeight || this.touchV > 600;
    const back = moved < -0.12 * innerHeight || this.touchV < -600;
    const k = pageAt(list, this.touchScroll);
    const atPage = Math.abs(list[k] - this.touchScroll) <= 2;
    let dest: number;
    if (forward) dest = list[Math.min(k + 1, list.length - 1)];
    else if (back) dest = list[Math.max(0, atPage ? k - 1 : k)];
    else dest = Math.abs(this.cur - list[k]) <= Math.abs(this.cur - (list[k + 1] ?? Infinity)) ? list[k] : list[k + 1];
    this.animateTo(dest, 0.45);
  };

  /** 补间到一个位置：从当前所在处出发，按时长走完（距离越长越慢，有上限）——不跟手的速度走 */
  goTo(pos: number): void {
    this.pinned = false;
    this.animateTo(pos);
  }

  /** 直接改滚动位置（画面拖拽）：立刻到位——跟手的输入用 */
  seek(t: number): void {
    this.pinned = false;
    this.anim = null;
    this.cur = this.target = clamp01(t) * totalSpan();
    scrollTo(0, this.cur);
  }

  /** 往回翻一页（在地图上往上滚：回到故事） */
  back(): void {
    this.release();
    this.step(-1);
  }

  /** 翻一页：以当前目标为基准找下一个停靠点。最多领先当前位置两页——连着滚也不能把衔接动画跳过去 */
  private step(dir: 1 | -1): void {
    const list = stops();
    const n = list.length;
    const ti = pageAt(list, this.target);
    const ci = pageAt(list, this.cur);
    const ni = dir > 0 ? Math.min(ti + 1, n - 1) : Math.max(ti - 1, 0);
    // 到头了
    if (ni === ti && ((dir > 0 && this.target >= list[n - 1] - 1) || (dir < 0 && this.target <= 1))) return;
    if (Math.abs(ni - ci) > 2) return;
    this.animateTo(list[ni]);
  }

  private animateTo(pos: number, minDur = 0.7): void {
    const dest = Math.min(Math.max(pos, 0), this.max());
    const dist = Math.abs(dest - this.cur);
    if (dist < 1 || this.reduced) {
      this.anim = null;
      this.cur = this.target = dest;
      scrollTo(0, dest);
      return;
    }
    // 时长（秒）：一页 1.5s 上下，越长越慢，2.6s 封顶；跨过接力那一段（旅程末 → 个人）和展开（→ 地图）再从容些
    const lo = Math.min(this.cur, dest), hi = Math.max(this.cur, dest);
    let dur = Math.min(2.6, Math.max(minDur, 1.0 + 0.5 * (dist / vh())));
    if (hi > segStart.relay() && lo < segStart.layers()) dur = Math.max(dur, RELAY_DUR);
    else if (hi > segStart.morph() && lo < totalSpan()) dur = Math.max(dur, 2.4);
    // 三层合成一页：个人页 ↔ 组织页这一翻是长镜头，在业务的展示点附近放慢一拍但不停（倒着翻同样成立）；
    // 组织页是停靠点，播完停住——组织 ↔ 品牌、以及三层段里其余的短跳（导航 02 等）不搭车，但自己也走从容些。
    // 起点不在三层段里的（键盘跨段跳）不吃这套，照旧走最快的路
    let warp: Anim['warp'];
    const pits = layerPits();
    if (lo >= segStart.layers() - 1 && hi <= segStart.morph() + 1 && lo < pits[0] - 1 && hi > pits[0] + 1) {
      dur = LAYERS_DUR;
      warp = rideWarp(lo, hi, [pits[0]]);
    } else if (lo >= segStart.layers() - 1 && hi <= segStart.morph() + 1) {
      dur = Math.max(dur, LAYERS_STEP_DUR);
    }
    this.target = dest;
    // 旅程里跨过「交汇」的那一翻（看见一个人 → 组织因此年轻，连着的一页）：前后两段按路程分时长，
    // 中间过交汇的那一小步放慢但不停住（减速 → 慢行 → 再加速；慢行窗以交汇为中心、越不出这一翻的两头）。
    // 往回翻同样放慢；一步跨出旅程的（导航、键盘跳远页）不停
    let via: Anim['via'];
    const cross = Math.round(CROSS_T * segStart.relay());
    if (lo < cross - 1 && hi > cross + 1 && hi <= segStart.relay()) {
      const first = Math.abs(cross - this.cur) / dist;
      const firstMs = dur * 1000 * first;
      const secondMs = dur * 1000 * (1 - first);
      const d = Math.min(CROSS_DRIFT * dist, 2 * (cross - lo), 2 * (hi - cross));
      const enter = dest >= this.cur ? cross - d / 2 : cross + d / 2; // 慢行段的进出口：顺着这一翻的方向过交汇
      const exit = dest >= this.cur ? cross + d / 2 : cross - d / 2;
      const slowV = d / CROSS_HOLD; // 慢行速度（px/ms）：前后两段的接速斜率都按它算，交接处不硌
      const s1 = Math.min(1, (slowV * firstMs) / Math.max(1, Math.abs(enter - this.cur)));
      const s2 = Math.min(1, (slowV * secondMs) / Math.max(1, Math.abs(dest - exit)));
      via = { at: cross, hold: CROSS_HOLD, first: firstMs, second: secondMs, enter, exit, s1, s2 };
    }
    this.anim = { from: this.cur, to: dest, t0: performance.now(), dur: dur * 1000, via, warp };
  }

  /** 这一翻中途放慢的锚点（交汇处，px）；不放慢就是 null——验收看 */
  get pauseAt(): number | null {
    return this.anim?.via?.at ?? null;
  }

  /** 这一翻是不是三层长镜头（带减速坑的那翻，个人页 ↔ 组织页）——验收看 */
  get riding(): boolean {
    return !!this.anim?.warp;
  }

  update(_dt: number): void {
    if (this.pinned) {
      this.pos = this.t * totalSpan();
      return;
    }
    const a = this.anim;
    if (this.reduced || !a) {
      this.cur = this.target;
    } else {
      const el = performance.now() - a.t0;
      const v = a.via;
      if (v) {
        // 前半（收尾加速到慢行速度）→ 慢行（过交汇，匀速、不停）→ 后半（从慢行速度减速到停）
        if (el < v.first) this.cur = a.from + (v.enter - a.from) * easeInto(el / v.first, v.s1);
        else if (el < v.first + v.hold) this.cur = v.enter + (v.exit - v.enter) * ((el - v.first) / v.hold);
        else this.cur = v.exit + (a.to - v.exit) * easeOutOf((el - v.first - v.hold) / v.second, v.s2);
      } else {
        const e = ease(el / a.dur);
        this.cur = a.from + (a.to - a.from) * (a.warp ? a.warp(e) : e);
      }
      if (el >= a.dur + (v?.hold ?? 0)) {
        this.cur = a.to;
        this.anim = null;
      }
    }
    if (this.cur === this.target) {
      if (this.restAt === 0) this.restAt = performance.now();
    } else {
      this.restAt = 0;
    }
    scrollTo(0, this.cur);
    this.pos = scrollY;
    this.t = clamp01(this.pos / totalSpan());
  }
}
