/* ============================================================
 * tests/cdp-check.cjs — 通过 DevTools 协议驱动无头 Edge/Chrome
 * 真实编译 WGSL 并渲染，轮询 tests/headless.html 的输出。
 *
 * 用法：node tests/cdp-check.cjs <browser.exe> [port]
 * ============================================================ */

'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const browser = process.argv[2];
if (!browser) {
  console.error('usage: node tests/cdp-check.cjs <browser.exe>');
  process.exit(2);
}

const PORT = Number(process.argv[3] || 9333);
const EXTRA = process.argv[4] || '';
const INDEX_MODE = process.argv[5] === 'index';
const PAGE = INDEX_MODE
  ? 'file:///' +
    path.join(__dirname, '..', 'index.html').replace(/\\/g, '/') +
    (EXTRA ? '?' + EXTRA : '')
  : 'file:///' +
    path.join(__dirname, 'headless.html').replace(/\\/g, '/') +
    (EXTRA ? '?' + EXTRA : '');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'blossom-edge-'));

async function getJson(url) {
  const res = await fetch(url);
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const winSize = process.argv[6] ? `--window-size=${process.argv[6]}` : null;
  const args = [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--enable-unsafe-webgpu',
  ];
  if (winSize) args.push(winSize);
  args.push('about:blank');
  const proc = spawn(browser, args, { stdio: 'ignore' });

  let ws = null;
  try {
    // 等 devtools 端口就绪
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const list = await getJson(`http://127.0.0.1:${PORT}/json/list`);
        targets = list;
        if (list.length) break;
      } catch (_) {}
    }
    if (!targets || !targets.length) throw new Error('devtools port not ready');

    // 用 /json/new 直接打开测试页，拿到它的 webSocketDebuggerUrl
    const created = await fetch(`http://127.0.0.1:${PORT}/json/new?${PAGE}`, {
      method: 'PUT',
    }).then((r) => r.json());
    const target = created && created.webSocketDebuggerUrl ? created : targets[0];

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = rej;
    });

    let idSeq = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    };
    const send = (method, params = {}) =>
      new Promise((res) => {
        const id = ++idSeq;
        pending.set(id, res);
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Page.navigate', { url: PAGE });

    if (INDEX_MODE) {
      // 整页模式：等真实页面完成初始化渲染后直接截图；
      // flat=1 时模拟一次画布点击进入平面视图
      await sleep(4500);
      if (EXTRA.includes('flat=1')) {
        await send('Runtime.evaluate', {
          expression: "document.getElementById('gpu-canvas').click()",
        });
        await sleep(800);
      }
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      if (shot.result && shot.result.data) {
        const suffix = EXTRA ? '-' + EXTRA.replace(/[^a-z0-9-]/gi, '_') : '';
        fs.writeFileSync(
          path.join(__dirname, `page${suffix}.png`),
          Buffer.from(shot.result.data, 'base64')
        );
        console.log(`INDEX-CAPTURED: tests/page${suffix}.png`);
      }
      process.exitCode = 0;
    } else {
      // 等页面加载完成
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        const rs = await send('Runtime.evaluate', {
          expression: 'document.readyState',
          returnByValue: true,
        });
        const state = rs.result && rs.result.result && rs.result.result.value;
        if (state === 'complete') break;
      }

      // 轮询结果（最多 ~25s）
      let result = 'RUNNING';
      for (let i = 0; i < 50; i++) {
        await sleep(500);
        const r = await send('Runtime.evaluate', {
          expression: "document.getElementById('out').textContent",
          returnByValue: true,
        });
        if (r.result && r.result.exceptionDetails) {
          console.error('EVAL-EXC: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 400));
        }
        result = r.result && r.result.result && r.result.result.value;
        if (result && result !== 'RUNNING') break;
      }

      console.log('RESULT: ' + result);

      // 截图留档（最终帧为 3D 视角）
      try {
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        if (shot.result && shot.result.data) {
          const suffix = EXTRA ? '-' + EXTRA.replace(/[^a-z0-9-]/gi, '_') : '';
          fs.writeFileSync(
            path.join(__dirname, `screenshot${suffix}.png`),
            Buffer.from(shot.result.data, 'base64')
          );
          console.log(`SCREENSHOT saved: tests/screenshot${suffix}.png`);
        }
      } catch (_) {}

      process.exitCode = result && result.startsWith('PASS') ? 0 : 1;
    }
  } catch (e) {
    console.error('HARNESS-FAIL: ' + (e && e.message));
    process.exitCode = 2;
  } finally {
    try { if (ws) ws.close(); } catch (_) {}
    proc.kill();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
  }
})();
