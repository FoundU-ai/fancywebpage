# 光的旅程 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 subagent-driven-development（推荐）或 executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 在 `/journey/index.html` 做一个滚动驱动的单画面叙事页：一个光点从被看见、沿带流动、让楼群变暖，到纸立起来看见全貌，最后两扇门。

**架构：** 滚动进度 `t` 是全站唯一真值，经指数阻尼得到 `ts`；六拍的时间函数、带 / 点 / 楼的空间布局、点亮模型全部是**无依赖的纯函数**（`story.ts`、`layout.ts`），three.js 模块只负责把纯函数的输出画出来。页面自成目录，不碰地图原型的任何文件。

**技术栈：** Vite 6 + TypeScript 5.9 + three.js 0.187 + GSAP 3.15（只用于开场淡入）；测试用 Node 26 内置 `node --test` 直接跑 `.ts`，无新增依赖。

**规格：** [docs/superpowers/specs/2026-12-05-light-journey-design.md](../specs/2026-12-05-light-journey-design.md)

## 全局约束

- 只新增 `journey/**` 与 `src/journey/**`；**不改** `index.html`、`src/*.ts`（地图原型）、`src/style.css`、`package.json`、`tsconfig.json`，不新增 `vite.config`。
- `src/journey/*.ts` 会被另一会话的 `npm run build`（`tsc --noEmit`）检查：必须 strict 通过；不用 `enum`、不用类的参数属性（`constructor(private x)`）、类型导入用 `import type`。
- 纯模块 `story.ts`、`layout.ts` **零 import**；测试文件在 `journey/tests/`，import 时带 `.ts` 扩展名。
- 色值照抄规格：纸 `#FAF6EF`、墨 `#1F1B16`、次级墨 `#6F665A`、发丝线 `#E9E1D0`、带 `#F46213 → #FFE047`、楼冷 `#4C7BE8` → 暖 `#FF9A2E`。
- 时长四档：0.25 / 0.5 / 2 / 5 秒；缓动只用 `sine.inOut`、`power1.in`、默认。
- 文案照抄规格第三节，一字不改。
- 提交只 `git add journey src/journey docs/旅程截图 docs/superpowers`；仓库尚无提交，直接提交在当前分支 `master`（另一会话的未跟踪文件不受影响）。
- 代码注释用中文，风格对齐现有 `src/main.ts`（紧凑、2 空格、单引号、分号）。

## 审查重点（Review Focus）

1. **滚到底再滚回顶**：状态必须完全可逆——回到 `t=0` 时所有点回到淡、楼回到冷、门消失，不能残留「已找到」。
2. **切走标签页再回来**：帧间隔 `dt` 可能是几十秒，阻尼一步到位即可，不能 NaN、不能过冲。
3. **`?t=` 非法值**（`abc`、`7`、`-1`）：钳制或忽略，页面照常可滚，不能让 `t` 变成 NaN。
4. **竖屏 aspect < 0.6**：相机必须自动拉远，带和楼不溢出画面。
5. **`prefers-reduced-motion`**：跳过动画，初始直接停在第五拍终态 + 两扇门（`t=1`）；若用户手动往上滚，无阻尼直接跟随，六拍仍可看全。

---

## 文件结构

| 文件 | 职责 |
|---|---|
| `src/journey/story.ts` | 纯函数：六拍区间、插值工具、滚动→t、阻尼、光点位置、点亮模型、楼温、文字透明度、相机目标 |
| `src/journey/layout.ts` | 纯函数：种子随机、带曲线、点散布、最近邻、楼群摆放 |
| `src/journey/scroll.ts` | DOM：监听滚动产出 `t`，每帧阻尼成 `ts`；处理 `?t=` 钉住 |
| `src/journey/overlay.ts` | DOM：六拍文字与两扇门的透明度、开场淡入 |
| `src/journey/ribbon.ts` | three.js：渐变带网格 + 带内流动细线 |
| `src/journey/points.ts` | three.js：光点（芯 + 柔光两层）与「看见」时的细线 |
| `src/journey/buildings.ts` | three.js：线稿楼，颜色与浮起可补间 |
| `src/journey/particles.ts` | three.js：80 点星图 |
| `src/journey/main.ts` | 装配：渲染器、相机、主循环、调试钩子 |
| `src/journey/style.css` | tokens、纸纹、文字层、门 |
| `journey/index.html` | 页面骨架 |
| `journey/tests/story.test.ts`、`layout.test.ts` | 纯函数测试 |
| `journey/tests/shots.mjs` | 无头 Chrome 截图脚本 |

---

### 任务 1：页面骨架与滚动

**文件：**
- 创建：`journey/index.html`、`src/journey/style.css`、`src/journey/scroll.ts`、`src/journey/story.ts`（本任务只放插值工具与滚动相关函数）
- 测试：`journey/tests/story.test.ts`

