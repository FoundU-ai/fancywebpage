// 三层故事页 → 地图页的交棒验收（无头 Chrome + 真实鼠标事件）：
//   BASE=http://localhost:5177 [OUT=目录] node layers/tests/handoff.mjs
// 场景 A：结尾环中心的地球（独立打开时是替身图）在屏幕正中、直径约 450（短边的 25%）；点它 → 跨页交棒 → 地图页从同一个盒子接着长大铺满
// 场景 B：右上角「05 地图」→ 地图页按「从故事页过来」开场（纸球展开成地图）
// BASE 必须同时有地图页（/）和三层页（/layers/）：整站的生产包（:5177），或仓库根的 dev server（:5178 起，仓库配置本身会把 /layers/ 也服务出来）
// 截图默认写到 docs/三层截图/交棒/
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://localhost:5177';
const OUT = process.env.OUT || 'docs/三层截图/交棒';
const W = 1440;
const H = 900;
const PORT = 9470 + (process.pid % 400);
mkdirSync(OUT, { recursive: true });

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
  [
    '--headless',
    `--remote-debugging-port=${PORT}`,
    `--window-size=${W},${H}`,
    '--hide-scrollbars',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    '--disable-features=TranslateUI',
    `--user-data-dir=/tmp/layers-profile-${process.pid}`,
    'about:blank',
  ],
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
if (!targets) {
  chrome.kill();
  throw new Error('Chrome 未启动');
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));

let id = 0;
const pending = new Map();
const errors = [];
let mainFrame = null;
let mainCtx = null;
const ctxOf = new Map(); // contextId → frameId
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.executionContextCreated') {
    const { contextId, auxData } = m.params.context;
    ctxOf.set(contextId, auxData?.frameId);
    if (auxData?.isDefault && auxData.frameId === mainFrame) mainCtx = contextId;
  }
  if (m.method === 'Runtime.executionContextDestroyed') ctxOf.delete(m.params.executionContextId);
  if (m.method === 'Runtime.exceptionThrown') errors.push('EXC: ' + JSON.stringify(m.params.exceptionDetails).slice(0, 500));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + JSON.stringify(m.params.args).slice(0, 400));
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
const sendTimeout = async (method, params, ms) =>
  Promise.race([send(method, params), sleep(ms).then(() => ({ timeout: true }))]);
// 只在主框架里求值：地图页稍后会预载故事页的 iframe，默认上下文会跟过去
const evalJS = async (expr) => {
  if (mainCtx == null) {
    const tree = await send('Page.getFrameTree');
    mainFrame = tree.result?.frameTree?.frame?.id ?? null;
  }
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, contextId: mainCtx ?? undefined });
  if (r.result?.exceptionDetails) return { __err: r.result.exceptionDetails.text + ' ' + (r.result.exceptionDetails.exception?.description || '') };
  return r.result?.result?.value;
};
const waitFor = async (expr, ms, step = 150) => {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await evalJS(expr);
    if (v && !v.__err) return v;
    await sleep(step);
  }
  return v;
};
const shot = async (name, ms = 20000) => {
  const r = await sendTimeout('Page.captureScreenshot', { format: 'png' }, ms);
  if (!r || r.timeout || !r.result?.data) {
    console.log(`  （截图超时：${name}）`);
    return;
  }
  writeFileSync(`${OUT}/${name}`, Buffer.from(r.result.data, 'base64'));
  console.log(`📷 ${OUT}/${name}`);
};
const click = async (x, y) => {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
};
const rectOf = (sel) =>
  evalJS(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, o: +getComputedStyle(e).opacity, pe: getComputedStyle(e).pointerEvents }; })()`);

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

const results = [];
const check = (ok, label, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? `  ${detail}` : ''}`);
};

