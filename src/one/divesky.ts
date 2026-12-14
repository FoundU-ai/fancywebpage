import { GLOBE_GLOW_CORE, GLOBE_GLOW_HALO, globeGalaxy, scatterGalaxy, SKY_DEPTH, SKY_FOV } from '../layers/scene';
import { canvas2D } from '../canvas2d';

// 俯冲途中铺在画幅外面的银河。#stage 的 clip-path 把整张 GL 画布裁进画幅里（性能担纲：剪裁开在盒子上
// 展开才不顿，踩过），地球页那幅满屏银河出了画幅就活不下去——落到 #dive 这张 2D 画布上续：
// 它贴在 body 的纸面上（z 在 #stage 之下），地球页时被不透明的 GL 纸底盖住（白画着，看不见）；
// 滚动一离开地球页 clip 一合，GL 那份被裁掉、这份原地顶上。点表与 GL 同源（globeGalaxy + scatterGalaxy），
// 个头、亮度、闪烁、点亮后的洗白都按 GL 那套式子算——同一片星在原地换手，看不出画布换了一张。
// 对齐时踩过的两处观感差（都曾把「换手」看成了「错位」）：
// 1) 着色器点亮后会向 uHot 洗白（炭火式：越亮的芯越泛暖白、在米色纸上反而发淡）——贴图按「色相×亮度」
//    分桶预烘出洗白后的色，逐帧按各自分量的 lit 选桶；
// 2) GL 在 linear 空间混色、出图前编码回 sRGB——贴图的颜色也走同一条管线，直接在 sRGB 里混会偏深偏红

/** 分量基色（sRGB hex）：dim = mix(C0, C1, along)·0.85；点亮后洗向各自的热色（ember 着色器同一套） */
const C0 = [0xf4, 0x62, 0x13];
const C1 = [0xff, 0xe0, 0x47];
const HOT_HALO = [0xff, 0xcd, 0x6e];
const HOT_CORE = [0xff, 0xf6, 0xd0];
const ALONG_BUCKETS = 6;
const LIT_BUCKETS = 5;
/** lit 的上限（着色器 lit = 0.72·smoothstep(0.08, 0.6, vGlow)，0.72 封顶） */
const LIT_MAX = 0.72;

const sstep = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
/** three 的 ColorManagement / colorspace_fragment 同款：sRGB ↔ linear（工作空间混色、出图前编码回） */
const s2l = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const l2s = (x: number): number => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
const hex2lin = (rgb: number[]): number[] => rgb.map((c) => s2l(c / 255));

const C0L = hex2lin(C0);
const C1L = hex2lin(C1);
const HOT_HALO_L = hex2lin(HOT_HALO);
const HOT_CORE_L = hex2lin(HOT_CORE);

export interface DiveSky {
  /** fade：地球页银河亮多少（0–1，与 layers.setGlobeSkyFade 同一个数）；time：页面秒（闪烁同相位）；
   *  zoom：俯冲冲段的后撤倍率（与 layers.setDiveZoom 同一个数——星从画面中心摊开、个头跟着长） */
  draw(fade: number, time: number, zoom?: number): void;
  resize(): void;
}

