import { FLOORS_DONE_P3, SECTIONS, clamp01, parseT, sectionRest } from '../layers/story';

// 一页的滚动：按页翻。body 不滚；滚轮一格 = 翻一页，按固定时长补间到下一个停靠点（距离越长越慢、有上限）——
// 页与页之间的衔接动画不跟着手的速度走，每次都按同一个速度完整播完。真值只有 window.scrollY；
// 三段（旅程 → 接力 → 三层）加一个停顿段、一段展开，全部从这一个位置派生。
// 三层合成一页：中间三拍（个人/业务/组织）只有一页停靠，到合作品牌的一翻是带减速坑的长镜头（见 layerPits）。
// 停在地图上时滚轮与触摸交给地图（缩放、旋转）；往上滚就回到上一页（聚焦着某座城时先退回全景）。
// 简历样本 / 留资卡开着时（弹层闸）：滚轮与触摸先归卡内的可滚内容；读到头再往下滚只吃掉、什么都不做
// ——「再滑一下关卡」会连着把品牌墙翻出来，误触。关卡走 × / 遮罩 / Esc，到顶往上滚攒够一步也算。
// 城市面板开着时滚轮落在面板里同理：归面板，到头吃掉，怎么滚都不翻页、不退全景。

// 触控板一小步只有几到几十像素：凑够这么多才算一步（鼠标一格 100+，一下就够）
const STEP_PX = 50;
// 两次滚轮隔了这么久就算新一串（触控板惯性是一串一串来的）
const GESTURE_GAP = 250;

// 各段长度（单位：屏）。旅程与三层各自仍是原来的 6 屏；接力 2 屏——旅程末尾到「个人」的衔接要长、要看得清；
// 地球停一停可以拖着转（hold 的终点就是地球页）；展开（morph）1.6 屏是从太空俯冲到中国的那一翻——
// 球长大、摊平成地图、相机从正上方压下来（DIVE_DUR + 减速坑，见 animateTo）；ring 是地图 → 品牌墙的一翻
// （地图收拢重新裹回球、球缩小淡出、环聚拢后散开上墙，见 main.ts 的 ring 段）
export const SEGS = { journey: 6, relay: 2, layers: 6, hold: 0.6, morph: 1.6, ring: 1.2 } as const;
export type SegName = keyof typeof SEGS;

export interface SegmentAt {
  journey: number; // 旅程段的进度 0..1
  relay: number; // 接力段的进度 0..1
  layers: number; // 三层段的进度 0..1
  hold: number; // 停顿段的进度 0..1
  morph: number; // 展开段的进度 0..1
  ring: number; // 地图 → 品牌墙这一翻的进度 0..1
}

export const vh = () => Math.max(1, innerHeight);

/** 可滚动的总长度（px）：等于各段长度之和，取整——scrollY 只会是整数，滚到底时位置要正好等于它（品牌墙才算停稳） */
export const totalSpan = () =>
  Math.round((SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold + SEGS.morph + SEGS.ring) * vh());
/** 轨道元素的高度：可滚动的长度加一屏 */
export const trackHeight = () => totalSpan() + vh();

/** 各段起点的滚动位置（px）。都取整：scrollY 只会是整数，停靠点落在整数上，补间到位时才不会多出一丝、滑进下一段（竖屏 844 高时 14.6 屏是小数） */
export const segStart = {
  journey: () => 0,
  relay: () => Math.round(SEGS.journey * vh()),
  layers: () => Math.round((SEGS.journey + SEGS.relay) * vh()),
  hold: () => Math.round((SEGS.journey + SEGS.relay + SEGS.layers) * vh()),
  morph: () => Math.round((SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold) * vh()),
  ring: () => Math.round((SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold + SEGS.morph) * vh()),
};

const seg = (x: number, a: number, b: number) => (a === b ? (x < a ? 0 : 1) : clamp01((x - a) / (b - a)));