// ---------- 场景 A：点环中心的地球 ----------
console.log('场景 A：结尾点地球 → 地图');
errors.length = 0;
await send('Page.navigate', { url: `${BASE}/layers/index.html?debug&t=1` });
await waitFor('typeof window.__dbg !== "undefined" && !!document.querySelector("#ball")', 20000);
await sleep(2500);
let ball = await rectOf('#ball');
console.log('  球：', JSON.stringify(ball));
check(!!ball, '替身球在场');
if (ball) {
  check(Math.abs(ball.x - W / 2) < 2 && Math.abs(ball.y - H / 2) < 2, '球在屏幕正中', `(${ball.x}, ${ball.y})`);
  check(Math.abs(ball.w - 450) < 6 && Math.abs(ball.w - ball.h) < 1, '球是直径约 450 的圆（短边的 25%）', `w=${ball.w.toFixed(1)} h=${ball.h.toFixed(1)}`);
  check(ball.o > 0.99 && ball.pe === 'auto', '球完全可见、可点', `opacity=${ball.o}`);
  await shot('交棒-A1-点球前.png');
  await click(ball.x, ball.y);
  // 软件渲染一帧要一百多毫秒：轮询到球开始长大为止（180ms 后就跳页了，跳页前没采到也不算错——后面地图页接着长大才是关键）
  let grew = null;
  for (let i = 0; i < 6 && !grew; i++) {
    await sleep(30);
    const r = await rectOf('#ball');
    if (r && r.w > ball.w + 2) grew = r;
  }
  const left = (await evalJS('location.pathname')) !== '/layers/index.html';
  check(!!grew || left, '点后球开始长大（或已跳页）', grew ? `w=${grew.w.toFixed(0)}` : '（已跳页）');
  // 这张正好撞上跳页，截不到就算了（截图请求在整页跳转时可能永不返回）
  await shot('交棒-A2-长大中.png', 3000);
}
// 跨页：等地图页的主程序起来
const urlA = await waitFor('location.pathname === "/" && typeof window.__dbg !== "undefined" && !!window.__dbg.handoff', 40000);
check(!!urlA && !urlA.__err, '到了地图页、主程序已起', urlA ? '' : '（超时）');
await sleep(400);
await shot('交棒-A3-地图页-展开中.png');
const stateA = await waitFor('window.__dbg.handoff.phase === "map"', 8000);
const finalA = await evalJS('JSON.stringify({ phase: window.__dbg.handoff.phase, clip: getComputedStyle(document.getElementById("stage")).clipPath, ghost: !!document.getElementById("ballGhost"), ball: getComputedStyle(document.getElementById("ball")).opacity, t: window.__dbg.handoff.t })');
console.log('  地图页终态：', finalA);
check(stateA === true, '地图铺满（handoff.phase = map）');
if (finalA && !finalA.__err) {
  const f = JSON.parse(finalA);
  check(f.clip === 'none' && f.ghost === false && f.ball === '0' && f.t === 1, '裁剪撤掉、首屏替身已换掉、纸球隐藏', finalA);
}
await shot('交棒-A4-地图页-铺满.png');
check(errors.length === 0, '场景 A 无页面错误', errors.length ? errors.join(' | ') : '');

// ---------- 场景 B：右上角「05 地图」----------
console.log('场景 B：中途点「05 地图」→ 地图');
errors.length = 0;
await send('Page.navigate', { url: `${BASE}/layers/index.html?debug&t=0.5` });
await waitFor('typeof window.__dbg !== "undefined"', 20000);
await sleep(2000);
const nav = await rectOf('#nav a[data-map]');
check(!!nav, '导航有「05 地图」', nav ? `(${nav.x.toFixed(0)}, ${nav.y.toFixed(0)})` : '');
check((await evalJS('document.querySelectorAll("#nav a").length')) === 5, '导航共五项');
if (nav) {
  await click(nav.x, nav.y);
  const urlB = await waitFor('location.pathname === "/" && typeof window.__dbg !== "undefined" && !!window.__dbg.handoff', 40000);
  check(!!urlB && !urlB.__err, '到了地图页、主程序已起', urlB ? '' : '（超时）');
  // 没带进度：地图页先按右下角的纸球开场，再自动展开
  await sleep(250);
  const earlyB = await evalJS('JSON.stringify({ phase: window.__dbg.handoff.phase, rect: window.__dbg.handoff.rect })');
  console.log('  地图页开场：', earlyB);
  await shot('交棒-B1-地图页-纸球开场.png');
  const stateB = await waitFor('window.__dbg.handoff.phase === "map"', 10000);
  check(stateB === true, '纸球展开铺满（handoff.phase = map）');
  await shot('交棒-B2-地图页-铺满.png');
}
check(errors.length === 0, '场景 B 无页面错误', errors.length ? errors.join(' | ') : '');

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} 项未过` : '\n全部通过');
ws.close();
chrome.kill();
process.exit(failed ? 1 : 0);
