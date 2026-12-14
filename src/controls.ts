import * as THREE from 'three';

// 阻尼轨道相机：所有输入只改 goal，每帧 cur 以指数阻尼逼近 goal。
// 拖拽带惯性，滚轮/双指缩放，轻点回调给拾取。全站只有一个「desired state」。
export interface OrbitGoal {
  theta: number;
  phi: number;
  radius: number;
  tx: number;
  ty: number;
  tz: number;
}

export class Orbit {
  goal: OrbitGoal = { theta: 0, phi: 0.85, radius: 95, tx: 0, ty: 0, tz: 0 };
  cur: OrbitGoal = { ...this.goal };
  limits = { phi: [0.1, 1.3] as [number, number], radius: [18, 175] as [number, number], theta: [-1.35, 1.35] as [number, number] };
  /** false 时不响应输入：地图收成小纸球、停在故事页上，以及收展途中 */
  enabled = true;

  onTap?: (x: number, y: number, touch: boolean) => void;
  onDrag?: (dragging: boolean) => void;
  onInteract?: () => void;

  private vel = { theta: 0, phi: 0 };
  private pointers = new Map<number, { x: number; y: number }>();
  private last = { x: 0, y: 0, t: 0 };
  private pinch = 0;
  private dragging = false;
  private moved = false;
  private lastMoveT = 0;

  constructor(private el: HTMLElement) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    el.addEventListener('pointerleave', this.up);
    el.addEventListener('wheel', this.wheel, { passive: false });
  }

  private down = (e: PointerEvent) => {
    if (!this.enabled) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    this.el.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this.dragging = true;
      this.moved = false;
      this.last = { x: e.clientX, y: e.clientY, t: performance.now() };
      this.vel.theta = 0;
      this.vel.phi = 0;
    } else if (this.pointers.size === 2) {
      this.moved = true;
      this.vel.theta = this.vel.phi = 0;
      this.pinch = this.pinchDist();
    }
  };

  private move = (e: PointerEvent) => {
    if (!this.enabled || !this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      // 双指缩放
      this.onInteract?.();
      const d = this.pinchDist();
      if (this.pinch > 0) this.goal.radius = THREE.MathUtils.clamp(this.goal.radius * (this.pinch / d), ...this.limits.radius);
      this.pinch = d;
      this.moved = true;
      return;
    }
    if (!this.dragging) return;
    const dx = e.clientX - this.last.x;
    const dy = e.clientY - this.last.y;
    if (!this.moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 10 : 3)) return;
    if (!this.moved) this.onInteract?.();
    this.moved = true;
    const now = performance.now();
    const dt = Math.max(1, now - this.last.t) / 1000;
    const k = 0.0042;
    this.goal.theta -= dx * k;
    this.goal.phi -= dy * k;
    // 惯性速度（按时间归一，避免帧率影响）
    const blend = 0.5;
    this.vel.theta = this.vel.theta * blend + (-dx * k / dt) * (1 - blend);
    this.vel.phi = this.vel.phi * blend + (-dy * k / dt) * (1 - blend);
    this.last = { x: e.clientX, y: e.clientY, t: now };
    this.lastMoveT = now;
    this.onDrag?.(true);
  };

  private up = (e: PointerEvent) => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      this.dragging = false;
      this.onDrag?.(false);
      // 停顿超过 120ms 再松手视为「停下」，不给惯性
      if (performance.now() - this.lastMoveT > 120) {
        this.vel.theta = 0;
        this.vel.phi = 0;
      }
      if (this.enabled && !this.moved && e.type === 'pointerup') {
        this.onTap?.(e.clientX, e.clientY, e.pointerType === 'touch');
      }
    } else if (this.pointers.size === 1) {
      const p = [...this.pointers.values()][0];
      this.last = { x: p.x, y: p.y, t: performance.now() };
      this.pinch = 0;
    }
  };

  private wheel = (e: WheelEvent) => {
    if (!this.enabled || e.ctrlKey) return;
    e.preventDefault();
    this.onInteract?.();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.goal.radius = THREE.MathUtils.clamp(this.goal.radius * Math.exp(dy * 0.0011), ...this.limits.radius);
  };

  private pinchDist() {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /** 每帧调用：惯性 + 阻尼逼近 */
  update(dt: number) {
    if (!this.dragging && (Math.abs(this.vel.theta) > 2e-3 || Math.abs(this.vel.phi) > 2e-3)) {
      this.goal.theta += this.vel.theta * dt;
      this.goal.phi += this.vel.phi * dt;
      const k = Math.exp(-dt * 3.4);
      this.vel.theta *= k;
      this.vel.phi *= k;
    }
    const L = this.limits;
    this.goal.phi = THREE.MathUtils.clamp(this.goal.phi, ...L.phi);
    this.goal.theta = THREE.MathUtils.clamp(this.goal.theta, ...L.theta);
    this.goal.radius = THREE.MathUtils.clamp(this.goal.radius, ...L.radius);
    const c = this.cur, g = this.goal;
    const ka = 1 - Math.exp(-dt * 17); // 角度：跟手
    const kr = 1 - Math.exp(-dt * 9);  // 半径：稍柔
    const kt = 1 - Math.exp(-dt * 7);  // 目标点：最柔
    c.theta += (g.theta - c.theta) * ka;
    c.phi += (g.phi - c.phi) * ka;
    c.radius += (g.radius - c.radius) * kr;
    c.tx += (g.tx - c.tx) * kt;
    c.ty += (g.ty - c.ty) * kt;
    c.tz += (g.tz - c.tz) * kt;
  }

  apply(camera: THREE.PerspectiveCamera) {
    const c = this.cur;
    const sp = Math.sin(c.phi), cp = Math.cos(c.phi);
    camera.position.set(
      c.tx + c.radius * sp * Math.sin(c.theta),
      c.ty + c.radius * cp,
      c.tz + c.radius * sp * Math.cos(c.theta),
    );
    camera.lookAt(c.tx, c.ty, c.tz);
  }

  get isDragging() { return this.dragging; }
}