- [ ] **步骤 1：编写失败的测试**

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { clamp01, smoothstep, seg, damp, tFromScroll, parseT, nextTs, initialT } from "../../src/journey/story.ts";

test("clamp01 钳到 0–1", () => { assert.equal(clamp01(-1), 0); assert.equal(clamp01(0.4), 0.4); assert.equal(clamp01(2), 1); });
test("smoothstep 端点为 0/1，中点 0.5，单调", () => {
  assert.equal(smoothstep(0.2, 0.8, 0.1), 0); assert.equal(smoothstep(0.2, 0.8, 0.9), 1);
  assert.equal(smoothstep(0.2, 0.8, 0.5), 0.5);
  assert.ok(smoothstep(0.2, 0.8, 0.3) < smoothstep(0.2, 0.8, 0.4));
});
test("seg 是线性进度并钳制", () => { assert.equal(seg(0.35, 0.3, 0.5), 0.25); assert.equal(seg(0, 0.3, 0.5), 0); assert.equal(seg(1, 0.3, 0.5), 1); });
test("damp 指数逼近：dt 越大越接近目标，永不过冲，dt=0 不动", () => {
  assert.equal(damp(0, 1, 0, 7), 0);
  const a = damp(0, 1, 0.016, 7), b = damp(0, 1, 0.1, 7), c = damp(0, 1, 60, 7);
  assert.ok(0 < a && a < b && b <= 1); assert.equal(c, 1);
  assert.ok(Number.isFinite(damp(0, 1, 1000, 7)));
  assert.equal(damp(0.2, 0.6, NaN, 7), 0.2); assert.equal(damp(0.2, 0.6, -1, 7), 0.2); // 切标签页回来的脏 dt 不能污染状态
});
test("tFromScroll：0 到 1，轨迹不足一屏时为 0，负数钳 0", () => {
  assert.equal(tFromScroll(0, 7000, 1000), 0); assert.equal(tFromScroll(6000, 7000, 1000), 1);
  assert.equal(tFromScroll(3000, 7000, 1000), 0.5); assert.equal(tFromScroll(0, 500, 1000), 0); assert.equal(tFromScroll(-50, 7000, 1000), 0);
});
test("parseT：合法值钳到 0–1，非法为 null", () => {
  assert.equal(parseT("0.4"), 0.4); assert.equal(parseT("7"), 1); assert.equal(parseT("-1"), 0); assert.equal(parseT("abc"), null); assert.equal(parseT(""), null);
});
test("nextTs：reduced 时直接跟随，否则阻尼", () => {
  assert.equal(nextTs(0.2, 0.6, 0.016, true), 0.6);
  const v = nextTs(0.2, 0.6, 0.016, false);
  assert.ok(0.2 < v && v < 0.6);
});
test("initialT：?t= 优先；否则 reduced 直接落 1（终态），常规落 0", () => {
  assert.equal(initialT(0.4, true), 0.4); assert.equal(initialT(0.4, false), 0.4);
  assert.equal(initialT(null, true), 1); assert.equal(initialT(null, false), 0);
});
```

- [ ] **步骤 2：运行测试验证失败**

运行：`node --test "journey/tests/story.test.ts"`
预期：FAIL，`Cannot find module '…/src/journey/story.ts'`

- [ ] **步骤 3：在 `src/journey/story.ts` 实现导出**

```ts
export const clamp01 = (x: number): number => …
export const smoothstep = (a: number, b: number, x: number): number => …  // 钳制后 hermite：k²(3−2k)
export const seg = (t: number, a: number, b: number): number => …        // clamp01((t−a)/(b−a))
export const damp = (cur: number, goal: number, dt: number, rate: number): number => …  // dt 不为正（含 NaN）原样返回 cur；否则 cur + (goal−cur)·(1−e^(−dt·rate))
export const tFromScroll = (scrollY: number, trackH: number, vh: number): number => …
export const parseT = (raw: string | null | undefined): number | null => …  // 非有限数为 null
export const nextTs = (ts: number, t: number, dt: number, reduced: boolean): number => …  // reduced 时直接返回 t，否则 damp(ts, t, dt, 7)
export const initialT = (paramT: number | null, reduced: boolean): number => …            // paramT 非空用 paramT；否则 reduced 返回 1（直接落终态），常规返回 0
```

- [ ] **步骤 4：运行测试验证通过**

运行：`node --test "journey/tests/story.test.ts"`
预期：PASS，8 个测试

- [ ] **步骤 5：创建 `journey/index.html` 与 `src/journey/style.css`**

`index.html` 结构（脚本用 `/src/journey/main.ts`，样式用 `/src/journey/style.css`，字体沿用 `/fonts/`）：
`#ambient`（三团慢漂光晕，照抄 `src/style.css` 的 `.g1/.g2/.g3`）→ `#stage > canvas#scene` → `header#top`（logo `/logo.png` + `FoundU.ai` / `找到你`）→ `#overlay`（5 个 `p.line[data-beat="1..5"]`，文案依次：先看见一个人。/ 一个一个，被找到。/ 组织，因此年轻。/ 22 年 · 500+ 企业 · 10,000+ 年轻人 / 你是谁？）→ `#doors`（两个 `<a>`：`加入这一代` `从一个真实需求开始`，href `#`；一个 `<a href="/">进入地图</a>`）→ `div#track`（`height: 700vh`）。
`style.css`：复制 `:root` tokens、两条 `@font-face`、纸纹 `body::after`；`#stage/#overlay/#doors` 固定定位；`.line` 居中偏上、`clamp(28px, 4.5vw, 56px)`、字重 500、`opacity: 0`；门的按钮沿用 `.pill` / `.round` 的胶囊样式；`#doors` 默认 `opacity: 0; pointer-events: none`；`@media (max-width: 720px)` 缩小字号。

