// Regression test for res/raw/inject.js: runs it in real Chromium against the demo page
// with a stub bridge, then triggers a blob download through a detached anchor.
// usage: node test-bridge.js <url>
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const url = process.argv[2] || 'https://cdn.deepseek.com/chat-demo';
const injectSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'res', 'raw', 'inject.js'), 'utf8');

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9600 + Math.floor(Math.random() * 200);
const profile = path.join(os.tmpdir(), 'cdp-test-' + Date.now());

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-crash-reporter',
    '--disable-breakpad',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const STUB = `
window.__stub = { name: null, type: null, chunks: 0, parts: [], finished: false, aborted: false };
window.DeepSeekDemoBridge = {
  begin: function (name, type) {
    window.__stub.name = name;
    window.__stub.type = type;
    window.__stub.chunks = 0;
    window.__stub.parts = [];
    window.__stub.finished = false;
    return 'id1';
  },
  chunk: function (id, b64) {
    window.__stub.chunks += 1;
    window.__stub.parts.push(b64);
  },
  finish: function (id) {
    window.__stub.finished = true;
    return '/sdcard/Download/' + window.__stub.name;
  },
  abort: function (id) {
    window.__stub.aborted = true;
  }
};
`;

(async () => {
  let targets = null;
  for (let i = 0; i < 60; i++) {
    try {
      targets = await getJson('/json/list');
      if (targets && targets.length) break;
    } catch (e) {}
    await sleep(300);
  }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', () => rej(new Error('ws error')));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
  await send('Page.navigate', { url });
  await sleep(7000);

  // install our real injection script on top of the loaded page
  const installed = await send('Runtime.evaluate', {
    expression: injectSrc,
    awaitPromise: false,
    returnByValue: true,
  });
  if (installed.exceptionDetails) throw new Error('inject threw: ' + installed.exceptionDetails.text);

  const run = (bytes) =>
    `(async function () {
      var payload = new Uint8Array(${bytes});
      payload.fill(120);
      payload[0] = 65;
      var blob = new Blob([payload], { type: 'application/zip' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'deepseek_data-test.zip';
      a.click();
      await new Promise(function (r) { setTimeout(r, 2500); });
      var st = window.__stub;
      var total = 0;
      var ok = true;
      for (var pi = 0; pi < st.parts.length; pi++) {
        var bin = atob(st.parts[pi]);
        total += bin.length;
        for (var bi = 0; bi < bin.length; bi++) {
          var expect = total - bin.length + bi === 0 ? 65 : 120;
          if (bin.charCodeAt(bi) !== expect) { ok = false; break; }
        }
      }
      return JSON.stringify({
        name: st.name, type: st.type, chunks: st.chunks,
        decodedLen: total, finished: st.finished,
        aborted: st.aborted, bytePerfect: ok, saved: window.__dsDemoLastSaved
      });
    })()`;

  const small = await send('Runtime.evaluate', {
    expression: run(1024),
    awaitPromise: true,
    returnByValue: true,
  });
  console.log('small (1 KiB):', small.result.value);

  const large = await send('Runtime.evaluate', {
    expression: run(700 * 1024),
    awaitPromise: true,
    returnByValue: true,
  });
  console.log('large (700 KiB):', large.result.value);

  const parsed = JSON.parse(large.result.value);
  const pass =
    parsed.name === 'deepseek_data-test.zip' &&
    parsed.type === 'application/zip' &&
    parsed.finished === true &&
    parsed.chunks >= 3 &&
    parsed.decodedLen === 700 * 1024 &&
    parsed.bytePerfect === true;

  console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
  try {
    ws.close();
  } catch (e) {}
  chrome.kill();
  process.exit(pass ? 0 : 1);
})().catch((e) => {
  console.error('FAILED: ' + e.message);
  try {
    chrome.kill();
  } catch (x) {}
  process.exit(1);
});
