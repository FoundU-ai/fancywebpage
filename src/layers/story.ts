// 纯函数：滚动进度 t → 画面状态（零依赖，供测试与场景共用）
//
// 四段一镜到底，一个元素讲到底——一颗光点 = 一位高潜年轻人：
//   01 个人：万点中一颗被点亮、升起
//   02 业务：镜头升到俯视，线稿平面图画出来；光点俯冲进去，沿路线走，路线与墙线被逐段点亮，经过的工位变成炭火
//   03 组织：平面图成了大楼的一层，上面几层逐层长出来；光点沿中轴上升，经过哪层哪层变暖，整栋楼亮起来
//   04 合作品牌：镜头再升高，客户的 logo 从楼脚往外像涟漪一样浮现在地面；楼淡出，logo 升到空中围成真 3D 环绕，标题落在环中心

import { clamp01, routePoint } from './layout';

export { clamp01 };

export const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

export const smoothstep = (a: number, b: number, x: number): number => {
  if (a === b) return x < a ? 0 : 1;
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};

export const seg = (t: number, a: number, b: number): number =>
  a === b ? (t < a ? 0 : 1) : clamp01((t - a) / (b - a));

// 指数逼近：滚轮/导航/触摸甩出都用它，dt 越大越接近目标、永不过冲
export const damp = (cur: number, goal: number, dt: number, rate: number): number => {
  if (!(dt > 0) || !Number.isFinite(dt)) return cur;
  return goal - (goal - cur) * Math.exp(-dt * rate);
};

export const tFromScroll = (scrollY: number, trackH: number, vh: number): number => {
  const span = trackH - vh;
  if (!(span > 0)) return 0;
  return clamp01(scrollY / span);
};

export const parseT = (raw: string | null | undefined): number | null => {
  if (raw == null) return null;
  const s = raw.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? clamp01(n) : null;
};

export const SECTIONS = [
  { key: 'person', num: '01', title: '个人', a: 0.0, b: 0.26 },
  { key: 'business', num: '02', title: '业务', a: 0.26, b: 0.54 },
  { key: 'org', num: '03', title: '组织', a: 0.54, b: 0.78 },
  { key: 'brands', num: '04', title: '合作品牌', a: 0.78, b: 1.0 },
] as const;

export const sectionIndex = (t: number): number => {
  const c = clamp01(t);
  for (let i = 0; i < SECTIONS.length - 1; i++) {
    if (c < SECTIONS[i].b) return i;
  }
  return SECTIONS.length - 1;
};

// 导航落点：每段读到 45% 处——文案已经入场、这一段的动作看得到一半；最后一段直接到终态（环成形、标题在场）
export const sectionRest = (i: number): number => {
  const last = SECTIONS.length - 1;
  const k = Math.max(0, Math.min(last, i));
  const s = SECTIONS[k];
  return k === last ? s.b : s.a + (s.b - s.a) * 0.45;
};

// ---------- 镜头 ----------
export interface CamGoal {
  px: number;
  py: number;
  pz: number;
  lx: number;
  ly: number;
  lz: number;
}

// 画面比例从 1.2 窄到 0.5，横屏构图过渡到竖屏构图；0 = 横屏，1 = 竖屏
export const narrowOf = (aspect: number): number => {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? Math.max(0.25, aspect) : 1;
  return clamp01((1.2 - safeAspect) / 0.7);
};