- [ ] **步骤 6：创建 `src/journey/scroll.ts`**

```ts
export class Scroll {
  t = 0;                 // 即时滚动进度
  ts = 0;                // 阻尼后的进度，每帧由 update() 推进
  pinned = false;        // ?t= 钉住时为 true，首次用户输入解除
  constructor(track: HTMLElement, reduced: boolean)  // history.scrollRestoration='manual'；用 initialT(parseT(?t), reduced) 设初始 t/ts 并 scrollTo(0, t·(trackH−vh))；若 ?t 合法则 pinned=true
  update(dt: number): void   // 读 scrollY → t；pinned 时 ts=t，否则 ts=nextTs(ts, t, dt, reduced)
}
```
用户首次 `wheel` / `pointerdown` / `keydown` 时 `pinned = false`。

- [ ] **步骤 7：创建最小 `src/journey/main.ts`**

只做：创建 `Scroll`，每帧把 `document.title` 设为 `t=${ts.toFixed(3)}`（临时调试读数，任务 4 替换）。

- [ ] **步骤 8：手动验证**

另一会话的 dev server 在 `http://localhost:5173`；打开 `http://localhost:5173/journey/index.html`：纸底 + 光晕 + 品牌 + 一条滚动轨迹；标题栏数字随滚动从 0 到 1；加 `?t=0.4` 刷新后标题直接显示约 0.400，滚动后恢复跟随。若 5173 未运行：`npx vite --port 5174 --strictPort`。

- [ ] **步骤 9：Commit**

```bash
git add journey src/journey docs/superpowers
git commit -m "feat(journey): 页面骨架、纸底样式与滚动进度" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### 任务 2：六拍时间线与点亮模型

**文件：**
- 修改：`src/journey/story.ts`
- 测试：`journey/tests/story.test.ts`（追加）

- [ ] **步骤 1：编写失败的测试**

```ts
import { BEATS, beatIndex, headAlong, heroOn, waveOn, allOn, buildingWarmth, lineAlpha, doorsAlpha, pointGlow, cameraAt, HERO_ALONG } from "../../src/journey/story.ts";

