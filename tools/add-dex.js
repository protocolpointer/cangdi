// Append classes.dex into an existing APK without touching existing entries.
// Preserves resources.arsc compression/offsets so targetSdk>=30 installs succeed.
// usage: node add-dex.js <inApk> <dexFile> <outApk>
const fs = require('fs');
const zlib = require('zlib');

const [, , inApk, dexFile, outApk] = process.argv;
if (!inApk || !dexFile || !outApk) {
  console.error('usage: node add-dex.js <inApk> <dexFile> <outApk>');
  process.exit(2);
}

const buf = fs.readFileSync(inApk);
const dex = fs.readFileSync(dexFile);

// --- locate End Of Central Directory ---
let eocd = -1;
const minPos = Math.max(0, buf.length - 0x10000 - 22);
for (let i = buf.length - 22; i >= minPos; i--) {
  if (buf.readUInt32LE(i) === 0x06054b50) {
    eocd = i;
    break;
  }
}
if (eocd < 0) {
  console.error('EOCD not found - not a zip/apk?');
  process.exit(1);
}

const cdSize = buf.readUInt32LE(eocd + 12);
const cdOffset = buf.readUInt32LE(eocd + 16);
const entryCount = buf.readUInt16LE(eocd + 10);
const commentLen = buf.readUInt16LE(eocd + 20);
const comment = buf.slice(eocd + 22, eocd + 22 + commentLen);

// --- copy existing central directory raw bytes verbatim ---
const oldCd = buf.slice(cdOffset, cdOffset + cdSize);

// --- build new local entry for classes.dex (deflated) ---
const name = Buffer.from('classes.dex', 'ascii');
const compressed = zlib.deflateRawSync(dex, { level: 9 });
const crc = zlib.crc32(dex);

const now = new Date();
const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

const localOffset = cdOffset; // new local entry starts where old CD started
const local = Buffer.alloc(30);
local.writeUInt32LE(0x04034b50, 0);
local.writeUInt16LE(20, 4); // version needed
local.writeUInt16LE(0, 6); // flags
local.writeUInt16LE(8, 8); // deflate
local.writeUInt16LE(dosTime, 10);
local.writeUInt16LE(dosDate, 12);
local.writeUInt32LE(crc, 14);
local.writeUInt32LE(compressed.length, 18);
local.writeUInt32LE(dex.length, 22);
local.writeUInt16LE(name.length, 26);
local.writeUInt16LE(0, 28);
const localEntry = Buffer.concat([local, name, compressed]);

// --- build new central directory entry ---
const cdEntry = Buffer.alloc(46);
cdEntry.writeUInt32LE(0x02014b50, 0);
cdEntry.writeUInt16LE(20, 4); // version made by
cdEntry.writeUInt16LE(20, 6); // version needed
cdEntry.writeUInt16LE(0, 8); // flags
cdEntry.writeUInt16LE(8, 10); // deflate
cdEntry.writeUInt16LE(dosTime, 12);
cdEntry.writeUInt16LE(dosDate, 14);
cdEntry.writeUInt32LE(crc, 16);
cdEntry.writeUInt32LE(compressed.length, 20);
cdEntry.writeUInt32LE(dex.length, 24);
cdEntry.writeUInt16LE(name.length, 28);
cdEntry.writeUInt16LE(0, 30); // extra
cdEntry.writeUInt16LE(0, 32); // comment
cdEntry.writeUInt16LE(0, 34); // disk
cdEntry.writeUInt16LE(0, 36); // internal attrs
cdEntry.writeUInt32LE(0, 38); // external attrs
cdEntry.writeUInt32LE(localOffset, 42);
const newCdEntry = Buffer.concat([cdEntry, name]);

// --- assemble ---
const newCdOffset = cdOffset + localEntry.length;
const newCd = Buffer.concat([oldCd, newCdEntry]);

const newEocd = Buffer.alloc(22);
newEocd.writeUInt32LE(0x06054b50, 0);
newEocd.writeUInt16LE(0, 4);
newEocd.writeUInt16LE(0, 6);
newEocd.writeUInt16LE(entryCount + 1, 8);
newEocd.writeUInt16LE(entryCount + 1, 10);
newEocd.writeUInt32LE(newCd.length, 12);
newEocd.writeUInt32LE(newCdOffset, 16);
newEocd.writeUInt16LE(commentLen, 20);

const out = Buffer.concat([buf.slice(0, cdOffset), localEntry, newCd, newEocd, comment]);
fs.writeFileSync(outApk, out);
console.log(`classes.dex added: ${dex.length} bytes -> ${compressed.length} bytes, apk ${out.length} bytes`);