/** 滚动位置 → 各段进度（起点同样取整，和 segStart 一致） */
export function segmentsAt(pos: number, h = vh()): SegmentAt {
  const r = (screens: number) => Math.round(screens * h);
  const a = r(SEGS.journey), b = r(SEGS.journey + SEGS.relay), c = r(SEGS.journey + SEGS.relay + SEGS.layers), d = r(SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold), e = r(SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold + SEGS.morph);
  return {
    journey: seg(pos, 0, a),
    relay: seg(pos, a, b),
    layers: seg(pos, b, c),
    hold: seg(pos, c, d),
    morph: seg(pos, d, e), // 终点 = 地图页（live 地图停在那）
    ring: seg(pos, e, r(SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold + SEGS.morph + SEGS.ring)), // 终点与 totalSpan() 同样取整
  };
}

const STARTS: Record<SegName, number> = {
  journey: 0,
  relay: SEGS.journey,
  layers: SEGS.journey + SEGS.relay,
  hold: SEGS.journey + SEGS.relay + SEGS.layers,
  morph: SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold,
  ring: SEGS.journey + SEGS.relay + SEGS.layers + SEGS.hold + SEGS.morph,
};
const LENGTHS: Record<SegName, number> = SEGS;

/** 「到某一段的某个进度」→ 滚动位置（?at=、导航与键盘落点用），取整 */
export function posAt(name: SegName, t: number, h = vh()): number {
  return Math.round((STARTS[name] + LENGTHS[name] * clamp01(t)) * h);
}

// 页（滚轮、键盘、导航都停在它们上面）在各段里的进度：
//   旅程 4 页：开场 / 看见一个人 / 从一个一个被找到到组织因此年轻（中间在交汇停一停，见 CROSS_T）/ 22 年·500+·10,000+ 的全貌
//   三层两页：个人（主角还在地面上，接力光点的落点）→ 一翻长镜头（途中两处放慢一拍，见 layerPits）→
//   组织（ORG_PAGE：整栋楼盖满、03 亮起，在这里停住等手动翻页）→ 地球（翻页途中楼退场、球凝现长大，见 main.ts）→
//   地图（摊平展开段的终点，live）→ 品牌墙（ring 段：地图收拢裹回球、球缩小淡出、环聚拢散开上墙）
const JOURNEY_PAGES = [0, 0.18, 0.62, 0.95];
// 旅程第 3 页是一口气翻过去的：正好在中点的「交汇」放慢这么久——两条带怎么叠在一起要看清，但不再单独算一页。
// 放慢不是停住：过交汇的那一小步（占这一翻路程的 CROSS_DRIFT）以恒定慢速挪过去，前后两段再把速度接上——一个平滑的减速坑
const CROSS_T = 0.4;
const CROSS_HOLD = 650;
const CROSS_DRIFT = 0.05;
// 旅程末尾 → 个人那一翻至少走这么久：接力里镜头要纵深进银河、停一停、再拉远（见 main.ts 的接力段）
const RELAY_DUR = 4.6;
const PERSON_PAGE = 0.06;
// 组织的停靠点：整栋楼盖满的位置。楼是平面（第 0 层）+ 4 层，第 4 层在组织段进度 FLOORS_DONE_P3 处长到位——
// 停在这里整栋楼已经立起来了（改前停在 sectionRest(2)，三层就停住，剩两层要等手动）
export const ORG_PAGE = SECTIONS[2].a + (SECTIONS[2].b - SECTIONS[2].a) * FLOORS_DONE_P3;
// 三层：个人 → 组织的一翻是长镜头，至少走这么久——俯冲、平面、业务的顿拍、平立交界的顿拍、楼逐层长满都要看得清
const LAYERS_DUR = 8;
// 组织 → 地球页这一翻（楼退场、球凝现）至少走这么久：它不再搭长镜头的车，自己也要从容
const LAYERS_STEP_DUR = 2.6;
// 地图 → 品牌墙这一翻至少走这么久：环聚拢的入场要走完 2.8s（GATHER_DUR），散开上墙还要跟在后面
const RING_DUR = 3.4;
// 地球页 ↔ 地图这一翻就是「从太空俯冲到中国」：给足时长；减速坑（DIVE_PIT）放在冲段结尾——
// 大气纱漫上来罩住全屏的那一下（换画法藏在纱后），顿一拍再揭。倒着翻（地图回地球页）走同一条曲线，节奏一样
export const DIVE_DUR = 5.2;
const DIVE_PIT = 0.56;
export const DIVE_PIT_A = 5.2;
export const DIVE_PIT_SIGMA = 0.08;
// 长镜头的减速坑：坑附近的时间密度倍数与宽度（占这一翻的比例）。停顿的时长 ∝ 深度×宽度（A×σ）。
// 放慢不是停住：位置对时间的导数在坑附近变小，前后用一条平滑的密度曲线接起来（见 rideWarp）
const PIT_A = 4.6;
const PIT_SIGMA = 0.085;
// 第二拍（平面 → 立体的交界）：离业务的坑只有 0.164，σ 用小一号的才不会和它糊成一段慢带；
// 深度按 A×σ 与业务坑相等配（6.5×0.06 ≈ 4.6×0.085）——两拍的停顿时长一样，不会一长一短
const ORG_PIT = 0.55;
const ORG_PIT_SIGMA = 0.06;
const ORG_PIT_A = 6.5;

