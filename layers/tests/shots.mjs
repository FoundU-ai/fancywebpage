// 无头 Chrome 截图：BASE=http://localhost:5173 [OUT=目录] [WAIT=毫秒] node layers/tests/shots.mjs [--portrait] [--reduced] <t…|->
// t 为 "-" 表示不带 ?t= 直接打开（开场）；--portrait = 390×844；--reduced = 强制 prefers-reduced-motion
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://localhost:5173';
const args = process.argv.slice(2);
const portrait = args.includes('--portrait');
const reduced = args.includes('--reduced');
const ts = args.filter((a) => !a.startsWith('--'));
if (!ts.length) {
  console.error('用法: BASE=http://localhost:5173 node layers/tests/shots.mjs [--portrait] [--reduced] <t…|->');
  process.exit(2);
}

const W = portrait ? 390 : 1440;
const H = portrait ? 844 : 900;
const WAIT = Number(process.env.WAIT || 3000);
const PORT = 9370 + (process.pid % 400);
const OUT = process.env.OUT || 'docs/三层截图';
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
    '--autoplay-policy=no-user-gesture-required',
    ...(reduced ? ['--force-prefers-reduced-motion'] : []),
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
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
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
const evalJS = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  return r.result?.result?.value;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: portrait });

let failed = 0;
for (const t of ts) {
  const url = `${BASE}/layers/index.html?debug${t === '-' ? '' : `&t=${t}`}`;
  errors.length = 0;
  await send('Page.navigate', { url });
  for (let i = 0; i < 80; i++) {
    if (await evalJS('typeof window.__dbg !== "undefined"')) break;
    await sleep(250);
  }
  await sleep(WAIT);
  const info = await evalJS('JSON.stringify({t: window.__dbg ? window.__dbg.scroll.t : null, y: scrollY, w: innerWidth, h: innerHeight})');
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const name = `三层-${t === '-' ? '开场' : `t${t}`}${portrait ? '-竖屏' : ''}${reduced ? '-降级' : ''}.png`;
  writeFileSync(`${OUT}/${name}`, Buffer.from(r.result.data, 'base64'));
  console.log(`📷 ${OUT}/${name}  ${info ?? ''}`);
  if (errors.length) {
    failed++;
    console.log('页面错误:');
    for (const e of errors) console.log('  ' + e);
  }
}

ws.close();
chrome.kill();
process.exit(failed ? 1 : 0);
