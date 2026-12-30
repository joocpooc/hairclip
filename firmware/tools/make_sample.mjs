// Makes a real, decodable test item (animated PNG frames) for bench-testing the firmware
// over USB serial before Bluetooth works. No dependencies.
//   node firmware/tools/make_sample.mjs out.hcl [portrait|landscape]
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const [out = 'sample.hcl', orient = 'portrait'] = process.argv.slice(2);
const W = orient === 'landscape' ? 320 : 172, H = orient === 'landscape' ? 172 : 320;

function png(w, h, pixel) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) raw.set(pixel(x, y), y * (w * 3 + 1) + 1 + x * 3);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const N = 12;
const frames = [];
for (let f = 0; f < N; f++) {
  const cx = W / 2 + Math.cos((f / N) * Math.PI * 2) * W * 0.3, cy = H / 2 + Math.sin((f / N) * Math.PI * 2) * H * 0.3;
  frames.push(png(W, H, (x, y) => {
    const d = Math.hypot(x - cx, y - cy);
    if (d < 22) return [255, 255, 255];
    // Corner markers: red top-left, green top-right, blue bottom-left (checks orientation and colour order).
    if (x < 16 && y < 16) return [255, 0, 0];
    if (x >= W - 16 && y < 16) return [0, 255, 0];
    if (x < 16 && y >= H - 16) return [0, 0, 255];
    return [(x * 255) / W, (y * 255) / H, 128 + 127 * Math.sin(f / 2)];
  }));
}

const tableEnd = 32 + N * 12;
const total = tableEnd + frames.reduce((s, f) => s + f.length, 0);
const b = Buffer.alloc(total);
b.write('HCL1', 0); b[4] = 1; b[5] = 1; b[6] = 2; b[7] = 1;
b.writeUInt16LE(W, 8); b.writeUInt16LE(H, 10); b.writeUInt16LE(N, 12);
b.writeUInt32LE(crc32(b.subarray(0, 28)) >>> 0, 28);
let off = tableEnd;
frames.forEach((fr, i) => { b.writeUInt32LE(off, 32 + i * 12); b.writeUInt32LE(fr.length, 36 + i * 12); b.writeUInt16LE(100, 40 + i * 12); fr.copy(b, off); off += fr.length; });
writeFileSync(out, b);
const id = (crc32(Buffer.from(out)) >>> 0 || 1).toString(16).padStart(8, '0');
console.log(`${out}: ${total} bytes, ${N} frames ${W}x${H}`);
console.log(`serial: put ${id} ${total} ${(crc32(b) >>> 0).toString(16)}`);
console.log(`or:     py firmware/tools/serial_put.py <PORT> ${out}`);
