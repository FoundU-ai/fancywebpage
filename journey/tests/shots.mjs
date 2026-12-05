// 无头 Chrome 截图：BASE=http://localhost:5173 [OUT=目录] node journey/tests/shots.mjs [--portrait] [--reduced] <t…|->
// t 为 "-" 表示不带 ?t= 直接打开；--portrait = 390×844；--reduced = 强制 prefers-reduced-motion；OUT 默认 docs/旅程截图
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
  console.error('用法: BASE=http://localhost:5173 node journey/tests/shots.mjs [--portrait] [--reduced] <t…|->');
  process.exit(2);
}

const W = portrait ? 390 : 1440;
const H = portrait ? 844 : 900;
const PORT = 9350 + (process.pid % 500);
const OUT = process.env.OUT || 'docs/旅程截图';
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
    ...(reduced ? ['--force-prefers-reduced-motion'] : []),
    `--user-data-dir=/tmp/journey-profile-${process.pid}`,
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
  if (m.method === 'Runtime.exceptionThrown') errors.push('EXC: ' + JSON.stringify(m.params.exceptionDetails).slice(0, 400));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + JSON.stringify(m.params.args).slice(0, 300));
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

for (const t of ts) {
  const url = `${BASE}/journey/index.html${t === '-' ? '' : `?t=${t}`}`;
  errors.length = 0;
  await send('Page.navigate', { url });
  // 等场景挂好 __dbg，再给阻尼一点时间收敛
  for (let i = 0; i < 60; i++) {
    if (await evalJS('typeof window.__dbg !== "undefined"')) break;
    await sleep(250);
  }
  await sleep(3000);
  const title = await evalJS('document.title');
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const name = `旅程-${t === '-' ? '无参数' : `t${t}`}${portrait ? '-竖屏' : ''}${reduced ? '-降级' : ''}.png`;
  writeFileSync(`${OUT}/${name}`, Buffer.from(r.result.data, 'base64'));
  console.log(`📷 ${OUT}/${name}  (${title ?? ''})`);
  if (errors.length) {
    console.log('页面错误:');
    for (const e of errors) console.log('  ' + e);
  }
}

ws.close();
chrome.kill();
process.exit(errors.length ? 1 : 0);