// 横屏（aspect ≥ 1.2）每段两三帧：段内慢慢推，段与段之间大动
//   0.00–0.20 一个人：贴地平视，光点在画面正中、万点铺向地平线
//   0.30–0.52 平面图：升到 50° 俯视，平面图偏右，左边留给文字
//   0.62–0.78 大楼：退到 3/4 视角，整栋楼在画面右半边，文字在左
//   0.84 地面：高角度俯瞰，楼脚四周的地面铺满画面（logo 涟漪）
//   0.96 环绕：降到与人同高，环在正前方，标题落在环中心；之后镜头停住，只剩环在转
// 竖屏（aspect ≤ 0.5）：同一组视线，注视点回到中线，镜头沿视线退远（pull 是退远倍数：宽画面退 2.2 倍，环绕段只退 1.5 倍），文字挪到上方。
// 竖屏的文案常驻画面上段（01/02/03 章节清单），取景跟着让位：nOff 把镜头与注视点一起平移抬高（世界单位）——
// 画面内容整体下移、透视与个头不变，平面图/大楼落在文字之下的下半幅；nPull 是竖屏专用的退远倍数，
// 盖过默认的 1.2（大楼段退少一点，楼在窄屏上更大、把下半幅填满）。横屏（narrow=0）两者都不生效
type CamKey = { t: number; pull?: number; nOff?: number; nPull?: number } & CamGoal;
const CAM_KEYS: CamKey[] = [
  { t: 0.0, px: 0, py: 3.4, pz: 23, lx: 0, ly: 2.6, lz: 0 },
  { t: 0.2, px: 0, py: 5.2, pz: 19, lx: 0, ly: 4.6, lz: 0 },
  { t: 0.3, px: -3, py: 48, pz: 40, lx: -8, ly: 0, lz: 0, nOff: 8, nPull: 0.75 },
  { t: 0.52, px: -2, py: 45, pz: 37, lx: -8, ly: 0, lz: 0, nOff: 8, nPull: 0.75 },
  { t: 0.62, px: 38, py: 25, pz: 62, lx: -7, ly: 6, lz: 0, nOff: 9, nPull: 0.62 },
  { t: 0.78, px: 35, py: 23, pz: 57, lx: -7, ly: 7, lz: 0, nOff: 9, nPull: 0.62 },
  { t: 0.84, px: 0, py: 60, pz: 66, lx: 0, ly: 3, lz: 0 },
  { t: 0.96, px: 0, py: 14.8, pz: 50, lx: 0, ly: 14.8, lz: 0, pull: 0.5 },
  { t: 1.0, px: 0, py: 14.8, pz: 50, lx: 0, ly: 14.8, lz: 0, pull: 0.5 },
];

// orbitPull：竖屏下环绕段镜头退远的倍数（不给就用关键帧里的 0.5）——合成一页里环要给底下的提示让位，退得更多
export const cameraAt = (t: number, aspect: number, orbitPull?: number): CamGoal => {
  const c = clamp01(t);
  let i = 0;
  while (i < CAM_KEYS.length - 2 && c > CAM_KEYS[i + 1].t) i++;
  const k0 = CAM_KEYS[i];
  const k1 = CAM_KEYS[i + 1];
  const w = smoothstep(k0.t, k1.t, c);
  const narrow = narrowOf(aspect);
  const pullOf = (k: CamKey) => (k.pull === undefined ? k.nPull ?? 1.2 : orbitPull ?? k.pull);
  const goal: CamGoal = {
    px: lerp(k0.px, k1.px, w),
    py: lerp(k0.py, k1.py, w),
    pz: lerp(k0.pz, k1.pz, w),
    lx: lerp(k0.lx, k1.lx, w),
    ly: lerp(k0.ly, k1.ly, w),
    lz: lerp(k0.lz, k1.lz, w),
  };
  // 竖屏：注视点拉回中线，镜头沿视线退远
  goal.lx *= 1 - narrow;
  const mul = 1 + lerp(pullOf(k0), pullOf(k1), w) * narrow;
  goal.px = goal.lx + (goal.px - goal.lx) * mul;
  goal.py = goal.ly + (goal.py - goal.ly) * mul;
  goal.pz = goal.lz + (goal.pz - goal.lz) * mul;
  // 竖屏取景下移：镜头与注视点一起抬 nOff（画面内容整体落向下半幅，文字留在上段）；环绕段归零——
  // 环心与地球必须钉在屏幕正中（品牌墙的大字、球停泊位都按中心定位）
  const nOff = lerp(k0.nOff ?? 0, k1.nOff ?? 0, w) * narrow;
  goal.py += nOff;
  goal.ly += nOff;
  return goal;
};

