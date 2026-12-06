// 一页的验收：真实滚轮一页一页从开场翻到地图、再翻回来，沿途断言状态与规则（不靠 ?at= 钉住）
// BASE=http://localhost:5178 node one/tests/accept.mjs [--portrait] [--shots]
// 需要 5178 上的预览服务（见 one/vite.config.ts 的注释）。--shots = 在几个节点顺手截图到 OUT（默认 docs/一页截图）
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://localhost:5178';
const portrait = process.argv.includes('--portrait');
const shots = process.argv.includes('--shots');
const W = portrait ? 390 : 1440;
const H = portrait ? 844 : 900;
const PORT = 9600 + (process.pid % 90);
const OUT = process.env.OUT || 'docs/一页截图';
if (shots) mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(d));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });

const chrome = spawn(
  CHROME,
  ['--headless', `--remote-debugging-port=${PORT}`, `--window-size=${W},${H}`, '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', `--user-data-dir=/tmp/one-accept-${process.pid}`, 'about:blank'],
  { stdio: 'ignore' },
);
let targets = null;
for (let i = 0; i < 60 && !targets; i++) {
  try {
    targets = await getJSON(`http://127.0.0.1:${PORT}/json`);
  } catch {
    await sleep(250);
  }
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 600));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(JSON.stringify(m.params.args).slice(0, 400));
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
};
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const evalJS = async (e) => {
  const res = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error('页面表达式抛错: ' + JSON.stringify(res.result.exceptionDetails).slice(0, 400));
  return res.result?.result?.value;
};
const waitFor = async (expr, timeout = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await evalJS(expr)) return true;
    await sleep(200);
  }
  return false;
};
/** 等滚动停住：目标与当前位置重合，且连续两次读数不变；再等两帧——画幅、把手这些 DOM 状态要到下一帧才按新位置写 */
const settle = async (timeout = 30000) => {
  const t0 = Date.now();
  let last = -1;
  while (Date.now() - t0 < timeout) {
    const s = await evalJS('(() => { const d = window.__dbg; return { pos: d.pos, target: d.scroll.target }; })()');
    if (Math.abs(s.target - s.pos) < 1 && Math.abs(s.pos - last) < 1) {
      await evalJS('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      return s.pos;
    }
    last = s.pos;
    await sleep(200);
  }
  throw new Error('滚动没有停下来');
};
const wheel = (dy, x = Math.round(W / 2), y = Math.round(H / 2)) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy });
// 合成的滚轮（同一时刻连发，中间不跑帧）：页面一侧吃没吃看 defaultPrevented
const synthWheel = (dy, n = 1) =>
  evalJS(`(() => { const out = []; for (let i = 0; i < ${n}; i++) { const e = new WheelEvent('wheel', { deltaY: ${dy}, cancelable: true }); window.dispatchEvent(e); out.push(e.defaultPrevented); } return out; })()`);
/** 按下、拖、松（CDP 的第一次按下前要先移一下鼠标，否则浏览器不认） */
const drag = async (x0, y0, x1, y1, steps = 6) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps, button: 'left', buttons: 1 });
    await sleep(30);
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', clickCount: 1 });
};
const key = async (k, vk) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: vk });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: vk });
};
const shot = async (name) => {
  if (!shots) return;
  let data;
  for (let i = 0; i < 3 && !data; i++) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    data = r.result?.data;
    if (!data) {
      console.log('  （截图失败，重试）', JSON.stringify(r.error ?? r).slice(0, 200));
      await sleep(500);
    }
  }
  if (!data) return;
  const file = `${OUT}/一页-${name}${portrait ? '-竖屏' : ''}.png`;
  writeFileSync(file, Buffer.from(data, 'base64'));
  console.log('📷', file);
};

