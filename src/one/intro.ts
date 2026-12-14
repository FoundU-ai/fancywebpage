import gsap from 'gsap';

// 开屏：一段迪士尼/皮克斯式的小品（学 ExplorNeo「开场是一条有节奏的时间轴」，但访客随时可以打断跳过）——
//   空纸上一颗橙色光标先闪 → 打字机打出 Found → U 居中「钻」出来弹一下（挤压拉伸、过头、落地一压、回正）
//   → 地面线长出来，在 U 的位上轮播它的三个含义 Unlock / Unique / You（像地鼠一样从地面线下钻出来、缩回去）
//   → U 回来、整行齐跳一下 → 整层纸揭走，露出底下的旅程第一页（journey 的星图淡入等揭走才开始，见 main.ts）。
// 只给真实访客播：?debug/?at/?t/?e2e、reduced-motion 都不播（验收与降级不被打扰）；?intro=1 在 debug 下强制播。
// 全部拍子集中在 T 一张表里，调节奏只动它；地鼠的钻出 = 起伸（拉伸）→ 过头一点 → 落地一压 → 回正，
// 下钻前先蹲一下（迪士尼的预备动作）。地面线就是「地面」：字从它下面钻出来；裁切用 clip-path 只裁基线以下——
// 槽的基线对齐靠 inline 排版自然成立（overflow: hidden 会把 inline-block 的基线拉到底边，所以不能用）。

const FOUND = 'Found';
const MEANINGS = ['Unlock', 'Unique', 'You'];

// 拍子表（秒）
const T = {
  lead: 0.1, // 空纸上先只剩一颗闪烁的光标
  typeGap: 0.075, // 打字节奏
  typePop: 0.16, // 每个字落定
  breath: 0.14, // Found 打完、U 起跳前的屏息
  up: 0.2, // 钻出（冲到过头）
  land: 0.09, // 落地一压
  settle: 0.14, // 回正
  firstHold: 0.3, // FoundU 完整地停一停
  duck: 0.11, // 缩回地面下（前 45% 是蹲）
  hold: 0.36, // 每个含义停的时间
  hop: 0.13, // 结尾整行齐跳
  hopLand: 0.09,
  hopSettle: 0.14,
  endHold: 0.12, // 跳完再停一拍
  outro: 0.5, // 揭走（露出第一页）
};

export const intro = {
  playing: false,
  done: false,
  skipped: false,
  /** 滚轮/触摸解锁的挂钩：main.ts 在建好 Scroll 之后挂上来；跳过或揭幕开始时调用一次 */
  onRelease: null as (() => void) | null,
};

// id 叫 opening 不叫 intro：基础样式里 #intro 是仓库根地图页的开机画面（#intro span 会把字打回 14px），别撞车
const introEl = document.getElementById('opening');
const markEl = document.getElementById('openingMark');
const foundEl = document.getElementById('openingFound');
const slotEl = document.getElementById('openingSlot');
const moleEl = document.getElementById('openingMole');
const caretEl = document.getElementById('openingCaret');
const ready = !!(introEl && markEl && foundEl && slotEl && moleEl && caretEl);

export function shouldPlayIntro(): boolean {
  if (!ready) return false;
  const q = new URLSearchParams(location.search);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const debug = import.meta.env.DEV || q.has('debug');
  return !reduced && !q.has('at') && !q.has('t') && !q.has('e2e') && (!debug || q.has('intro'));
}

/** 揭走总时长（秒）：journey 的星图淡入掐着它开始，见 main.ts。模块装载时按时间轴实算 */
export let INTRO_S = 8;
/** 开屏入口：main.ts 在 WebGL 建好之后调（无 WebGL / 元素不齐时只是把层摘掉） */
export function beginIntro(): void {
  begin();
}
/** 跳过开屏（main.ts 的各处输入入口在播着的时候先跳过再各自 return） */
export function skipIntro(): void {
  skip();
}

let begin = () => { introEl?.remove(); };
let skip = () => {};
/** 开拍时刻（浏览器墙钟，performance.now）：截图脚本用它对齐拍子；0 = 还没开拍 */
let startedAt = 0;

