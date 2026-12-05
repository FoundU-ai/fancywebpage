import type { Scroll } from './scroll';
import { scrubT } from './story';

// 键盘一步走多远：方向键 0.02（50 步走完全程），翻页键 0.1
const KEY_STEP: Record<string, number> = {
  ArrowRight: 0.02,
  ArrowUp: 0.02,
  ArrowLeft: -0.02,
  ArrowDown: -0.02,
  PageDown: 0.1,
  PageUp: -0.1,
};

// 底部进度条：按住拖 / 点一下 / 键盘，都直接改滚动位置（scroll.seek），和滚动仍是同一个真相
export class Scrubber {
  private root: HTMLElement;
  private track: HTMLElement;
  private scroll: Scroll;
  private dragging = false;
  private shown = -1;

  constructor(root: HTMLElement, scroll: Scroll) {
    this.root = root;
    this.track = root.querySelector('.scrub-track') as HTMLElement;
    this.scroll = scroll;
    root.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      root.classList.add('dragging');
      // 抓住指针后移出进度条也继续跟手
      try {
        root.setPointerCapture(e.pointerId);
      } catch {
        // 合成事件没有活动指针，抓不到也无妨
      }
      this.seek(e.clientX);
    });
    root.addEventListener('pointermove', (e) => {
      if (this.dragging) this.seek(e.clientX);
    });
    const end = () => {
      this.dragging = false;
      root.classList.remove('dragging');
    };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    root.addEventListener('keydown', (e) => {
      if (e.key in KEY_STEP) this.scroll.seek(this.scroll.t + KEY_STEP[e.key]);
      else if (e.key === 'Home') this.scroll.seek(0);
      else if (e.key === 'End') this.scroll.seek(1);
      else return;
      e.preventDefault();
    });
  }

  private seek(clientX: number): void {
    const r = this.track.getBoundingClientRect();
    this.scroll.seek(scrubT(clientX, r.left, r.width));
  }

  // 每帧由主循环喂 t：写 --p（轨道填充与滑块的位置都从它算）和无障碍读数
  setT(t: number): void {
    if (Math.abs(t - this.shown) < 0.0005) return;
    this.shown = t;
    this.root.style.setProperty('--p', t.toFixed(4));
    this.root.setAttribute('aria-valuenow', String(Math.round(t * 100)));
  }
}
