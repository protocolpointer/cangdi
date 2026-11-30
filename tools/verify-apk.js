// Structural verification of the built APK: entries, compression, alignment.
const fs = require('fs');

const apk = process.argv[2];
if (!apk) {
  console.error('usage: node verify-apk.js <apk>');
  process.exit(2);
}

const buf = fs.readFileSync(apk);
let eocd = -1;
for (let i = buf.length - 22; i >= Math.max(0, buf.length - 0x10000 - 22); i--) {
  if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
}
if (eocd < 0) { console.error('FAIL: no EOCD'); process.exit(1); }

const count = buf.readUInt16LE(eocd + 10);
const cdSize = buf.readUInt32LE(eocd + 12);
const cdOff = buf.readUInt32LE(eocd + 16);
console.log(`entries=${count} cdOffset=${cdOff} cdSize=${cdSize} fileSize=${buf.length}`);

let p = cdOff;
const names = [];
let bad = 0;
for (let i = 0; i < count; i++) {
  if (buf.readUInt32LE(p) !== 0x02014b50) { console.error('FAIL: bad CD signature at ' + p); process.exit(1); }
  const method = buf.readUInt16LE(p + 10);
  const compSize = buf.readUInt32LE(p + 20);
  const uncompSize = buf.readUInt32LE(p + 24);
  const nameLen = buf.readUInt16LE(p + 28);
  const extraLen = buf.readUInt16LE(p + 30);
  const commentLen = buf.readUInt16LE(p + 32);
  const localOff = buf.readUInt32LE(p + 42);
  const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
  names.push(name);

  const localNameLen = buf.readUInt16LE(localOff + 26);
  const localExtraLen = buf.readUInt16LE(localOff + 28);
  const dataStart = localOff + 30 + localNameLen + localExtraLen;
  const aligned = dataStart % 4 === 0;
  const methodName = method === 0 ? 'STORED' : method === 8 ? 'DEFLATE' : 'method' + method;

  let note = '';
  if (method === 0 && !aligned) { note = '  <-- NOT 4-BYTE ALIGNED (bad for uncompressed entry)'; bad++; }
  if (name === 'resources.arsc' && method !== 0) { note += '  <-- resources.arsc is COMPRESSED (targetSdk>=30 install failure)'; bad++; }
  console.log(`${name.padEnd(38)} ${methodName.padEnd(8)} comp=${String(compSize).padStart(7)} raw=${String(uncompSize).padStart(7)} dataStart=${dataStart} aligned=${aligned}${note}`);
  p += 46 + nameLen + extraLen + commentLen;
}

const required = ['AndroidManifest.xml', 'classes.dex', 'resources.arsc'];
for (const r of required) {
  if (!names.includes(r)) { console.error(`FAIL: missing ${r}`); bad++; }
}

// icon resources
const iconEntries = names.filter((n) => n.startsWith('res/') && n.includes('ic_launcher'));
console.log('icon entries:', iconEntries.join(', ') || '(none)');

console.log(bad === 0 ? 'RESULT: OK' : `RESULT: ${bad} problem(s)`);
process.exit(bad === 0 ? 0 : 1);