/** 全部停靠点（px），从小到大。三层两页：个人（PERSON_PAGE）、组织（ORG_PAGE，楼盖满停住等翻页）；
 *  地球停在展开段起点（球停泊位，停顿段里画面不变，不必单独停）；地图停在 ring 段起点（live）；最后一页是品牌墙 */
export function stops(): number[] {
  const J = segStart.relay(), L0 = segStart.layers(), L = segStart.hold() - L0;
  return [
    ...JOURNEY_PAGES.map((t) => Math.round(t * J)),
    Math.round(L0 + PERSON_PAGE * L),
    Math.round(L0 + ORG_PAGE * L),
    segStart.morph(),
    segStart.ring(),
    totalSpan(),
  ];
}

/** 长镜头的两处减速坑（px）：「业务」的展示点（sectionRest(1)）、平面结束到立体起楼的交界（ORG_PIT——
 *  平面收笔、楼还没冒头，顿一下再让第一层长出来，像个人 → 业务之间那样给节奏）。
 *  导航 02 落在业务坑上；组织不再是坑，是停靠页（stops()[5]） */
export function layerPits(): number[] {
  const L0 = segStart.layers(), L = segStart.hold() - L0;
  return [Math.round(L0 + sectionRest(1) * L), Math.round(L0 + ORG_PIT * L)];
}

