import * as THREE from 'three';
import type { CityView } from './cities';

// DOM 层：城市标签（每帧从 3D 投影到屏幕）、胶囊卡片、pill 开关。
export class UI {
  labels: HTMLElement[] = [];
  onPickCity?: (index: number) => void;
  onHoverCity?: (index: number) => void;
  private wrap = document.getElementById('labels')!;
  private panel = document.getElementById('panel')!;
  private tmp = new THREE.Vector3();

  constructor(views: CityView[]) {
    views.forEach((v, i) => {
      const el = document.createElement('div');
      el.className = 'lbl';
      el.innerHTML = `<b>${v.data.name}</b><i class="c">${fmt(v.data.candidates)}</i><i>${fmt(v.data.enterprises)}</i>`;
      el.addEventListener('click', (e) => { e.stopPropagation(); this.onPickCity?.(i); });
      el.addEventListener('pointerenter', () => this.onHoverCity?.(i));
      el.addEventListener('pointerleave', () => this.onHoverCity?.(-1));
      this.wrap.appendChild(el);
      this.labels.push(el);
    });
    const placeAll = () => ['pagePill', 'viewPill', 'modePill'].forEach((id) => this.placePill(id));
    placeAll();
    document.fonts?.ready.then(placeAll);
    addEventListener('resize', placeAll);
  }

  setDragging(dragging: boolean) {
    this.wrap.classList.toggle('dragging', dragging);
  }

  placePill(id: string) {
    const pill = document.getElementById(id)!;
    const on = pill.querySelector('button.on') as HTMLElement;
    const ind = pill.querySelector('.ind') as HTMLElement;
    if (!on) return;
    ind.style.transform = `translateX(${on.offsetLeft}px)`;
    ind.style.width = `${on.offsetWidth}px`;
  }

  setPill(id: string, btn: HTMLElement) {
    const pill = document.getElementById(id)!;
    pill.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
    this.placePill(id);
  }

  openPanel(city: import('./data').City) {
    const p = this.panel;
    p.querySelector('.panel-head .cn')!.textContent = city.name;
    p.querySelector('.panel-head .en')!.textContent = city.en;
    p.querySelector('.stat.cand b')!.textContent = fmt(city.candidates);
    p.querySelector('.stat.ent b')!.textContent = fmt(city.enterprises);
    const rows = p.querySelectorAll('.chips .row');
    rows[0].innerHTML = city.directions.map((d) => `<span class="tag">${d}</span>`).join('');
    rows[1].innerHTML = city.industries.map((d) => `<span class="tag">${d}</span>`).join('');
    p.querySelector('.note')!.textContent = city.note;
    p.classList.add('open');
    p.setAttribute('aria-hidden', 'false');
  }

  closePanel() {
    this.panel.classList.remove('open');
    this.panel.setAttribute('aria-hidden', 'true');
  }

  get panelOpen() { return this.panel.classList.contains('open'); }

  updateLabels(camera: THREE.PerspectiveCamera, views: CityView[], hover: number, focus: number, w: number, h: number) {
    const dist = camera.position.length();
    const s = THREE.MathUtils.clamp(1.18 - dist / 320, 0.82, 1.15);
    // 计算每座城市的屏幕投影坐标（相机矩阵需与渲染帧一致：先同步一次世界矩阵）
    camera.updateMatrixWorld();
    const projected = views.map((v, i) => {
      // 锚点放在光点柱约 62% 高度：标签落在人群里而不是飘在顶上，减少相邻城市标签的碰撞
      // 深入城市后（detail→1）锚点抬到天际线顶部，标签像这座城的「门牌」
      const hRatio = THREE.MathUtils.lerp(0.62, 0.94, v.detail);
      this.tmp.set(v.pos.x, v.pos.y + 1.0 + (v.top - v.pos.y) * hRatio, v.pos.z).project(camera);
      return {
        i,
        behind: this.tmp.z > 1,
        x: (this.tmp.x + 1) * 0.5 * w,
        y: (1 - this.tmp.y) * 0.5 * h,
        cand: v.data.candidates,
      };
    });

    // 按优先级排序（聚焦 > 悬停 > 候选人数从大到小）做 2D 防重叠避让
    const order = [...projected].sort((a, b) => {
      const pa = a.i === focus ? 3e6 : a.i === hover ? 2e6 : a.cand;
      const pb = b.i === focus ? 3e6 : b.i === hover ? 2e6 : b.cand;
      return pb - pa;
    });
    const placed: { l: number; r: number; t: number; b: number }[] = [];
    const hidden = new Uint8Array(views.length);

    for (const p of order) {
      if (p.behind || p.x < -40 || p.x > w + 40 || p.y < 54 || p.y > h - 54) {
        hidden[p.i] = 1;
        continue;
      }
      const el = this.labels[p.i];
      const ew = (el.offsetWidth || 96) * s;
      const eh = (el.offsetHeight || 24) * s;
      const pad = 6;
      const box = { l: p.x - ew / 2 - pad, r: p.x + ew / 2 + pad, t: p.y - eh - pad, b: p.y + pad };
      const hit = p.i !== focus && p.i !== hover && placed.some(
        (q) => !(box.r < q.l || box.l > q.r || box.b < q.t || box.t > q.b),
      );
      if (hit) {
        hidden[p.i] = 1;
      } else {
        placed.push(box);
      }
    }

    const isFocus = focus >= 0;
    for (const p of projected) {
      const el = this.labels[p.i];
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(-50%, -100%) scale(${s.toFixed(3)})`;
      const on = p.i === hover || p.i === focus;
      const dim = (isFocus && p.i !== focus) || (hover >= 0 && p.i !== hover && !isFocus);
      el.classList.toggle('on', on);
      el.classList.toggle('dim', dim);
      // 深入城市后面板已承担了城市名，标签退场
      el.classList.toggle('gone', views[p.i].dim < 0.08 || (p.i === focus && views[p.i].detail > 0.6));
      el.classList.toggle('collided', hidden[p.i] === 1);
      el.style.zIndex = p.i === focus ? '20' : p.i === hover ? '15' : '1';
    }
  }
}

export function fmt(n: number) {
  return n.toLocaleString('en-US');
}
