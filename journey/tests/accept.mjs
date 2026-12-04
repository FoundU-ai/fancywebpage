// 验收机检：BASE=http://localhost:5173 node journey/tests/accept.mjs
// 覆盖计划任务 6 步骤 6 里能脚本化的项：?t=abc / ?t=7、滚到底再回顶的可逆性、相机无 NaN、无页面异常
import { spawn } from 'node:child_process';
import http from 'node:http';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://localhost:5173';
const PORT = 9850 + (process.pid % 500);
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
    '--window-size=1440,900',
    '--hide-scrollbars',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    `--user-data-dir=/tmp/journey-accept-${process.pid}`,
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
  if (r.result?.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
  return r.result?.result?.value;
};
const open = async (query) => {
  errors.length = 0;
  await send('Page.navigate', { url: `${BASE}/journey/index.html${query}` });
  for (let i = 0; i < 60; i++) {
    if (await evalJS('typeof window.__dbg !== "undefined"')) break;
    await sleep(250);
  }
  await sleep(500);
};
const waitTs = async (pred) => {
  for (let i = 0; i < 160; i++) {
    if (await evalJS(`(${pred})(window.__dbg.scroll.ts)`)) return true;
    await sleep(100);
  }
  return false;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

// 1. ?t=abc 等同无参数；?t=7 夹到 1 并钉住
await open('?t=abc');
check('?t=abc 当作无参数（t=0、不钉住）', (await evalJS('window.__dbg.scroll.t')) === 0 && (await evalJS('window.__dbg.scroll.pinned')) === false);
await open('?t=7');
check('?t=7 夹到 t=1 并钉住', (await evalJS('window.__dbg.scroll.t')) === 1 && (await evalJS('window.__dbg.scroll.pinned')) === true);

// 2. 可逆性：滚到底 → 全亮、门出现、楼暖、远组可见；快速回顶 → 全淡、门消失、楼冷蓝、远组不可见
await open('');
await evalJS('window.scrollTo(0, document.body.scrollHeight)');
const reachedBottom = await waitTs('(v) => v > 0.999');
const bottom = await evalJS(`(() => {
  const d = window.__dbg;
  const cores = d.dots.core.geometry.getAttribute('aGlow').array;
  const halos = d.dots.halo.geometry.getAttribute('aGlow').array;
  const node = d.buildings.group.children.find((c) => c.type === 'Group');
  const e = node.children.find((c) => c.type === 'LineSegments').material;
  return {
    coresMin: Math.min(...cores), halosMin: Math.min(...halos),
    edge: '#' + e.color.getHexString(), edgeOpacity: e.opacity,
    doors: getComputedStyle(document.getElementById('doors')).opacity, doorsPE: getComputedStyle(document.getElementById('doors')).pointerEvents,
    farVisible: d.farGroups.every((g) => g.ribbon.mesh.visible && g.buildings.group.visible),
    cam: d.camera.position.toArray(),
  };
})()`);
check('滚到底：ts 收敛到 1', reachedBottom, `ts=${await evalJS('window.__dbg.scroll.ts')}`);
check('滚到底：所有点 ≥ 0.9、远组可见', bottom.coresMin >= 0.9 - 1e-6 && bottom.halosMin >= 0.5 - 1e-6 && bottom.farVisible, JSON.stringify({ coresMin: bottom.coresMin, halosMin: bottom.halosMin }));
check('滚到底：近组楼全暖（线色 #ff9a2e）', bottom.edge === '#ff9a2e', bottom.edge);
check('滚到底：两扇门可见可点', Number(bottom.doors) > 0.99 && bottom.doorsPE === 'auto', `${bottom.doors}/${bottom.doorsPE}`);

await evalJS('window.scrollTo(0, 0)');
const reachedTop = await waitTs('(v) => v < 0.001');
const top = await evalJS(`(() => {
  const d = window.__dbg;
  const cores = d.dots.core.geometry.getAttribute('aGlow').array;
  const halos = d.dots.halo.geometry.getAttribute('aGlow').array;
  const node = d.buildings.group.children.find((c) => c.type === 'Group');
  const e = node.children.find((c) => c.type === 'LineSegments').material;
  return {
    coresMax: Math.max(...cores), halosMax: Math.max(...halos),
    edge: '#' + e.color.getHexString(), lift: node.position.y,
    doors: getComputedStyle(document.getElementById('doors')).opacity, doorsPE: getComputedStyle(document.getElementById('doors')).pointerEvents,
    farVisible: d.farGroups.some((g) => g.ribbon.mesh.visible || g.dots.core.visible || g.buildings.group.visible),
    farDetail: d.farGroups.map((g) => [g.ribbon.mesh.visible, g.flow.group.visible, g.dots.halo.visible, g.dots.core.visible, g.buildings.group.visible].join(',')),
    lines: [...document.querySelectorAll('.line')].map((el) => el.style.opacity),
    cam: d.camera.position.toArray(), camFinite: d.camera.position.toArray().every(Number.isFinite),
    links: d.links.lines.visible,
  };
})()`);
check('回顶：ts 收敛到 0', reachedTop, `ts=${await evalJS('window.__dbg.scroll.ts')}`);
check('回顶：点全淡（≤ 0.12、halo 0）、细线隐藏', top.coresMax <= 0.12 + 1e-6 && top.halosMax === 0 && !top.links, JSON.stringify({ coresMax: top.coresMax, halosMax: top.halosMax }));
check('回顶：楼回冷蓝（#4c7be8）、落回地面', top.edge === '#4c7be8' && top.lift === 0, `${top.edge}/${top.lift}`);
check('回顶：门消失且不可点', Number(top.doors) === 0 && top.doorsPE === 'none', `${top.doors}/${top.doorsPE}`);
check('回顶：远组不可见、五句文字全透明', !top.farVisible && top.lines.every((v) => Number(v) === 0), JSON.stringify(top.farDetail));
check('回顶：相机位置有限、无 NaN', top.camFinite, JSON.stringify(top.cam));
check('全程无页面异常', errors.length === 0, errors.join(' | '));

ws.close();
chrome.kill();
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? '  ' + r.detail : ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `FAIL ${failed}/${results.length}` : `PASS ${results.length}/${results.length}`);
process.exit(failed ? 1 : 0);
