// 临时探针：打开一个落点，等地图建好，打印一段表达式的值
// BASE=http://localhost:5178 WAIT=2500 node one/tests/probe.mjs 'morph:0.8' 'JSON.stringify({...})' [--portrait]
import { spawn } from 'node:child_process';
import http from 'node:http';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://localhost:5178';
const args = process.argv.slice(2);
const portrait = args.includes('--portrait');
const [at, expr] = args.filter((a) => !a.startsWith('--'));
const W = portrait ? 390 : 1440, H = portrait ? 844 : 900;
const WAIT = Number(process.env.WAIT || 2500);
const PORT = 9900 + (process.pid % 90);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); }).on('error', reject);
});
const chrome = spawn(CHROME, ['--headless', `--remote-debugging-port=${PORT}`, `--window-size=${W},${H}`, '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', `--user-data-dir=/tmp/one-probe-${process.pid}`, 'about:blank'], { stdio: 'ignore' });
let targets = null;
for (let i = 0; i < 60 && !targets; i++) { try { targets = await getJSON(`http://127.0.0.1:${PORT}/json`); } catch { await sleep(250); } }
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const errors = [];
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 600)); if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(JSON.stringify(m.params.args).slice(0, 400)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJS = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: portrait });
await send('Page.navigate', { url: `${BASE}/?debug&at=${at}` });
for (let i = 0; i < 80; i++) { if (await evalJS('typeof window.__dbg !== "undefined"')) break; await sleep(250); }
for (let i = 0; i < 120; i++) { if (await evalJS('!!(window.__dbg && window.__dbg.mapReady)')) break; await sleep(250); }
await sleep(WAIT);
console.log(await evalJS(expr));
if (errors.length) console.log('errors:', errors);
ws.close(); chrome.kill(); process.exit(0);
