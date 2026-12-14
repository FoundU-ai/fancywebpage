// 一页的验收：真实滚轮一页一页从开场翻到地图、再翻回来，沿途断言状态与规则（不靠 ?at= 钉住）
// BASE=http://localhost:5178 node one/tests/accept.mjs [--portrait] [--shots] [--touch-map | --fallback]
// 需要 5178 上的预览服务（见 one/vite.config.ts 的注释）。--shots = 在几个节点顺手截图到 OUT（默认 docs/一页截图）
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = process.env.BASE || 'http://localhost:5178';
const touchMap = process.argv.includes('--touch-map');
const portrait = touchMap || process.argv.includes('--portrait');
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
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: touchMap ? 3 : 1, mobile: portrait });
if (process.argv.includes('--fallback')) {
  try {
    // 在新页面启动前模拟浏览器故障。只检查必填校验，不发送客户资料。
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      if (location.search.includes('noGL') || location.search.includes('no2D')) {
        const blocked = location.search.includes('noGL') ? 'webgl2' : '2d';
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
          return kind === blocked ? null : get.call(this, kind, ...args);
        };
      } else {
        window.Worker = class {
          postMessage() {}
          terminate() { window.workerStopped = true; }
        };
      }
    ` });
    await send('Page.navigate', { url: `${BASE}/?noGL` });
    check('无 WebGL 时静态页可用', await waitFor('document.body?.classList.contains("no-webgl") && !document.getElementById("opening")'));
    await evalJS('document.getElementById("partnerBtn").click()');
    check('静态页能打开表单', await waitFor('document.querySelector("#partner.on")'));
    await evalJS('document.getElementById("partnerSubmit").click()');
    check('静态页执行表单校验', await evalJS('!document.getElementById("partnerErr").hidden'));

    await send('Page.navigate', { url: `${BASE}/?debug&at=map&no2D` });
    if (!await waitFor('window.__dbg?.live')) throw new Error('无 2D 画布时地图未就绪');
    await evalJS('__dbg.map.focus(0)');
    check('无 2D 画布时地图仍能聚焦城市', await waitFor('__dbg.map.orbit.cur.radius < 55 && __dbg.map.ui.panelOpen'));
    await evalJS('document.getElementById("panelResume").click()');
    check('无 2D 画布时可从面板查看简历', await waitFor('document.querySelector("#resume.on .doc")'));

    await send('Page.navigate', { url: `${BASE}/?debug&deferMap` });
    if (!await waitFor('!!window.__dbg')) throw new Error('首页未就绪');
    await evalJS(`window.loss = __dbg.renderer.getContext().getExtension('WEBGL_lose_context'); loss.loseContext()`);
    check('WebGL 中断时显示恢复提示', await waitFor('!document.getElementById("renderStatus").hidden', 3000));
    const frozen = await evalJS('__dbg.renderer.info.render.frame');
    await evalJS('loss.restoreContext()');
    check('WebGL 恢复后继续绘制', await waitFor(`document.getElementById("renderStatus").hidden && __dbg.renderer.info.render.frame > ${frozen}`, 10000));
    await evalJS(`document.querySelector('#nav [href="#brands"]').click()`);
    await waitFor('__dbg.pos === __dbg.totalSpan()');
    await evalJS(`document.getElementById("partnerBtn").click(); document.querySelector('#partner input[name=company]').value = '演示企业'; loss.loseContext()`);
    check('WebGL 超时后保留表单草稿', await waitFor(`document.body.classList.contains("no-webgl") && document.querySelector('#partner.on input[name=company]')?.value === '演示企业'`, 10000));
    await key('Escape', 27);
    await waitFor('document.getElementById("partner").hidden');
    check('静态页恢复正文和原生滚动', await evalJS(`getComputedStyle(document.querySelector('#business')).visibility === 'visible' && getComputedStyle(document.getElementById('track')).display === 'none'`) && !(await synthWheel(120))[0]);

    await send('Page.navigate', { url: `${BASE}/?debug&at=map` });
    check('Worker 无响应时显示加载提示', await waitFor('!!window.__dbg && !document.getElementById("mapStatus").hidden'));
    await evalJS('document.querySelector(\'#nav [href="#brands"]\').click()');
    check('无需等待地图就能进入品牌墙', await waitFor('!window.workerStopped && !__dbg.mapReady && __dbg.pos === __dbg.totalSpan() && __dbg.layers.logoProgress.appear > 0.99', 10000));
    await evalJS('document.getElementById("partnerBtn").click()');
    check('地图超时后终止 Worker，保留正在填写的表单', await waitFor('window.workerStopped && !!document.querySelector("#partner.on") && __dbg.map.draws === 0'));
    await key('Escape', 27);
    await waitFor('document.getElementById("partner").hidden');
    await key('PageUp', 33);
    check('品牌墙往回翻跳过不可用的地图', await waitFor('__dbg.pos === __dbg.stops()[5]'));
    await wheel(120);
    check('组织页往下滚可直达品牌墙', await waitFor('__dbg.pos === __dbg.totalSpan()'));
    check('无页面错误', !errors.length, errors.join(' | '));
  } finally {
    ws.close();
    chrome.kill();
  }
  process.exit(failed ? 1 : 0);
}
if (touchMap) {
  try {
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'delete CanvasRenderingContext2D.prototype.roundRect' });
    await send('Page.navigate', { url: `${BASE}/?debug` });
    if (!await waitFor('!!window.__dbg')) throw new Error('首页未就绪');
    const nav = await evalJS(`(() => {
      const r = document.querySelector('#nav a[href="#map"]').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [nav] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const ready = await waitFor('window.__dbg?.mapReady && __dbg.live && Math.abs(__dbg.map.orbit.cur.radius - __dbg.map.overview().radius) < 0.2');
    if (!ready) throw new Error('地图未就绪');
    const touch = (type, ...touchPoints) => send('Input.dispatchTouchEvent', { type, touchPoints });
    const { x, y } = await evalJS(`(() => {
      const box = __dbg.map.ui.labels[0].getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.bottom + 4 };
    })()`);
    await touch('touchStart', { x, y });
    await touch('touchMove', { x: x + 5, y: y + 1 });
    await touch('touchEnd');
    check('轻点北京标签下沿并轻微移动后放大', await waitFor('__dbg.map.focusIndex === 0 && __dbg.map.ui.panelOpen && __dbg.map.views[0].detail > 0.8', 10000));
    await waitFor('__dbg.map.views[0].detail > 0.98');
    const pins = await evalJS(`(() => {
      const map = __dbg.map;
      return map.pins.get(0)?.sprites.map(pin => {
        const p = pin.getWorldPosition(new __dbg.THREE.Vector3()).project(map.camera);
        return { x: (1 + p.x) * innerWidth / 2, y: (1 - p.y) * innerHeight / 2 };
      }) ?? [];
    })()`);
    check('无 roundRect 仍能画出两枚简历钉', pins.length === 2);
    for (const [i, point] of pins.entries()) {
      await touch('touchStart', point);
      await touch('touchEnd');
      check(`轻点第 ${i + 1} 枚简历钉，弹层持续打开并选中对应样本`, await waitFor(`document.querySelector('#resume.on .doc') && document.querySelectorAll('#resume .tabs button')[${i}]?.classList.contains('on')`, 5000));
      await key('Escape', 27);
      await waitFor('document.getElementById("resume").hidden');
    }
    check('Ctrl + 滚轮不触发翻页或地图缩放', await evalJS(`(() => {
      const zoom = __dbg.map.orbit.goal.radius;
      const wheel = new WheelEvent('wheel', { ctrlKey: true, deltaY: 120, cancelable: true, bubbles: true });
      document.getElementById('scene').dispatchEvent(wheel);
      return !wheel.defaultPrevented && __dbg.map.orbit.goal.radius === zoom && __dbg.scroll.target === __dbg.stops()[7];
    })()`));
    const button = await evalJS(`(() => {
      const r = document.getElementById('panelResume').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await touch('touchStart', button);
    await touch('touchEnd');
    check('从详情打开简历样本', await waitFor('document.querySelector("#resume.on .doc") && document.querySelectorAll("#resume .tabs button").length === 2'));
    await key('Escape', 27);
    await waitFor('document.getElementById("resume").hidden');
    const radius = await evalJS('__dbg.map.orbit.goal.radius');
    await touch('touchStart', { x: 90, y: 220 }, { x: 260, y: 220 });
    await touch('touchMove', { x: 40, y: 220 }, { x: 310, y: 220 });
    await touch('touchEnd');
    await sleep(900);
    check('双指继续放大并留在地图页', await evalJS(`__dbg.live && __dbg.map.orbit.goal.radius < ${radius * 0.8}`));
    await evalJS("document.getElementById('panelPartner').click()");
    check('城市留资卡预填北京', await waitFor(`document.querySelector('#partner.on input[name=city]')?.value === '北京'`));
    // iOS Safari：布局视口不变，键盘已收起时 visualViewport 仍可能短暂保持原来的小高度。
    const keyboard = await evalJS(`(async () => {
      const form = document.getElementById('partnerForm');
      const sheet = form.closest('.sheet');
      await Promise.all(sheet.getAnimations().map(a => a.finished));
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const covered = () => sheet.getBoundingClientRect().bottom >= innerHeight - 1;
      const company = form.elements.company;
      const note = form.elements.note;
      const height = form.scrollHeight;
      company.focus();
      company.value = '演示企业';
      try {
        Object.defineProperty(visualViewport, 'height', { configurable: true, value: 376 });
        visualViewport.dispatchEvent(new Event('resize'));
        await frame();
        const open = covered();
        company.blur();
        await frame();
        const dismissed = covered() && form.scrollTop === 0 && form.elements.company === company && company.value === '演示企业';
        note.focus({ preventScroll: true });
        await frame();
        const rect = note.getBoundingClientRect();
        const visible = rect.top >= form.getBoundingClientRect().top && rect.bottom <= visualViewport.height;
        note.blur();
        await frame();
        return { open, dismissed, visible, restored: form.scrollHeight === height && covered() };
      } finally {
        delete visualViewport.height;
        visualViewport.dispatchEvent(new Event('resize'));
      }
    })()`);
    check('收键盘时抽屉始终贴底，保留输入和位置', keyboard.open && keyboard.dismissed);
    check('底部补充说明可滚到键盘上方，失焦后移除预留空间', keyboard.visible && keyboard.restored);
    const frozen = await evalJS(`(() => {
      document.querySelector('#partner input[name=company]').focus();
      window.__resizeCount = 0;
      const resize = __dbg.layers.resize.bind(__dbg.layers);
      __dbg.layers.resize = () => { window.__resizeCount++; resize(); };
      return __dbg.renderer.info.render.frame;
    })()`);
    for (const height of [620, 512, H]) {
      await send('Emulation.setDeviceMetricsOverride', { width: W, height, deviceScaleFactor: 3, mobile: true });
      await sleep(200);
    }
    check('模拟键盘开合期间不绘制、不重建画布', await evalJS(`__dbg.renderer.info.render.frame === ${frozen} && __resizeCount === 0`));
    await key('Escape', 27);
    check('收起表单后恢复绘制，仍聚焦北京', await waitFor(`__dbg.renderer.info.render.frame > ${frozen} && __dbg.map.focusIndex === 0 && __dbg.live && __resizeCount === 0`));

    // 用原始 CSS 重现旧内核忽略 dvh 的行为。CSSOM 已经合并了同名声明，直接删 max-height 会连 vh 兜底一起删掉。
    const panel = await evalJS(`(async () => {
      for (const source of document.querySelectorAll('link[rel="stylesheet"], style')) {
        const css = source.href ? await (await fetch(source.href)).text() : source.textContent;
        if (!css.includes('dvh')) continue;
        const style = document.createElement('style');
        style.textContent = css.replaceAll('dvh', 'unsupportedunit');
        source.replaceWith(style);
      }
      const map = __dbg.map;
      map.focus(map.views.findIndex(v => v.data.name === '深圳'));
      const p = document.querySelector('#panel.open');
      const rect = p.getBoundingClientRect();
      const close = document.getElementById('panelClose').getBoundingClientRect();
      return { top: rect.top, height: rect.height, close: close.top, overflow: p.scrollHeight > p.clientHeight };
    })()`);
    check('不支持 dvh 时，深圳详情限高、关闭按钮可见且内容可滚动',
      panel.top >= 0 && panel.close >= panel.top && near(panel.height, H * 0.58, 1) && panel.overflow, JSON.stringify(panel));
    check('打开详情后隐藏翻页提示', await waitFor("getComputedStyle(document.getElementById('hint3')).visibility === 'hidden'", 5000));
    const swipePanel = async () => {
      const y = await evalJS("document.getElementById('panel').getBoundingClientRect().bottom - 100");
      await touch('touchStart', { x: W / 2, y });
      await touch('touchMove', { x: W / 2, y: y - 160 });
      await touch('touchEnd');
    };
    await swipePanel();
    check('上滑长面板只滚动详情', await waitFor("document.getElementById('panel').scrollTop > 0 && __dbg.live && __dbg.scroll.target === __dbg.stops()[7]", 5000));
    await evalJS('__dbg.map.focus(0)');
    check('切换城市从顶部开始阅读', await evalJS("document.getElementById('panel').scrollTop === 0"));
    await evalJS("__dbg.map.focus(__dbg.map.views.findIndex(v => v.data.name === '悉尼'))");
    check('没有简历的城市隐藏样本按钮', await evalJS('document.getElementById("panelResume").hidden'));
    check('悉尼详情无需滚动', await evalJS("document.getElementById('panel').scrollHeight === document.getElementById('panel').clientHeight"));
    await swipePanel();
    check('上滑短面板也不翻页', await evalJS('__dbg.live && __dbg.map.ui.panelOpen && __dbg.scroll.target === __dbg.stops()[7]'));
    await evalJS("document.getElementById('panelClose').click()");
    check('关闭详情后恢复翻页提示', await waitFor("getComputedStyle(document.getElementById('hint3')).visibility === 'visible'", 5000));
    check('无页面错误', !errors.length, errors.join(' | '));
  } finally {
    ws.close();
    chrome.kill();
  }
  process.exit(failed ? 1 : 0);
}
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
      hint3: parseFloat(cs('#hint3').opacity),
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
check('页头是章节导航（01–03）', s.nav !== 'none' && (await evalJS("document.querySelectorAll('#nav a').length")) === 3, `nav=${s.nav}`);
check('章节 02 叫「候选人地图」、03 叫「合作品牌」', await evalJS("document.querySelector('#nav a[data-i=\"1\"]').textContent.includes('候选人地图') && document.querySelector('#nav a[data-i=\"2\"]').textContent.includes('合作品牌')"));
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
check('停靠点共 9 页（旅程 4 + 三层两页：个人/组织 + 地球 + 地图 + 品牌墙）、从小到大、两头是 0 与总长', STOPS.length === 9 && STOPS.every((p, i) => i === 0 || p > STOPS[i - 1]) && STOPS[0] === 0 && STOPS[8] === span, JSON.stringify(STOPS));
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
check('长镜头走满了时长（途中两处放慢）', rideDur >= 7.4, `${rideDur.toFixed(1)}s`);
check('长镜头落在组织那页', near(ridePos, STOPS[5], 2), `pos=${ridePos} 停靠点=${STOPS[5]}`);
check('组织播完停住：01 亮着（组织在三层里，不自动进合作品牌）', (await S()).navOn === '0', `on=${(await S()).navOn}`);
// 减速坑附近真的慢下来了：对 warp 曲线本身做确定性断言（软渲染帧太稀，按帧采样归时间不准）。
// 补间的「页面时间」在 e 上是均匀的，x(e) 落进坑窗口的 e 份量就是坑里的时间占比，要明显高于路程占比。
// 两处坑：业务的展示点（±0.3 屏）、平面 → 立体的交界（±0.2 屏，σ 更窄所以窗口也窄一档）；两窗口不相交
const pits = await evalJS('window.__dbg.layerPits()');
const rideLo = STOPS[4], rideHi = STOPS[5];
const zone1 = 0.3 * H, zone2 = 0.2 * H;
const pitRoad = (2 * zone1 + 2 * zone2) / (rideHi - rideLo); // 两坑窗口的路程占比
const pitShare = await evalJS(`(() => {
  const w = window.__dbg.rideWarp(${rideLo}, ${rideHi}, [${pits[0]}, ${pits[1]}], [0.085, 0.06], [4.6, 6.5]);
  const lo = ${rideLo}, hi = ${rideHi}, z1 = ${zone1}, z2 = ${zone2}, p1 = ${pits[0]}, p2 = ${pits[1]};
  let n = 0; const K = 2000;
  for (let i = 0; i < K; i++) { const p = lo + w(i / K) * (hi - lo); if (Math.abs(p - p1) < z1 || Math.abs(p - p2) < z2) n++; }
  return n / K;
})()`);
check(
  '减速坑附近明显放慢（两坑里的时间占比要远高于路程占比）',
  pitShare > pitRoad * 1.8,
  `时间占比=${((pitShare ?? 0) * 100).toFixed(0)}%　路程占比=${(pitRoad * 100).toFixed(0)}%`,
);
// 组织是停靠页：再翻一页才进合作品牌（这一翻不搭长镜头的车，是普通翻页）
await sleep(700);
await wheel(120);
const orgRiding = await evalJS('window.__dbg.scroll.riding');
const orgTarget = await evalJS('window.__dbg.scroll.target');
check('组织再翻一页：奔地球页（楼退场、球凝现）、不再是长镜头', !orgRiding && orgTarget === STOPS[6], `riding=${orgRiding} target=${orgTarget} 地球页=${STOPS[6]}`);
await settle();
await evalJS('window.__dbg.scroll.goTo(0)');
await settle();

// ---------- 2 真实滚轮一路翻到底 ----------
const sampler = `window.__s = []; (function f() { const d = window.__dbg; if (!d) return; const sg = d.segmentsAt(d.pos);
  window.__s.push({ t: performance.now(), pos: d.pos, m: sg.morph, live: d.live ? 1 : 0, clip: document.getElementById('stage').style.clipPath,
    sph: d.map.globe.sphere, veil: +getComputedStyle(document.getElementById('veil')).opacity,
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
check('冲到底的最后几格被页面吃掉（第一格翻去品牌墙、其余是同一串的尾巴）', eaten.length === 4 && eaten.every(Boolean), `defaultPrevented=${JSON.stringify(eaten)}`);
const endPos = await settle(); // 停在底、已停稳
await sleep(1200); // 品牌大字块与导航高亮是 CSS 过渡（0.5s），软渲染下要等一帧才起步
s = await S();
const frames = await evalJS('window.__s.splice(0)');
check('滚到了底（品牌墙）', endPos >= span - 1, `pos=${endPos}/${span}`);
check('到底后不是地图（live 已退出）', !s.live && !s.mapLive, `live=${s.live}`);
check('章节导航在、高亮 03', s.nav !== 'none' && (await evalJS("document.querySelector('#nav a.on')?.dataset.i")) === '2', `nav=${s.nav}`);
check('筛选控件已从页面删掉（12-08）、图例收起', (await evalJS("!document.getElementById('viewPill') && !document.getElementById('modePill') && !document.getElementById('resetBtn')")) && parseFloat(s.bottomO) < 0.05, `bottomO=${s.bottomO}`);
check('品牌墙上没有「往下滚」提示', await waitFor('parseFloat(getComputedStyle(document.getElementById("hint3")).opacity) < 0.02', 8000), `hint3=${s.hint3}`);
// 上墙按帧累加（dt 封顶 0.1，软渲染一帧半秒）——轮询等它走完，不卡固定时长的窗
check('环散开上墙（uWall=1）、logo 全部升起', await waitFor('window.__dbg.layers.logoProgress.wall > 0.99 && window.__dbg.layers.logoProgress.appear > 0.99', 60000), JSON.stringify(await evalJS('window.__dbg.layers.logoProgress')));
check('品牌大字块在场（小字+两行大字，不接事件）', parseFloat(await evalJS("getComputedStyle(document.querySelector('#copy section.brands')).opacity")) > 0.9, `opacity=${await evalJS("getComputedStyle(document.querySelector('#copy section.brands')).opacity")}`);
check('墙上没有地球（球已淡出）', (await evalJS('window.__dbg.map.globe.alpha')) === 0, `alpha=${await evalJS('window.__dbg.map.globe.alpha')}`);
const wallDraws = await evalJS('__dbg.map.draws');
await evalJS('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
check('品牌墙上地图绘制计数不再增加', await evalJS(`__dbg.map.draws === ${wallDraws}`));
check('画幅不再裁、投影层收起', s.clip === 'none' && s.card === 'none', `clip=${s.clip} card=${s.card}`);
// 每帧采样：位置只往前、live 只翻一次、画幅只在铺满时才不裁
let mono = true, flips = 0, earlyOpen = false, maxDPos = 0;
for (let i = 1; i < frames.length; i++) {
  const a = frames[i - 1], b = frames[i];
  if (b.pos < a.pos - 0.5) mono = false;
  if (b.live > a.live) flips++;
  if (b.clip === 'none' && b.m < 0.76 && b.m > 0.02) earlyOpen = true; // 纱罩满（0.76，换画法完成）之前不许撤
  maxDPos = Math.max(maxDPos, b.pos - a.pos);
}
check('一路只往前（没有回跳）', mono);
check('live 只翻了一次', flips === 1, `flips=${flips}`);
check('画幅只在纱罩满后（换画法完成）才放开', !earlyOpen);
// 展开前半程走球面：离屏纹理一次分到位，途中不重新分配（每分配一次都会掉一帧）
let sphereFrames = frames.filter((f) => f.m > 0.02 && f.m < 0.45);
console.log(`  （无头软渲染，仅供参考：${frames.length} 帧 / ${notches} 格滚轮，单帧最多前进 ${maxDPos.toFixed(0)}px）`);
await shot('验收-滚到底');

// ---------- 3 地图 ↔ 品牌墙之间的滚轮规则 ----------
const holdPage = await evalJS("window.__dbg.posAt('morph', 0)"); // 地球页 = 展开段起点（停顿段的终点）
// 从品牌墙往上滚：翻回地图（环收拢、球回来、live 恢复；这一翻走 RING_DUR）
await wheel(-120);
const backToMap = await settle();
s = await S();
check('品牌墙往上滚：翻回地图（live 恢复）', s.live && s.mapLive && near(backToMap, span - 1.2 * H, 2), `live=${s.live} pos=${backToMap} map=${span - 1.2 * H}`);
check('回到地图：环收回去、画幅放开', (await evalJS('window.__dbg.layers.logoProgress')).wall < 0.01 && s.clip === 'none', JSON.stringify(await evalJS('window.__dbg.layers.logoProgress')));
s = await S();
check('地图页：章节导航在、高亮 02、「往下滚」提示亮着', s.nav !== 'none' && s.navOn === '1' && (await waitFor('parseFloat(getComputedStyle(document.getElementById("hint3")).opacity) > 0.5', 8000)), `nav=${s.nav} on=${s.navOn}`);
// 停稳后在地图上往下一格：翻去品牌墙（往下不再归地图缩放，拦下不交给地图）；翻页途中再来的往下格子被吃掉
await sleep(700); // 停稳后停一下再滚，才算新的一串（同一串的尾巴会被页面吃掉）
await wheel(120);
const tail = await synthWheel(120, 2); // 补间多半还在走（restAt=0）：这两格吃掉；就算已停稳，往下的新串也是翻页、照样拦下
check('地图停稳后往下一格：翻去品牌墙（拦下）、尾巴吃掉', tail.every(Boolean), `defaultPrevented=${JSON.stringify(tail)}`);
const brandsEnd = await settle();
check('这一翻落在品牌墙', near(brandsEnd, span, 2), `pos=${brandsEnd}`);
await wheel(-120);
await settle();
await sleep(700);
await wheel(-120);
const diveBack = await evalJS('window.__dbg.scroll.diving');
const diveT0 = Date.now();
const backPos = await settle();
const diveDur = (Date.now() - diveT0) / 1000;
s = await S();
check('地图上往上滚：翻回地球页（live 翻回去）', !s.live && !s.mapLive && near(backPos, holdPage, 2), `live=${s.live} pos=${backPos}/${holdPage}`);
check('地球页 ↔ 地图这一翻是俯冲（带减速坑、走满时长）', diveBack && diveDur >= 4.6, `diving=${diveBack} ${diveDur.toFixed(1)}s`);
check('回到地球页：整幅纸的画面（不裁、没有投影）', s.clip === 'none' && s.card === 'none', `clip=${s.clip} card=${s.card}`);
check('回到地球页：相机停在球里', near(s.radius, ballR, 0.5), `radius=${s.radius} ballR=${ballR}`);
// 俯冲的减速坑：对曲线本身做确定性断言（同长镜头那条的做法，软渲染按帧采样会失真）——
// 球开始摊平的那一带（±0.2 屏）里的时间占比要远高于路程占比
const dPit = (await evalJS('window.__dbg.divePit()'))[0];
const diveZone = 0.2 * H;
const diveRoad = (2 * diveZone) / (STOPS[7] - holdPage);
const diveShare = await evalJS(`(() => {
  const w = window.__dbg.rideWarp(${holdPage}, ${STOPS[7]}, [${dPit}], [window.__dbg.DIVE_PIT_SIGMA], [window.__dbg.DIVE_PIT_A]);
  let n = 0; const K = 2000;
  for (let i = 0; i < K; i++) { const p = ${holdPage} + w(i / K) * (${STOPS[7]} - ${holdPage}); if (Math.abs(p - ${dPit}) < ${diveZone}) n++; }
  return n / K;
})()`);
check(
  '俯冲的减速坑附近明显放慢（摊平那一带的时间占比远高于路程占比）',
  diveShare > diveRoad * 1.8,
  `时间占比=${((diveShare ?? 0) * 100).toFixed(0)}%　路程占比=${(diveRoad * 100).toFixed(0)}%`,
);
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
await evalJS(`window.__dbg.scroll.goTo(${STOPS[7]})`);
await settle();
await evalJS('window.__dbg.map.focus(0)');
await sleep(600);
// 竖屏的可滚动详情面板覆盖屏幕中心。在露出的地图上测试退出聚焦。
const mapWheelY = portrait ? Math.round(H * .21) : Math.round(H / 2);
await wheel(-120, Math.round(W / 2), mapWheelY);
await sleep(900);
s = await S();
check('聚焦中往上滚：留在地图、退回全景', s.live && s.focus < 0, `live=${s.live} focus=${s.focus}`);
await settle();
await wheel(-120, Math.round(W / 2), mapWheelY);
const backPos2 = await settle();
s = await S();
check('再往上滚：翻回地球页', !s.live && near(backPos2, holdPage, 2), `live=${s.live} pos=${backPos2}`);

// ---------- 5 环里的地球：拖着转、松手停在新角度、展开时归零 ----------
const holdPos = await evalJS("window.__dbg.posAt('hold', 0)");
await evalJS(`window.__dbg.scroll.goTo(${holdPos})`);
await settle();
await sleep(500);
s = await S();
check('停在地球页：把手显示、球是球面', s.globeHit === 'block' && s.sphere > 0.99, `hit=${s.globeHit} sphere=${s.sphere}`);
// 地球页独占一页：品牌文字与环都不在（文字是最后一页的事、环由 ring 段派生，见 main.ts）
const brands = await evalJS(`(() => {
  const el = document.querySelector('#copy section.brands');
  return { o: parseFloat(getComputedStyle(el).opacity), vis: getComputedStyle(el).visibility };
})()`);
check('地球页：品牌文字不在', brands.o < 0.01 && brands.vis === 'hidden', `opacity=${brands.o} vis=${brands.vis}`);
check('地球页：环没有跟着三层终点升起', (await evalJS('window.__dbg.layers.logoProgress')).appear < 0.01, JSON.stringify(await evalJS('window.__dbg.layers.logoProgress')));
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
await evalJS(`window.__dbg.scroll.goTo(${STOPS[7]})`); // 滚到地图（品牌墙上球面量是 1——球收拢了，只是 alpha=0 不画）
await settle();
await waitFor('(() => { const d = window.__dbg; return d.map.globe.sphere < 0.01 && Math.abs(d.map.globe.yaw) < 0.02; })()', 8000); // 球面量与转角是阻尼归零的
s = await S();
check('展开后：球面量与转角归零', s.sphere < 0.01 && Math.abs(s.yaw) < 0.02, `sphere=${s.sphere} yaw=${s.yaw}`);
const diveFrames2 = await evalJS('window.__s.splice(0)');
sphereFrames = [...sphereFrames, ...diveFrames2.filter((f) => f.m > 0.02 && f.m < 0.45)];
const rtSizes = new Set(sphereFrames.map((f) => f.rt));
check(
  '展开途中离屏纹理不重新分配',
  sphereFrames.length === 0 || (rtSizes.size === 1 && [...rtSizes][0] !== null),
  sphereFrames.length === 0 ? '软渲染太慢，两趟展开都没采到前半程的帧' : `${[...rtSizes].join(', ')}（${sphereFrames.length} 帧）`,
);
console.log(`  （展开前半程采到 ${sphereFrames.length} 帧）`);
// 新俯冲编排的断言（软渲染帧稀，落在窗口里的帧才算数）：
// 冲段（m 0.12–0.45）球面量按住不放——「由远及近冲进去」是一路球，不是「由球展开扩大」；
// 大气纱（#veil）冲段前段没有、冲段结尾漫满全屏、揭幕前退净
const allDive = [...frames, ...diveFrames2].filter((f) => f.m > 0.02 && f.m < 0.98);
const rushFrames = allDive.filter((f) => f.m >= 0.12 && f.m <= 0.45);
check(
  '俯冲冲段：球面量按住不放（一路是球）',
  rushFrames.length === 0 || rushFrames.every((f) => f.sph > 0.99),
  rushFrames.length === 0 ? '软渲染没采到冲段的帧' : `sph 最小 ${Math.min(...rushFrames.map((f) => f.sph)).toFixed(3)}（${rushFrames.length} 帧）`,
);
const veilPre = allDive.filter((f) => f.m < 0.4);
const veilPeak = allDive.filter((f) => f.m >= 0.5 && f.m <= 0.72);
const veilPost = allDive.filter((f) => f.m >= 0.93);
check(
  '俯冲穿段：大气纱冲段结尾漫满、前段与揭幕前都退净',
  (veilPeak.length === 0 || Math.max(...veilPeak.map((f) => f.veil)) > 0.85) &&
    (veilPre.length === 0 || Math.max(...veilPre.map((f) => f.veil)) < 0.05) &&
    (veilPost.length === 0 || Math.max(...veilPost.map((f) => f.veil)) < 0.05),
  `漫满=${veilPeak.length ? Math.max(...veilPeak.map((f) => f.veil)).toFixed(2) : '没采到'} 前段=${veilPre.length ? Math.max(...veilPre.map((f) => f.veil)).toFixed(2) : '没采到'} 揭幕=${veilPost.length ? Math.max(...veilPost.map((f) => f.veil)).toFixed(2) : '没采到'}`,
);

// ---------- 5.5 ring 段（地图 → 品牌墙）：全部位置派生，钉几个进度直接断言 uniform（不给软渲染按帧采样失真的机会）----------
const ringLen = 1.2 * H; // ring 段的长度（px）
const ringPos = (q) => Math.round(STOPS[7] + q * ringLen);
await evalJS(`window.__dbg.scroll.goTo(${ringPos(0.3)})`);
await settle();
await waitFor('(() => { const p = window.__dbg.layers.logoProgress; return p.appear < 0.01 && p.wall < 0.01; })()', 8000);
s = await S();
check('ring 0.3：纸还在裹（画幅裁着、投影在）、环没进来、球还满亮', s.clip !== 'none' && s.card !== 'none' && (await evalJS('window.__dbg.map.globe.alpha')) > 0.95, `clip=${s.clip} alpha=${await evalJS('window.__dbg.map.globe.alpha')}`);
check('ring 0.3：导航已往品牌页指（高亮 03）', (await S()).navOn === '2', `on=${(await S()).navOn}`);
await evalJS(`window.__dbg.scroll.goTo(${ringPos(0.7)})`);
await settle();
// 上墙是时间驱动的风暴（起表走 5s，见 scene.ts 的 WALL_DUR）：钉帧不再对应精确进度，断言「已在卷开」，
// 终点由 ring 0.9 那步等满。无头软渲染会掉到 1fps（wallAge 按 dt 封顶累加），等待按墙钟放宽
await waitFor('(() => { const p = window.__dbg.layers.logoProgress; return p.appear > 0.99 && p.mode > 0.99 && p.wall > 0.05; })()', 20000);
s = await S();
check('ring 0.7：纸已裹完退役（不裁、无投影）、球面量满、球淡到一半、风暴在卷开', s.clip === 'none' && s.card === 'none' && (await evalJS('window.__dbg.map.globe.sphere')) > 0.99 && Math.abs((await evalJS('window.__dbg.map.globe.alpha')) - 0.5) < 0.02 && (await evalJS('window.__dbg.layers.logoProgress')).wall > 0.05, `clip=${s.clip} logo=${JSON.stringify(await evalJS('window.__dbg.layers.logoProgress'))}`);
await evalJS(`window.__dbg.scroll.goTo(${ringPos(0.9)})`);
await settle();
await waitFor('(() => { const p = window.__dbg.layers.logoProgress; return p.wall > 0.99; })()', 30000);
check('ring 0.9：环已上墙、球淡尽、大字块淡入中', (await evalJS('window.__dbg.map.globe.alpha')) === 0 && parseFloat(await evalJS("getComputedStyle(document.querySelector('#copy section.brands')).opacity")) > 0.5, `alpha=${await evalJS('window.__dbg.map.globe.alpha')}`);
// 倒滚可逆：回到地图——环收干净、live 恢复、球面量阻尼归零
await evalJS(`window.__dbg.scroll.goTo(${STOPS[7]})`);
await settle();
await waitFor('(() => { const p = window.__dbg.layers.logoProgress; return p.appear < 0.01 && p.mode < 0.01 && p.wall < 0.01; })()', 8000);
await waitFor('(() => { const d = window.__dbg; return d.map.globe.sphere < 0.01; })()', 8000); // 球面量阻尼归零
s = await S();
check('倒滚回地图：环收干净、live 恢复、球面量归零', s.live && s.sphere < 0.01, `live=${s.live} sphere=${s.sphere}`);

// ---------- 6 键盘与导航 ----------
await key('End', 35);
await settle();
s = await S();
check('End：到品牌墙（最后一页、非 live）', !s.live && near(s.pos, span, 2), `live=${s.live} pos=${s.pos}`);
await key('Home', 36);
const homePos = await settle();
check('Home：回开场', homePos <= 1 && !(await S()).live, `pos=${homePos}`);
await key('ArrowDown', 40);
await sleep(120);
await key('ArrowDown', 40);
const keyPos = await settle();
check('连按两下 ↓ 只翻一页（补间没走完时不跳页）', near(keyPos, STOPS[1], 2), `pos=${keyPos} 停靠点=${STOPS[1]}`);
await evalJS("document.querySelector('#nav a[data-i=\"1\"]').click()");
await settle();
check('章节 02：到地图', (await S()).live);
await evalJS("document.querySelector('#nav a[data-i=\"0\"]').click()");
await settle();
s = await S();
check('章节 01：落在三层那页（清单第一行在的那页）、高亮 01', !s.live && near(s.pos, STOPS[4], 2) && s.navOn === '0', `pos=${s.pos} 停靠点=${STOPS[4]} on=${s.navOn}`);
await evalJS("document.querySelector('#nav a[data-i=\"1\"]').click()");
await settle();
s = await S();
check('章节 02：到地图（live）、高亮 02', s.live && near(s.pos, STOPS[7], 2) && s.navOn === '1', `live=${s.live} pos=${s.pos} on=${s.navOn}`);
await evalJS("document.querySelector('#nav a[data-i=\"2\"]').click()");
await settle();
s = await S();
check('章节 03：落在品牌墙、高亮 03', !s.live && near(s.pos, span, 2) && s.navOn === '2', `pos=${s.pos} on=${s.navOn}`);
await evalJS("document.querySelector('#nav a[data-i=\"1\"]').click()");
await settle();
await evalJS("document.getElementById('brand').click()");
const brandPos = await settle();
s = await S();
check('地图上点左上角品牌：回到地球页那颗球', !s.live && near(brandPos, holdPage, 2), `pos=${brandPos} 地球页=${holdPage}`);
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
const hist = []; // 诊断采样：armed 有没有翻转过、什么时候翻的、pos 停在哪——「偶发不出发」v11 时代就没定位过根因
const settleTrace = async (label, timeout = 45000) => {
  const t0 = Date.now();
  let last = -1;
  while (Date.now() - t0 < timeout) {
    const y = await yAt();
    const a = await evalJS('window.__auto && JSON.stringify(window.__auto)');
    if (a) {
      const o = JSON.parse(a);
      const row = `${label} t=${((Date.now() - t0) / 1000).toFixed(1)} prev=${o.prev | 0} pos=${o.pos | 0} y=${o.y | 0} armed=${o.armed ? 1 : 0} arr=${o.arrived ? 1 : 0} r=${(o.r * 100) | 0}`;
      if (!hist.length || hist[hist.length - 1] !== row) hist.push(row);
    }
    if (Math.abs(y - last) < 1) {
      await sleep(400);
      if (Math.abs((await yAt()) - y) < 1) return y;
    }
    last = y;
    await sleep(150);
  }
  throw new Error('scrollY 没停下来');
};
for (let k = 0; k < 4; k++) { await wheel(120); await settleTrace(`flip${k + 1}`); } // 开场连翻 4 页到个人页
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
    if (a) {
      lastAuto = a;
      const o = JSON.parse(a);
      const row = `${((Date.now() - t0) / 1000) | 0}s armed=${o.armed ? 1 : 0} arr=${o.arrived ? 1 : 0} pos=${o.pos | 0} el=${o.elapsed.toFixed(1)} r=${(o.r * 100) | 0}`;
      if (!hist.length || hist[hist.length - 1] !== row) hist.push(row);
    }
    await sleep(250);
  }
  if (departedMs < 0 && hist.length) console.log(`  armed 轨迹（去重，全是变化行）：\n    ${hist.join('\n    ')}`);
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

// 自动俯冲：组织页再翻一页到地球页，顿一拍（DIVE_HOLD，按 dt 累加——软渲染帧稀时被放大）后自己俯冲到地图，
// 「从太空俯冲到中国」不再依赖手动翻页。翻页到地球页的那一下用的是真实滚轮：到达即武装。
// 落点不用 settleY：它在无头软渲染的 1fps 下会把补间中点的两次同值读数当成「停稳」，得等真正落到窗口里
const waitForNear = async (pos, timeout = 30000) => {
  const t0 = Date.now();
  let hits = 0;
  while (Date.now() - t0 < timeout) {
    const y = await yAt();
    hits = Math.abs(y - pos) <= 3 ? hits + 1 : 0;
    if (hits >= 2) return true;
    await sleep(200);
  }
  return false;
};
await wheel(120);
check('自动俯冲·翻到地球页', await waitForNear(STOPS[6], 90000), `y=${await yAt()} want=${STOPS[6]}`);
let diveDepartedMs = -1;
{
  // 已经停在地球页上，从现在起等它自己离开（期间不再发任何滚轮）
  const waitMs = portrait ? 150000 : 60000;
  const t0 = Date.now();
  while (Date.now() - t0 < waitMs) {
    const y = await yAt();
    if (Math.abs(y - STOPS[6]) > 6) { diveDepartedMs = Date.now() - t0; break; }
    await sleep(250);
  }
  let alive = '';
  if (diveDepartedMs < 0) {
    // 没出发时分辨两件事：滚一下 y 还动 = 循环活着、是俯冲没触发；y 不动 = 页面循环已冻（环境问题）
    const before = await yAt();
    await wheel(120);
    await sleep(3000);
    const after = await yAt();
    alive = Math.abs(after - before) > 4 ? `；滚轮仍有效（y ${before}→${after}），俯冲没触发` : '；滚轮无效，页面循环已冻';
  }
  check('自动俯冲·不打手自己出发', diveDepartedMs >= 0,
    diveDepartedMs < 0 ? `${waitMs / 1000}s 内没出发${alive}；__auto=${await evalJS('window.__auto && JSON.stringify(window.__auto)')}` : `出发耗时≈${diveDepartedMs}ms（含软渲染放大）`);
}
const diveLanded = await waitForNear(STOPS[7], 90000); // 俯冲 5.2s（性能时钟走，与帧率无关）
check('自动俯冲·落到地图（live）', diveLanded && (await evalJS("document.body.classList.contains('map-live')")), `y=${await yAt()} want=${STOPS[7]}`);
await shot('验收-自动俯冲-地图');

// ---------- 9 简历样本的滚动闸：卡内内容先滚；读到头再往下滚只吃掉——「再滑一下关卡」会连着把品牌墙翻出来（误触），关卡改走 × / Esc / 遮罩 ----------
await send('Page.navigate', { url: `${BASE}/?debug&at=map&resume=${encodeURIComponent('北京')}&rsample=0` });
check('弹层闸·简历样本直开（?resume=）', await waitFor('!!(window.__dbg && document.querySelector("#resume.on"))', 90000));
await sleep(1600); // 聚焦北京的取景补间走稳
const gateStop = await evalJS('window.__dbg.stops()[7]');
const gateS = () =>
  evalJS(`(() => {
    const p = document.querySelector('#resume .pages');
    return { on: document.querySelector('#resume').classList.contains('on'), top: p.scrollTop, pos: window.__dbg.pos, focus: window.__dbg.map.focusIndex };
  })()`);
let g = await gateS();
check('弹层闸·开在地图上（聚焦着城）', g.on && Math.abs(g.pos - gateStop) < 2 && g.focus >= 0, `on=${g.on} pos=${g.pos}/${gateStop} focus=${g.focus}`);
await wheel(240, Math.round(W / 2), Math.round(H / 2));
await sleep(600);
g = await gateS();
check('弹层闸·卡内往下滚：滚的是简历内容，页面不动、弹层不关', g.on && g.top > 0 && Math.abs(g.pos - gateStop) < 2, `top=${g.top} pos=${g.pos}`);
await key('ArrowDown', 40);
await sleep(600);
g = await gateS();
check('弹层闸·方向键不翻页（卡内交互优先）', g.on && Math.abs(g.pos - gateStop) < 2, `pos=${g.pos}`);
// 读到头再往下滚：闸只吃掉（合成滚轮看 defaultPrevented）——弹层不关、不退全景、更不翻去品牌墙
await evalJS('(() => { const p = document.querySelector("#resume .pages"); p.scrollTop = p.scrollHeight; })()');
await sleep(200);
const gateEat = await synthWheel(120);
const gateTail = await synthWheel(120); // 同一串紧跟的格子
await sleep(900); // 旧规则在这扇窗里已经关卡了；新规则什么都没发生
g = await gateS();
check('弹层闸·读到头再往下滚：只吃掉，弹层不关、留在地图', gateEat.every(Boolean) && gateTail.every(Boolean) && g.on && g.focus >= 0 && Math.abs(g.pos - gateStop) < 2, `eaten=${JSON.stringify(gateEat)} on=${g.on} focus=${g.focus} pos=${g.pos}`);
await sleep(700);
const gateMore = await synthWheel(120); // 隔出新一串继续下滑：还是被弹层挡住，品牌墙不出
g = await gateS();
check('弹层闸·新一串继续下滑：照样吃掉（弹层挡着才不翻页）', gateMore.every(Boolean) && g.on && Math.abs(g.pos - gateStop) < 2, `eaten=${JSON.stringify(gateMore)} pos=${g.pos}`);
// 关卡走显式动作：Esc 关弹层（聚焦还在）→ 往上滚退回全景 → 再下滑才翻去品牌墙
// （竖屏的城市面板抽屉盖着屏幕中心，滚轮落在抽屉里会被面板闸吃掉——落点与第 4 段相同，取抽屉上缘之外的地图）
await key('Escape', 27);
await sleep(500);
g = await gateS();
check('弹层闸·Esc 关弹层', !g.on && g.focus >= 0, `on=${g.on} focus=${g.focus}`);
await wheel(-120, Math.round(W / 2), mapWheelY);
const gateBack = await settle();
g = await gateS();
check('弹层闸·往上滚退回全景（留在地图）', g.focus < 0 && Math.abs(g.pos - gateStop) < 2, `focus=${g.focus} pos=${g.pos}`);
await sleep(700); // 隔出新一串（600ms 内的格子算同一串、被当惯性尾巴吃掉）
await wheel(120, Math.round(W / 2), mapWheelY);
const gateBrands = await settle();
check('弹层闸·关掉之后再一串下滑：翻去品牌墙', near(gateBrands, span, 2), `pos=${gateBrands}/${span}`);

// ---------- 9b 留资卡同一套闸：下滑到底只吃掉（不关卡），往上滑才是关卡手势、留在所在页 ----------
await send('Page.navigate', { url: `${BASE}/?debug&at=brands` });
check('弹层闸·品牌墙就位（?at=brands）', await waitFor('!!(window.__dbg && window.__dbg.mapReady && Math.abs(window.__dbg.pos - window.__dbg.totalSpan()) < 2)', 90000));
await evalJS("document.getElementById('partnerBtn').click()");
check('弹层闸·留资卡翻开', await waitFor('document.querySelector("#partner.on") !== null', 8000));
const formFrame = await evalJS('__dbg.renderer.info.render.frame');
await sleep(400);
check('留资卡打开时背景暂停', await evalJS(`__dbg.renderer.info.render.frame === ${formFrame}`));
const cardEat = await synthWheel(120);
await sleep(200);
check('弹层闸·留资卡下滑只吃掉：卡不关', cardEat.every(Boolean) && (await evalJS('document.querySelector("#partner.on") !== null')), `eaten=${JSON.stringify(cardEat)}`);
const cardUp = await synthWheel(-120); // 往上滑攒够一步：关卡
const cardTail = await synthWheel(-120); // 同一串紧跟的格子（关卡后的惯性尾巴）
await sleep(800);
const cardPos = await evalJS('window.__dbg.pos');
check('留资卡关闭后恢复绘制', await waitFor(`__dbg.renderer.info.render.frame > ${formFrame}`));
check('弹层闸·留资卡往上滑就关、留在品牌墙', cardUp.every(Boolean) && cardTail.every(Boolean) && (await evalJS('document.querySelector("#partner.on") === null')) && Math.abs(cardPos - span) < 2, `eaten=${JSON.stringify(cardUp)} pos=${cardPos}/${span}`);

// ---------- 9c 城市面板的滚轮闸：滚轮落在面板里归面板（此前一滑就翻去品牌墙、内容根本滚不了） ----------
// 窗口压矮到 700 高：北京的内容（约 790px）装不进 652px 的面板上限，构造超高场景（900 高时哪座城都放得下）
await send('Emulation.setDeviceMetricsOverride', { width: W, height: 700, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${BASE}/?debug&at=map` });
check('面板闸·地图就位（?at=map）', await waitFor('!!(window.__dbg && window.__dbg.mapReady)', 90000));
await sleep(800);
await evalJS('window.__dbg.map.focus(0)'); // 北京：画像最长的一城
check('面板闸·面板打开、内容超高', await waitFor('document.querySelector("#panel.open") !== null && document.querySelector("#panel").scrollHeight > document.querySelector("#panel").clientHeight + 1', 8000));
await sleep(400);
const panelStop = await evalJS('window.__dbg.stops()[7]');
const panelSpan = await evalJS('window.__dbg.totalSpan()');
const PH = 700;
const pxy = portrait ? [Math.round(W / 2), Math.round(PH * .8)] : [W - 160, Math.round(PH / 2)];
const mxy = portrait ? [Math.round(W / 2), Math.round(PH * .21)] : [Math.round(W * .25), Math.round(PH / 2)];
const panelS = () =>
  evalJS(`(() => {
    const p = document.querySelector('#panel');
    return { open: p.classList.contains('open'), top: p.scrollTop, over: p.scrollHeight - p.clientHeight, pos: window.__dbg.pos, focus: window.__dbg.map.focusIndex };
  })()`);
await wheel(120, pxy[0], pxy[1]);
await sleep(600);
let pg = await panelS();
check('面板闸·面板上往下滚：滚的是面板内容，页面不动', pg.open && pg.top > 0 && Math.abs(pg.pos - panelStop) < 3, `top=${pg.top} pos=${pg.pos}/${panelStop}`);
await evalJS('(() => { const p = document.querySelector("#panel"); p.scrollTop = p.scrollHeight; })()');
await sleep(300);
await wheel(120, pxy[0], pxy[1]); // 隔出新一串
await sleep(600);
pg = await panelS();
check('面板闸·面板到底再往下滚：吃掉，不翻去品牌墙、聚焦不退', pg.open && pg.focus >= 0 && Math.abs(pg.pos - panelStop) < 3, `open=${pg.open} focus=${pg.focus} pos=${pg.pos}/${panelStop}`);
await sleep(700); // 隔出新一串再在地图上滑
await wheel(120, mxy[0], mxy[1]);
const panelBrands = await settle();
pg = await panelS();
check('面板闸·在面板外的地图上往下滑：照常翻去品牌墙（面板顺带收起）', Math.abs(panelBrands - panelSpan) < 3, `pos=${panelBrands}/${panelSpan}`);
await send('Emulation.clearDeviceMetricsOverride');

check('全程没有页面错误', errors.length === 0, errors.join(' | ').slice(0, 800));
console.log(failed ? `\n✗ ${failed} 项没过` : '\n✓ 全部通过');
ws.close();
chrome.kill();
process.exit(failed ? 1 : 0);