test("beatIndex 边界：区间左闭右开，1 落最后一拍", () => {
  assert.equal(beatIndex(0), 0); assert.equal(beatIndex(0.1), 1); assert.equal(beatIndex(0.28), 2); assert.equal(beatIndex(0.52), 3);
  assert.equal(beatIndex(0.72), 4); assert.equal(beatIndex(0.9), 5); assert.equal(beatIndex(1), 5); assert.equal(BEATS.length, 6);
});
test("headAlong：看见拍停在主角处，流动拍单调到 1，之后保持 1", () => {
  assert.equal(headAlong(0.2), HERO_ALONG);
  const a = headAlong(0.3), b = headAlong(0.4), c = headAlong(0.5);
  assert.ok(HERO_ALONG < a && a < b && b < c && c < 1); assert.equal(headAlong(0.6), 1);
});
test("开关函数在拍内 0→1", () => {
  assert.equal(heroOn(0.1), 0); assert.equal(heroOn(0.16), 1);
  assert.equal(waveOn(0.28), 0); assert.equal(waveOn(0.32), 1);
  assert.equal(allOn(0.72), 0); assert.equal(allOn(0.9), 1);
});
test("buildingWarmth：靠近带子的楼先暖，每栋 0→1", () => {
  assert.equal(buildingWarmth(0.52, 0, 10), 0);
  const mid = 0.6;
  assert.ok(buildingWarmth(mid, 0, 10) > buildingWarmth(mid, 9, 10));
  assert.equal(buildingWarmth(0.72, 9, 10), 1);
});
test("lineAlpha：只在所属拍可见，拍中为 1", () => {
  assert.equal(lineAlpha(0.05, 1), 0); assert.equal(lineAlpha(0.19, 1), 1); assert.equal(lineAlpha(0.28, 1), 0);
  assert.equal(lineAlpha(0.62, 3), 1); assert.equal(lineAlpha(0.62, 2), 0);
});
test("doorsAlpha 从 0.90 起淡入，0.96 全显", () => { assert.equal(doorsAlpha(0.9), 0); assert.equal(doorsAlpha(0.96), 1); });
test("pointGlow：无人点亮时为基础亮度 0.12", () => {
  const g = pointGlow(0.7, { heroOn: 0, head: HERO_ALONG, waveOn: 0, all: 0 });
  assert.equal(g.core, 0.12); assert.equal(g.halo, 0);
});
test("pointGlow：主角点亮为 1，邻居随距离衰减", () => {
  const s = { heroOn: 1, head: HERO_ALONG, waveOn: 0, all: 0 };
  assert.equal(pointGlow(HERO_ALONG, s).core, 1); assert.equal(pointGlow(HERO_ALONG, s).halo, 1);
  const n = pointGlow(HERO_ALONG + 0.03, s).core;
  assert.ok(n > 0.12 && n < 1); assert.equal(pointGlow(HERO_ALONG + 0.2, s).core, 0.12);
});
test("pointGlow：浪头最亮，走过的地方留在 0.55，未到的不亮", () => {
  const s = { heroOn: 1, head: 0.6, waveOn: 1, all: 0 };
  assert.ok(pointGlow(0.6, s).core > 0.95); assert.equal(pointGlow(0.35, s).core, 0.55); assert.equal(pointGlow(0.8, s).core, 0.12);
});
test("pointGlow：到处一拍全部点亮，可逆回到起点", () => {
  const on = pointGlow(0.9, { heroOn: 1, head: 1, waveOn: 1, all: 1 });
  assert.ok(on.core >= 0.9);
  const back = pointGlow(0.9, { heroOn: 0, head: HERO_ALONG, waveOn: 0, all: 0 });
  assert.equal(back.core, 0.12); assert.equal(back.halo, 0);
});
test("cameraAt：纸立起来时 phi 变大、半径拉远；竖屏更远", () => {
  const a = cameraAt(0.7, 1.6), b = cameraAt(0.9, 1.6), c = cameraAt(0.7, 0.5);
  assert.ok(b.phi > a.phi + 0.4 && b.radius > a.radius * 1.8);
  assert.ok(c.radius >= a.radius * 1.8);
  for (const t of [0, 0.23, 0.5, 0.77, 1]) for (const k of ["phi", "radius", "tx", "ty", "tz", "theta"] as const) assert.ok(Number.isFinite(cameraAt(t, 1.6)[k]));
});
```

- [ ] **步骤 2：运行测试验证失败**

运行：`node --test "journey/tests/story.test.ts"`
预期：FAIL，`BEATS` / `beatIndex` 未导出

- [ ] **步骤 3：在 `story.ts` 追加**

```ts
export const BEATS = [ { key: 'start', a: 0.00, b: 0.10 }, { key: 'see', a: 0.10, b: 0.28 }, { key: 'flow', a: 0.28, b: 0.52 },
  { key: 'young', a: 0.52, b: 0.72 }, { key: 'every', a: 0.72, b: 0.90 }, { key: 'doors', a: 0.90, b: 1.00 } ] as const;
export const HERO_ALONG = 0.22;
export const beatIndex = (t: number): number => …
export const headAlong = (t: number): number => …   // t<0.28 → HERO_ALONG；[0.28,0.52] → lerp(HERO_ALONG, 1, sine.inOut(seg))，其中 sine.inOut(k)=(1−cos(πk))/2；否则 1
export const heroOn = (t: number): number => …      // smoothstep(0.10, 0.16, t)
export const waveOn = (t: number): number => …      // smoothstep(0.28, 0.32, t)
export const allOn = (t: number): number => …       // smoothstep(0.72, 0.90, t)
export const buildingWarmth = (t: number, order: number, count: number): number => …
  // 起点start = 0.52 + 0.12·order/count，smoothstep(start, start+0.08, t)
export const lineAlpha = (t: number, i: number): number => …
  // 拍 i 的 [a,b]：smoothstep(a, a+0.15(b−a), t) · (1 − smoothstep(b−0.12(b−a), b, t))
export const doorsAlpha = (t: number): number => …  // smoothstep(0.90, 0.96, t)
export interface GlowState { heroOn: number; head: number; waveOn: number; all: number }
export interface Glow { core: number; halo: number }
export const pointGlow = (along: number, s: GlowState): Glow => …
  // core=0.12, halo=0
  // 主角：d=|along−HERO_ALONG|；d<0.004 → core=max(·,heroOn), halo=max(·,heroOn)；否则 d<0.06 → core=max(·, heroOn·0.45·(1−d/0.06))
  // 浪：HERO_ALONG≤along≤head → trail=head−along, near=e^(−18·trail)；core=max(·, max(near,0.55)·waveOn)，halo=max(·, near·waveOn)
  // 到处：core=max(·, 0.9·all)，halo=max(·, 0.5·all)；输出 clamp01
