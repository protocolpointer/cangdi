// List package archives from a Google SDK repository XML.
// usage: node list-pkgs.js <xmlUrl> <pathRegex>
const https = require('https');

function fetch(u, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 8) return reject(new Error('redirects'));
    https
      .get(u, { headers: { 'User-Agent': 'dsh-build/1.0' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return resolve(fetch(new URL(res.headers.location, u).toString(), depth + 1));
        }
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        let d = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve(d));
      })
      .on('error', reject);
  });
}

(async () => {
  const [, , xmlUrl, pattern] = process.argv;
  const re = new RegExp(pattern || '.');
  const xml = await fetch(xmlUrl);
  const pkgRe = /<remotePackage\s+path="([^"]+)"[^>]*>([\s\S]*?)<\/remotePackage>/g;
  let m;
  let any = false;
  while ((m = pkgRe.exec(xml))) {
    const pkgPath = m[1];
    if (!re.test(pkgPath)) continue;
    const body = m[2];
    if (body.includes('<channelRef ref="channel-1"')) continue;
    const archives = [...body.matchAll(/<archive>([\s\S]*?)<\/archive>/g)].map((x) => x[1]);
    for (const a of archives) {
      const host = (a.match(/<host-os>([^<]+)<\/host-os>/) || [])[1] || 'any';
      const arch = (a.match(/<host-arch>([^<]+)<\/host-arch>/) || [])[1] || '';
      if (host !== 'any' && host !== 'windows') continue;
      const url = (a.match(/<url>([^<]+)<\/url>/) || [])[1];
      const size = (a.match(/<size>([^<]+)<\/size>/) || [])[1];
      console.log(`${pkgPath}\thost=${host}\tarch=${arch || '-'}\t${size}\t${url}`);
      any = true;
    }
  }
  if (!any) console.log('no matching packages');
})();
