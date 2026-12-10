// 开屏连拍：打开 ?debug&intro=1（强制播开屏），以 __intro.playing 翻真为 t0，按拍子表逐刻截图，
// 顺带把当时槽位里的词、U 的变换、整层透明度打出来对拍子。软渲染帧慢，画面可能比请求的时刻落后一两帧，
// 看动作以数值为准、截图看排版。
// 用法：BASE=http://localhost:5181 node one/tests/introshots.mjs [--portrait] [输出目录]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://localhost:5181';
const args = process.argv.slice(2);
const portrait = args.includes('--portrait');
const OUT = args.find((a) => !a.startsWith('--')) || '/tmp/introshots';
const W = portrait ? 390 : 1440, H = portrait ? 844 : 900;
// 截的时刻（秒，自开拍起）。拍子表见 src/one/intro.ts 的 T
const AT = [0.12, 1.0, 1.62, 1.95, 2.45, 3.1, 4.2, 5.3, 6.4, 7.0, 7.5, 8.6];
const PORT = 9600 + (process.pid % 300);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); }).on('error', reject);
});
mkdirSync(OUT, { recursive: true });

const chrome = spawn(CHROME, ['--headless', `--remote-debugging-port=${PORT}`, `--window-size=${W},${H}`, '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-first-run', `--user-data-dir=/tmp/one-probe-${process.pid}`, 'about:blank'], { stdio: 'ignore' });
let targets = null;
for (let i = 0; i < 60 && !targets; i++) { try { targets = await getJSON(`http://127.0.0.1:${PORT}/json`); } catch { await sleep(250); } }
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const errors = [];
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 500)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJS = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: portrait });
await send('Page.navigate', { url: `${BASE}/one/?debug&intro=1` });
for (let i = 0; i < 80; i++) { if (await evalJS('typeof __intro !== "undefined"')) break; await sleep(250); }
// 软渲染帧很长：gsap 默认的 lagSmoothing 会把时间轴拖慢好几倍，探针里关掉让它跟墙钟走（真浏览器不用）
await evalJS('window.__gsap && __gsap.ticker.lagSmoothing(0)');
for (let i = 0; i < 80; i++) { if (await evalJS('window.__intro && window.__intro.startedAt > 0')) break; await sleep(200); }
// 每一拍都问浏览器「开拍到现在几秒了」（软渲染下 CDP 往返本身就慢，本地时钟对不上）：到了才截
const browserT = async () => (await evalJS('performance.now() - __intro.startedAt')) ?? 0;
for (const at of AT) {
  let cur = await browserT();
  while (cur < at * 1000) { await sleep(Math.min(120, at * 1000 - cur)); cur = await browserT(); }
  const state = await evalJS(`(() => {
    const m = document.getElementById('openingMole'); const mark = document.getElementById('openingMark');
    const layer = document.getElementById('opening');
    return m ? JSON.stringify({ t: ((performance.now() - __intro.startedAt) / 1000).toFixed(2), word: m.textContent, tf: m.style.transform || getComputedStyle(m).transform, mark: mark && mark.style.opacity, layer: layer && getComputedStyle(layer).opacity }) : 'gone';
  })()`);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/intro-${String(at).replace('.', '_')}.png`, Buffer.from(shot.result.data, 'base64'));
  console.log(at.toFixed(2), state);
}
console.log('errors:', errors.length ? errors : 'none');
ws.close(); chrome.kill(); process.exit(0);