/** 俯冲的减速坑（px）：冲段结尾、大气纱罩满的那一带（m≈0.56）。验收对曲线做确定性断言用 */
export function divePit(): number[] {
  const m0 = segStart.morph();
  return [Math.round(m0 + DIVE_PIT * (segStart.ring() - m0))];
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
 * 正着翻、倒着翻都用同一条曲线（坑的位置按区间归一化算），所以倒放的节奏一样。导出供验收直接验曲线。
 * sigmas：每坑自己的宽度（不传全用 PIT_SIGMA）；amps：每坑自己的深度（不传全用 PIT_A）——
 * 两个坑离得近时，第二拍要窄一点、深一点，停顿时长（A×σ）才和第一拍一样
 */
export function rideWarp(from: number, to: number, pits: number[], sigmas?: number[], amps?: number[]): (e: number) => number {
  const dist = to - from;
  const N = 256;
  const xs: number[] = [];
  const w: number[] = [];
  for (let i = 0; i <= N; i++) {
    const x = i / N;
    let density = 1;
    pits.forEach((p, j) => {
      const u = dist === 0 ? 0 : (p - from) / dist;
      const d = (x - u) / (sigmas?.[j] ?? PIT_SIGMA);
      density += (amps?.[j] ?? PIT_A) * Math.exp(-d * d);
    });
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
 *  warp = 长镜头的时间密度（个人页 ↔ 组织页的一翻，在业务/平立交界的坑附近放慢，见 rideWarp） */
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
  /** 上一翻没播完时落下的那一指：只算一下，move/end 都吃掉，不接管跟手 */
  private touchGated = false;
  private touchScroll = 0;
  private touchV = 0;
  private touchLastT = 0;
  private touchOnGlobe = false;
  private touchOnPanel = false;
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
  /** 停在地图上：滚轮与触摸不归滚动（往上/停稳往下例外，见 onWheel/onTouchMove） */
  private atEnd: () => boolean;
  /** 地图上那一指的起点 y、以及是否已经触发「拖去品牌墙」 */
  private mapPinching = false;
  private mapTouchY = 0;
  private mapLeft = false;
  /** 已经在地图上时，这一下滚轮要不要离开地图回到故事（往上滚就回；聚焦中则先退回全景） */
  private leaveMap: (dy: number) => boolean;
  private mapReady: () => boolean;
  private layoutStops = stops();
  /** 弹层闸（简历样本 / 留资卡）：开着时滚轮与触摸先归卡内的可滚内容（sel 是那个 overflow:auto 的内容块），
   *  读到头再往下滚只吃掉（不关卡、不翻页）；到顶往上滚（或卡不超高、手势落在遮罩上）攒够一步才关卡回地图
   *  ——close 由 main.ts 接（简历顺带退回全景） */
  sheets: { sel: string; open: () => boolean; close: () => void }[] = [];
  /** 弹层闸吃下的往上的滚轮量（到顶再往上滚才关卡）：攒够一步，蹭一下不算 */
  private sheetAcc = 0;
  /** 刚用滚轮关掉弹层：同一串滚动的惯性尾巴全吃掉，收起动画里不再翻页 */
  private sheetHold = false;
  private touchOnSheet = false;

  /** 有弹层开着吗（键盘翻页的闸也用它） */
  get sheetOpen(): boolean {
    return this.sheets.some((s) => s.open());
  }

  /** 手势落在开着那张卡的可滚内容里、且内容还能朝手的方向滚（dir 1 = 往下滚）：归原生滚动 */
  private sheetTakes(e: Event, sel: string, dir: 1 | -1): boolean {
    const el = (e.target as HTMLElement | null)?.closest?.(sel) as HTMLElement | null;
    if (!el || el.scrollHeight <= el.clientHeight + 1) return false;
    return dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 1;
  }

  constructor(reduced: boolean, deps: { atEnd: () => boolean; leaveMap: (dy: number) => boolean; mapReady: () => boolean }) {
    this.reduced = reduced;
    this.atEnd = deps.atEnd;
    this.leaveMap = deps.leaveMap;
    this.mapReady = deps.mapReady;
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

  /** 切回静态页时交还浏览器原生滚动。 */
  dispose(): void {
    this.pinned = false;
    clearTimeout(this.tinyTimer);
    removeEventListener('wheel', this.onWheel, true);
    removeEventListener('touchstart', this.onTouchStart);
    removeEventListener('touchmove', this.onTouchMove);
    removeEventListener('touchend', this.onTouchEnd);
    removeEventListener('touchcancel', this.onTouchEnd);
  }

  /** 停靠点按新视口重新取整。用整页比例换算可能偏 1px，把正在聚焦的城市误判为已离开地图。 */
  reflow(): void {
    const index = this.layoutStops.findIndex(p => Math.abs(p - this.cur) < 1);
    this.layoutStops = stops();
    this.anim = null;
    this.cur = this.target = index >= 0 ? this.layoutStops[index] : this.t * totalSpan();
    this.t = this.cur / totalSpan();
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

  /** 开屏动画期间按住滚轮与触摸（滚轮/触摸的处理里都是先 preventDefault 再看锁，原生滚动不会漏）；
   *  开屏跳过或揭幕开始时由它自己 unlock。钉住模式（?at=）不锁 */
  lockFor(ms: number): void {
    if (this.pinned) return;
    this.lockedUntil = Math.max(this.lockedUntil, performance.now() + ms);
  }

  /** 立刻放开（开屏被跳过或开始揭走时） */
  unlock(): void {
    this.lockedUntil = 0;
  }

  private release(): void {
    if (!this.pinned) return;
    this.pinned = false;
    this.cur = this.target = scrollY;
  }

  private onWheel = (e: WheelEvent): void => {
    if (e.ctrlKey) return; // 浏览器缩放，包括触控板捏合
    let d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (e.deltaMode === 1) d *= 16;
    else if (e.deltaMode === 2) d *= innerHeight;
    const now = performance.now();
    // 这一格还属于刚才那一串滚动吗（触控板的惯性会一串一串地来）
    const gesturing = now - this.lastWheelAt < 600;
    const fresh = now - this.lastWheelAt > GESTURE_GAP;
    this.lastWheelAt = now;
    // 弹层（简历样本 / 留资卡）开着：内容还能朝手的方向滚就归它原生滚（不 preventDefault、不吃）；
    // 读到头再往下滚只吃掉、什么都不做——「再滑一下关卡」会连着把品牌墙翻出来，误触；
    // 到顶往上滚（或卡不超高、手势落在遮罩上）的这一串攒够一步才关卡回地图，站点的翻页规则不参与
    const sheet = this.sheets.find((s) => s.open());
    if (sheet) {
      if (fresh) this.sheetAcc = 0;
      if (this.sheetTakes(e, sheet.sel, d > 0 ? 1 : -1)) return;
      e.preventDefault();
      e.stopPropagation();
      if (d > 0) return;
      this.sheetAcc += d;
      if (-this.sheetAcc >= STEP_PX) {
        this.sheetAcc = 0;
        sheet.close();
        this.sheetHold = true;
      }
      return;
    }
    // 城市面板开着、滚轮落在面板里：归面板——内容还能朝手的方向滚就放行原生滚动（不拦），
    // 到头（或内容不超高）就吃掉。面板上怎么滚都不翻页、不退全景（此前一滑就直接翻去品牌墙、
    // 内容根本滚不了）；退出聚焦走 × / 点空白 / 在面板外的地图上滚
    const panel = (e.target as HTMLElement | null)?.closest?.('#panel') as HTMLElement | null;
    if (panel?.classList.contains('open')) {
      const can = d > 0 ? panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1 : panel.scrollTop > 1;
      if (!can) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    // 刚关卡的那一串还没散：惯性尾巴继续吃，隔出新一串（GESTURE_GAP，见 fresh）才交还翻页规则——
    // 「再下滑才进入品牌合作页」指的是下一串
    if (this.sheetHold) {
      if (!fresh) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      this.sheetHold = false;
    }
    if (fresh) {
      this.wheelAcc = 0;
      this.wheelEvents = 0;
      this.stepFired = false;
      this.wheelTrail.length = 0;
      this.wheelPeak = 0;
    }
    this.wheelEvents++;
    this.wheelTrail.push({ t: now, d: Math.abs(d) });
    let recent = 0;
    for (let i = this.wheelTrail.length - 1; i >= 0 && this.wheelTrail[i].t > now - 120; i--) recent += this.wheelTrail[i].d;
    this.wheelPeak = Math.max(this.wheelPeak, recent);
    if (this.atEnd()) {
      // 刚翻到地图、页面还在走，或者还是同一串滚动：往下的这几下先吃掉——
      // 不然冲过来的最后几格、惯性尾巴会立刻把品牌墙翻出来；停稳后的新一串往下滚才是真的要去品牌
      if (d > 0 && (this.restAt === 0 || gesturing)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (d > 0) {
        // 停稳了还往下滚：离开地图，翻去品牌墙那一页（地图收拢、环聚拢散开上墙的那一翻）
        e.preventDefault();
        e.stopPropagation();
        this.step(1);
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
    // 上一翻还没播完：这几格全部吃掉（连滚几下也只算已发出的那一下），不累积、不排队——
    // 播完之后的新一串才翻下一页，急性子连滚也不会把几页并成一跳
    if (this.anim) return;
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

  private onTouchStart = (e: TouchEvent): void => {
    // 弹层（简历样本 / 留资卡）开着：起手在卡内可滚内容里 → 整段手势归原生滚动（站点不接管）；
    // 起手在遮罩/卡头 → 这一指吃掉（点按关卡的 click 照常走，拖动不下传）
    const sheet = this.sheets.find((s) => s.open());
    if (sheet) {
      this.touchOnSheet = !!(e.touches[0].target as HTMLElement | null)?.closest?.(sheet.sel);
      if (!this.touchOnSheet) this.touchGated = true;
      return;
    }
    // 面板内起手就交给原生滚动，内容短或已滚到底也不触发整页翻页。
    this.touchOnPanel = !!(e.target as Element | null)?.closest?.('#panel.open');
    if (this.touchOnPanel) return;
    if (this.atEnd() && e.touches.length > 1) this.mapPinching = true;
    if (e.touches.length !== 1) return;
    this.mapPinching = false;
    if (this.atEnd()) {
      // 停在地图上：手势先交给地图（缩放、旋转）；往下拖够远再翻去品牌墙——起点记在这里，onTouchMove 里认
      this.mapTouchY = e.touches[0].clientY;
      this.mapLeft = false;
      return;
    }
    const el = e.touches[0].target as HTMLElement | null;
    this.touchOnGlobe = !!el?.closest?.('#globeHit');
    if (this.touchOnGlobe) return;
    // 上一翻还没播完：这一指只算一下（不重置补间、不接管跟手）——不然连划几下会一页页追着翻到底；
    // 播完之后的新一指才翻下一页
    if (this.anim) {
      this.touchGated = true;
      return;
    }
    this.touchGated = false;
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
    if (this.mapPinching || this.touchOnSheet || this.touchOnPanel) return;
    if (e.touches.length !== 1 || this.touchOnGlobe) return;
    if (this.touchGated) {
      // 被吃掉的那一指：拦下原生滚动，别让它和进行中的补间打架
      e.preventDefault();
      return;
    }
    if (this.atEnd()) {
      // 地图上往下拖：拖过一成屏就翻去品牌墙那一页（不跟手——地图自己的手势还在跑，两套跟手会打架）
      if (!this.mapLeft && this.mapTouchY - e.touches[0].clientY > 0.12 * innerHeight) {
        this.mapLeft = true;
        const list = stops();
        this.animateTo(list[list.length - 1], 0.7);
      }
      return;
    }
    e.preventDefault();
    if (performance.now() < this.lockedUntil) return;
    const y = e.touches[0].clientY;
    const now = performance.now();
    const dt = (now - this.touchLastT) / 1000;
    if (dt > 0) this.touchV = (this.touchLastY - y) / dt;
    this.touchLastY = y;
    this.touchLastT = now;
    // 没有地图时，品牌墙往回划不能露出空白的地图帧。松手时按手势距离直接回组织页。
    if (!this.mapReady() && this.touchScroll >= segStart.morph()) return;
    this.cur = this.target = Math.min(Math.max(this.touchScroll + (this.touchStartY - y), this.touchLo, 0), this.touchHi);
    scrollTo(0, this.cur);
  };

  // 松手：拖过一成屏、或者划得够快，就翻到那一页；否则回到出发的那一页
  private onTouchEnd = (e: TouchEvent): void => {
    if (this.mapPinching) {
      if (!e.touches.length) this.mapPinching = false;
      return;
    }
    if (this.touchOnSheet) { this.touchOnSheet = false; return; }
    if (this.touchOnPanel) { this.touchOnPanel = false; return; }
    if (this.touchOnGlobe) {
      this.touchOnGlobe = false;
      return;
    }
    // 被吃掉的那一指：不参与页间吸附，也别打断进行中的翻页
    if (this.touchGated) {
      this.touchGated = false;
      return;
    }
    // 地图上那一指（往下翻去品牌墙已触发或没到阈值）：不参与页间吸附，别把进行中的翻页打断
    if (this.mapLeft || this.atEnd()) {
      this.mapLeft = false;
      return;
    }
    const list = stops();
    const skipMap = !this.mapReady() && this.touchScroll >= segStart.morph();
    const moved = skipMap ? this.touchStartY - this.touchLastY : this.cur - this.touchScroll;
    const forward = moved > 0.12 * innerHeight || this.touchV > 600;
    const back = moved < -0.12 * innerHeight || this.touchV < -600;
    if (skipMap && !forward && !back) return;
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

  /** 翻一页：以当前目标为基准找下一个停靠点。上一翻没播完就不翻（滚轮连滚、tiny 补发、地图上的回翻
   *  都在 step 这一道闸上被拦住）——一翻完整走完，下一次滚动才接下一翻 */
  private step(dir: 1 | -1): void {
    if (this.anim) return;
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
    this.release(); // ?at= 钉住时用户一动手就放开（release 只在 pinned 时生效）：地图上滚去品牌墙、键盘跳页都走这里
    let dest = Math.min(Math.max(pos, 0), totalSpan());
    // 地球与地图都依赖地图资源。未就绪时直接跨过这两页，避免键盘、触摸或滚轮进入空场景。
    if (!this.mapReady() && Math.max(dest, this.cur) >= segStart.morph()) {
      if (dest >= segStart.morph()) dest = dest < this.cur ? stops()[5] : totalSpan();
      this.seek(dest / totalSpan());
      return;
    }
    const dist = Math.abs(dest - this.cur);
    if (dist < 1 || this.reduced) {
      this.anim = null;
      this.cur = this.target = dest;
      scrollTo(0, dest);
      return;
    }
    // 时长（秒）：一页 1.5s 上下，越长越慢，2.6s 封顶；跨过接力那一段（旅程末 → 个人）、俯冲（地球页 ↔ 地图）、
    // 环上墙（地图 → 品牌墙）再从容些
    const lo = Math.min(this.cur, dest), hi = Math.max(this.cur, dest);
    let warp: Anim['warp'];
    let dur = Math.min(2.6, Math.max(minDur, 1.0 + 0.5 * (dist / vh())));
    if (hi > segStart.relay() && lo < segStart.layers()) dur = Math.max(dur, RELAY_DUR);
    else if (hi > segStart.ring() && lo < totalSpan()) dur = Math.max(dur, RING_DUR);
    // 地球页 ↔ 地图：俯冲（见 DIVE_DUR），球开始摊平的那一带放慢一拍。只吃整翻（跨大半段）：
    // 刚跨过段起点的一小步（调试、?at 落点）不搭车，不然 20px 也要走满 5.2s
    else if (hi > segStart.morph() && lo < segStart.ring() && hi - lo > (segStart.ring() - segStart.morph()) * 0.6) {
      dur = Math.max(dur, DIVE_DUR);
      warp = rideWarp(lo, hi, divePit(), [DIVE_PIT_SIGMA], [DIVE_PIT_A]);
    }
    // 三层合成一页：个人页 ↔ 组织页这一翻是长镜头，途中两处放慢一拍但不停——业务的展示点、平面 → 立体的交界
    // （倒着翻同样成立）；组织页是停靠点，楼盖满停住——组织 ↔ 品牌、以及三层段里其余的短跳（导航 02 等）
    // 不搭车，但自己也走从容些。起点不在三层段里的（键盘跨段跳）不吃这套，照旧走最快的路
    const pits = layerPits();
    if (lo >= segStart.layers() - 1 && hi <= segStart.morph() + 1 && lo < pits[0] - 1 && hi > pits[0] + 1) {
      dur = LAYERS_DUR;
      warp = rideWarp(lo, hi, pits, [PIT_SIGMA, ORG_PIT_SIGMA], [PIT_A, ORG_PIT_A]);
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

  /** 这一翻是不是地球页 ↔ 地图的俯冲（带减速坑的那翻，全程在展开段里）——验收看 */
  get diving(): boolean {
    const a = this.anim;
    return (
      !!a?.warp &&
      Math.min(a.from, a.to) >= segStart.morph() - 1 &&
      Math.max(a.from, a.to) <= segStart.ring() + 1
    );
  }

  update(_dt: number): void {
    if (this.pinned) {
      this.pos = this.cur;
      // 钉住 = 停稳：地图上「停稳了往下滚才翻去品牌墙」的判定（restAt）照常成立，不然 ?at=map 一格也翻不动
      if (this.restAt === 0) this.restAt = performance.now();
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
    // 浏览器可能按设备像素取整（例如 125% 缩放），在地图停靠点保留精确边界。
    const mapStop = segStart.ring();
    this.pos = Math.abs(this.cur - mapStop) < 0.001 && Math.abs(scrollY - mapStop) < 1 ? mapStop : scrollY;
    this.t = clamp01(this.pos / totalSpan());
  }
}
