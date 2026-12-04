// DOM 覆盖层：六拍文字与两扇门，透明度全部由滚动进度派生
export class Overlay {
  private lines: (HTMLElement | null)[];
  private doors: HTMLElement;

  constructor(root: HTMLElement) {
    this.lines = [0, 1, 2, 3, 4, 5].map((i) => root.querySelector<HTMLElement>(`.line[data-beat="${i}"]`));
    this.doors = root.querySelector<HTMLElement>('#doors')!;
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
    this.doors.style.transform = `translate(-50%, ${((1 - a) * 18).toFixed(2)}px)`;
  }
}
