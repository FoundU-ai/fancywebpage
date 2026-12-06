import { SECTIONS, type CopyState } from './story';

// DOM 覆盖层：四块文案、导航、进度线、开场提示——透明度与位移全部由滚动进度派生（CSS 变量 --o / --y）
export class Overlay {
  private copy: HTMLElement[];
  private nav: HTMLAnchorElement[];
  private bar: HTMLElement | null;
  private hint: HTMLElement | null;
  private top: HTMLElement | null;
  private section = -1;

  constructor(root: HTMLElement, go: (i: number) => void) {
    this.copy = SECTIONS.map((_, i) => root.querySelector<HTMLElement>(`#copy section[data-i="${i}"]`)!);
    this.nav = Array.from(root.querySelectorAll<HTMLAnchorElement>('#nav a'));
    this.bar = root.querySelector<HTMLElement>('#bar i');
    this.hint = root.querySelector<HTMLElement>('#hint');
    this.top = root.querySelector<HTMLElement>('#top');
    for (const a of this.nav) {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        // 「05 地图」不是滚动段：独立打开时去地图页（按「从故事页过来」的样子：纸球展开成地图）；
        // 嵌在地图页里时由外层接手（它拦下 href="/" 的点击把纸球展开），这里只再发一个信号备用
        if (a.hasAttribute('data-map')) {
          if (parent === window) {
            // 带上 debug：生产包的地图页只在 ?debug 时暴露 __dbg，验收脚本要读它
            const debug = new URLSearchParams(location.search).has('debug') ? '&debug' : '';
            location.assign(`/?from=story${debug}`);
          } else {
            parent.postMessage({ type: 'foundu:map' }, location.origin);
          }
          return;
        }
        go(Number(a.dataset.i));
      });
    }
  }

  // 开场：品牌区 0.5s 淡入；降级直接可见
  intro(reduced: boolean): void {
    if (!this.top) return;
    if (reduced) {
      this.top.style.opacity = '1';
      return;
    }
    this.top.style.opacity = '0';
    this.top.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 150, fill: 'forwards', easing: 'ease-out' });
  }

  setCopy(states: CopyState[]): void {
    for (let i = 0; i < this.copy.length; i++) {
      const el = this.copy[i];
      const s = states[i];
      if (!el || !s) continue;
      el.style.setProperty('--o', s.o.toFixed(3));
      el.style.setProperty('--y', `${s.y.toFixed(1)}px`);
      el.style.visibility = s.o > 0.005 ? 'visible' : 'hidden';
    }
  }

  setSection(i: number): void {
    if (i === this.section) return;
    this.section = i;
    this.nav.forEach((a, k) => {
      a.classList.toggle('on', k === i);
      if (k === i) a.setAttribute('aria-current', 'step');
      else a.removeAttribute('aria-current');
    });
  }

  setProgress(t: number): void {
    if (this.bar) this.bar.style.transform = `scaleX(${t.toFixed(4)})`;
  }

  setHint(a: number): void {
    if (!this.hint) return;
    this.hint.style.opacity = a.toFixed(3);
    this.hint.style.visibility = a > 0.005 ? 'visible' : 'hidden';
  }
}