if (ready) {
  // 量宽用的隐形标尺：贴在 mark 里继承同一套字体与字号
  const meas = document.createElement('span');
  meas.className = 'measure';
  meas.setAttribute('aria-hidden', 'true');
  markEl!.appendChild(meas);

  // 打字机的字：先都挂在槽位前（display:none 不占宽），打到哪个就把哪个挪到光标前面点亮
  const chars = [...FOUND].map((c) => {
    const s = document.createElement('span');
    s.className = 'ch';
    s.textContent = c;
    foundEl!.appendChild(s);
    return s;
  });
  // 地面线
  const ground = document.createElement('i');
  ground.className = 'ground';
  slotEl!.appendChild(ground);

  let uWidth = '0.72em';
  let maxW = '2.8em';
  const measure = () => {
    const fs = parseFloat(getComputedStyle(markEl!).fontSize) || 100;
    const w = (s: string) => {
      meas.textContent = s;
      return `${((meas.offsetWidth + 2) / fs).toFixed(3)}em`;
    };
    uWidth = w('U');
    maxW = w('Unique');
    // 槽位先收在 U 的宽度（FoundU 居中亮相）；轮播开始时才放宽到最宽词，地面线跟着一起长出来
    slotEl!.style.width = uWidth;
  };

  const tl = gsap.timeline({ paused: true });
  // yPercent 160：地面裁切线在槽盒底下 0.35em（≈基线下 0.55em），1.6em 才沉得够深、字身完全不露头
  gsap.set(markEl!, { xPercent: -50, yPercent: -46, autoAlpha: 0, transformOrigin: '50% 100%' });
  gsap.set(moleEl!, { yPercent: 160, transformOrigin: '50% 100%' });
  gsap.set(ground, { transformOrigin: '50% 50%', scaleX: 0 });
  tl.set(markEl!, { autoAlpha: 1 }, 0); // 开拍亮相（CSS 里初始 opacity 0 是为了装载间隙不闪终态）

  // 钻出：从地面下冲上来（带着拉伸）→ 过头一点 → 落地一压 → 回正。返回这一跳结束的时刻
  const popAt = (at: number): number => {
    tl.fromTo(moleEl!, { yPercent: 160, scaleY: 1.16, scaleX: 0.9 }, { yPercent: -10, duration: T.up, ease: 'power2.out' }, at);
    tl.to(moleEl!, { yPercent: 0, scaleY: 0.95, scaleX: 1.04, duration: T.land, ease: 'power2.out' }, at + T.up);
    tl.to(moleEl!, { scaleY: 1, scaleX: 1, duration: T.settle, ease: 'power1.out' }, at + T.up + T.land);
    return at + T.up + T.land + T.settle;
  };
  // 下钻：先蹲一下（预备），再缩回地面下（两段重叠一点更顺）。返回完全没入的时刻
  const duckAt = (at: number): number => {
    tl.to(moleEl!, { scaleY: 0.94, scaleX: 1.04, duration: T.duck * 0.45, ease: 'power1.in' }, at);
    tl.to(moleEl!, { yPercent: 160, duration: T.duck, ease: 'power2.in' }, at + T.duck * 0.3);
    return at + T.duck * 1.3;
  };

  let t = T.lead;
  // 打字：光标先站到第 0 格，每个字打到就挪到光标前面点亮（光标一直贴着最后一个字）
  tl.add(() => foundEl!.insertBefore(caretEl!, foundEl!.firstChild), T.lead);
  chars.forEach((sp) => {
    tl.add(() => foundEl!.insertBefore(sp, caretEl!), t);
    tl.set(sp, { display: 'inline' }, t);
    tl.fromTo(sp, { opacity: 0, y: '0.14em' }, { opacity: 1, y: '0em', duration: T.typePop, ease: 'power2.out' }, t);
    t += T.typeGap;
  });
  t = T.lead + (FOUND.length - 1) * T.typeGap + T.typePop + T.breath;

  // U 先居中钻出（此时地面线还没长出来，FoundU 不偏不倚）；U 出来，光标退场——
  // 光标趁这一下搬进槽位（从此贴在行尾，揭幕前 U 归位后它就是「FoundU_」后面那颗闪烁的竖线）
  const tPop = t;
  tl.add(() => slotEl!.appendChild(caretEl!), tPop);
  tl.to(caretEl!, { autoAlpha: 0, duration: 0.18, ease: 'none' }, tPop + 0.12);
  t = popAt(tPop) + T.firstHold;

  // 轮播三个含义：缩回去 → 换词 → 钻出来 → 停一停。
  // 第一轮缩回去的时候槽位才放宽到最宽词，地面线也在这时跟着第一个词一起长出来
  MEANINGS.forEach((word, i) => {
    const afterDuck = duckAt(t);
    if (i === 0) {
      const grow = afterDuck - t + T.up; // 线与槽位在 U 缩下、新词钻出的这段时间里长到位
      tl.to(slotEl!, { width: maxW, duration: grow, ease: 'power2.out' }, t);
      tl.fromTo(ground, { scaleX: 0 }, { scaleX: 1, duration: grow, ease: 'power2.out' }, t);
    }
    tl.add(() => { moleEl!.textContent = word; }, afterDuck - 0.02);
    t = popAt(afterDuck) + T.hold;
  });

  // U 回来（品牌归位）、线收短贴住 FoundU、光标回到行尾接着闪
  const backDuck = duckAt(t);
  tl.add(() => {
    moleEl!.textContent = 'U';
    slotEl!.style.width = uWidth;
  }, backDuck - 0.02);
  t = popAt(backDuck);
  tl.to(caretEl!, { autoAlpha: 1, duration: 0.2, ease: 'none' }, t - 0.1);

  // 整行齐跳一下（快乐的落点），停一拍，揭走
  tl.to(markEl!, { y: -14, duration: T.hop, ease: 'power2.out' }, t);
  tl.to(markEl!, { y: 0, scaleY: 0.96, duration: T.hopLand, ease: 'power2.in' }, t + T.hop);
  tl.to(markEl!, { scaleY: 1, duration: T.hopSettle, ease: 'power1.out' }, t + T.hop + T.hopLand);
  t += T.hop + T.hopLand + T.hopSettle + T.endHold;

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    intro.onRelease?.();
  };
  tl.call(release, undefined, t); // 揭幕一开始就交还滚轮（揭幕中就能往下滚）
  tl.to(markEl!, { y: -30, autoAlpha: 0, duration: T.outro * 0.75, ease: 'power2.in' }, t);
  tl.to(introEl!, { autoAlpha: 0, duration: T.outro, ease: 'power1.inOut' }, t + 0.08);
  tl.set(introEl!, { display: 'none' });
  // 自然播完也要落状态：playing 挂着 true 的话，main.ts 各输入口的 skipIntro 会吞掉播完后的第一次点击
  tl.call(() => {
    intro.playing = false;
    intro.done = true;
    off();
  });
  INTRO_S = tl.duration();

  const off = () => {
    removeEventListener('wheel', onSkip, { capture: true });
    removeEventListener('touchstart', onSkip, { capture: true });
    removeEventListener('pointerdown', onSkip, { capture: true });
    removeEventListener('keydown', onSkip, { capture: true });
  };
  function onSkip(e: Event) {
    if (e.type === 'wheel' && (e as WheelEvent).ctrlKey) return;
    skipNow();
  }

  /** 任何输入立刻跳过：时间轴就地落到底态（FoundU + 短线），快速揭走 */
  function skipNow(): void {
    if (!intro.playing) return;
    intro.skipped = true;
    release();
    tl.kill();
    chars.forEach((sp) => gsap.set(sp, { display: 'inline', opacity: 1, y: 0 }));
    moleEl!.textContent = 'U';
    slotEl!.style.width = uWidth;
    gsap.set(moleEl!, { yPercent: 0, scaleY: 1, scaleX: 1 });
    gsap.set(ground, { scaleX: 1 });
    gsap.set(caretEl!, { autoAlpha: 0 });
    gsap.to(markEl!, { y: -20, autoAlpha: 0, duration: 0.3, ease: 'power2.in' });
    gsap.to(introEl!, {
      autoAlpha: 0,
      duration: 0.35,
      ease: 'power1.inOut',
      onComplete: () => {
        introEl!.style.display = 'none';
        intro.playing = false;
        intro.done = true;
        off();
      },
    });
  }

  begin = () => {
    if (intro.playing) return;
    intro.playing = true;
    addEventListener('wheel', onSkip, { capture: true, passive: true });
    addEventListener('touchstart', onSkip, { capture: true, passive: true });
    addEventListener('pointerdown', onSkip, { capture: true, passive: true });
    addEventListener('keydown', onSkip, { capture: true, passive: true });
    const fontsReady: Promise<unknown> = Promise.race([
      document.fonts?.ready ?? Promise.resolve(),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
    fontsReady.then(() => {
      if (!intro.playing) return;
      measure();
      startedAt = performance.now();
      tl.play(0);
    });
  };
  skip = skipNow;
}

// 验收/诊断钩子（?e2e 与截图脚本读它对拍子）；连 __gsap 一起给出——软渲染探针里要把
// gsap.ticker.lagSmoothing(0)（默认在长帧上只走 33ms，时间轴会被拉长好几倍），真浏览器不受影响
(globalThis as unknown as Record<string, unknown>).__intro = {
  get playing() { return intro.playing; },
  get done() { return intro.done; },
  get skipped() { return intro.skipped; },
  get startedAt() { return startedAt; },
};
(globalThis as unknown as Record<string, unknown>).__gsap = gsap;