export interface CamGoal { phi: number; radius: number; tx: number; ty: number; tz: number; theta: number }
const CAM_KEYS: ({ t: number } & CamGoal)[] = [
  { t: 0.00, phi: 0.18, radius: 62, tx: -46, ty: 0, tz: 0, theta: 0 },
  { t: 0.10, phi: 0.18, radius: 60, tx: -40, ty: 0, tz: 0, theta: 0 },
  { t: 0.28, phi: 0.20, radius: 56, tx: -38, ty: 0, tz: 0, theta: 0 },
  { t: 0.52, phi: 0.24, radius: 58, tx: 30, ty: 0, tz: 0, theta: 0 },
  { t: 0.72, phi: 0.40, radius: 54, tx: 44, ty: 0, tz: 0, theta: 0 },
  { t: 0.90, phi: 0.95, radius: 118, tx: 46, ty: 0, tz: 0, theta: -0.35 },
  { t: 1.00, phi: 0.98, radius: 124, tx: 46, ty: 0, tz: 0, theta: -0.40 },
];
export const cameraAt = (t: number, aspect: number): CamGoal => …
  // 相邻关键帧间 smoothstep 插值；radius *= max(1, 0.9/aspect)（竖屏拉远）
```

- [ ] **步骤 4：运行测试验证通过**

运行：`node --test "journey/tests/story.test.ts"`
预期：PASS，18 个测试

- [ ] **步骤 5：Commit**

```bash
git add journey src/journey
git commit -m "feat(journey): 六拍时间线、点亮模型与相机目标" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### 任务 3：空间布局

**文件：**
- 创建：`src/journey/layout.ts`
- 测试：`journey/tests/layout.test.ts`

- [ ] **步骤 1：编写失败的测试**

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mulberry32, MAIN_RIBBON, FAR_RIBBONS, curvePoint, scatter, heroIndex, neighborsOf, placeBuildings } from "../../src/journey/layout.ts";
import { HERO_ALONG } from "../../src/journey/story.ts";

