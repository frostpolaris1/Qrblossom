/* ============================================================
 * tests/inspect-frame.cjs — 读取页面里渲染器的实际 uniform 值
 * 用法：node tests/inspect-frame.cjs <browser.exe> [port] [query]
 * ============================================================ */

'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const browser = process.argv[2];
const PORT = Number(process.argv[3] || 9770);
const EXTRA = process.argv[4] || '';
const PAGE =
  'file:///' +
  path.join(__dirname, '..', 'index.html').replace(/\\/g, '/') +
  (EXTRA ? '?' + EXTRA : '');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'blossom-inspect-'));
const proc = spawn(
  browser,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--enable-unsafe-webgpu',
    'about:blank',
  ],
  { stdio: 'ignore' }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let targets = null;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const l = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
      if (l.length) { targets = l; break; }
    } catch (_) {}
  }
  if (!targets) { console.error('port not ready'); process.exit(2); }

  const created = await fetch(`http://127.0.0.1:${PORT}/json/new?${PAGE}`, {
    method: 'PUT',
  }).then((r) => r.json());

  const ws = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let idSeq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) =>
    new Promise((res) => {
      const id = ++idSeq;
      pending.set(id, res);
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Runtime.enable');
  await send('Page.enable');
  await sleep(4500);

  const expr =
    'JSON.stringify({client:[document.getElementById("gpu-canvas").clientWidth,' +
    'document.getElementById("gpu-canvas").clientHeight],' +
    'buffer:[__blossom.canvas.width,__blossom.canvas.height],' +
    'frame:Array.from(__blossom.frameData).map((v)=>+v.toFixed(4))})';
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  console.log(r.result.result.value);

  proc.kill();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
  process.exit(0);
})();
