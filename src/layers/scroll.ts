import { clamp01, damp, parseT, sectionRest, tFromScroll } from './story';

// 虚拟滚动（照 ExplorNeo 的做法）：body 不滚，滚轮只累加「目标位置」，rAF 里指数逼近后 scrollTo。
// 补间进行中再滚，从目标而不是当前位置续接——连着滚才顺；任何指针/按键先取消补间，再由对应的处理器接管。
// 真值仍然只有 window.scrollY：每帧 scrollTo 后读回来算 t，?t= 钉住、进度条拖拽都走同一条路
export const WHEEL_RATE = 9;
export const NAV_RATE = 5;
export const FLING_RATE = 2.5;
const FLING_TIME = 0.45; // 松手时按速度再滑多少秒
const FLING_SCREENS = 1.5;

export class Scroll {
  t = 0;
  pinned = false;
  private track: HTMLElement;
  private reduced: boolean;
  private cur = 0;
  private target = 0;
  private rate = WHEEL_RATE;
  private lockedUntil = 0;
  private touchStartY = 0;
  private touchLastY = 0;
  private touchScroll = 0;
  private touchV = 0;
  private touchLastT = 0;

  constructor(track: HTMLElement, reduced: boolean) {
    this.track = track;
    this.reduced = reduced;
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

    const param = parseT(new URLSearchParams(location.search).get('t'));
    const start = param ?? 0;
    this.pinned = param !== null;
    this.t = start;
    this.jump(start);
    // 开场 0.6s 不许滚：先看见那一颗点亮
    this.lockedUntil = performance.now() + (reduced || this.pinned ? 0 : 600);
    if (start > 0) requestAnimationFrame(() => this.pinned && this.jump(start));

    addEventListener('wheel', this.onWheel, { passive: false });
    addEventListener('touchstart', this.onTouchStart, { passive: false });
    addEventListener('touchmove', this.onTouchMove, { passive: false });
    addEventListener('touchend', this.onTouchEnd, { passive: true });
    addEventListener('touchcancel', this.onTouchEnd, { passive: true });
    addEventListener('pointerdown', this.cancel, { passive: true });
    addEventListener('keydown', this.cancel);
    addEventListener('resize', () => this.jump(this.t));
  }

  private span(): number {
    return Math.max(0, this.track.offsetHeight - innerHeight);
  }

  private jump(t: number): void {
    this.cur = this.target = clamp01(t) * this.span();
    scrollTo(0, this.cur);
  }

  // 钉住时用户一动手就解开
  private release(): void {
    if (!this.pinned) return;
    this.pinned = false;
    this.cur = this.target = scrollY;
  }

  // 取消进行中的补间：停在这里，等下一个输入
  private cancel = (): void => {
    this.release();
    this.cur = this.target = scrollY;
    this.rate = WHEEL_RATE;
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.release();
    if (performance.now() < this.lockedUntil) return;
    let d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (e.deltaMode === 1) d *= 16;
    else if (e.deltaMode === 2) d *= innerHeight;
    // 鼠标滚轮一格要走得远些；触控板是小步，不放大
    if (Math.abs(d) >= 50) d *= 1.9;
    this.rate = WHEEL_RATE;
    this.target = Math.min(Math.max(this.target + d, 0), this.span());
  };

  private onTouchStart = (e: TouchEvent): void => {
    if (e.touches.length !== 1) return;
    this.release();
    this.touchStartY = this.touchLastY = e.touches[0].clientY;
    this.touchScroll = this.cur = this.target = scrollY;
    this.touchV = 0;
    this.touchLastT = performance.now();
  };

  // 触摸 1:1 跟手
  private onTouchMove = (e: TouchEvent): void => {
    if (e.touches.length !== 1) return;
    e.preventDefault();
    if (performance.now() < this.lockedUntil) return;
    const y = e.touches[0].clientY;
    const now = performance.now();
    const dt = (now - this.touchLastT) / 1000;
    // 手指往上滑，页面往下走：速度为正
    if (dt > 0) this.touchV = (this.touchLastY - y) / dt;
    this.touchLastY = y;
    this.touchLastT = now;
    this.cur = this.target = Math.min(Math.max(this.touchScroll + (this.touchStartY - y), 0), this.span());
    scrollTo(0, this.cur);
  };

  private onTouchEnd = (): void => {
    // 松手按速度甩出去，最多 1.5 屏
    const v = Math.max(-4000, Math.min(4000, this.touchV));
    const span = this.span();
    const fling = Math.max(-FLING_SCREENS * innerHeight, Math.min(FLING_SCREENS * innerHeight, v * FLING_TIME));
    this.target = Math.min(Math.max(this.cur + fling, 0), span);
    this.rate = FLING_RATE;
  };

  // 导航：先跳到段落起点前面一点，再补间到落点——看得见这一段的开头
  goSection(i: number): void {
    const span = this.span();
    const rest = sectionRest(i) * span;
    const back = Math.min(0.5 * innerHeight, rest);
    this.pinned = false;
    this.cur = rest - back;
    this.target = rest;
    this.rate = NAV_RATE;
    scrollTo(0, this.cur);
  }

  // 直接改滚动位置（进度条拖拽）：解开钉住，下一帧从 scrollY 读回 t
  seek(t: number): void {
    this.pinned = false;
    this.cur = this.target = clamp01(t) * this.span();
    this.rate = NAV_RATE;
    scrollTo(0, this.cur);
  }

  update(dt: number): void {
    if (this.pinned) return;
    if (this.reduced) {
      this.cur = this.target;
    } else {
      this.cur = damp(this.cur, this.target, dt, this.rate);
      if (Math.abs(this.target - this.cur) < 0.5) this.cur = this.target;
    }
    scrollTo(0, this.cur);
    this.t = tFromScroll(scrollY, this.track.offsetHeight, innerHeight);
  }
}