export function mountDiveSky(): DiveSky {
  const cvs = document.createElement('canvas');
  cvs.id = 'dive';
  cvs.setAttribute('aria-hidden', 'true');
  const ctx = canvas2D(cvs);
  const disabled: DiveSky = { draw() {}, resize() {} };
  if (!ctx) return disabled;
  const tan = Math.tan((SKY_FOV * Math.PI) / 360);
  // 点的个头换算：GL 里 px = size·(base+grow·glow)·uScale/SKY_DEPTH，uScale = 缓冲高/(2tan(fov/2))；
  // 折成 CSS px 与 dpr 无关 = size·(…)·H/(2tan·SKY_DEPTH)
  const K = () => innerHeight / (2 * tan * SKY_DEPTH);

  // 点表：银河（globeGalaxy）+ 散点（scatterGalaxy）各带各的分量系数（GL update() 里同一套常数）
  interface Dot {
    x: number;
    y: number;
    size: number;
    w: number;
    a: number; // along，色相走向
    seed: number;
    hs: number; // halo 分量系数（GLOBE_GLOW_HALO=0.22 / 散点 0.12）
    cs: number; // core 分量系数（GLOBE_GLOW_CORE=0.62 / 散点 0.4）
  }
  let dots: Dot[] = [];
  const sprites: HTMLCanvasElement[] = []; // [(halo|core)·along桶·lit桶]
  let shown = false;

  // 桶化贴图：halo 按 fall² 衰减、芯按 fall（与着色器 uSoft 两档一致）；颜色按 lit 洗向热色——
  // 芯的洗白是逐半径的（mix 系数 = lit·fall²，越靠芯心越白）、halo 整张均匀（uSoft=1 时 mix 系数 = lit）。
  // 颜色一律 linear 里混好再编码，与 GL 的 framebuffer 同一条管线
  const sprite = (kind: 'halo' | 'core', dimLin: number[], hotLin: number[], lit: number): HTMLCanvasElement | null => {
    const S = 64;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = canvas2D(c);
    if (!g) return null;
    const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    const fall = (d: number): number => 1 - sstep(d);
    for (let i = 0; i <= 8; i++) {
      const d = i / 8;
      const f = fall(d);
      const a = kind === 'halo' ? f * f : f;
      const wash = kind === 'halo' ? lit : lit * f * f;
      const col = dimLin.map((v, j) => Math.round(l2s(v + (hotLin[j] - v) * wash) * 255));
      grad.addColorStop(d, `rgba(${col[0]},${col[1]},${col[2]},${a.toFixed(3)})`);
    }
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
    return c;
  };

  const resize = (): void => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    cvs.width = Math.round(innerWidth * dpr);
    cvs.height = Math.round(innerHeight * dpr);
    // 与 GL 那份同一片：同源的种子撒出来，NDC 直接映到整幅（x 撑满宽、y 撑满高）
    const mk = (table: { x: number; y: number; size: number; w: number; along: number; seed: number }[], hs: number, cs: number): Dot[] =>
      table.map((d) => ({
        x: ((d.x + 1) / 2) * innerWidth,
        y: ((1 - d.y) / 2) * innerHeight,
        size: d.size,
        w: d.w,
        a: d.along,
        seed: d.seed,
        hs,
        cs,
      }));
    dots = [...mk(globeGalaxy(), GLOBE_GLOW_HALO, GLOBE_GLOW_CORE), ...mk(scatterGalaxy(), 0.12, 0.4)];
  };
  // 贴图与视口无关，旋转屏幕时复用；任一画布分配失败就跳过整层。
  for (let kind = 0; kind < 2; kind++) {
    const hotLin = kind === 0 ? HOT_HALO_L : HOT_CORE_L;
    for (let b = 0; b < ALONG_BUCKETS; b++) {
      const k = (b + 0.5) / ALONG_BUCKETS;
      const dimLin = C0L.map((c0, i) => (c0 + (C1L[i] - c0) * k) * 0.85);
      for (let l = 0; l < LIT_BUCKETS; l++) {
        const lit = ((l + 0.5) / LIT_BUCKETS) * LIT_MAX;
        const image = sprite(kind === 0 ? 'halo' : 'core', dimLin, hotLin, lit);
        if (!image) return disabled;
        sprites.push(image);
      }
    }
  }
  document.body.append(cvs);
  resize();

  const draw = (fade: number, time: number, zoom = 1): void => {
    const want = fade > 0.001;
    if (want !== shown) {
      shown = want;
      cvs.style.display = want ? 'block' : 'none';
    }
    if (!want) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const k = K();
    const floor = 1.5 / dpr; // GL 的 uMin（设备像素）折成 CSS
    const cx = innerWidth / 2;
    const cy = innerHeight / 2;
    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      const tw = 1 - 0.3 * (0.5 + 0.5 * Math.sin(time * 0.8 + d.seed * 6.2831)); // 与点着色器同一支
      // GL 里 halo 与 core 是两份几何各带各的分量（scene.update 里系数·w·fade）：
      // 个头按生分量、亮度按生分量×闪烁；点亮后各自洗向各自的热色（lit 由各自的 vGlow 给）
      const gh = d.hs * d.w * fade;
      const gc = d.cs * d.w * fade;
      const gtH = gh * tw;
      const gtC = gc * tw;
      if (gtH < 0.002 && gtC < 0.002) continue; // 与着色器同门槛（step(0.002)）
      const b = Math.min(ALONG_BUCKETS - 1, Math.floor(d.a * ALONG_BUCKETS));
      // lit = 0.72·smoothstep(0.08, 0.6, vGlow)（着色器同一支），按桶上限折成贴图桶号
      const lh = Math.min(LIT_BUCKETS - 1, Math.floor((0.72 * sstep((gtH - 0.08) / 0.52) * LIT_BUCKETS) / LIT_MAX));
      const lc = Math.min(LIT_BUCKETS - 1, Math.floor((0.72 * sstep((gtC - 0.08) / 0.52) * LIT_BUCKETS) / LIT_MAX));
      // 后撤（GL 那份是相机的子物体做 scale、个头走 uScale×zoom）：位置从画面中心摊开、个头跟着长，
      // ×zoom 在 uMin 保底之内（GL 的 max(uMin, px·zoom) 同一个次序）
      const halo = Math.max(floor, d.size * (1.3 + 1.6 * gh) * k * zoom);
      const core = Math.max(floor, d.size * (0.36 + 0.5 * gc) * k * zoom);
      const px = cx + (d.x - cx) * zoom;
      const py = cy + (d.y - cy) * zoom;
      ctx.globalAlpha = gtH * 0.55; // halo 的 uAmp
      ctx.drawImage(sprites[(0 * ALONG_BUCKETS + b) * LIT_BUCKETS + lh], px - halo / 2, py - halo / 2, halo, halo);
      ctx.globalAlpha = gtC; // core 的 uAmp
      ctx.drawImage(sprites[(1 * ALONG_BUCKETS + b) * LIT_BUCKETS + lc], px - core / 2, py - core / 2, core, core);
    }
    ctx.globalAlpha = 1;
  };

  return { draw, resize };
}
