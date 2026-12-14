import * as THREE from 'three';
import type { CityView } from './cities';
import type { City } from './data';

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
      el.innerHTML = `<b>${v.data.name}</b><i class="c">${fmt(v.data.stats.candidates)}</i>`;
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

  // 真实统计面板（2026-12-11 全库口径）：占比条形图 + 硬实力计数 + TOP 行业 + 名企来源。
  // 口径纪律：无效人群不进分母——名校/名企按已标注人群，80+ 按 70+ 人群，AI 档位按已评级人群；
  // 样本太薄或为 0 的指标整条不画，不给小城市凑难看的 0%
  openPanel(city: City) {
    const p = this.panel;
    p.querySelector('.panel-head .cn')!.textContent = city.name;
    p.querySelector('.panel-head .en')!.textContent = city.en;
    const st = city.stats;
    p.querySelector('.stat.cand b')!.textContent = fmt(st.candidates);
    p.querySelector('.stat.ent b')!.textContent = String(st.avg);

    // 候选人画像
    const hiPct = st.s70plus > 0 ? Math.round((st.s80plus / st.s70plus) * 100) : 0;
    const aiPlus = st.ai.total > 0 ? Math.round(((st.ai.l3 + st.ai.l4) / st.ai.total) * 100) : 0;
    const bars: [string, number, string][] = [];
    if (st.schoolPct > 0) bars.push(['名校背景', st.schoolPct, 'QS 前 100 / 985 / 211 / 双一流等，按已标注学校人群']);
    if (st.companyPct > 0) bars.push(['名企背景', st.companyPct, '大厂 / 独角兽 / 世界 500 强 / 上市公司，按已标注任职公司人群']);
    if (st.s70plus >= 5 && st.s80plus > 0) bars.push(['80+ 高分', hiPct, '80 分及以上人数 ÷ 70 分及以上人数']);
    if (st.ai.total >= 2 && st.ai.l3 + st.ai.l4 > 0) bars.push(['AI 能力 L3+', aiPlus, `AI 能力评级 L3 及以上占已评级 ${st.ai.total} 人`]);
    const barHtml = bars.map(([k, v, tip]) =>
      `<div class="bar" title="${tip}"><span class="k">${k}</span><span class="track"><i style="width:${Math.min(100, v)}%"></i></span><b class="en it">${Math.round(v)}%</b></div>`,
    ).join('');
    const profile = p.querySelector<HTMLElement>('[data-sec="profile"]')!;
    profile.querySelector('.p-rows')!.innerHTML = barHtml;
    profile.hidden = bars.length === 0;

    // 硬实力计数
    const badges: [string, number][] = (
      [['大厂', st.bigTech], ['独角兽', st.unicorn], ['世界500强', st.f500], ['上市公司', st.listed]] as [string, number][]
    ).filter(([, n]) => n > 0);
    const badgeEl = p.querySelector<HTMLElement>('[data-sec="badges"]')!;
    badgeEl.innerHTML = badges.map(([k, n]) => `<span>${k}<b class="en it">${n}</b></span>`).join('');
    badgeEl.hidden = badges.length === 0;

    // TOP 行业
    const indEl = p.querySelector<HTMLElement>('[data-sec="industry"]')!;
    const maxInd = st.industries[0]?.[1] ?? 1;
    indEl.querySelector('.p-rows')!.innerHTML = st.industries.map(([k, n]) =>
      `<div class="bar" title="${k} ${n} 人"><span class="k">${k}</span><span class="track"><i style="width:${Math.max(6, Math.round((n / maxInd) * 100))}%"></i></span><b class="en it">${n}</b></div>`,
    ).join('');
    indEl.hidden = st.industries.length === 0;

    // 名企来源
    const compEl = p.querySelector<HTMLElement>('[data-sec="companies"]')!;
    compEl.querySelector('.row')!.innerHTML = st.companies.map(([k, n]) =>
      `<span class="tag">${k}${n > 1 ? `<i>${n}</i>` : ''}</span>`,
    ).join('');
    compEl.hidden = st.companies.length === 0;

    p.querySelector('.note')!.textContent = city.note;
    p.scrollTop = 0;
    p.classList.add('open');
    p.setAttribute('aria-hidden', 'false');
  }

  closePanel() {
    this.panel.classList.remove('open');
    this.panel.setAttribute('aria-hidden', 'true');
  }

  get panelOpen() { return this.panel.classList.contains('open'); }

  // 触屏由画布统一接手势。优先命中标签本体，边缘扩到至少 44px 高。
  touchLabel(x: number, y: number): number {
    let index = -1, nearest = Infinity;
    this.labels.forEach((el, i) => {
      if (el.classList.contains('gone') || el.classList.contains('collided')) return;
      const r = el.getBoundingClientRect();
      const dx = Math.max(r.left - x, x - r.right, 0);
      const dy = Math.max(r.top - y, y - r.bottom, 0);
      const d = Math.hypot(dx, dy);
      if (dx <= 5 && dy <= Math.max(0, 22 - r.height / 2) && d < nearest) {
        index = i;
        nearest = d;
      }
    });
    return index;
  }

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
        cand: v.data.stats.candidates,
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
