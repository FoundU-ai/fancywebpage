import { canvas2D } from '../canvas2d';

// 俯冲「进入大气层」的那层纱（#veil）——不是一块纯色：预烘好的一团团暖色云雾铺在纸底渐变上，
// 分三层景深（远层小而慢、近层大而快）。穿段（0.44–0.64）云团从屏心向外掠过并长大 = 相机在往前穿；
// 揭幕段（0.76–0.95）云团一边散开一边随元素透明度退场 = 拨云见地。停在半途时云按墙钟慢慢漂（雾是活的）。
// 底仍是 CSS 的径向渐变（canvas 位画画在元素背景之上）——它保证换画法那一刀被盖住，云只负责结构。
// 与 #dive 同一套做法：2D 画布、贴图预烘、dpr 折算、不在场就 display none。

/** 固定种子随机（同一份云每次进来都一样，截图/验收可复现） */
const rng = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const sstep = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** 一团雾的贴图：几枚径向渐变的圆泡叠出不规则轮廓。亮部（云背光）与暗部（云影）各烘一套 */
const puffSprite = (r: number, g: number, b: number, seed: number): HTMLCanvasElement | null => {
  const S = 360;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g2 = canvas2D(c);
  if (!g2) return null;
  const rand = rng(seed);
  for (let i = 0; i < 8; i++) {
    const bx = S / 2 + (rand() - 0.5) * S * 0.52;
    const by = S / 2 + (rand() - 0.5) * S * 0.46;
    const br = S * (0.16 + rand() * 0.2);
    const grad = g2.createRadialGradient(bx, by, 0, bx, by, br);
    // 哑光：峰 ≈0.5，sstep 软落——几枚叠起来是云、单枚不显形
    for (let k = 0; k <= 6; k++) grad.addColorStop(k / 6, `rgba(${r},${g},${b},${(0.5 * (1 - sstep(k / 6))).toFixed(3)})`);
    g2.fillStyle = grad;
    g2.fillRect(0, 0, S, S);
  }
  return c;
};

interface Cloud {
  x: number;
  y: number; // 静息位置（px，随 resize 重撒）
  r: number; // 静息半径（px）
  band: number; // 0 远 / 1 中 / 2 近
  spd: number; // 掠过速度系数（band 派生）
  ph: number; // 呼吸/漂移的相位
  lite: boolean; // 亮部 or 云影
}

export interface Mist {
  /** 画布元素本身（= #veil，进出场的透明度由 main.ts 每帧写在这个元素上） */
  el: HTMLCanvasElement;
  /** op：#veil 元素透明度（main.ts 每帧算好的同一个数，只管进出场的淡）；m：morph 段进度；time：页面秒 */
  draw(op: number, m: number, time: number): void;
  resize(): void;
}

export function mountMist(): Mist {
  const cvs = document.createElement('canvas');
  cvs.id = 'veil';
  cvs.setAttribute('aria-hidden', 'true');
  document.body.append(cvs);
  const ctx = canvas2D(cvs);

  const deep = puffSprite(0xe7, 0xcb, 0x9c, 20260901); // 云影：暖土色（哑，不发灰）
  const lite = puffSprite(0xff, 0xfd, 0xf4, 20260902); // 亮部：云背光的暖白
  if (!ctx || !deep || !lite) {
    // 保留 CSS 渐变遮住场景切换。
    return { el: cvs, draw() {}, resize() {} };
  }
  let clouds: Cloud[] = [];

  const resize = (): void => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    cvs.width = Math.round(innerWidth * dpr);
    cvs.height = Math.round(innerHeight * dpr);
    const rand = rng(20261208);
    const cx = innerWidth / 2;
    const cy = innerHeight / 2;
    const dim = Math.min(innerWidth, innerHeight);
    clouds = [];
    // 三层景深：远层多而小（云影为主）、近层少而大（亮部为主）——叠出「层」的感觉
    const bands: [number, number, number][] = [
      [12, 0.2, 0.34], // [数量, 半径下限, 半径上限]（×min(W,H)）
      [8, 0.28, 0.46],
      [8, 0.4, 0.7],
    ];
    for (let band = 0; band < bands.length; band++) {
      const [n, r0, r1] = bands[band];
      for (let i = 0; i < n; i++) {
        clouds.push({
          x: cx + (rand() * 2 - 1) * innerWidth * 0.62,
          y: cy + (rand() * 2 - 1) * innerHeight * 0.58,
          r: dim * (r0 + rand() * (r1 - r0)),
          band,
          spd: [0.55, 1, 1.7][band],
          ph: rand() * 6.2831,
          lite: band === 2 ? rand() < 0.7 : rand() < 0.3,
        });
      }
    }
  };
  resize();

  let shown = false;
  const draw = (op: number, m: number, time: number): void => {
    const want = op > 0.001;
    if (want !== shown) {
      shown = want;
      cvs.style.display = want ? 'block' : 'none';
    }
    if (!want) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const cx = innerWidth / 2;
    const cy = innerHeight / 2;
    // 穿段（0.44–0.64）往前穿：云从屏心摊开、个头跟着长；揭幕段（0.76–0.95）再摊一轮 = 云散开
    const vp = sstep((m - 0.44) / 0.2);
    const fan = sstep((m - 0.76) / 0.19);
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      const fly = 1 + 1.4 * vp * c.spd + 2.4 * fan * c.spd;
      const grow = 1 + 0.5 * vp * c.spd + 1.1 * fan * c.spd;
      // 雾是活的：停在半途也按墙钟慢漂 + 轻微胀缩（幅度小，不抢戏）
      const dx = Math.sin(time * 0.055 * (0.6 + c.spd * 0.4) + c.ph) * 22;
      const dy = Math.cos(time * 0.042 * (0.6 + c.spd * 0.4) + c.ph * 1.7) * 14;
      const breathe = 1 + 0.06 * Math.sin(time * 0.23 + c.ph);
      const px = cx + (c.x - cx) * fly + dx;
      const py = cy + (c.y - cy) * fly + dy;
      const r = c.r * grow * breathe;
      ctx.globalAlpha = [0.62, 0.55, 0.46][c.band] * (0.82 + 0.18 * Math.sin(time * 0.31 + c.ph * 2.3));
      ctx.drawImage(c.lite ? lite : deep, px - r, py - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
  };

  return { el: cvs, draw, resize };
}
