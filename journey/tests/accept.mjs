// 验收机检：BASE=http://localhost:5173 node journey/tests/accept.mjs [--portrait] [--reduced]
// 三种模式各跑一遍：
//   默认       1440×900 —— ?t=abc / ?t=7、滚到底再回顶的可逆性、门与星图的可见性、相机无 NaN
//   --portrait 390×844  —— t=0.7 与 t=1 时楼群都在画面内（规格 §7.2 竖屏拉远）
//   --reduced  强制 prefers-reduced-motion —— 落在 t=1、滚动无阻尼跟随、时间驱动的动画冻结（规格 §7.3）
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import http from 'node:http';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://localhost:5173';
const PORTRAIT = process.argv.includes('--portrait');
const REDUCED = process.argv.includes('--reduced');
const WIDTH = PORTRAIT ? 390 : 1440;
const HEIGHT = PORTRAIT ? 844 : 900;
const PORT = 9850 + (process.pid % 500);
const PROFILE = `/tmp/journey-accept-${process.pid}`;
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
    `--window-size=${WIDTH},${HEIGHT}`,
    '--hide-scrollbars',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    ...(REDUCED ? ['--force-prefers-reduced-motion'] : []),
    `--user-data-dir=${PROFILE}`,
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
// 所有页面的异常累计到这里，最后一次统一断言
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
// 第一栋楼的边线材质与整组节点的离地高度
const BUILDING_STATE = `const node = d.buildings.group.children.find((c) => c.type === 'Group');
  const e = node.children.find((c) => c.type === 'LineSegments').material;`;

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

