import { gsap } from 'gsap';
import {
  ballRect, fullRect, easeInOut, mixRect, autoDuration, dragView, radiusOf, clamp01, growFrom, COMMIT_T, COMMIT_V, type Rect,
} from './handoff/geom';
import type { Orbit, OrbitGoal } from './controls';

// 两个界面的交棒：地图 ↔ 故事。
// 故事页（/journey/）装在画幅下面的 iframe 里，两页之间不跳页，只有一个连续的形变：
// 地图收拢成右下角一颗「小纸球」= 停在故事页上；把纸球拖向屏幕中央（或点一下）它又长大铺满成地图。
// 单一进度 t：0 = 故事（地图收成纸球），1 = 地图（整张纸）。补间是线性的，缓动在几何里施加（handoff/geom.ts）。

export type Page = 'map' | 'story';
type Phase = 'map' | 'story' | 'toStory' | 'toMap';

export interface HandoffDeps {
  orbit: Orbit;
  reduced: boolean;
  /** 小纸球里的取景：正上方俯视整幅地图（北朝上）——立体感来自球面重采样，不来自相机 */
  ballView: () => OrbitGoal;
  overview: () => OrbitGoal;
  /** 画幅盒子变了（null = 整张纸）：主程序据此设相机纵横比与渲染视口 */
  onRect: (rect: Rect | null) => void;
  /** 离开地图前要收起的：面板、聚焦、悬停 */
  onLeaveMap: () => void;
  onPage: (page: Page) => void;
}

const STORY_URL = '/journey/';
const STORY_FILE = '/journey/index.html';
const lerpGoal = (a: OrbitGoal, b: OrbitGoal, k: number): OrbitGoal => ({
  theta: a.theta + (b.theta - a.theta) * k,
  phi: a.phi + (b.phi - a.phi) * k,
  radius: a.radius + (b.radius - a.radius) * k,
  tx: a.tx + (b.tx - a.tx) * k,
  ty: a.ty + (b.ty - a.ty) * k,
  tz: a.tz + (b.tz - a.tz) * k,
});
// 等几帧；万一合成器不出帧（后台标签页等），200ms 后也放行，不把流程卡死
const frame = () => new Promise<void>((r) => { requestAnimationFrame(() => r()); setTimeout(r, 200); });
async function frames(n: number) { for (let i = 0; i < n; i++) await frame(); }
const px = (n: number) => `${n.toFixed(2)}px`;
/** 停在故事页上时纸球在慢慢转：绕竖轴轻摆、略带俯仰。主程序把它映射成球面重采样的角度 */
const swayAt = (clock: number) => ({ yaw: 0.08 + 0.32 * Math.sin(clock * 0.46), tilt: 0.27 + 0.06 * Math.sin(clock * 0.29 + 1.3) });

interface Drag { x: number; y: number; lx: number; ly: number; lt: number; v: number; moved: boolean }

export class Handoff {
  phase: Phase = 'map';
  /** 当前画幅盒子；null = 整张纸（纯地图） */
  rect: Rect | null = null;
  private obj = { t: 1 };
  /** 半路接手的起点：拖到一半松手、或从故事页拖过来交棒——从它出发走到整张纸 */
  private from: Rect | null = null;
  private p0 = 0;      // from 对应的进度
  private c0 = 0;      // from 对应的相机混合量
  private c = 1;       // 当前的相机混合量（0 = 小纸球的取景，1 = 全景）
  private ballGoal: OrbitGoal;
  private tween: gsap.core.Tween | null = null;
  private clock = 0;
  private drag: Drag | null = null;
  private foldDrag = false;
  private foldSeq = 0;
  private suppressClick = false;
  private seq = 0;
  private story: HTMLIFrameElement | null = null;
  private storyReady = false;
  private storyLoading: Promise<boolean> | null = null;
  private storyShown: Promise<boolean> = Promise.resolve(true);