test("mulberry32 同种子同序列，值在 [0,1)", () => {
  const a = mulberry32(7), b = mulberry32(7);
  for (let i = 0; i < 20; i++) { const v = a(); assert.equal(v, b()); assert.ok(v >= 0 && v < 1); }
});
test("curvePoint 端点在 x0/x1，z 不超出 zOffset±zAmp", () => {
  const p0 = curvePoint(MAIN_RIBBON, 0), p1 = curvePoint(MAIN_RIBBON, 1);
  assert.equal(p0.x, MAIN_RIBBON.x0); assert.equal(p1.x, MAIN_RIBBON.x1);
  for (let i = 0; i <= 50; i++) { const p = curvePoint(MAIN_RIBBON, i / 50); assert.ok(Math.abs(p.z - MAIN_RIBBON.zOffset) <= MAIN_RIBBON.zAmp + 1e-9); }
});
test("scatter：数量、组别、沿带均匀、横向不超带宽", () => {
  const dots = scatter(MAIN_RIBBON, 320, mulberry32(1), 0);
  assert.equal(dots.length, 320); assert.ok(dots.every((d) => d.group === 0));
  assert.ok(dots.every((d) => d.along >= 0 && d.along < 1));
  assert.ok(dots.every((d) => Math.abs(d.lateral) <= MAIN_RIBBON.width / 2 - 0.4 + 1e-9));
  const sorted = [...dots].map((d) => d.along).sort((x, y) => x - y);
  assert.ok(sorted[160] > 0.35 && sorted[160] < 0.65); // 中位数落在中间
});
test("heroIndex 取最接近 HERO_ALONG 的点", () => {
  const dots = scatter(MAIN_RIBBON, 320, mulberry32(1), 0);
  const h = heroIndex(dots);
  const best = dots.reduce((m, d, i) => (Math.abs(d.along - HERO_ALONG) < Math.abs(dots[m].along - HERO_ALONG) ? i : m), 0);
  assert.equal(h, best); assert.equal(dots[h].group, 0);
});
test("neighborsOf：k 个不重复、不含自己、按距离升序", () => {
  const dots = scatter(MAIN_RIBBON, 320, mulberry32(1), 0);
  const nb = neighborsOf(dots, 100, 4);
  assert.equal(nb.length, 4); assert.equal(new Set(nb).size, 4); assert.ok(!nb.includes(100));
  const dist = (i: number) => Math.hypot(dots[i].x - dots[100].x, dots[i].z - dots[100].z);
  assert.ok(dist(nb[0]) <= dist(nb[1]) && dist(nb[1]) <= dist(nb[2]) && dist(nb[2]) <= dist(nb[3]));
});
test("placeBuildings：order 0 离锚点最近，楼心间距不小于 1", () => {
  const b = placeBuildings({ x: 50, z: 0 }, 14, mulberry32(3), 0, 10);
  assert.equal(b.length, 14); assert.ok(b.every((x) => x.group === 0));
  const d = (x: typeof b[number]) => Math.hypot(x.x - 50, x.z);
  assert.equal(b[0].order, 0);
  for (const x of b) assert.ok(d(b[0]) <= d(x) + 1e-9);
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) assert.ok(Math.hypot(b[i].x - b[j].x, b[i].z - b[j].z) >= 1);
});
test("FAR_RIBBONS 两条，zOffset 一正一负", () => {
  assert.equal(FAR_RIBBONS.length, 2);
  assert.ok(FAR_RIBBONS.some((r) => r.zOffset > 0) && FAR_RIBBONS.some((r) => r.zOffset < 0));
});
```

- [ ] **步骤 2：运行测试验证失败**

运行：`node --test "journey/tests/layout.test.ts"`
预期：FAIL，`Cannot find module '…/src/journey/layout.ts'`

- [ ] **步骤 3：创建 `src/journey/layout.ts`**

```ts
export type Rng = () => number;
export const mulberry32 = (seed: number): Rng => …
export interface Vec2 { x: number; z: number }
export interface RibbonSpec { x0: number; x1: number; width: number; zAmp: number; zWave: number; zOffset: number; phase: number }
export const MAIN_RIBBON: RibbonSpec = { x0: -60, x1: 40, width: 7, zAmp: 6, zWave: 2.2, zOffset: 0, phase: 0 };
export const FAR_RIBBONS: RibbonSpec[] = [ { …MAIN_RIBBON, zAmp: 4, zOffset: 22, phase: 1.3 }, { …MAIN_RIBBON, zAmp: 4, zOffset: -22, phase: 2.9 } ];
export const curvePoint = (s: RibbonSpec, along: number): Vec2 => …  // x=x0+(x1−x0)·along；z=zOffset+zAmp·sin(along·π·zWave+phase)
export const curveNormal = (s: RibbonSpec, along: number): Vec2 => … // 单位法向量（由 curvePoint 数值微分得到，指向 +z 侧）
export interface Dot { along: number; lateral: number; x: number; z: number; seed: number; group: 0 | 1 }
export const scatter = (s: RibbonSpec, n: number, rng: Rng, group: 0 | 1): Dot[] => … // along=rng()，lateral 在 ±(width/2−0.4) 内均匀；位置=curvePoint+normal·lateral
export const heroIndex = (dots: Dot[]): number => …
export const neighborsOf = (dots: Dot[], idx: number, k: number): number[] => …
export interface Building { x: number; z: number; w: number; d: number; h: number; order: number; group: 0 | 1 }
export const placeBuildings = (anchor: Vec2, n: number, rng: Rng, group: 0 | 1, spread: number): Building[] => …
  // 网格 cell=2.6，抖动 ±0.5，w/d∈[1.2,2.2]，h∈[2.5,9]；order = 按到锚点距离的名次；返回按 order 升序
```

- [ ] **步骤 4：运行测试验证通过**

运行：`node --test "journey/tests/*.test.ts"`
预期：PASS，15 个测试（story 8 + layout 7）

- [ ] **步骤 5：Commit**

```bash
git add journey src/journey
git commit -m "feat(journey): 带曲线、点散布、最近邻与楼群布局" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### 任务 4：带、光点与相机——前四拍画出来

**文件：**
- 创建：`src/journey/ribbon.ts`、`src/journey/points.ts`、`journey/tests/shots.mjs`
- 修改：`src/journey/main.ts`、`src/journey/overlay.ts`（新建，本任务只接 `setLines`）

- [ ] **步骤 1：创建 `journey/tests/shots.mjs`**

用法：`BASE=http://localhost:5173 node journey/tests/shots.mjs 0.05 0.2 0.4`。启动无头 Chrome（`--headless --remote-debugging-port=9350 --window-size=1440,900 --hide-scrollbars --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --user-data-dir=/tmp/journey-profile`），CDP 走 `Page.navigate` 到 `${BASE}/journey/index.html?t=<x>`，等 3000ms，`Page.captureScreenshot` 存到 `docs/旅程截图/旅程-t<x>.png`；打印页面异常（`Runtime.exceptionThrown`）与 console.error，有则退出码 1。参数 `-` 表示不带 `?t=` 直接打开；`--portrait` = 390×844 且文件名加 `-竖屏`；`--reduced` = 追加 `--force-prefers-reduced-motion` 且文件名加 `-降级`。