async function desktopChecks() {
  // 1. ?t=abc 等同无参数；?t=7 夹到 1 并钉住——此时星图的连线要随 allOn 浮现
  await open('?t=abc');
  check('?t=abc 当作无参数（t=0、不钉住）', (await evalJS('window.__dbg.scroll.t')) === 0 && (await evalJS('window.__dbg.scroll.pinned')) === false);
  await open('?t=7');
  const far = await evalJS('window.__dbg.scroll.t === 1 && window.__dbg.scroll.pinned === true');
  check('?t=7 夹到 t=1 并钉住', far);
  const end = await evalJS(`(() => {
    const d = window.__dbg;
    return { lines: d.particles.lineFades.map((f) => f.mat.opacity), points: d.particles.pointFades.map((f) => f.mat.opacity) };
  })()`);
  check('终点：星图连线已浮现（> 0.1）', end.lines.every((v) => v > 0.1) && end.points.every((v) => v > 0.1), JSON.stringify(end));

  // 2. 远组光点与近组用同一套像素比例：Retina 上 resize 必须一起重算，否则远组停在默认 1000
  await open('?t=0');
  const scales = await evalJS(`(() => {
    const d = window.__dbg;
    const u = (L) => [L.halo.material.uniforms.uScale.value, L.core.material.uniforms.uScale.value];
    return { near: u(d.dots), far: d.farGroups.map((g) => u(g.dots)) };
  })()`);
  check('远组光点的 uScale 与近组一致', scales.far.every((f) => f[0] === scales.near[0] && f[1] === scales.near[1]), JSON.stringify(scales));

  // 3. 起点：星图的点已淡入、连线还不出现；门不可见也不可聚焦（Tab 跳过）
  const start = await evalJS(`(() => {
    const d = window.__dbg;
    const doors = document.getElementById('doors');
    const link = doors.querySelector('.door-talent');
    link.focus();
    return {
      points: d.particles.pointFades.map((f) => f.mat.opacity),
      lines: d.particles.lineFades.map((f) => f.mat.opacity),
      vis: getComputedStyle(doors).visibility,
      focusTaken: document.activeElement === link,
    };
  })()`);
  check('起点：星图的点可见（> 0.5）、连线为 0', start.points.every((v) => v > 0.5) && start.lines.every((v) => v === 0), JSON.stringify(start));
  check('起点：两扇门不可见也不可聚焦（Tab 跳过）', start.vis === 'hidden' && !start.focusTaken, `${start.vis}/focus=${start.focusTaken}`);

  // 4. 可逆性：滚到底 → 全亮、门出现、楼暖、远组可见；快速回顶 → 全淡、门消失、楼冷蓝、远组不可见
  await open('');
  await evalJS('window.scrollTo(0, document.body.scrollHeight)');
  const reachedBottom = await waitTs('(v) => v > 0.999');
  const bottom = await evalJS(`(() => {
    const d = window.__dbg;
    const cores = d.dots.core.geometry.getAttribute('aGlow').array;
    const halos = d.dots.halo.geometry.getAttribute('aGlow').array;
    ${BUILDING_STATE}
    const doors = document.getElementById('doors');
    const link = doors.querySelector('.door-talent');
    link.focus();
    const cs = getComputedStyle(doors);
    return {
      coresMin: Math.min(...cores), halosMin: Math.min(...halos),
      edge: '#' + e.color.getHexString(),
      doors: cs.opacity, doorsPE: cs.pointerEvents, doorsVis: cs.visibility, focusTaken: document.activeElement === link,
      farVisible: d.farGroups.every((g) => g.ribbon.mesh.visible && g.buildings.group.visible),
      cam: d.camera.position.toArray(),
    };
  })()`);
  check('滚到底：ts 收敛到 1', reachedBottom, `ts=${await evalJS('window.__dbg.scroll.ts')}`);
  check('滚到底：所有点 ≥ 0.9、远组可见', bottom.coresMin >= 0.9 - 1e-6 && bottom.halosMin >= 0.5 - 1e-6 && bottom.farVisible, JSON.stringify({ coresMin: bottom.coresMin, halosMin: bottom.halosMin }));
  check('滚到底：近组楼全暖（线色 #ff9a2e）', bottom.edge === '#ff9a2e', bottom.edge);
  check('滚到底：两扇门可见、可点、可聚焦', Number(bottom.doors) > 0.99 && bottom.doorsPE === 'auto' && bottom.doorsVis === 'visible' && bottom.focusTaken, `${bottom.doors}/${bottom.doorsPE}/${bottom.doorsVis}/focus=${bottom.focusTaken}`);

  await evalJS('window.scrollTo(0, 0)');
  const reachedTop = await waitTs('(v) => v < 0.001');
  const top = await evalJS(`(() => {
    const d = window.__dbg;
    const cores = d.dots.core.geometry.getAttribute('aGlow').array;
    const halos = d.dots.halo.geometry.getAttribute('aGlow').array;
    ${BUILDING_STATE}
    const cs = getComputedStyle(document.getElementById('doors'));
    return {
      coresMax: Math.max(...cores), halosMax: Math.max(...halos),
      edge: '#' + e.color.getHexString(), lift: node.position.y,
      doors: cs.opacity, doorsPE: cs.pointerEvents, doorsVis: cs.visibility,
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
  check('回顶：门消失、不可点、不可聚焦', Number(top.doors) === 0 && top.doorsPE === 'none' && top.doorsVis === 'hidden', `${top.doors}/${top.doorsPE}/${top.doorsVis}`);
  check('回顶：远组不可见、五句文字全透明', !top.farVisible && top.lines.every((v) => Number(v) === 0), JSON.stringify(top.farDetail));
  check('回顶：相机位置有限、无 NaN', top.camFinite, JSON.stringify(top.cam));
}

async function portraitChecks() {
  // 每栋楼取底面四角 + 两个楼顶角投到 NDC，取 |x|、|y| 的最大值；≤ 1 即完整在画面内
  const fit = () =>
    evalJS(`(() => {
      const d = window.__dbg; const V = d.THREE.Vector3;
      const worst = (list) => list.map((b) => {
        let m = 0;
        for (const [dx, dz, y] of [[-1, -1, 0], [1, -1, 0], [-1, 1, 0], [1, 1, 0], [-1, -1, 1], [1, 1, 1]]) {
          const v = new V(b.x + dx * b.w / 2, y ? b.h : 0, b.z + dz * b.d / 2).project(d.camera);
          m = Math.max(m, Math.abs(v.x), Math.abs(v.y));
        }
        return m;
      });
      return { near: worst(d.city), far: d.farGroups.map((g) => worst(g.city)) };
    })()`);
  await open('?t=0.7');
  const y70 = await fit();
  check('竖屏 t=0.7：主楼群完整在画面内', y70.near.every((m) => m <= 1), `max=${Math.max(...y70.near).toFixed(3)}`);
  await open('?t=1');
  const y1 = await fit();
  check(
    '竖屏 t=1：三处楼群完整在画面内',
    y1.near.every((m) => m <= 1) && y1.far.every((list) => list.every((m) => m <= 1)),
    JSON.stringify({ near: Math.max(...y1.near).toFixed(3), far: y1.far.map((l) => Math.max(...l).toFixed(3)) }),
  );
}

async function reducedChecks() {
  // 软件渲染下远景一帧可能要几百毫秒：滚动后轮询到 t 到位再断言，不用固定等待
  const waitT = async (pred) => {
    for (let i = 0; i < 100; i++) {
      if (await evalJS(`(${pred})(window.__dbg.scroll.t)`)) return true;
      await sleep(100);
    }
    return false;
  };
  const timeNow = () => evalJS(`(() => {
    const d = window.__dbg;
    return { time: d.ribbon.mat.uniforms.uTime.value, farTime: d.farGroups[0].ribbon.mat.uniforms.uTime.value, frame: d.renderer.info.render.frame };
  })()`);
  await open('');
  const a = await evalJS(`({ t: window.__dbg.scroll.t, ts: window.__dbg.scroll.ts, doors: Number(getComputedStyle(document.getElementById('doors')).opacity) })`);
  const t0 = await timeNow();
  await sleep(600);
  const t1 = await timeNow();
  check('降级：落地在 t=1、两扇门可见', a.t === 1 && a.ts === 1 && a.doors > 0.99, JSON.stringify(a));
  // 两次采样之间必须真的渲染过新帧（frame 递增），否则「相等」什么也证明不了
  check('降级：时间驱动的动画冻结（跨帧 uTime 不变）', t1.frame > t0.frame && t1.time === t0.time && t1.farTime === t0.farTime, JSON.stringify([t0, t1]));

  await evalJS('window.scrollTo(0, 0.4 * (document.documentElement.scrollHeight - innerHeight))');
  const mid = await evalJS('({ t: window.__dbg.scroll.t, ts: window.__dbg.scroll.ts })');
  const midOk = (await waitT('(v) => Math.abs(v - 0.4) < 1e-3')) && (await evalJS('({ t: window.__dbg.scroll.t, ts: window.__dbg.scroll.ts })'));
  check('降级：滚到 40% 时 ts 无阻尼跟随 t', Boolean(midOk) && midOk.ts === midOk.t, JSON.stringify(midOk || mid));

  await evalJS('window.scrollTo(0, 0)');
  const homeOk = await waitT('(v) => v === 0');
  const home = await evalJS(`(() => {
    const d = window.__dbg;
    const cores = d.dots.core.geometry.getAttribute('aGlow').array;
    ${BUILDING_STATE}
    return { ts: d.scroll.ts, coresMax: Math.max(...cores), edge: '#' + e.color.getHexString() };
  })()`);
  check('降级：回到顶部 ts=0、点全淡、楼冷蓝', homeOk && home.ts === 0 && home.coresMax <= 0.12 + 1e-6 && home.edge === '#4c7be8', JSON.stringify(home));
}

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  // 无头页面默认没有焦点；focus() 要真的能改变 activeElement，得先打开焦点模拟
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (REDUCED) await reducedChecks();
  else if (PORTRAIT) await portraitChecks();
  else await desktopChecks();
  check('全程无页面异常', errors.length === 0, errors.join(' | '));
} finally {
  ws.close();
  chrome.kill();
  await sleep(200);
  rmSync(PROFILE, { recursive: true, force: true });
}

for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? '  ' + r.detail : ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `FAIL ${failed}/${results.length}` : `PASS ${results.length}/${results.length}`);
process.exit(failed ? 1 : 0);
