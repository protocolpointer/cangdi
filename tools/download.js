// Minimal HTTPS/HTTP downloader with redirect following + progress reporting.
// usage: node download.js <outPath> <url>
const fs = require('fs');
const https = require('https');
const http = require('http');

const [, , outPath, url] = process.argv;
if (!outPath || !url) {
  console.error('usage: node download.js <outPath> <url>');
  process.exit(2);
}

function get(u, cb, depth = 0) {
  if (depth > 10) {
    console.error('too many redirects');
    process.exit(1);
  }
  const mod = u.startsWith('http:') ? http : https;
  const req = mod.get(u, { headers: { 'User-Agent': 'dsh-build/1.0', 'Accept': '*/*' } }, (res) => {
    const code = res.statusCode;
    if (code >= 300 && code < 400 && res.headers.location) {
      res.resume();
      return get(new URL(res.headers.location, u).toString(), cb, depth + 1);
    }
    if (code !== 200) {
      console.error('HTTP ' + code + ' for ' + u);
      process.exit(1);
    }
    cb(res);
  });
  req.setTimeout(60000, () => {
    req.destroy(new Error('timeout'));
  });
  req.on('error', (e) => {
    console.error('error: ' + e.message);
    process.exit(1);
  });
}

get(url, (res) => {
  const total = parseInt(res.headers['content-length'] || '0', 10);
  let received = 0;
  let lastPct = -1;
  const out = fs.createWriteStream(outPath);
  res.on('data', (chunk) => {
    received += chunk.length;
    const pct = total ? Math.floor((received / total) * 100) : 0;
    if (pct >= lastPct + 10) {
      lastPct = pct;
      console.log(`${outPath}: ${pct}% (${(received / 1048576).toFixed(1)}MB / ${(total / 1048576).toFixed(1)}MB)`);
    }
  });
  res.pipe(out);
  out.on('finish', () => {
    out.close(() => {
      console.log('done ' + outPath + ' bytes=' + received);
      process.exit(0);
    });
  });
  res.on('error', (e) => {
    console.error('stream error: ' + e.message);
    process.exit(1);
  });
});