// ---------- 光点（主角） ----------
export const HERO_START_Y = 0.3;
export const HERO_RISE_Y = 3.8;
export const TOWER_FLOORS = 4;
export const FLOOR_H = 3.2;
export const TOWER_TOP = TOWER_FLOORS * FLOOR_H;
export const HERO_TOP_Y = TOWER_TOP + 0.8;
export const ORBIT_Y = 14.8;

export interface HeroState {
  x: number;
  y: number;
  z: number;
  core: number;
  halo: number;
  size: number;
}

export const heroAt = (t: number, time: number, reduced: boolean): HeroState => {
  // 点亮是时间驱动的（开场 0.5–1.5s 像炭火一样着起来）；滚过去以后再滚回来也不灭
  const intro = reduced ? 1 : smoothstep(0.5, 1.5, time);
  const lit = Math.max(intro, smoothstep(0.04, 0.1, t));
  let x = 0;
  let y = lerp(HERO_START_Y, HERO_RISE_Y, smoothstep(0.08, 0.2, t));
  let z = 0;
  if (t >= 0.26) {
    const start = routePoint(0);
    if (t < 0.37) {
      // 从升起的位置俯冲到平面图入口
      const k = smoothstep(0.26, 0.37, t);
      x = lerp(0, start.x, k);
      z = lerp(0, start.z, k);
      y = lerp(HERO_RISE_Y, 0.4, k);
    } else if (t < 0.55) {
      const p = routePoint(seg(t, 0.37, 0.55));
      x = p.x;
      z = p.z;
      y = 0.4;
    } else {
      // 沿大楼中轴上升，过每一层
      const p3 = seg(t, 0.54, 0.78);
      y = lerp(0.4, HERO_TOP_Y, smoothstep(0.05, 0.9, p3));
      // 最后升到环绕中心
      y = lerp(y, ORBIT_Y, smoothstep(0.78, 0.86, t));
    }
  }
  // 到了品牌段，芯淡下去、光晕放大——变成标题背后一团暖光
  const soft = smoothstep(0.86, 0.97, t);
  return {
    x,
    y,
    z,
    core: lit * (1 - 0.6 * soft),
    halo: lit * (1 - 0.35 * soft),
    size: 1 + 1.6 * soft,
  };
};

// ---------- 平面图（也是大楼的第 0 层） ----------
export interface PlanState {
  draw: number; // 线稿从入口向外画出来
  head: number; // 光点沿路线的进度；墙线按离路线的先后跟着亮
  fade: number;
}

export const planAt = (t: number): PlanState => ({
  draw: seg(t, 0.27, 0.355),
  head: seg(t, 0.37, 0.55),
  fade: 1 - smoothstep(0.8, 0.885, t),
});

// ---------- 大楼 ----------
export interface FloorState {
  rise: number; // 这一层从地面长出来的进度
  lit: number; // 光点经过 → 变暖
  alpha: number;
}

// 第 i 层（1..TOWER_FLOORS）在第 3 段里开始长的时刻：一层接一层，每层都在光点升到它之前长到位
export const floorRise = (p3: number, i: number): number => {
  const s = 0.02 + 0.16 * (i - 1);
  return smoothstep(s, s + 0.26, p3);
};

// 最后一层长到位的组织段进度（第 4 层从 0.50 开始长、0.26 长到位）：整栋楼盖满。
// 合成一页的组织停靠点停在这里——楼立起来了再停，不停在半截（见 one/scroll.ts 的 stops）
export const FLOORS_DONE_P3 = 0.02 + 0.16 * (TOWER_FLOORS - 1) + 0.26;