  constructor(private stage: HTMLElement, private ball: HTMLElement, private deps: HandoffDeps) {
    this.ballGoal = { ...deps.orbit.goal }; // 占位：真正的纸球取景在第一次收展时才取（那时地图已经建好）
    ball.addEventListener('pointerdown', this.onBallDown);
    ball.addEventListener('pointermove', this.onBallMove);
    ball.addEventListener('pointerup', this.onBallUp);
    ball.addEventListener('pointercancel', this.onBallUp);
    ball.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.toMap(); }
    });
    addEventListener('popstate', this.onPop);
  }

  get isMap() { return this.phase === 'map'; }
  get t() { return this.obj.t; }
  /** 纸球此刻的球面朝向（见 tick）；停在故事页上时在慢慢转，拖动 / 收展途中停在当时的朝向 */
  sway = swayAt(0);

  // ---------- 自动收展 ----------
  toMap(push = true) {
    if (this.phase === 'map' || this.phase === 'toMap') return;
    this.kill();
    this.phase = 'toMap';
    this.c0 = this.c;
    this.setRest(false);
    this.deps.onPage('map');
    this.play(1, () => this.settleMap(push));
  }

  toStory(push = true) {
    if (this.phase === 'story' || this.phase === 'toStory') return;
    const seq = this.beginStory();
    void this.finishStory(push, seq);
  }

  /** 开始收拢：地图控件让路、故事页铺到画幅下面、画幅变成纸 */
  private beginStory(): number {
    const seq = ++this.seq;
    const fresh = this.phase === 'map';
    this.kill();
    if (fresh) this.ballGoal = this.deps.ballView();
    this.phase = 'toStory';
    this.c0 = this.c;
    this.setRest(false);
    this.deps.onLeaveMap();
    this.deps.onPage('story');
    this.deps.orbit.enabled = false;
    document.body.classList.add('folded');
    this.storyShown = this.showStory();
    return seq;
  }

  private async finishStory(push: boolean, seq: number) {
    const ok = await this.storyShown;
    if (seq !== this.seq || this.phase !== 'toStory') return;
    if (!ok) { location.assign(STORY_FILE); return; } // 故事页迟迟加载不出来：退回整页跳转
    this.play(0, () => this.settleStory(push));
  }

  private play(target: 0 | 1, done: () => void) {
    const D = this.deps.reduced ? 0.05 : 1;
    this.tween = gsap.to(this.obj, {
      t: target,
      duration: autoDuration(Math.abs(target - this.obj.t)) * D,
      ease: 'none',
      onUpdate: () => this.apply(),
      onComplete: () => { this.tween = null; done(); },
    });
  }

  private kill() {
    this.tween?.kill();
    this.tween = null;
  }

  /** 把当前进度落成画幅盒子、裁剪、投影与相机 */
  private apply() {
    const t = this.obj.t;
    let rect: Rect, c: number;
    if (this.from && t >= this.p0) {
      // 半路接手：从松手时的盒子走到整张纸
      const n = easeInOut((t - this.p0) / (1 - this.p0 || 1));
      rect = mixRect(this.from, fullRect(), n);
      c = this.c0 + (1 - this.c0) * n;
    } else if (this.from && this.p0 > 0) {
      // 拖了一段又弹回去：先回到松手时的盒子，再缩回纸球
      rect = mixRect(ballRect(), this.from, t / this.p0);
      c = easeInOut(t);
    } else {
      const n = easeInOut(t);
      rect = mixRect(ballRect(), fullRect(), n);
      c = n;
    }
    this.c = c;
    this.rect = t >= 1 ? null : rect;
    this.paint(rect, t);
    Object.assign(this.deps.orbit.goal, lerpGoal(this.ballGoal, this.deps.overview(), c));
    this.deps.onRect(this.rect);
  }

  /** 画幅用 clip-path 裁出来（canvas 始终是整屏缓冲，只在盒子里渲染）；投影画在单独一层上 */
  private paint(rect: Rect, t: number) {
    if (t >= 1) {
      this.stage.style.clipPath = 'none';
      this.ball.style.opacity = '0';
      return;
    }
    const r = radiusOf(rect, t);
    const ins = [rect.top, innerWidth - rect.left - rect.width, innerHeight - rect.top - rect.height, rect.left]
      .map((n) => px(Math.max(0, n)));
    this.stage.style.clipPath = `inset(${ins.join(' ')} round ${px(r)})`;
    const s = this.ball.style;
    s.left = px(rect.left); s.top = px(rect.top); s.width = px(rect.width); s.height = px(rect.height);
    s.borderRadius = px(r);
    s.opacity = String(1 - easeInOut(t));
    // 投影：停在故事页上是一颗球，带着一半的投影（球是浮在纸上的实物）；一开始摊开就长到整张纸的投影
    s.setProperty('--shadow', String(0.5 + 0.5 * easeInOut(Math.min(1, t * 4))));
  }

  private settleMap(push: boolean) {
    this.phase = 'map'; this.from = null; this.p0 = 0; this.c = 1; this.obj.t = 1; this.rect = null;
    document.body.classList.remove('folded');
    this.stage.style.clipPath = 'none';
    this.ball.style.opacity = '0';
    this.deps.orbit.enabled = true;
    Object.assign(this.deps.orbit.goal, this.deps.overview());
    this.deps.onRect(null);
    this.parkStory();
    if (push) this.push('/');
  }

  private settleStory(push: boolean) {
    this.phase = 'story'; this.from = null; this.p0 = 0; this.c = 0; this.obj.t = 0; this.clock = 0;
    this.rect = ballRect();
    this.paint(this.rect, 0);
    Object.assign(this.deps.orbit.goal, this.ballGoal);
    this.deps.onRect(this.rect);
    this.setRest(true);
    this.story?.contentWindow?.focus();
    if (push) this.push(STORY_URL);
  }

  private setRest(on: boolean) {
    this.ball.classList.toggle('rest', on);
    this.ball.style.pointerEvents = on ? 'auto' : 'none';
    this.ball.tabIndex = on ? 0 : -1;
  }

  /** 窗口尺寸变了：停在故事页上纸球要跟着回到角落，收展途中则按新尺寸重算画幅（整张纸时由主程序取景） */
  reflow() {
    if (this.phase === 'story') {
      if (this.drag) return; // 拖着的时候由 pointermove 决定位置
      this.rect = ballRect();
      this.paint(this.rect, 0);
      this.deps.onRect(this.rect);
    } else if (this.phase !== 'map') {
      this.apply();
    }
  }

  // ---------- 拖纸球 ----------
  private onBallDown = (e: PointerEvent) => {
    if (this.phase !== 'story' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.ball.setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, lt: performance.now(), v: 0, moved: false };
    this.ballGoal = { ...this.deps.orbit.goal };
  };

  private onBallMove = (e: PointerEvent) => {
    const d = this.drag;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      this.ball.classList.add('drag');
    }
    // 朝屏幕中心方向的速度（px/ms）：甩出去也算提交
    const b = ballRect();
    const ux = innerWidth / 2 - (b.left + b.width / 2), uy = innerHeight / 2 - (b.top + b.height / 2);
    const L = Math.hypot(ux, uy) || 1;
    const now = performance.now(), dt = Math.max(1, now - d.lt);
    d.v = d.v * 0.5 + (((e.clientX - d.lx) * ux + (e.clientY - d.ly) * uy) / L / dt) * 0.5;
    d.lx = e.clientX; d.ly = e.clientY; d.lt = now;
    const view = dragView(dx, dy);
    this.obj.t = view.t;
    this.c = easeInOut(view.t);
    this.rect = view.t >= 1 ? null : view.rect;
    this.paint(view.rect, view.t);
    Object.assign(this.deps.orbit.goal, lerpGoal(this.ballGoal, this.deps.overview(), this.c));
    this.deps.onRect(this.rect);
  };

  private onBallUp = () => {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.ball.classList.remove('drag');
    if (!d.moved) { this.toMap(); return; } // 轻点：自动展开
    this.from = this.rect ?? fullRect();
    this.p0 = this.obj.t;
    if (this.obj.t >= COMMIT_T || d.v > COMMIT_V) { this.toMap(); return; }
    // 拖得不够：弹回纸球
    this.kill();
    this.phase = 'toStory';
    this.c0 = this.c;
    this.setRest(false);
    this.play(0, () => this.settleStory(false));
  };

  /** 停在故事页上的纸球不是一张图：地图在球面上慢慢转（朝向由主程序拿去做球面重采样） */
  tick(dt: number) {
    if (this.phase !== 'story' || this.drag || this.deps.reduced) return;
    this.clock += dt;
    this.sway = swayAt(this.clock);
  }

  /** 把「故事」标签往屏幕中央拖，也能把地图收拢 */
  attachFoldHandle(el: HTMLElement) {
    let origin: { x: number; y: number } | null = null;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => {
      if (this.phase !== 'map' || (e.pointerType === 'mouse' && e.button !== 0)) return;
      origin = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!origin) return;
      const dx = e.clientX - origin.x, dy = e.clientY - origin.y;
      const r = el.getBoundingClientRect();
      const ux = innerWidth / 2 - (r.left + r.width / 2), uy = innerHeight / 2 - (r.top + r.height / 2);
      const L = Math.hypot(ux, uy) || 1;
      if (!this.foldDrag) {
        if (Math.hypot(dx, dy) < 6) return;
        this.foldDrag = true;
        this.foldSeq = this.beginStory();
      }
      this.obj.t = 1 - clamp01((dx * ux + dy * uy) / L / (L * 0.7));
      this.apply();
    });
    const end = () => {
      if (!origin) return;
      origin = null;
      if (!this.foldDrag) return;
      this.foldDrag = false;
      this.suppressClick = true;
      if (this.obj.t <= COMMIT_T) void this.finishStory(true, this.foldSeq);
      else this.toMap();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('click', (e) => {
      if (!this.suppressClick) return;
      this.suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  }

  // ---------- 故事页（iframe）----------
  /** 开场之后闲着时先把故事页跑起来（看不见地跑两帧再停住），第一次去故事页就不用等 */
  preload() {
    void this.loadStory().then((ok) => { if (ok && this.phase === 'map') this.parkStory(); });
  }

  private loadStory(): Promise<boolean> {
    if (this.storyReady) return Promise.resolve(true);
    if (!this.storyLoading) {
      this.storyLoading = new Promise<boolean>((resolve) => {
        const f = document.createElement('iframe');
        f.id = 'story';
        f.title = '故事';
        f.src = STORY_FILE; // 先设 src 再插入：初次加载不进历史记录
        f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:1;background:var(--paper);visibility:hidden;';
        const timer = setTimeout(() => resolve(false), 15000);
        f.addEventListener('load', () => {
          clearTimeout(timer);
          void frames(2).then(() => { this.wireLinks(f); this.storyReady = true; resolve(true); });
        }, { once: true });
        this.stage.before(f);
        this.story = f;
      });
    }
    return this.storyLoading;
  }

  private wireLinks(f: HTMLIFrameElement) {
    // 故事页里通向地图的链接（「进入地图」那扇门）不再跳页，改成把纸球展开；回故事页的链接滚回顶
    f.contentDocument?.addEventListener('click', (e) => {
      const a = (e.target as Element).closest?.('a');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (href === '/' || href === '/index.html') { e.preventDefault(); e.stopPropagation(); this.toMap(); }
      else if (/journey/.test(href)) { e.preventDefault(); e.stopPropagation(); f.contentWindow?.scrollTo({ top: 0, behavior: 'smooth' }); }
    }, true);
  }

  private showStory(): Promise<boolean> {
    const p = this.loadStory().then(async (ok) => {
      if (!ok) return false;
      const f = this.story!;
      f.style.display = 'block';
      f.style.visibility = 'visible';
      await frames(2); // 等它画过两帧再开始收拢，避免露出一帧空白
      if (this.phase === 'map') this.parkStory();
      return true;
    });
    this.storyShown = p;
    return p;
  }

  private parkStory() {
    if (this.story) this.story.style.display = 'none';
  }

  // ---------- 历史：浏览器的前进 / 后退也能在两页之间走 ----------
  private push(url: string) {
    if (location.pathname !== url) history.pushState({ page: url }, '', url);
  }

  private onPop = () => {
    if (location.pathname.startsWith('/journey')) this.toStory(false);
    else this.toMap(false);
  };

  // ---------- 从独立打开的故事页回来（整页跳转之后的接管）----------
  /** 首屏的静态纸球由 index.html 的内联脚本摆好；这里让画幅、相机与它对齐，再由 arrived() 接着展开 */
  arrive(q: URLSearchParams) {
    const p = clamp01(parseFloat(q.get('p') ?? '') || 0);
    const t0 = parseFloat(q.get('t0') ?? '');
    const grow = Number.isFinite(t0) && t0 > 0;
    this.deps.onPage('map');
    this.deps.orbit.enabled = false;
    document.body.classList.add('folded');
    this.ballGoal = this.deps.ballView();
    this.clock = 0;
    this.sway = swayAt(0);
    if (grow) {
      // 拖到一半交棒：按松手时刻的墙钟算它此刻长到哪了，与首屏的静态纸球分毫不差
      const cx = parseFloat(q.get('x') ?? ''), cy = parseFloat(q.get('y') ?? '');
      const w = parseFloat(q.get('w') ?? ''), h = parseFloat(q.get('h') ?? '');
      this.from = { left: cx - w / 2, top: cy - h / 2, width: w, height: h };
      const g = growFrom(this.from, p, t0, Date.now());
      this.obj.t = g.t; this.p0 = p; this.c0 = 0;
      this.phase = g.t >= 1 ? 'map' : 'toMap';
      this.apply();
      if (g.t >= 1) { this.settleMap(false); return; }
    } else {
      this.obj.t = 0; this.c = 0; this.phase = 'story';
      this.apply();
      this.setRest(true);
    }
    this.deps.orbit.goal = { ...this.ballGoal };
    this.deps.orbit.cur = { ...this.ballGoal };
  }

  /** 主程序画出第一帧之后调用：换掉静态纸球，接着展开 */
  arrived() {
    const g = document.getElementById('ballGhost');
    if (g) {
      g.style.transition = 'opacity .14s';
      g.style.opacity = '0';
      setTimeout(() => g.remove(), 160);
    }
    if (this.phase === 'toMap') {
      this.setRest(false);
      this.play(1, () => this.settleMap(false));
    } else {
      gsap.delayedCall(this.deps.reduced ? 0 : 0.18, () => this.toMap(false));
    }
  }
}
