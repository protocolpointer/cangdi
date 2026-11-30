// Drive headless Chrome over CDP with real mobile emulation, capture screenshot + console errors.
// usage: node cdp-shot.js <url> <outPng> [width] [height]
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const [, , url, outPng, wArg, hArg] = process.argv;
const width = parseInt(wArg || '412', 10);
const height = parseInt(hArg || '915', 10);
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9333 + Math.floor(Math.random() * 200);
const profile = path.join(os.tmpdir(), 'cdp-shot-' + Date.now());

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--disable-crash-reporter',
    '--disable-breakpad',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    '--window-size=' + width + ',' + height,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

function getJson(p) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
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
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // wait for devtools
  let targets = null;
  for (let i = 0; i < 60; i++) {
    try {
      targets = await getJson('/json/list');
      if (targets && targets.length) break;
    } catch (e) {
      /* retry */
    }
    await sleep(300);
  }
  if (!targets || !targets.length) throw new Error('devtools not reachable');
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map();
  const events = [];

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('ws error')));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');

  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2.625,
    mobile: true,
    screenWidth: width,
    screenHeight: height,
  });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', {
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; PJD110) AppleWebKit/537.36 (KHTML, like Gecko) ' +
      'Chrome/131.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
  });

  const loadPromise = new Promise((resolve) => {
    const t = setInterval(() => {
      if (events.some((e) => e.method === 'Page.loadEventFired')) {
        clearInterval(t);
        resolve();
      }
    }, 200);
    setTimeout(() => {
      clearInterval(t);
      resolve();
    }, 25000);
  });

  await send('Page.navigate', { url });
  await loadPromise;
  await sleep(6000); // let the SPA hydrate / auto-open settings

  const title = await send('Runtime.evaluate', {
    expression: 'document.title + " | root children=" + document.getElementById("root").children.length',
    returnByValue: true,
  });

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(outPng, Buffer.from(shot.data, 'base64'));

  const errors = events
    .filter((e) => e.method === 'Runtime.exceptionThrown' || e.method === 'Log.entryAdded')
    .map((e) =>
      e.method === 'Runtime.exceptionThrown'
        ? 'EXCEPTION: ' + (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text)
        : 'LOG[' + e.params.entry.level + ']: ' + e.params.entry.text
    )
    .filter((t) => !/favicon|net::ERR_BLOCKED_BY_CLIENT/i.test(t));

  const failedReqs = events
    .filter((e) => e.method === 'Network.loadingFailed')
    .map((e) => e.params.errorText + ' ' + (e.params.blockedReason || ''));

  console.log('title/root:', title.result && title.result.value);
  console.log('console issues:', errors.length ? '\n  ' + errors.slice(0, 15).join('\n  ') : 'none');
  console.log('failed requests:', failedReqs.length ? failedReqs.slice(0, 10).join(' | ') : 'none');
  console.log('screenshot:', outPng, fs.statSync(outPng).size, 'bytes');

  await new Promise((r) => setTimeout(r, 100));
  try {
    ws.close();
  } catch (e) {}
  chrome.kill();
  process.exit(0);
})().catch((e) => {
  console.error('FAILED: ' + e.message);
  try {
    chrome.kill();
  } catch (x) {}
  process.exit(1);
});