export const towerAt = (t: number, heroY: number): FloorState[] => {
  const fade = 1 - smoothstep(0.8, 0.885, t);
  const p3 = seg(t, 0.54, 0.78);
  const out: FloorState[] = [];
  for (let i = 0; i <= TOWER_FLOORS; i++) {
    out.push({
      rise: i === 0 ? 1 : floorRise(p3, i),
      // 光点从下往上经过这一层的高度时点亮
      lit: smoothstep(i * FLOOR_H - 0.5, i * FLOOR_H + 0.3, heroY),
      alpha: fade,
    });
  }
  return out;
};

// ---------- 合作品牌 ----------
export interface LogoState {
  appear: number; // 地面涟漪
  mode: number; // 0 地面 → 1 环绕
  hole: number; // 环中心的洞
}

// holeK：环中心留洞的份量。独立打开时洞里放的是替身图，要留洞；合成一页时真的地球画在环里、
// 自己会挡住后面的 logo，前面的 logo 要压在地球上——不留洞
export const logosAt = (t: number, holeK = 1): LogoState => ({
  appear: seg(t, 0.8, 0.89),
  mode: seg(t, 0.895, 0.965),
  hole: smoothstep(0.955, 0.975, t) * holeK,
});

// 环的转速：升起来那一下甩一下（总共约 20°、拖满整个入场聚拢的 2.8s），然后慢下来匀速漂（ExplorNeo：1 + 32·e^(−1.8t)）
export const spinSpeed = (age: number, reduced: boolean): number =>
  reduced ? 0.015 : 0.05 + 0.5 * Math.exp(-Math.max(0, age) * 1.5);

// ---------- 环中心的地球（地图页的小纸球）----------
export interface BallState {
  x: number; // 球心在屏幕上的位置（px）
  y: number;
  r: number; // 半径（px）
  o: number; // 透明度：洞开了才浮现
}

// 品牌段收尾：环成形、洞开了，地球在环中心浮现——从主角升到环中心留下的那团暖光里凝出来；点它就进地图。
// 独立打开时本页画一张替身图；嵌在地图页里时由地图页画真的球。两边都按这一个式子定位，所以不会跳
export const ballAt = (t: number, vw: number, vh: number): BallState => {
  const hole = logosAt(t).hole;
  const narrow = narrowOf(vh > 0 ? vw / vh : 1);
  // 半径约为短边的 25%（1440×900 时直径 450）——环贴着它转：前排 logo 刚好压在地球下沿上、两侧离球不远、
  // 后排从上沿后面露头（轨道的尺寸见 logos.ts）；竖屏画面窄，按短边算要更大一点才压得住场
  const r = Math.min(vw, vh) * lerp(0.25, 0.33, narrow);
  return { x: vw / 2, y: vh / 2, r: r * (0.75 + 0.25 * hole), o: hole };
};

// ---------- 万点与文案 ----------
export const dotsFade = (t: number): number =>
  (1 - 0.7 * smoothstep(0.56, 0.66, t)) * (1 - smoothstep(0.8, 0.875, t));

// 开场被点亮的那颗旁边，有几颗也跟着亮一下——「万点」是活的
export const neighborGlow = (t: number): number =>
  smoothstep(0.06, 0.14, t) * (1 - smoothstep(0.24, 0.33, t));

export interface CopyState {
  o: number;
  y: number;
}

// 每段一块文案：段内 16%–28% 入场、84%–96% 退场；第一块开场就由时间淡入；最后一块（标题）等环绕成形后才出
export const copyAt = (t: number, time: number, reduced: boolean): CopyState[] => {
  const intro = reduced ? 1 : smoothstep(0.25, 0.9, time);
  const last = SECTIONS.length - 1;
  return SECTIONS.map((s, i) => {
    const p = seg(t, s.a, s.b);
    const fin = i === 0 ? intro : i === last ? smoothstep(0.88, 0.97, p) : smoothstep(0.16, 0.28, p);
    const fout = i === last ? 1 : 1 - smoothstep(0.84, 0.96, p);
    return { o: fin * fout, y: (1 - fin) * 36 - (1 - fout) * 110 };
  });
};

export const hintFade = (t: number): number => 1 - smoothstep(0.01, 0.04, t);