// ---------- 断言 ----------
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : `  ← ${detail}`}`);
  if (!ok) failed++;
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: portrait });
await send('Page.navigate', { url: `${BASE}/?debug&deferMap` }); // 地图不自动建：先截「建好之前」，再由脚本建
check('页面起来了（__dbg）', await waitFor('typeof window.__dbg !== "undefined"', 20000));
await sleep(1500); // 让开场先画稳几帧
// 开场自己有两段按墙钟走的动效（镜头从初始位姿阻尼过来、星图 5 秒淡入），软渲染下一帧一两秒、走不完——
// 建好前后两张要比的只是「地图有没有画」，先把它们直接走完
await evalJS('window.__dbg.journey.settle()');
await evalJS('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
// 再把墙钟冻住（星图随时间慢慢漂、带在流）：两张之间只隔「地图建好了没」，别的都不该变
await evalJS('(() => { const c = window.__dbg.clock; window.__getDelta = c.getDelta; c.getDelta(); c.getDelta = () => 0; })()');
const grab = async () => {
  // 截一张，返回 data URL（偶发没有 data，重试）
  for (let i = 0; i < 3; i++) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    if (r.result?.data) return 'data:image/png;base64,' + r.result.data;
    await sleep(500);
  }
  return null;
};
const readyBefore = await evalJS('!!(window.__dbg && window.__dbg.mapReady)'); // 这时地图一定还没建
const beforeMap = await grab(); // 地图还没在后台建好时的开场：这时画的一定只有旅程
await evalJS('window.__dbg.bootMap()');
// DUMP_OPENING=目录：把这两张存下来并打印此刻的帧数、星图淡入、镜头、墙钟（排查这条用）
const DUMP = process.env.DUMP_OPENING || '';
if (DUMP) mkdirSync(DUMP, { recursive: true });
const openingState = () => evalJS('(() => { const d = window.__dbg; return { frame: d.renderer.info.render.frame, star: +d.journey.starK.v.toFixed(3), radius: +d.journey.cur.radius.toFixed(2), time: +d.clock.elapsedTime.toFixed(2), ready: d.mapReady }; })()');
if (DUMP) console.log('  [opening] before', JSON.stringify(await openingState()));
const ready = await waitFor('!!(window.__dbg && window.__dbg.mapReady)', 90000);
check('地图在后台建好（mapReady）', ready);
const draws0 = await evalJS('Number(window.__dbg.map.draws)');
await sleep(1600); // 建好之后再让它跑一会儿
const afterMap = await grab();
if (DUMP) {
  console.log('  [opening] after', JSON.stringify(await openingState()));
  for (const [name, src] of [['before', beforeMap], ['after', afterMap]]) if (src) writeFileSync(`${DUMP}/opening-${name}${portrait ? '-竖屏' : ''}.png`, Buffer.from(src.split(',')[1], 'base64'));
}
const draws1 = await evalJS('Number(window.__dbg.map.draws)');
check('地图建好后停在开场：地图一笔都没画', ready && Number.isFinite(draws0) && draws1 === draws0, `draws ${draws0} → ${draws1}`);
// 像素：建好前后，球将来停的那个方块里不该多出一张地图。逐像素比两张截图，「变了很多」的像素占比，
// 方块里不能明显高于方块外（旅程的点会闪、开场有淡入，所以方块外也不是 0）
const box = await evalJS('(() => { const b = window.__dbg.ballAt(1, innerWidth, innerHeight); return { x: Math.round(b.x - b.r), y: Math.round(b.y - b.r), w: Math.round(2 * b.r), h: Math.round(2 * b.r) }; })()');
const diff = beforeMap && afterMap
  ? await evalJS(`(async () => {
    const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
    const [a, b] = await Promise.all([load(${JSON.stringify(beforeMap)}), load(${JSON.stringify(afterMap)})]);
    const c = document.createElement('canvas'); c.width = ${W}; c.height = ${H};
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(a, 0, 0); const pa = g.getImageData(0, 0, ${W}, ${H}).data;
    g.drawImage(b, 0, 0); const pb = g.getImageData(0, 0, ${W}, ${H}).data;
    const { x, y, w, h } = ${JSON.stringify(box)};
    let bigIn = 0, nIn = 0, bigAll = 0;
    for (let py = 0; py < ${H}; py++) for (let px = 0; px < ${W}; px++) {
      const i = (py * ${W} + px) * 4;
      const d = Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]));
      const inside = px >= x && px < x + w && py >= y && py < y + h;
      if (inside) nIn++;
      if (d > 24) { bigAll++; if (inside) bigIn++; }
    }
    return { inside: +(bigIn / nIn * 100).toFixed(2), outside: +((bigAll - bigIn) / (${W} * ${H} - nIn) * 100).toFixed(2) };
  })()`)
  : null;
if (diff) console.log(`  （建好前后逐像素比：变化大的像素 方块里 ${diff.inside}%、方块外 ${diff.outside}%）`);
check(
  '地图建好前后开场画面没变（球停的方块里没有多出地图）',
  ready && !readyBefore && diff !== null && diff.inside < Math.max(6, 2.5 * diff.outside),
  !ready ? '地图没建好，这条不算数' : readyBefore ? '「建好之前」那张截到时地图已经建好了，这条不算数' : diff ? `变化大的像素：方块里 ${diff.inside}%，方块外 ${diff.outside}%` : '截图失败',
);
// 墙钟放回来（oldTime 先对齐到现在，不然解冻后的第一帧把冻住的这几秒全算进 dt）
await evalJS('(() => { const c = window.__dbg.clock; c.oldTime = performance.now(); c.getDelta = window.__getDelta; delete window.__getDelta; })()');
const span = await evalJS('window.__dbg.totalSpan()');
const ballR = await evalJS('window.__dbg.map.ballView().radius'); // 球里的取景距离（不随画幅变）
const overR = await evalJS('window.__dbg.map.overview().radius'); // 全景取景距离（竖屏更远）
const S = () =>
  evalJS(`(() => {
    const d = window.__dbg, b = document.body, cs = (sel) => getComputedStyle(document.querySelector(sel));
    return {
      pos: d.pos, live: d.live, mapLive: b.classList.contains('map-live'), draws: Number(d.map.draws),
      nav: cs('#nav').display,
      bottomO: parseFloat(cs('#bottom').opacity),
      clip: document.getElementById('stage').style.clipPath, card: document.getElementById('card').style.display,
      shadow: document.getElementById('card').style.getPropertyValue('--shadow'),
      globeHit: cs('#globeHit').display,
      radius: d.map.orbit.goal.radius, curRadius: d.map.orbit.cur.radius, focus: d.map.focusIndex,
      sphere: d.map.globe.sphere, yaw: d.map.globe.yaw, tilt: d.map.globe.tilt,
      brandCn: getComputedStyle(document.querySelector('.brand-text .cn i:last-child')).opacity,
      navOn: document.querySelector('#nav a.on')?.dataset.i ?? null,
    };
  })()`);

// ---------- 1 开场 ----------
let s = await S();
check('开场在 0', s.pos < 1, `pos=${s.pos}`);
check('开场不是地图', !s.live && !s.mapLive, `live=${s.live}`);
check('页头是章节导航（01–05）', s.nav !== 'none' && (await evalJS("document.querySelectorAll('#nav a').length")) === 5, `nav=${s.nav}`);
check('章节 05 叫「候选人地图」', await evalJS("document.querySelector('#nav a[data-map]').textContent.includes('候选人地图')"));
check('顶部没有「故事 | 地图」、底部没有进度条（都删了）', await evalJS("!document.getElementById('pagePill') && !document.getElementById('scrub')"));
check('相机停在球里的取景', near(s.radius, ballR, 0.5), `radius=${s.radius}`);

// ---------- 1b 旅程中段：地图建好之后也不能盖上来（踩过：建好后每一帧都是「先画银河、再清屏画一张平铺的地图」）----------
const journeyMid = await evalJS("window.__dbg.posAt('journey', 0.5)");
await evalJS(`window.__dbg.scroll.goTo(${journeyMid})`);
await settle();
await sleep(1200);
s = await S();
check('旅程中段：还在旅程里、地图一笔都没画', ready && !s.live && near(s.pos, journeyMid, 2) && s.draws === draws1, `pos=${s.pos}/${journeyMid} draws=${s.draws}`);
await evalJS('window.__dbg.scroll.goTo(0)');
await settle();
check('回到开场', (await S()).pos < 1);

// ---------- 1c 翻页：滚轮一格 = 一页，落在停靠点上；连着的一串只翻一页（触控板的惯性尾巴不算新的一下）----------
const STOPS = await evalJS('window.__dbg.stops()');
check('停靠点共 8 页（旅程 4 + 三层两页：个人/组织 + 合作品牌 + 地图）、从小到大、两头是 0 与总长', STOPS.length === 8 && STOPS.every((p, i) => i === 0 || p > STOPS[i - 1]) && STOPS[0] === 0 && STOPS[7] === span, JSON.stringify(STOPS));
const CROSS = await evalJS("Math.round(0.4 * window.__dbg.posAt('journey', 1))"); // 「交汇」在旅程段的位置
await sleep(700); // 开场锁（0.6s）过了才滚
await wheel(120);
await sleep(120);
const pause0 = await evalJS('window.__dbg.scroll.pauseAt');
let pagePos = await settle();
check('滚轮一格 = 翻一页（落在第 2 页的停靠点上）', near(pagePos, STOPS[1], 2), `pos=${pagePos} 停靠点=${STOPS[1]}`);
check('开场 → 看见一个人：中途不停', pause0 === null, `pauseAt=${pause0}`);
const pair0 = await synthWheel(120, 2); // 同一瞬间连发两格（软渲染下 CDP 两格之间会隔上几秒，不算「连着」）
const pause1 = await evalJS('window.__dbg.scroll.pauseAt');
pagePos = await settle();
check('连着两格（同一串）只翻一页', pair0.every(Boolean) && near(pagePos, STOPS[2], 2), `pos=${pagePos} 停靠点=${STOPS[2]} defaultPrevented=${JSON.stringify(pair0)}`);
check('看见一个人 → 组织因此年轻是连着的一页：中途在交汇停一停', pause1 === CROSS, `pauseAt=${pause1} 交汇=${CROSS}`);
await sleep(700);
await wheel(120);
pagePos = await settle();
check('隔开的一格再翻一页', near(pagePos, STOPS[3], 2), `pos=${pagePos} 停靠点=${STOPS[3]}`);
await evalJS('window.__dbg.scroll.goTo(0)');
await settle();

// ---------- 1d 三层：个人 → 组织是一翻长镜头（业务在途中放慢一拍、不停靠），组织播完停住等翻页 ----------
await evalJS(`window.__dbg.scroll.goTo(${STOPS[4]})`);
await settle();
await sleep(700); // 上一步的补间与开场锁都要过去，这一格才算新的一串
await wheel(120);
const riding = await evalJS('window.__dbg.scroll.riding');
const rideTarget = await evalJS('window.__dbg.scroll.target');
check('三层页往下一翻：奔组织那页（中途没有停靠点）、是长镜头', riding && rideTarget === STOPS[5], `riding=${riding} target=${rideTarget} 组织=${STOPS[5]}`);
const rideT0 = Date.now();
const ridePos = await settle();
const rideDur = (Date.now() - rideT0) / 1000;
check('长镜头走满了时长（业务一处放慢）', rideDur >= 6.2, `${rideDur.toFixed(1)}s`);
check('长镜头落在组织那页', near(ridePos, STOPS[5], 2), `pos=${ridePos} 停靠点=${STOPS[5]}`);
check('组织播完停住：03 亮着（不自动进合作品牌）', (await S()).navOn === '2', `on=${(await S()).navOn}`);
// 减速坑附近真的慢下来了：对 warp 曲线本身做确定性断言（软渲染帧太稀，按帧采样归时间不准）。
// 补间的「页面时间」在 e 上是均匀的，x(e) 落进坑 ±0.3 屏的 e 份量就是坑里的时间占比，要明显高于路程占比
const pits = await evalJS('window.__dbg.layerPits()');
const pitZone = 0.3 * H;
const rideLo = STOPS[4], rideHi = STOPS[5];
const pitRoad = (2 * pitZone) / (rideHi - rideLo); // 坑 ±0.3 屏的路程占比
const pitShare = await evalJS(`(() => {
  const w = window.__dbg.rideWarp(${rideLo}, ${rideHi}, [${pits[0]}]);
  const lo = ${rideLo}, hi = ${rideHi}, zone = ${pitZone}, pit = ${pits[0]};
  let n = 0; const K = 2000;
  for (let i = 0; i < K; i++) { const p = lo + w(i / K) * (hi - lo); if (Math.abs(p - pit) < zone) n++; }
  return n / K;
})()`);
check(
  '减速坑附近明显放慢（坑里的时间占比要远高于路程占比）',
  pitShare > pitRoad * 1.8,
  `时间占比=${((pitShare ?? 0) * 100).toFixed(0)}%　路程占比=${(pitRoad * 100).toFixed(0)}%`,
);
// 组织是停靠页：再翻一页才进合作品牌（这一翻不搭长镜头的车，是普通翻页）
await sleep(700);
await wheel(120);
const orgRiding = await evalJS('window.__dbg.scroll.riding');
const orgTarget = await evalJS('window.__dbg.scroll.target');
check('组织再翻一页：奔合作品牌、不再是长镜头', !orgRiding && orgTarget === STOPS[6], `riding=${orgRiding} target=${orgTarget} 品牌=${STOPS[6]}`);
await settle();
await evalJS('window.__dbg.scroll.goTo(0)');
await settle();

// ---------- 2 真实滚轮一路翻到底 ----------
const sampler = `window.__s = []; (function f() { const d = window.__dbg; if (!d) return; const sg = d.segmentsAt(d.pos);
  window.__s.push({ t: performance.now(), pos: d.pos, m: sg.morph, live: d.live ? 1 : 0, clip: document.getElementById('stage').style.clipPath,
    rt: d.map.globe.rt ? d.map.globe.rt.width + 'x' + d.map.globe.rt.height : null }); // 球面用的离屏纹理尺寸
  requestAnimationFrame(f); })(); true`;
await evalJS(sampler);
// 一路用真实滚轮翻。下一步就是地图（最后一个停靠点）时，这一格改成同一瞬间连发的四格合成滚轮：
// 冲过去的最后几格要在同一串里被吃掉（defaultPrevented）、不交给地图——到了地图不该被顺手缩出去。
// 软渲染下 CDP 的几格之间会隔上几秒，页面早已停稳、把它们当新的一串；落底停稳之后再来的一格真实滚轮就归地图（缩放），相机 check 会红。
// 发之前先等页面落到「合作品牌」那页：翻页最多领先当前位置两页，页面还在半路时这一格会被挡掉（竖屏一页更长，更容易撞上）
let notches = 0;
let eaten = [];
for (; notches < 500; ) {
  const st = await evalJS('(() => { const d = window.__dbg; return { pos: d.pos, target: d.scroll.target }; })()');
  if (st.target >= span - 1) break; // 已经在去地图的路上了：不再发真实滚轮
  let ti = 0;
  while (ti < STOPS.length - 1 && STOPS[ti + 1] <= st.target + 1) ti++; // target 落在第几页
  if (STOPS[Math.min(ti + 1, STOPS.length - 1)] >= span - 1) {
    await settle(); // 先让翻到这一页的补间走完：翻页最多领先当前位置两页，页面还在半路时再去地图的这一格会被挡掉
    await sleep(700); // 上一格翻页不到 650ms 时这一格会被当成同一串吃掉：先让它成为新的一串
    eaten = await synthWheel(120, 4);
    notches += 4;
    break;
  }
  await wheel(120);
  notches++;
  await sleep(40);
}
check('冲到底的最后几格被页面吃掉（不交给地图）', eaten.length === 4 && eaten.every(Boolean), `defaultPrevented=${JSON.stringify(eaten)}`);
const endPos = await settle(); // 停在底、已停稳
await sleep(1200); // 控件与品牌第二行是 CSS 过渡（0.5s），软渲染下要等一帧才起步
// 地图相机自己是阻尼逼近全景的：补间一落地它还在收尾，等它收完（软渲染帧少，给它 8s）
const camSettled = await waitFor('(() => { const d = window.__dbg; return Math.abs(d.map.orbit.cur.radius - d.map.orbit.goal.radius) < 1; })()', 8000);
s = await S();
const frames = await evalJS('window.__s.splice(0)');
check('滚到了底', endPos >= span - 1, `pos=${endPos}/${span}`);
check('到底后是地图（live）', s.live && s.mapLive, `live=${s.live}`);
check('章节导航收起', s.nav === 'none', `nav=${s.nav}`);
check('地图的控件与图例都在', s.bottomO > 0.9 && (await evalJS("getComputedStyle(document.querySelector('.controls.map-only')).opacity")) > 0.9);
check('相机落在全景', near(s.radius, overR, 0.5) && near(s.curRadius, overR, 1), `goal=${s.radius} cur=${s.curRadius}${camSettled ? '' : '（8s 内没收住）'}`);
check('品牌第二行切到「这一代在中国」', parseFloat(s.brandCn) > 0.9, `opacity=${s.brandCn}`);
check('画幅不再裁、投影层收起', s.clip === 'none' && s.card === 'none', `clip=${s.clip} card=${s.card}`);
// 每帧采样：位置只往前、live 只翻一次、画幅只在铺满时才不裁
let mono = true, flips = 0, earlyOpen = false, maxDPos = 0;
for (let i = 1; i < frames.length; i++) {
  const a = frames[i - 1], b = frames[i];
  if (b.pos < a.pos - 0.5) mono = false;
  if (b.live > a.live) flips++;
  if (b.clip === 'none' && b.m < 0.98 && b.m > 0.02) earlyOpen = true;
  maxDPos = Math.max(maxDPos, b.pos - a.pos);
}
check('一路只往前（没有回跳）', mono);
check('live 只翻了一次', flips === 1, `flips=${flips}`);
check('画幅只在铺满后才放开', !earlyOpen);
// 展开前半程走球面：离屏纹理一次分到位，途中不重新分配（每分配一次都会掉一帧）
let sphereFrames = frames.filter((f) => f.m > 0.02 && f.m < 0.45);
console.log(`  （无头软渲染，仅供参考：${frames.length} 帧 / ${notches} 格滚轮，单帧最多前进 ${maxDPos.toFixed(0)}px）`);
await shot('验收-滚到底');

// ---------- 3 地图上的滚轮规则 ----------
const MORPH = 1.6 * H; // 展开段的长度（px）
const HOLD = 0.6 * H;
await sleep(600); // 停稳后停一下再滚，才算新的一串（同一串的尾巴会被页面吃掉）
await wheel(120);
await sleep(900);
s = await S();
check('地图上往下滚：留在地图', s.live && s.pos >= span - 1, `live=${s.live} pos=${s.pos}`);
check('地图上往下滚：这一下归地图（相机缩放）', Math.abs(s.radius - overR) > 5, `radius=${s.radius}`);
// 紧接着的下一格算同一串（触控板的惯性尾巴）：吃掉；隔了一会儿的才算新的一串、归地图
const pair = await synthWheel(120, 2);
check('隔了一会儿的新一格归地图（不拦）', pair[0] === false, `defaultPrevented=${JSON.stringify(pair)}`);
check('紧跟着的下一格（惯性尾巴）被吃掉', pair[1] === true, `defaultPrevented=${JSON.stringify(pair)}`);
await wheel(-120);
const backPos = await settle();
s = await S();
const brandsPos = await evalJS("window.__dbg.posAt('morph', 0)"); // 合作品牌那页 = 展开段起点
check('地图上往上滚：翻回合作品牌那页（live 翻回去）', !s.live && !s.mapLive && near(backPos, brandsPos, 2), `live=${s.live} pos=${backPos}/${brandsPos}`);
check('回到那一页：整幅纸的画面（不裁、没有投影）', s.clip === 'none' && s.card === 'none', `clip=${s.clip} card=${s.card}`);
check('回到那一页：相机停在球里', near(s.radius, ballR, 0.5), `radius=${s.radius} ballR=${ballR}`);
await sleep(700);
await wheel(-120);
const backRiding1 = await evalJS('window.__dbg.scroll.riding');
const backPos1 = await settle();
check('再往上翻一页：落回组织那页、不是长镜头', !backRiding1 && near(backPos1, STOPS[5], 2), `riding=${backRiding1} pos=${backPos1} 停靠点=${STOPS[5]}`);
await sleep(700);
await wheel(-120);
const backRiding2 = await evalJS('window.__dbg.scroll.riding');
const backToPerson = await settle();
check('再往上翻一页：落回三层那页（长镜头倒放一遍）', backRiding2 && near(backToPerson, STOPS[4], 2), `riding=${backRiding2} pos=${backToPerson} 停靠点=${STOPS[4]}`);

// ---------- 4 聚焦着某座城时，往上滚先退回全景 ----------
await evalJS(`window.__dbg.scroll.goTo(window.__dbg.totalSpan())`);
await settle();
await evalJS('window.__dbg.map.focus(0)');
await sleep(600);
await wheel(-120);
await sleep(900);
s = await S();
check('聚焦中往上滚：留在地图、退回全景', s.live && s.focus < 0, `live=${s.live} focus=${s.focus}`);
await settle();
await wheel(-120);
const backPos2 = await settle();
s = await S();
check('再往上滚：回到故事', !s.live && near(backPos2, brandsPos, 2), `live=${s.live} pos=${backPos2}`);

// ---------- 5 环里的地球：拖着转、松手停在新角度、展开时归零 ----------
const holdPos = await evalJS("window.__dbg.posAt('hold', 0)");
await evalJS(`window.__dbg.scroll.goTo(${holdPos})`);
await settle();
await sleep(500);
s = await S();
check('停在环里：把手显示、球是球面', s.globeHit === 'block' && s.sphere > 0.99, `hit=${s.globeHit} sphere=${s.sphere}`);
// 合作品牌的文字（打字机大字居中盖在球上、底下垫纸色蒙版）：等逐字打完再断言；文字不接事件，球心点下去还是把手
for (let i = 0; i < 60 && !(await evalJS(`[...document.querySelectorAll('#copy section.brands .ch')].length > 0 && [...document.querySelectorAll('#copy section.brands .ch')].every((c) => c.style.opacity === '1')`)); i++) await sleep(250);
await sleep(400); // 英文小字在大字打完后半拍淡入
const brands = await evalJS(`(() => {
  const el = document.querySelector('#copy section.brands'), cs = getComputedStyle(el), r = el.getBoundingClientRect();
  const g = document.getElementById('globeHit').getBoundingClientRect();
  const overlap = Math.max(0, Math.min(r.right, g.right) - Math.max(r.left, g.left)) * Math.max(0, Math.min(r.bottom, g.bottom) - Math.max(r.top, g.top));
  return {
    o: parseFloat(cs.opacity), vis: cs.visibility, overlap, top: r.top, bottom: r.bottom, right: r.right, left: r.left,
    cx: (r.left + r.right) / 2, ballCX: (g.left + g.right) / 2, ballL: g.left, ballT: g.top,
    head: parseFloat(getComputedStyle(el.querySelector('.headline')).fontSize), kicker: parseFloat(getComputedStyle(el.querySelector('.kicker')).fontSize),
    mask: getComputedStyle(el, '::before').backgroundImage,
    typed: [...el.querySelectorAll('.ch')].every((c) => c.style.opacity === '1'),
    caps: parseFloat(getComputedStyle(el.querySelector('.caps')).opacity),
    text: el.textContent.replace(/\\s+/g, ' ').trim(),
    center: document.elementFromPoint(${Math.round(W / 2)}, ${Math.round(H / 2)})?.id,
    navOn: document.querySelector('#nav a.on')?.dataset.i ?? null,
  };
})()`);
check('停顿段：合作品牌的文字在（小字 + 两行大字 + 英文小字），打字机已打完、蒙版在场', brands.o > 0.9 && brands.vis === 'visible' && brands.typed && brands.caps > 0.9 && brands.mask.includes('radial-gradient') && /^与同行的企业，一起年轻。 500\+ 家成长型企业 在这里找到年轻人 GROW YOUNG, TOGETHER$/.test(brands.text), `opacity=${brands.o} caps=${brands.caps} mask=${brands.mask.slice(0, 40)} text=${brands.text}`);
check(portrait ? '文字在球上方居中（竖屏不与球相叠）' : '文字居中盖在球上（与球相叠）', portrait ? brands.overlap === 0 && Math.abs(brands.cx - W / 2) < 8 : brands.overlap > 0 && Math.abs(brands.cx - W / 2) < 8, `重叠 ${brands.overlap}px²  块中心 ${Math.round(brands.cx)}px / 屏中线 ${Math.round(W / 2)}px  字 ${Math.round(brands.left)}–${Math.round(brands.right)} × ${Math.round(brands.top)}–${Math.round(brands.bottom)}`);
check('文字不挡把手（球心点下去是把手）、高亮 04', brands.center === 'globeHit' && brands.navOn === '3', `center=${brands.center} navOn=${brands.navOn}`);
console.log(`  （大字 ${brands.head}px / 小字 ${brands.kicker}px；字块顶 ${Math.round(brands.top)}px；竖屏球左缘 ${Math.round(brands.ballL)}px）`);
const yaw0 = s.yaw;
await drag(Math.round(W / 2), Math.round(H / 2), Math.round(W / 2) + 120, Math.round(H / 2));
await sleep(2000); // 软渲染下阻尼收得慢（dt 封顶 0.1、帧又稀），等它多收敛几帧
s = await S();
check('往右拖 120px：球转了', s.yaw > yaw0 + 0.2, `yaw ${yaw0.toFixed(2)} → ${s.yaw.toFixed(2)}`);
await shot('验收-拖过地球');
await sleep(1500);
const yaw1 = (await S()).yaw;
check('松手后停在新角度（不弹回）', yaw1 > yaw0 + 0.25, `yaw=${yaw1.toFixed(2)}`);
await evalJS(`window.__dbg.scroll.goTo(${holdPos + 0.6 * H + 20})`); // 停顿段（0.6 屏）走完、刚进展开段
await settle();
check('走过停顿段开始展开：把手收起', (await S()).globeHit === 'none');
await evalJS(sampler); // 这一趟展开也采样（上面那趟软渲染可能一帧都没落在展开前半程）
await evalJS('window.__dbg.scroll.goTo(window.__dbg.totalSpan())');
await settle();
await waitFor('(() => { const d = window.__dbg; return d.map.globe.sphere < 0.01 && Math.abs(d.map.globe.yaw) < 0.02; })()', 8000); // 球面量与转角是阻尼归零的
s = await S();
check('展开后：球面量与转角归零', s.sphere < 0.01 && Math.abs(s.yaw) < 0.02, `sphere=${s.sphere} yaw=${s.yaw}`);
sphereFrames = [...sphereFrames, ...(await evalJS('window.__s.splice(0)')).filter((f) => f.m > 0.02 && f.m < 0.45)];
const rtSizes = new Set(sphereFrames.map((f) => f.rt));
check(
  '展开途中离屏纹理不重新分配',
  sphereFrames.length === 0 || (rtSizes.size === 1 && [...rtSizes][0] !== null),
  sphereFrames.length === 0 ? '软渲染太慢，两趟展开都没采到前半程的帧' : `${[...rtSizes].join(', ')}（${sphereFrames.length} 帧）`,
);
console.log(`  （展开前半程采到 ${sphereFrames.length} 帧）`);

// ---------- 6 键盘与导航 ----------
await key('End', 35);
await settle();
check('End：到地图', (await S()).live);
await key('Home', 36);
const homePos = await settle();
check('Home：回开场', homePos <= 1 && !(await S()).live, `pos=${homePos}`);
await key('ArrowDown', 40);
await sleep(120);
await key('ArrowDown', 40);
const keyPos = await settle();
check('连按两下 ↓ 只翻一页（补间没走完时不跳页）', near(keyPos, STOPS[1], 2), `pos=${keyPos} 停靠点=${STOPS[1]}`);
await evalJS("document.querySelector('#nav a[data-map]').click()");
await settle();
check('章节 05：到地图', (await S()).live);
await evalJS("document.querySelector('#nav a[data-i=\"0\"]').click()");
await settle();
s = await S();
check('章节 01：落在三层那页（清单第一行在的那页）、高亮 01', !s.live && near(s.pos, STOPS[4], 2) && s.navOn === '0', `pos=${s.pos} 停靠点=${STOPS[4]} on=${s.navOn}`);
await evalJS("document.querySelector('#nav a[data-i=\"1\"]').click()");
await settle();
s = await S();
check('章节 02：落在长镜头里「业务」的展示点、高亮 02', !s.live && near(s.pos, (await evalJS('window.__dbg.layerPits()'))[0], 2) && s.navOn === '1', `pos=${s.pos} on=${s.navOn}`);
await evalJS("document.querySelector('#nav a[data-i=\"2\"]').click()");
await settle();
s = await S();
check('章节 03：落到组织那页、高亮 03', !s.live && near(s.pos, STOPS[5], 2) && s.navOn === '2', `pos=${s.pos} 停靠点=${STOPS[5]} on=${s.navOn}`);
await evalJS("document.querySelector('#nav a[data-i=\"3\"]').click()");
await settle();
check('章节 04：落在合作品牌那页（展开段起点）', near((await S()).pos, brandsPos, 2));
await evalJS("document.querySelector('#nav a[data-map]').click()");
await settle();
await evalJS("document.getElementById('brand').click()");
const brandPos = await settle();
s = await S();
check('地图上点左上角品牌：回到环里那颗球', !s.live && near(brandPos, brandsPos, 2), `pos=${brandPos} 品牌=${brandsPos}`);
await evalJS("document.getElementById('brand').click()");
const brandPos2 = await settle();
check('故事里点品牌：回开场', brandPos2 <= 1, `pos=${brandPos2}`);

// ---------- 8 倒着翻回开头 ----------
await evalJS(`window.__dbg.scroll.goTo(${holdPos})`);
await settle();
await evalJS(`window.__s = []; (function f() { const d = window.__dbg; if (!d) return;
  window.__s.push({ pos: d.pos, live: d.live ? 1 : 0 }); requestAnimationFrame(f); })(); true`);
for (let i = 0; i < 500; i++) {
  await wheel(-120);
  await sleep(40);
  if (i % 5 === 4 && (await evalJS('window.__dbg.pos')) <= 1) break;
}
const homePos2 = await settle();
const back = await evalJS('window.__s.splice(0)');
let backMono = true, backFlips = 0;
for (let i = 1; i < back.length; i++) {
  if (back[i].pos > back[i - 1].pos + 0.5) backMono = false;
  if (back[i].live > back[i - 1].live) backFlips++;
}
s = await S();
check('一路滚回开场', homePos2 <= 1 && !s.live && !s.mapLive, `pos=${homePos2}`);
check('倒着滚只往后、没再进地图', backMono && backFlips === 0, `flips=${backFlips}`);
check('回到开场：章节导航回来', s.nav !== 'none', `nav=${s.nav}`);
const homeDraws = s.draws;
await sleep(1200);
s = await S();
check('滚回开场后地图又不再画', s.draws === homeDraws, `draws ${homeDraws} → ${s.draws}`);
await shot('验收-滚回开场');

// ---------- 自动续播：真实访客路径（?e2e 只挂诊断钩子，AUTO_PLAY 的开关条件与无参一致：仍不带 debug/at）----------
await send('Page.navigate', { url: `${BASE}/?e2e` });
await sleep(3000); // 冷加载（无参页面没有 __dbg，后面都看 scrollY）
await evalJS('scrollTo(0, 0)');
await sleep(600);
const yAt = async () => (await evalJS('scrollY')) ?? -1;
const settleY = async (timeout = 30000) => {
  const t0 = Date.now();
  let last = -1;
  while (Date.now() - t0 < timeout) {
    const y = await yAt();
    if (Math.abs(y - last) < 1) { await sleep(400); if (Math.abs((await yAt()) - y) < 1) return y; }
    last = y;
    await sleep(200);
  }
  throw new Error('scrollY 没停下来');
};
for (let k = 0; k < 4; k++) { await wheel(120); await settleY(); } // 开场连翻 4 页到个人页
const yPerson = await settleY();
check('自动续播·翻到个人页', Math.abs(yPerson - STOPS[4]) < 3, `y=${yPerson} want=${STOPS[4]}`);
let departedMs = -1;
let lastAuto = null;
{
  // 软渲染下帧稀、dt 封顶 0.1：起拍前的等待（章 0 打字 + AUTO_HOLD + 2.2s）全按帧累加，
  // 竖屏一帧能拖到几秒——窗口按横竖屏分开给
  const waitMs = portrait ? 180000 : 70000;
  const t0 = Date.now();
  while (Date.now() - t0 < waitMs) {
    const y = await yAt();
    if (Math.abs(y - STOPS[4]) > 6) { departedMs = Date.now() - t0; break; }
    const a = await evalJS('window.__auto && JSON.stringify(window.__auto)');
    if (a) lastAuto = a;
    await sleep(250);
  }
  // 没出发时分辨两件事：滚一下 y 还动 = 循环活着、是续播逻辑没触发；y 不动 = 页面循环已冻（环境问题）
  let alive = '';
  if (departedMs < 0) {
    const before = await yAt();
    await wheel(120);
    await sleep(3000);
    const after = await yAt();
    alive = Math.abs(after - before) > 4 ? `；滚轮仍有效（y ${before}→${after}），续播没触发` : `；滚轮无效（y ${before}→${after}），页面循环已冻`;
    await wheel(-120);
    await sleep(2000);
    const a2 = await evalJS('window.__auto && JSON.stringify(window.__auto)');
    if (a2) lastAuto = a2;
  }
  check('自动续播·不打手自己出发', departedMs >= 0,
    departedMs < 0 ? `${waitMs / 1000}s 内没出发${alive}；末态 __auto=${lastAuto}` : `出发耗时≈${departedMs}ms（含软渲染放大）`);
}
const yOrg = await settleY(90000); // 长镜头 5.2s 设计时长 = 52+ 帧（dt 封顶 0.1），竖屏套件跑到这里 GPU 已被拖慢
check('自动续播·长镜头落组织页', Math.abs(yOrg - STOPS[5]) < 3, `y=${yOrg} want=${STOPS[5]}`);
await shot('验收-自动续播-组织页');

check('全程没有页面错误', errors.length === 0, errors.join(' | ').slice(0, 800));
console.log(failed ? `\n✗ ${failed} 项没过` : '\n✓ 全部通过');
ws.close();
chrome.kill();
process.exit(failed ? 1 : 0);