- [ ] **步骤 2：创建 `ribbon.ts`**

```ts
import * as THREE from 'three';
import type { RibbonSpec } from './layout';
export const RIBBON_C0 = '#f46213'; export const RIBBON_C1 = '#ffe047';
export function buildRibbon(s: RibbonSpec, segments = 160): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }
  // 沿曲线的条带几何；uniforms: uTime, uOpacity(0.88), uFlow(0–1)；颜色按 along 从 C0 到 C1；横向边缘 alpha 渐隐；uTime 驱动一道缓慢移动的高光
export function buildFlowLines(s: RibbonSpec, count = 4): { group: THREE.Group; mats: THREE.ShaderMaterial[] }
  // 带内 count 条折线，每条横向偏移不同；顶点属性 along；片元：沿 along 的 3 个行进光脉冲，亮度乘 uFlow
```

- [ ] **步骤 3：创建 `points.ts`**

```ts
import * as THREE from 'three';
import type { Dot } from './layout';
import type { Glow } from './story';
export function buildDots(dots: Dot[]): { halo: THREE.Points; core: THREE.Points; setState(glows: Glow[]): void }
  // 两层 Points 共用位置；顶点属性 along（颜色 mix）与 aSize；setState 每帧写入 aCore / aHalo；芯小而实、柔光大而淡；普通混合（纸底不用 additive）
export function buildLinks(dots: Dot[], pairs: [number, number][]): { lines: THREE.LineSegments; mat: THREE.LineBasicMaterial }
```

- [ ] **步骤 4：创建 `overlay.ts`**

```ts
export class Overlay {
  constructor(root: HTMLElement)                 // 收集 .line[data-beat] 与 #doors
  setLines(alphas: number[]): void               // alphas[1..5] 写到对应 .line 的 opacity，>0.01 时 visibility 可见
  setDoors(a: number): void                      // opacity；a>0.5 时 pointer-events auto
}
```

- [ ] **步骤 5：改写 `main.ts`**

装配：渲染器（照抄地图页参数：antialias、alpha、`setPixelRatio(min(dpr,2))`、`PerspectiveCamera(30, aspect, 0.5, 800)`）；主带 + 320 点（group 0）；主循环每帧（`dt = Math.min(0.1, clock.getDelta())`，与地图页一致）：`scroll.update(dt)` → 由 `ts` 算 `GlowState` → 每点 `pointGlow` → `dots.setState` → 邻居细线透明度 `heroOn(ts)·0.5·(1−waveOn(ts))`（浪一起，细线让位）→ 流线 `uFlow = waveOn` → 相机 `goal = cameraAt(ts, aspect)`，`cur` 以 `damp` 逼近（角度 12、半径 9、目标 8）→ `overlay.setLines`。去掉任务 1 的标题读数。`__dbg` 暴露 `{ THREE, scene, camera, renderer, scroll, dots, setT(v) }`（`import.meta.env.DEV || ?debug`）。

- [ ] **步骤 6：类型检查与截图**

运行：`npx tsc --noEmit && BASE=http://localhost:5173 node journey/tests/shots.mjs 0.05 0.2 0.4`
预期：tsc 无输出；三张图：`0.05` 纸上一条橙黄带、点全淡；`0.2` 主角点亮、周围几点微亮、有细线；`0.4` 光点到带中段、走过的点亮、文字「一个一个，被找到。」；无页面异常。

- [ ] **步骤 7：Commit**

```bash
git add journey src/journey docs/旅程截图
git commit -m "feat(journey): 渐变带、流线、光点与跟随相机（前四拍）" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### 任务 5：楼群与「年轻」一拍

**文件：**
- 创建：`src/journey/buildings.ts`
- 修改：`src/journey/main.ts`

- [ ] **步骤 1：创建 `buildings.ts`**

```ts
import * as THREE from 'three';
import type { Building } from './layout';
export const COOL = '#4c7be8'; export const WARM = '#ff9a2e';
export function buildBuildings(list: Building[]): { group: THREE.Group; setState(i: number, warmth: number): void; setAlpha(a: number): void }
  // 每栋：EdgesGeometry 线稿（LineBasicMaterial，透明度 0.75，颜色 COOL→WARM 按 warmth 插值）+ 顶面淡填充（透明度 warmth·0.22）
  // setState：写颜色，position.y = warmth · 1.2（浮起）；setAlpha：整组透明度乘 a（远组揭示前不可见），趋零时 group.visible=false
```

- [ ] **步骤 2：`main.ts` 接入**

主带终点 `curvePoint(MAIN_RIBBON, 1)` 外扩 10 为锚点，`placeBuildings(anchor, 14, mulberry32(3), 0, 10)`；每帧 `setState(i, buildingWarmth(ts, b.order, 14))`。

- [ ] **步骤 3：类型检查与截图**

运行：`npx tsc --noEmit && BASE=http://localhost:5173 node journey/tests/shots.mjs 0.6 0.7`
预期：`0.6` 前几栋楼线转橙、微微离地，其余仍蓝；`0.7` 14 栋全暖、全部浮起，文字「组织，因此年轻。」。

