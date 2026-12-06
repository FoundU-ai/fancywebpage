// 把抽出来的客户 logo 拼成一张图集（白底、按行货架摆放），供三层故事页一次解码、一个贴图使用。
// 在无头 Chrome 里用 canvas 完成：按 V19 的 viewBox 裁剪 → 透明底先垫白 → 去掉四周白边 → 限尺寸 → 装箱。
//
// 用法：node build-atlas.cjs <logo 目录> <输出目录>
//   logo 目录里要有 NNN_xxxxxxxx.png 与 crops.json；输出 atlas.webp + atlas.json
// 需要 Chrome：/Applications/Google Chrome.app/Contents/MacOS/Google Chrome
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [srcDir, outDir] = process.argv.slice(2);
if (!srcDir || !outDir) { console.error('用法：node build-atlas.cjs <logo 目录> <输出目录>'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });

const PORT = 9362, W = 1440, H = 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = (url) => new Promise((res, rej) => http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej));

(async () => {
  const profile = '/tmp/foundu-tools/profile-atlas';
  const chrome = spawn(CHROME, ['--headless', `--remote-debugging-port=${PORT}`, `--window-size=${W},${H}`, '--hide-scrollbars',
    `--user-data-dir=${profile}`, '--no-first-run', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 60 && !targets; i++) { try { targets = await getJSON(`http://127.0.0.1:${PORT}/json`); } catch { await sleep(250); } }
  if (!targets) { chrome.kill(); throw new Error('Chrome 未启动'); }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pending = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  const files = fs.readdirSync(srcDir).filter((f) => /^\d{3}_[0-9a-f]{8}\.png$/.test(f)).sort();
  const crops = JSON.parse(fs.readFileSync(path.join(srcDir, 'crops.json'), 'utf8'));
  const pageHtml = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">
<script>
window.job = { files: ${JSON.stringify(files)}, crops: ${JSON.stringify(crops)}, dir: ${JSON.stringify(srcDir)} };
window.run = async (ATLAS_W, MAX_W, MAX_H, PAD, Q) => {
  const load = (f) => new Promise((ok, err) => { const i = new Image(); i.onload = () => ok(i); i.onerror = err; i.src = 'file://' + job.dir + '/' + f; });
  const items = [];
  for (const f of job.files) {
    const img = await load(f);
    const c = job.crops[f]; if (!c) continue;
    const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const g = cv.getContext('2d');
    // 透明底先垫白：整张图集统一成「白底 + 正片叠底」，白在纸面上就是透明
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(img, 0, 0);
    const [vx, vy, vw, vh] = c.vb;
    const d = g.getImageData(Math.round(vx), Math.round(vy), Math.round(Math.min(vw, cv.width - vx)), Math.round(Math.min(vh, cv.height - vy)));
    // 去白边：找最暗像素的外接框
    let x0 = d.width, y0 = d.height, x1 = -1, y1 = -1;
    for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
      const k = (y * d.width + x) * 4;
      if (d.data[k] < 232 || d.data[k + 1] < 232 || d.data[k + 2] < 232) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    }
    if (x1 < 0) continue;
    const p = 3; x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p); x1 = Math.min(d.width - 1, x1 + p); y1 = Math.min(d.height - 1, y1 + p);
    let w = x1 - x0 + 1, h = y1 - y0 + 1;
    const s = Math.min(1, MAX_W / w, MAX_H / h);
    w = Math.max(2, Math.round(w * s)); h = Math.max(2, Math.round(h * s));
    const tile = document.createElement('canvas'); tile.width = w; tile.height = h;
    const t = tile.getContext('2d'); t.imageSmoothingQuality = 'high';
    t.drawImage(cv, vx + x0, vy + y0, x1 - x0 + 1, y1 - y0 + 1, 0, 0, w, h);
    items.push({ id: c.id, name: c.name, w, h, tile });
  }
  // 货架装箱：按高度降序，逐行放
  items.sort((a, b) => b.h - a.h);
  const placed = []; let x = PAD, y = PAD, rowH = 0;
  for (const it of items) {
    if (x + it.w + PAD > ATLAS_W) { x = PAD; y += rowH + PAD; rowH = 0; }
    it.x = x; it.y = y; x += it.w + PAD; rowH = Math.max(rowH, it.h); placed.push(it);
  }
  // 高度从几档里取最小够用的：WebGL2 不要求 2 的幂，不必为 2103px 开到 4096
  const ATLAS_H = [2048, 2560, 3072, 4096, 5120].find((h) => h >= y + rowH + PAD) || y + rowH + PAD;
  const atlas = document.createElement('canvas'); atlas.width = ATLAS_W; atlas.height = ATLAS_H;
  const a = atlas.getContext('2d'); a.fillStyle = '#fff'; a.fillRect(0, 0, ATLAS_W, ATLAS_H);
  for (const it of placed) a.drawImage(it.tile, it.x, it.y);
  return { atlasW: ATLAS_W, atlasH: ATLAS_H, usedH: y + rowH + PAD,
    items: placed.map((it, i) => ({ i, id: it.id, name: it.name, x: it.x, y: it.y, w: it.w, h: it.h })),
    webp: atlas.toDataURL('image/webp', Q) };
};
</script><canvas id="c"></canvas></body>`;
  fs.writeFileSync(path.join(outDir, '_atlas-job.html'), pageHtml);
  // 等新文档的默认执行上下文建好再求值：导航后旧上下文作废，直接 evaluate 会落空
  const loaded = new Promise((r) => { ws.addEventListener('message', function h(ev) { const m = JSON.parse(ev.data); if (m.method === 'Page.loadEventFired') { ws.removeEventListener('message', h); r(); } }); });
  await send('Page.navigate', { url: 'file://' + path.resolve(outDir, '_atlas-job.html') });
  await Promise.race([loaded, sleep(5000)]);
  await sleep(200);
  // 尺寸与压缩可用环境变量覆盖：ATLAS_W / MAX_W / MAX_H / PAD / Q（Q=1 为无损）
  const cfg = { ATLAS_W: 2048, MAX_W: 360, MAX_H: 240, PAD: 6, Q: 1, ...process.env };
  const r = await send('Runtime.evaluate', { expression: `run(${+cfg.ATLAS_W}, ${+cfg.MAX_W}, ${+cfg.MAX_H}, ${+cfg.PAD}, ${+cfg.Q})`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) { console.error(JSON.stringify(r.result.exceptionDetails, null, 1).slice(0, 2000)); chrome.kill(); process.exit(1); }
  const res = r.result.result.value;
  const b64 = res.webp.split(',')[1];
  fs.writeFileSync(path.join(outDir, 'atlas.webp'), Buffer.from(b64, 'base64'));
  fs.writeFileSync(path.join(outDir, 'atlas.json'), JSON.stringify({ w: res.atlasW, h: res.atlasH, usedH: res.usedH, items: res.items }, null, 1));
  fs.unlinkSync(path.join(outDir, '_atlas-job.html'));
  console.log(`图集 ${res.atlasW}×${res.atlasH}（用到 ${Math.round(res.usedH)}px），${res.items.length} 个 logo，${(b64.length * 0.75 / 1024).toFixed(0)} KB`);
  ws.close(); chrome.kill();
})().catch((e) => { console.error(e); process.exit(1); });
