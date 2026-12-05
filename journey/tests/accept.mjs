// 验收机检：BASE=http://localhost:5173 node journey/tests/accept.mjs [--portrait] [--reduced]
// 三种模式各跑一遍：
//   默认       1440×900 —— ?t=abc / ?t=7、起点/终点/右臂三拍整只 U 与楼群入画、滚到底再回顶的可逆性、门与星图的可见性、相机无 NaN、
//              进度条拖拽 / 键盘、画面横向拖拽（真实鼠标事件走 Input 域，和手一样）
//   --portrait 390×844  —— t=0 整只 U 入画，t=0.7 与 t=1 时楼群都在画面内（规格 §7.2 竖屏拉远）
//   --reduced  强制 prefers-reduced-motion —— 落在 t=1、滚动无阻尼跟随、时间驱动的动画冻结（规格 §7.3）
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import http from 'node:http';
import { DIM } from '../../src/journey/story.ts';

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
  if (r.result?.exceptionDetails) throw new Error('eval: ' + (r.result.exceptionDetails.exception?.description || JSON.stringify(r.result.exceptionDetails)).slice(0, 300));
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
// 软件渲染下一帧可能要几百毫秒：滚动后轮询到值到位再断言，不用固定等待
const waitTs = async (pred) => {
  for (let i = 0; i < 160; i++) {
    if (await evalJS(`(${pred})(window.__dbg.scroll.ts)`)) return true;
    await sleep(100);
  }
  return false;
};
const waitT = async (pred) => {
  for (let i = 0; i < 100; i++) {
    if (await evalJS(`(${pred})(window.__dbg.scroll.t)`)) return true;
    await sleep(100);
  }
  return false;
};
// 真实鼠标事件：按下 / 拖动 / 松开都从 Input 域发，指针捕获（setPointerCapture）才会像手上一样工作
const mouse = (type, x, y, button = 'left') =>
  send('Input.dispatchMouseEvent', { type, x, y, button, buttons: button === 'none' ? 0 : type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
const near = (a, b, tol) => Math.abs(a - b) <= tol;
// 第一栋楼的边线材质与整组节点的离地高度
const BUILDING_STATE = `const node = d.buildings.group.children.find((c) => c.type === 'Group');
  const e = node.children.find((c) => c.type === 'LineSegments').material;`;
const SCRUB = 'document.getElementById("scrub")';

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
  const fit1 = await evalJS(`(() => { ${BUILDING_FIT} return { city: worst(d.city), dots }; })()`);
  check('终点（横屏）：整只 U 的光点（含散开的开口端）与楼群都完整在画面内', fit1.dots <= 1 && fit1.city.every((m) => m <= 1), `dots=${fit1.dots.toFixed(3)} city=${Math.max(...fit1.city).toFixed(3)}`);
  await open('?t=0.7');
  const fit7 = await evalJS(`(() => { ${BUILDING_FIT} return { city: worst(d.city) }; })()`);
  check('t=0.7（横屏）：楼群完整在画面内、不被右边缘切掉', fit7.city.every((m) => m <= 1), `city=${Math.max(...fit7.city).toFixed(3)}`);

  // 2. 两条带拼成 U：左橙右黄、都在场景里且可见；进度条在页面上、是滑块、此刻读数 0
  await open('?t=0');
  const bands = await evalJS(`(() => {
    const d = window.__dbg;
    const s = ${SCRUB};
    const r = s.getBoundingClientRect();
    return {
      n: d.bands.length,
      c0: d.bands.map((b) => '#' + b.ribbon.mat.uniforms.uC0.value.getHexString()),
      visible: d.bands.map((b) => b.ribbon.mesh.visible && b.ribbon.mesh.parent === d.scene),
      role: s.getAttribute('role'), tabindex: s.getAttribute('tabindex'), now: s.getAttribute('aria-valuenow'),
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      cs: { vis: getComputedStyle(s).visibility, pe: getComputedStyle(s).pointerEvents, touch: getComputedStyle(s).touchAction },
      sceneTouch: getComputedStyle(document.getElementById('scene')).touchAction,
    };
  })()`);
  check('两条带：数量 2、左橙 #f46213 右黄 #ffc93c、都挂在场景里可见', bands.n === 2 && bands.c0[0] === '#f46213' && bands.c0[1] === '#ffc93c' && bands.visible.every(Boolean), JSON.stringify({ n: bands.n, c0: bands.c0, visible: bands.visible }));
  check(
    '进度条：role=slider、可聚焦、读数 0、可见可点、横在底部中段',
    bands.role === 'slider' && bands.tabindex === '0' && bands.now === '0' && bands.cs.vis === 'visible' && bands.cs.pe === 'auto' && bands.rect.width > 200 && bands.rect.top > HEIGHT - 80 && bands.rect.left > 0 && bands.rect.left + bands.rect.width < WIDTH,
    JSON.stringify({ role: bands.role, tabindex: bands.tabindex, now: bands.now, cs: bands.cs, rect: bands.rect }),
  );
  check('触摸：进度条自己接住（touch-action none）、画面仍允许竖向滚动（pan-y）', bands.cs.touch === 'none' && bands.sceneTouch === 'pan-y', `${bands.cs.touch}/${bands.sceneTouch}`);
  const fit0 = await evalJS(`(() => { ${BUILDING_FIT} return { city: worst(d.city), dots }; })()`);
  check('起点（横屏）：整只 U 的光点（含散开的开口端）与楼群都完整在画面内', fit0.dots <= 1 && fit0.city.every((m) => m <= 1), `dots=${fit0.dots.toFixed(3)} city=${Math.max(...fit0.city).toFixed(3)}`);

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

  // 4. 进度条拖拽：按在 40% 处 → t≈0.4；按住拖到 70% → t≈0.7；松手后读数 70
  const rect = bands.rect;
  const at = (k) => [rect.left + rect.width * k, rect.top + rect.height / 2];
  await mouse('mouseMoved', ...at(0.4), 'none');
  await mouse('mousePressed', ...at(0.4));
  const seek40 = await waitTs('(v) => Math.abs(v - 0.4) < 0.02');
  await mouse('mouseMoved', ...at(0.7));
  const seek70 = await waitTs('(v) => Math.abs(v - 0.7) < 0.02');
  await mouse('mouseReleased', ...at(0.7));
  await sleep(150);
  const scrubState = await evalJS(`({ now: Number(${SCRUB}.getAttribute('aria-valuenow')), p: Number(${SCRUB}.style.getPropertyValue('--p')), pinned: window.__dbg.scroll.pinned, t: window.__dbg.scroll.t })`);
  check('进度条：按在 40% 处故事走到 t≈0.4，拖到 70% 处走到 ≈0.7', seek40 && seek70 && near(scrubState.t, 0.7, 0.02), JSON.stringify({ seek40, seek70, ...scrubState }));
  check('进度条：松手后读数 70、滑块停在 70%、滚动未被钉住', near(scrubState.now, 70, 1) && near(scrubState.p, 0.7, 0.01) && scrubState.pinned === false, JSON.stringify(scrubState));

  // 5. 键盘：聚焦进度条按 → 走一步 0.02
  await evalJS(`${SCRUB}.focus()`);
  const beforeKey = await evalJS('window.__dbg.scroll.t');
  await evalJS(`${SCRUB}.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
  const keyed = await waitT(`(v) => Math.abs(v - (${beforeKey} + 0.02)) < 0.005`);
  check('进度条：键盘 → 前进 0.02', keyed, `t ${beforeKey.toFixed(3)} → ${await evalJS('window.__dbg.scroll.t')}`);

  // 6. 画面横向拖拽：按住画面拖 360px（满屏 1440 走 0.6）→ +0.15；松手后不再跟
  const beforeDrag = await evalJS('window.__dbg.scroll.t');
  await mouse('mouseMoved', 700, 450, 'none');
  await mouse('mousePressed', 700, 450);
  for (let i = 1; i <= 4; i++) {
    await mouse('mouseMoved', 700 + 90 * i, 450);
    await sleep(40);
  }
  const dragged = await waitT(`(v) => Math.abs(v - (${beforeDrag} + 0.15)) < 0.01`);
  await mouse('mouseReleased', 700 + 360, 450);
  await mouse('mouseMoved', 300, 450, 'none');
  await sleep(300);
  const afterDrag = await evalJS('window.__dbg.scroll.t');
  check('画面：横向拖 360px 走 +0.15，松手后不再跟', dragged && near(afterDrag, beforeDrag + 0.15, 0.01), `t ${beforeDrag.toFixed(3)} → ${afterDrag.toFixed(3)}`);

  // 7. 可逆性：滚到底 → 全亮、门出现、楼暖；快速回顶 → 全淡、门消失、楼冷蓝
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
      coresMin: Math.min(...cores), halosMin: Math.min(...halos), coresMax: Math.max(...cores),
      edge: '#' + e.color.getHexString(),
      doors: cs.opacity, doorsPE: cs.pointerEvents, doorsVis: cs.visibility, focusTaken: document.activeElement === link,
      now: ${SCRUB}.getAttribute('aria-valuenow'),
      cam: d.camera.position.toArray(),
    };
  })()`);
  check('滚到底：ts 收敛到 1', reachedBottom, `ts=${await evalJS('window.__dbg.scroll.ts')}`);
  // 点亮后按每颗粒的分量加权（story.weighGlow）：全亮时芯 = 0.36 + 0.64·w ≥ 0.42，光晕 = 0.42 + 0.28·w ≥ 0.44；主角（分量 1）到 1
  check('滚到底：整条带都亮——所有点的芯 ≥ 0.4、光晕 ≥ 0.4，主角到 1', bottom.coresMin >= 0.4 - 1e-6 && bottom.halosMin >= 0.4 - 1e-6 && bottom.coresMax >= 0.99, JSON.stringify({ coresMin: bottom.coresMin, halosMin: bottom.halosMin, coresMax: bottom.coresMax }));
  check('滚到底：楼全暖（线色 #ff9a2e）', bottom.edge === '#ff9a2e', bottom.edge);
  check('滚到底：两扇门可见、可点、可聚焦', Number(bottom.doors) > 0.99 && bottom.doorsPE === 'auto' && bottom.doorsVis === 'visible' && bottom.focusTaken, `${bottom.doors}/${bottom.doorsPE}/${bottom.doorsVis}/focus=${bottom.focusTaken}`);
  check('滚到底：进度条读数 100', bottom.now === '100', `now=${bottom.now}`);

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
      bandsVisible: d.bands.every((b) => b.ribbon.mesh.visible),
      lines: [...document.querySelectorAll('.line')].map((el) => el.style.opacity),
      cam: d.camera.position.toArray(), camFinite: d.camera.position.toArray().every(Number.isFinite),
      links: d.links.lines.visible,
      now: ${SCRUB}.getAttribute('aria-valuenow'),
    };
  })()`);
  check('回顶：ts 收敛到 0', reachedTop, `ts=${await evalJS('window.__dbg.scroll.ts')}`);
  // 暗态：带子是点组成的，要看得见是「点」——最亮的就是主角那颗 = DIM，没有光晕
  check(`回顶：点全淡（芯 ≤ ${DIM} 且主角 = ${DIM}、halo 0）、细线隐藏`, top.coresMax <= DIM + 1e-6 && top.coresMax >= DIM - 1e-6 && top.halosMax === 0 && !top.links, JSON.stringify({ coresMax: top.coresMax, halosMax: top.halosMax }));
  check('回顶：楼回冷蓝（#4c7be8）、落回地面', top.edge === '#4c7be8' && top.lift === 0, `${top.edge}/${top.lift}`);
  check('回顶：门消失、不可点、不可聚焦', Number(top.doors) === 0 && top.doorsPE === 'none' && top.doorsVis === 'hidden', `${top.doors}/${top.doorsPE}/${top.doorsVis}`);
  check('回顶：两条带可见、五句文字全透明、进度条读数 0', top.bandsVisible && top.lines.every((v) => Number(v) === 0) && top.now === '0', JSON.stringify({ bandsVisible: top.bandsVisible, now: top.now }));
  check('回顶：相机位置有限、无 NaN', top.camFinite, JSON.stringify(top.cam));
}

// 每栋楼取底面四角 + 两个楼顶角投到 NDC，取 |x|、|y| 的最大值；≤ 1 即完整在画面内
const BUILDING_FIT = `const d = window.__dbg; const V = d.THREE.Vector3;
      const worst = (list) => list.map((b) => {
        let m = 0;
        for (const [dx, dz, y] of [[-1, -1, 0], [1, -1, 0], [-1, 1, 0], [1, 1, 0], [-1, -1, 1], [1, 1, 1]]) {
          const v = new V(b.x + dx * b.w / 2, y ? b.h : 0, b.z + dz * b.d / 2).project(d.camera);
          m = Math.max(m, Math.abs(v.x), Math.abs(v.y));
        }
        return m;
      });
      const dots = Math.max(...d.list.map((p) => { const v = new V(p.x, 0.05, p.z).project(d.camera); return Math.max(Math.abs(v.x), Math.abs(v.y)); }));`;

async function portraitChecks() {
  await open('?t=0');
  const y0 = await evalJS(`(() => { ${BUILDING_FIT} return { city: worst(d.city), dots }; })()`);
  check('竖屏 t=0：整只 U 的光点都在画面内', y0.dots <= 1, `max=${y0.dots.toFixed(3)}`);
  const scrub = await evalJS(`(() => { const r = ${SCRUB}.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; })()`);
  check('竖屏：进度条完整落在屏内、不贴右边（右下角是地图的小纸球）', scrub.left >= 0 && scrub.right <= WIDTH - 96 && scrub.width > 150, JSON.stringify(scrub));
  await open('?t=0.7');
  const y70 = await evalJS(`(() => { ${BUILDING_FIT} return { city: worst(d.city) }; })()`);
  check('竖屏 t=0.7：楼群完整在画面内', y70.city.every((m) => m <= 1), `max=${Math.max(...y70.city).toFixed(3)}`);
  await open('?t=1');
  const y1 = await evalJS(`(() => { ${BUILDING_FIT} return { city: worst(d.city), dots }; })()`);
  check('竖屏 t=1：楼群与整只 U 都完整在画面内', y1.city.every((m) => m <= 1) && y1.dots <= 1, JSON.stringify({ city: Math.max(...y1.city).toFixed(3), dots: y1.dots.toFixed(3) }));
}

async function reducedChecks() {
  const timeNow = () => evalJS(`(() => {
    const d = window.__dbg;
    return { time: d.bands[0].ribbon.mat.uniforms.uTime.value, time2: d.bands[1].ribbon.mat.uniforms.uTime.value, frame: d.renderer.info.render.frame };
  })()`);
  await open('');
  const a = await evalJS(`({ t: window.__dbg.scroll.t, ts: window.__dbg.scroll.ts, doors: Number(getComputedStyle(document.getElementById('doors')).opacity) })`);
  const t0 = await timeNow();
  await sleep(600);
  const t1 = await timeNow();
  check('降级：落地在 t=1、两扇门可见', a.t === 1 && a.ts === 1 && a.doors > 0.99, JSON.stringify(a));
  // 两次采样之间必须真的渲染过新帧（frame 递增），否则「相等」什么也证明不了
  check('降级：时间驱动的动画冻结（跨帧两条带的 uTime 都不变）', t1.frame > t0.frame && t1.time === t0.time && t1.time2 === t0.time2, JSON.stringify([t0, t1]));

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
  check('降级：回到顶部 ts=0、点全淡、楼冷蓝', homeOk && home.ts === 0 && home.coresMax <= DIM + 1e-6 && home.edge === '#4c7be8', JSON.stringify(home));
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
} catch (e) {
  // 某一步直接中断（比如元素不存在）：把已跑完的结果照常打出来，再记一条失败
  check('验收脚本中断', false, String(e?.message || e).slice(0, 300));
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