- [ ] **步骤 4：Commit**

```bash
git add journey src/journey docs/旅程截图
git commit -m "feat(journey): 线稿楼群随光变暖浮起" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```

---

### 任务 6：纸立起来、两扇门、星图与降级

**文件：**
- 创建：`src/journey/particles.ts`
- 修改：`src/journey/main.ts`、`src/journey/overlay.ts`（`scroll.ts` 不动：降级落点与无阻尼已在任务 1 的 `initialT` / `nextTs` 里）

- [ ] **步骤 1：创建 `particles.ts`**

```ts
import * as THREE from 'three';
export interface FadeMat { mat: THREE.PointsMaterial | THREE.LineBasicMaterial; to: number }
export function buildParticles(n: number, rng: () => number): { group: THREE.Group; fades: FadeMat[]; update(time: number): void }
// 80 点：3px、三色 #ffcb41/#f46213/#4c7be8，散在 x∈[−70,70] y∈[4,26] z∈[−45,45]；50 单位内连 1px 同色细线（预计算静态配对）
// fades：点材质 to=0.55、线材质 to=0.18，初始 opacity 0；update 让整组做极慢漂移（位置 = 基准 + 0.6·sin(time·0.1+seed)）
```

- [ ] **步骤 2：开场淡入接线（`main.ts`）与 `overlay.ts` 的 `intro`**

`main.ts` 新增 `intro()`：`reduced` 或 `scroll.pinned`（截图用）时把每个 `fades[i].mat.opacity` 直接设为 `to`；否则 `gsap.to(fades[i].mat, { opacity: to, duration: 5, ease: 'power1.in' })`（5s 档）。`overlay.ts` 新增 `intro(reduced: boolean)`：品牌区 `header#top` 0.5s 淡入（`power1.in`），`reduced` 时直接可见。

- [ ] **步骤 3：`main.ts` 接入后三拍**

- 两条远带 `FAR_RIBBONS` 各建带 + 流线 + 240 点（group 1），远带终点各一组楼：`placeBuildings(curvePoint(r, 1) 外扩, 10, mulberry32(11/13), 1, 8)`。远组在 `allOn` 之前整体不可见：带的 `uOpacity = 0.88·allOn(ts)`，楼 `setAlpha(allOn(ts))`；远组点的 `GlowState` 用 `{ heroOn: 0, head: 1, waveOn: allOn(ts), all: allOn(ts) }`，且算出的 core / halo 再乘 `allOn(ts)`；远组楼 `setState(i, allOn(ts) · 0.35)`（半暖，验收第 5 条）。
- 每帧：`overlay.setDoors(doorsAlpha(ts))`；`particles.update(time)`。
- 启动时调用 `intro()` 与 `overlay.intro(reduced)`。

- [ ] **步骤 4：类型检查与全流程截图**

运行：`npx tsc --noEmit && BASE=http://localhost:5173 node journey/tests/shots.mjs 0.05 0.2 0.4 0.6 0.7 0.85 1`
预期：`0.85` 相机已倾到纵深，三条带与三组楼同时入镜，近组楼全暖、远组楼半暖偏蓝，文字「22 年 · 500+ 企业 · 10,000+ 年轻人」；`1` 两扇门与「进入地图」可点，文字「你是谁？」。

- [ ] **步骤 5：竖屏与降级截图**

运行：`BASE=http://localhost:5173 node journey/tests/shots.mjs --portrait 0.4 1 && BASE=http://localhost:5173 node journey/tests/shots.mjs --reduced -`
预期（`shots.mjs` 支持 `--portrait` = 390×844、`--reduced` = 追加 `--force-prefers-reduced-motion`、参数 `-` = 不带 `?t=` 直接打开）：竖屏下带与楼完整在画面内；降级下不带参数打开即停在 `t=1` 终态——全貌 + 两扇门，与正常模式 `?t=1` 的截图一致。

- [ ] **步骤 6：手动验收可逆性、标签页切换与流畅度**

浏览器打开页面：滚到底再快速滚回顶，点全淡、楼全蓝、门消失；切走 10 秒再切回，画面无跳变、无 NaN；`?t=abc` 与 `?t=7` 页面正常；从头到尾匀速滚一遍，肉眼无卡顿、六拍间无硬切（验收第 1 条，真机看）。

- [ ] **步骤 7：Commit**

```bash
git add journey src/journey docs/旅程截图
git commit -m "feat(journey): 纸立起来全貌、两扇门、星图与 reduced-motion 降级" -m "Co-Authored-By: Claude Code <noreply@anthropic.com>"
```
