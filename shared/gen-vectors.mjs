// Generates shared/test-vectors/*.json and firmware/test/vectors.h.
// Bytes are assembled by hand here and CRCs come from node:zlib, so the vectors are
// independent of both the TypeScript and C++ implementations they test.
// Run: node shared/gen-vectors.mjs
import { crc32 } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const hex = (u8) => Buffer.from(u8).toString('hex');

// ---------- CRC32 ----------
const ascii = (s) => Buffer.from(s, 'ascii');
const seq = (n) => Uint8Array.from({ length: n }, (_, i) => i & 255);
const crcCases = [
  ['empty', new Uint8Array(0)],
  ['check-123456789', ascii('123456789')],
  ['a', ascii('a')],
  ['zeros-32', new Uint8Array(32)],
  ['ff-32', new Uint8Array(32).fill(0xff)],
  ['seq-256', seq(256)],
  ['seq-1000', seq(1000)],
  ['fox', ascii('The quick brown fox jumps over the lazy dog')],
].map(([name, data]) => ({ name, hex: hex(data), crc: crc32(data) >>> 0 }));
if (crcCases[1].crc !== 0xcbf43926) throw new Error('zlib crc32 sanity check failed');

// ---------- Container ----------
const JPEG = (n) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...seq(Math.max(0, n - 4))]);
const PNG = (n) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...seq(Math.max(0, n - 8))]);

function build({ magic = 'HCL1', version = 1, kind, codec, loop = 1, w, h, fc, speed = 0, bg = 0, frames,
  table = null, badHeaderCrc = false }) {
  const tableEnd = 32 + frames.length * 12;
  const size = tableEnd + frames.reduce((s, f) => s + f.data.length, 0);
  const b = Buffer.alloc(size);
  b.write(magic, 0, 'ascii');
  b[4] = version; b[5] = kind; b[6] = codec; b[7] = loop;
  b.writeUInt16LE(w, 8); b.writeUInt16LE(h, 10); b.writeUInt16LE(fc ?? frames.length, 12);
  b.writeUInt16LE(speed, 14); b.writeUInt16LE(bg, 16);
  b.writeUInt32LE((crc32(b.subarray(0, 28)) ^ (badHeaderCrc ? 1 : 0)) >>> 0, 28);
  let off = tableEnd;
  frames.forEach((f, i) => {
    const e = 32 + i * 12;
    const t = table?.[i] ?? {};
    b.writeUInt32LE(t.offset ?? off, e);
    b.writeUInt32LE(t.size ?? f.data.length, e + 4);
    b.writeUInt16LE(f.ms, e + 8);
    b.set(f.data, off);
    off += f.data.length;
  });
  return b;
}
const fr = (data, ms = 100) => ({ data, ms });
const still = { kind: 0, codec: 1, w: 172, h: 320, frames: [fr(JPEG(40), 1000)] };
const anim = { kind: 1, codec: 2, w: 320, h: 172, frames: [fr(PNG(30), 80), fr(PNG(20), 120), fr(PNG(25), 60)] };
const scrollP = { kind: 2, codec: 2, w: 900, h: 320, speed: 60, frames: [fr(PNG(50), 1000)] };
const scrollL = { kind: 2, codec: 2, w: 320, h: 172, speed: 1000, frames: [fr(PNG(50), 1000)] };

const containerCases = [
  ['ok-still-portrait-jpeg', still, 'Ok'],
  ['ok-anim-landscape-png', anim, 'Ok'],
  ['ok-scroll-portrait', scrollP, 'Ok'],
  ['ok-scroll-landscape-min-width', scrollL, 'Ok'],
  ['ok-max-duration', { ...still, frames: [fr(JPEG(10), 60000)] }, 'Ok'],
  ['bad-magic', { ...still, magic: 'HCL2' }, 'BadMagic'],
  ['bad-version', { ...still, version: 2 }, 'BadVersion'],
  ['bad-header-crc', { ...still, badHeaderCrc: true }, 'BadHeaderCrc'],
  ['bad-kind', { ...still, kind: 3 }, 'BadKind'],
  ['bad-codec', { ...still, codec: 3 }, 'BadCodec'],
  ['bad-dimensions-still', { ...still, w: 170 }, 'BadDimensions'],
  ['bad-dimensions-mixed', { ...still, w: 172, h: 172 }, 'BadDimensions'],
  ['bad-scroll-height', { ...scrollP, h: 300 }, 'BadDimensions'],
  ['bad-scroll-too-narrow', { ...scrollP, w: 171 }, 'BadDimensions'],
  ['bad-scroll-too-many-pixels', { ...scrollP, w: 4404 }, 'BadDimensions'],
  ['bad-scroll-speed-zero', { ...scrollP, speed: 0 }, 'BadScrollSpeed'],
  ['bad-scroll-speed-high', { ...scrollP, speed: 1001 }, 'BadScrollSpeed'],
  ['bad-still-two-frames', { ...still, frames: [fr(JPEG(10)), fr(JPEG(10))] }, 'BadFrameCount'],
  ['bad-anim-one-frame', { ...anim, frames: [fr(PNG(10))] }, 'BadFrameCount'],
  ['bad-anim-301-frames', { ...anim, fc: 301, frames: [fr(PNG(10)), fr(PNG(10))] }, 'BadFrameCount'],
  ['bad-table-past-eof', { ...anim, fc: 200, frames: [fr(PNG(10)), fr(PNG(10))] }, 'TooShort'],
  ['bad-duration-short', { ...still, frames: [fr(JPEG(10), 19)] }, 'BadDuration'],
  ['bad-frame-offset-in-table', { ...still, table: [{ offset: 40 }] }, 'BadFrameBounds'],
  ['bad-frame-past-eof', { ...still, table: [{ size: 41 }] }, 'BadFrameBounds'],
  ['bad-frame-huge-size-overflow', { ...still, table: [{ size: 0xfffffff0 }] }, 'BadFrameBounds'],
  ['bad-frame-huge-offset', { ...still, table: [{ offset: 0xffffffff }] }, 'BadFrameBounds'],
  ['bad-frame-tiny', { ...still, table: [{ size: 7 }] }, 'BadFrameBounds'],
  ['bad-signature-png-as-jpeg', { ...still, frames: [fr(PNG(20), 1000)] }, 'BadFrameSignature'],
  ['ok-scroll-landscape-rotate', { ...scrollL, loop: 3 }, 'Ok'], // flags: loop + rotate (sideways text)
].map(([name, spec, expect]) => ({ name, hex: hex(build(spec)), expect }));
containerCases.push({ name: 'too-short', hex: hex(build(still).subarray(0, 31)), expect: 'TooShort' });

