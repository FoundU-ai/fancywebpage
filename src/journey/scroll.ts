import { clamp01, initialT, nextTs, parseT, tFromScroll } from './story';

export class Scroll {
  t = 0;
  ts = 0;
  pinned = false;
  private track: HTMLElement;
  private reduced: boolean;

  constructor(track: HTMLElement, reduced: boolean) {
    this.track = track;
    this.reduced = reduced;
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

    const param = parseT(new URLSearchParams(location.search).get('t'));
    const start = initialT(param, reduced);
    this.t = start;
    this.ts = start;
    this.pinned = param !== null;

    this.jumpTo(start);
    if (start > 0) {
      requestAnimationFrame(() => {
        if (this.pinned || (this.reduced && scrollY === 0)) this.jumpTo(start);
      });
    }

    const release = () => {
      if (!this.pinned) return;
      this.pinned = false;
    };
    addEventListener('wheel', release, { passive: true });
    addEventListener('pointerdown', release, { passive: true });
    addEventListener('keydown', release);
  }

  private jumpTo(val: number): void {
    const span = Math.max(0, this.track.offsetHeight - innerHeight);
    scrollTo(0, val * span);
  }

  setT(val: number): void {
    const clamped = clamp01(val);
    this.t = clamped;
    this.ts = clamped;
    this.pinned = true;
    this.jumpTo(clamped);
  }

  // 拖拽（进度条、画面）：解开钉住，把滚动位置挪到 val；下一帧 update 从 scrollY 读回 t，阻尼照常
  seek(val: number): void {
    this.pinned = false;
    this.jumpTo(clamp01(val));
  }

  update(dt: number): void {
    if (!this.pinned) {
      this.t = tFromScroll(scrollY, this.track.offsetHeight, innerHeight);
    }
    this.ts = this.pinned ? this.t : nextTs(this.ts, this.t, dt, this.reduced);
  }
}
