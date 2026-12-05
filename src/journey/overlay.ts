import gsap from 'gsap';

// DOM 覆盖层：六拍文字与两扇门，透明度全部由滚动进度派生
export class Overlay {
  private lines: (HTMLElement | null)[];
  private doors: HTMLElement;
  private top: HTMLElement | null;

  constructor(root: HTMLElement) {
    this.lines = [0, 1, 2, 3, 4, 5].map((i) => root.querySelector<HTMLElement>(`.line[data-beat="${i}"]`));
    this.doors = root.querySelector<HTMLElement>('#doors')!;
    this.top = root.querySelector<HTMLElement>('#top');
  }

  // 开场：品牌区 0.5s 淡入；降级直接可见
  intro(reduced: boolean): void {
    if (!this.top) return;
    if (reduced) {
      this.top.style.opacity = '1';
      return;
    }
    this.top.style.opacity = '0';
    gsap.to(this.top, { opacity: 1, duration: 0.5, ease: 'power1.in' });
  }

  setLines(alphas: number[]): void {
    for (let i = 1; i <= 5; i++) {
      const el = this.lines[i];
      if (!el) continue;
      const a = alphas[i] ?? 0;
      el.style.opacity = a.toFixed(3);
      el.style.visibility = a > 0.01 ? 'visible' : 'hidden';
      // 淡入时轻轻上浮 14px
      el.style.transform = `translate(-50%, ${((1 - a) * 14).toFixed(2)}px)`;
    }
  }

  setDoors(a: number): void {
    this.doors.style.opacity = a.toFixed(3);
    this.doors.style.pointerEvents = a > 0.5 ? 'auto' : 'none';
    // 透明时还要 visibility:hidden，否则两扇门的链接仍会被 Tab 聚焦到
    this.doors.style.visibility = a > 0.01 ? 'visible' : 'hidden';
    this.doors.style.transform = `translate(-50%, ${((1 - a) * 18).toFixed(2)}px)`;
  }
}