// ---------- Chunking / receiver ----------
const data = seq(37);
const maxPayload = 16;
const chunks = [0, 1, 2].map((i) => {
  const p = data.subarray(i * 16, Math.min(37, i * 16 + 16));
  return hex(Uint8Array.from([i & 255, i >> 8, ...p]));
});
// Receiver script: size 37, maxPayload 16, ackEvery 2.
// expect: "append" (payload appended, no reply), "append+<hex reply>", "reply:<hex>", "ignore", "error:<code>"
const ack = (s) => hex([0x90, 0, s & 255, s >> 8]);
const nak = (s) => hex([0x91, 0, s & 255, s >> 8]);
const receiver = {
  size: 37, maxPayload, ackEvery: 2,
  steps: [
    { in: chunks[0], expect: 'append' },
    { in: chunks[2], expect: `reply:${nak(1)}` },          // gap -> one NAK
    { in: chunks[2], expect: 'ignore' },                    // NAK not repeated
    { in: chunks[0], expect: `reply:${ack(1)}` },          // duplicate behind -> re-ACK
    { in: chunks[0], expect: `reply:${ack(1)}` },          // ...every time
    { in: chunks[1], expect: `append+${ack(2)}` },
    { in: hex([2, 0, ...data.subarray(32, 36)]), expect: 'error:1' }, // short non-final chunk
    { in: hex([2, 0]), expect: 'error:1' },                 // no payload
    { in: chunks[2], expect: `append+${ack(3)}` },          // final chunk always acks
  ],
};

const out = { crc32: crcCases, container: containerCases, chunking: { dataHex: hex(data), maxPayload, chunks }, receiver };
const vdir = join(root, 'shared', 'test-vectors');
mkdirSync(vdir, { recursive: true });
writeFileSync(join(vdir, 'vectors.json'), JSON.stringify(out, null, 1) + '\n');

// ---------- C++ header ----------
const cbytes = (h) => (h.length ? `{${h.match(/../g).map((x) => '0x' + x).join(',')}}` : '{0}');
let c = '// GENERATED by shared/gen-vectors.mjs. Do not edit.\n#pragma once\n#include <stdint.h>\n#include <stddef.h>\n\n';
c += 'struct CrcVec { const char* name; const uint8_t* data; size_t len; uint32_t crc; };\n';
c += 'struct ContVec { const char* name; const uint8_t* data; size_t len; const char* expect; };\n';
c += 'struct RxStep { const uint8_t* data; size_t len; const char* expect; };\n\n';
crcCases.forEach((v, i) => (c += `static const uint8_t crc_d${i}[] = ${cbytes(v.hex)};\n`));
c += `static const CrcVec CRC_VECS[] = {\n${crcCases.map((v, i) => `  {"${v.name}", crc_d${i}, ${v.hex.length / 2}, 0x${v.crc.toString(16)}u},`).join('\n')}\n};\n\n`;
containerCases.forEach((v, i) => (c += `static const uint8_t cont_d${i}[] = ${cbytes(v.hex)};\n`));
c += `static const ContVec CONT_VECS[] = {\n${containerCases.map((v, i) => `  {"${v.name}", cont_d${i}, ${v.hex.length / 2}, "${v.expect}"},`).join('\n')}\n};\n\n`;
receiver.steps.forEach((s, i) => (c += `static const uint8_t rx_d${i}[] = ${cbytes(s.in)};\n`));
c += `static const uint32_t RX_SIZE = ${receiver.size}, RX_MAX_PAYLOAD = ${receiver.maxPayload}, RX_ACK_EVERY = ${receiver.ackEvery};\n`;
c += `static const RxStep RX_STEPS[] = {\n${receiver.steps.map((s, i) => `  {rx_d${i}, ${s.in.length / 2}, "${s.expect}"},`).join('\n')}\n};\n`;
c += `static const uint8_t CHUNK_DATA[] = ${cbytes(hex(data))};\n`;
chunks.forEach((h, i) => (c += `static const uint8_t chunk_${i}[] = ${cbytes(h)};\n`));
c += `static const uint8_t* const CHUNKS[] = {${chunks.map((_, i) => `chunk_${i}`).join(', ')}};\n`;
c += `static const size_t CHUNK_LENS[] = {${chunks.map((h) => h.length / 2).join(', ')}};\n`;
c += `static const size_t CHUNK_MAX_PAYLOAD = ${maxPayload};\n`;
const fdir = join(root, 'firmware', 'test');
mkdirSync(fdir, { recursive: true });
writeFileSync(join(fdir, 'vectors.h'), c);
console.log(`wrote ${crcCases.length} crc, ${containerCases.length} container, ${receiver.steps.length} receiver vectors`);
