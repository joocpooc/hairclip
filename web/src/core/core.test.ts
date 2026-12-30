import { describe, it, expect } from 'vitest';
import vectors from '../../../shared/test-vectors/vectors.json';
import { crc32 } from './crc32';
import { parseContainer, encodeContainer, containerErrorName, ContainerError } from './container';
import { Kind, Codec } from './constants';
import { rotatesOn } from '../render/player';
import {
  makeChunk, UploadReceiver, sendChunks, parseStatus, St, resolveSeq, enc, dec, st, Op, type StatusMsg,
} from './protocol';

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const toHex = (u: Uint8Array) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');

describe('crc32 (shared vectors)', () => {
  for (const v of vectors.crc32) it(v.name, () => expect(crc32(fromHex(v.hex))).toBe(v.crc));
  it('is incremental', () => {
    const d = fromHex(vectors.crc32.find((v) => v.name === 'seq-1000')!.hex);
    expect(crc32(d.subarray(300), crc32(d.subarray(0, 300)))).toBe(crc32(d));
  });
});

describe('container (shared vectors)', () => {
  for (const v of vectors.container) {
    it(v.name, () => {
      const r = parseContainer(fromHex(v.hex));
      expect(r.ok ? 'Ok' : containerErrorName(r.error)).toBe(v.expect);
    });
  }
  it('encode → parse round trip', () => {
    const jpg = (n: number) => Uint8Array.from([0xff, 0xd8, 0xff, ...new Array(n).fill(7)]);
    const bytes = encodeContainer(
      { kind: Kind.Anim, codec: Codec.Jpeg, loop: true, width: 172, height: 320, frameCount: 2, scrollSpeed: 0, bg565: 0xf800 },
      [{ data: jpg(10), durationMs: 50 }, { data: jpg(20), durationMs: 70 }],
    );
    const r = parseContainer(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.header).toMatchObject({ kind: 1, codec: 1, width: 172, height: 320, frameCount: 2, bg565: 0xf800, loop: true });
    expect(r.frames.map((f) => f.durationMs)).toEqual([50, 70]);
    expect(bytes[r.frames[1].offset + 3]).toBe(7);
  });
  it('rotate flag (sideways) round-trips and decides when the clip turns an item', () => {
    const v = vectors.container.find((c) => c.name === 'ok-scroll-landscape-rotate')!;
    const r = parseContainer(fromHex(v.hex));
    if (!r.ok) throw new Error('vector should parse');
    expect(r.header).toMatchObject({ rotate: true, loop: true, height: 172 });
    expect(rotatesOn(r.header, false)).toBe(true); // wide strip on a tall clip: turned
    expect(rotatesOn(r.header, true)).toBe(false); // already matches a wide clip
    expect(rotatesOn({ ...r.header, rotate: false }, false)).toBe(false); // no flag: letterboxed
    const re = encodeContainer(r.header, [{ data: fromHex(v.hex).subarray(r.frames[0].offset), durationMs: r.frames[0].durationMs }]);
    expect(toHex(re)).toBe(v.hex);
  });
  it('the vector generator matches the encoder byte for byte', () => {
    const v = vectors.container.find((c) => c.name === 'ok-still-portrait-jpeg')!;
    const parsed = parseContainer(fromHex(v.hex));
    if (!parsed.ok) throw new Error();
    const frame = fromHex(v.hex).subarray(parsed.frames[0].offset);
    const re = encodeContainer(parsed.header, [{ data: frame, durationMs: 1000 }]);
    expect(toHex(re)).toBe(v.hex);
  });
  it('rejects files over the size cap', () => {
    const r = parseContainer(new Uint8Array(2 * 1024 * 1024 + 1));
    expect(r.ok ? 0 : r.error).toBe(ContainerError.TooLarge);
  });
});

describe('chunking (shared vectors)', () => {
  const { dataHex, maxPayload, chunks } = vectors.chunking;
  it('frames chunks', () => {
    const d = fromHex(dataHex);
    chunks.forEach((c, i) => expect(toHex(makeChunk(d, i, maxPayload))).toBe(c));
  });
  it('receiver script', () => {
    const r = vectors.receiver;
    const rx = new UploadReceiver(r.size, r.maxPayload, r.ackEvery);
    for (const s of r.steps) {
      const res = rx.onChunk(fromHex(s.in));
      let got: string;
      if (res.kind === 'append') got = res.reply ? `append+${toHex(res.reply)}` : 'append';
      else if (res.kind === 'reply') got = `reply:${toHex(res.reply)}`;
      else if (res.kind === 'error') got = `error:${res.code}`;
      else got = 'ignore';
      expect(got).toBe(s.expect);
    }
    expect(rx.complete).toBe(true);
  });
  it('resolves wrapped sequence numbers', () => {
    expect(resolveSeq(2, 65534)).toBe(65538);
    expect(resolveSeq(65535, 65534)).toBe(65535);
  });
});

/** Simulated lossy link: sender ↔ UploadReceiver. */
async function runTransfer(size: number, opts: { dropEvery?: number; dropAcks?: number; maxPayload?: number } = {}) {
  const data = Uint8Array.from({ length: size }, (_, i) => (i * 31) & 255);
  const p = { maxPayload: opts.maxPayload ?? 20, window: 8, ackEvery: 4 };
  const rx = new UploadReceiver(size, p.maxPayload, p.ackEvery);
  const got: number[] = [];
  const queue: StatusMsg[] = [];
  let writes = 0, acksDropped = 0;
  await sendChunks(data, p, {
    async write(chunk) {
      writes++;
      if (opts.dropEvery && writes % opts.dropEvery === 0) return; // lost in the air
      const r = rx.onChunk(chunk);
      if (r.kind === 'append') got.push(...r.payload);
      const reply = r.kind === 'append' ? r.reply : r.kind === 'reply' ? r.reply : undefined;
      if (reply) {
        if (opts.dropAcks && acksDropped < opts.dropAcks) { acksDropped++; return; }
        queue.push(parseStatus(reply));
      }
    },
    async nextEvent() { return queue.shift() ?? null; },
  }, { ackTimeoutMs: 0, maxRetries: 50 });
  return { data, got: Uint8Array.from(got), writes };
}

describe('transfer over a lossy link', () => {
  it('clean link', async () => {
    const { data, got } = await runTransfer(1000);
    expect(toHex(got)).toBe(toHex(data));
  });
  it('recovers from dropped chunks (NAK)', async () => {
    const { data, got } = await runTransfer(3001, { dropEvery: 7 });
    expect(toHex(got)).toBe(toHex(data));
  });
  it('recovers from lost ACKs (timeout)', async () => {
    const { data, got } = await runTransfer(500, { dropAcks: 3 });
    expect(toHex(got)).toBe(toHex(data));
  });
  it('wraps 16-bit sequence numbers', async () => {
    const { data, got } = await runTransfer(70_000, { maxPayload: 1 });
    expect(got.length).toBe(data.length);
    expect(crc32(got)).toBe(crc32(data));
  });
  it('gives up after max retries', async () => {
    const io = { write: async () => {}, nextEvent: async () => null };
    await expect(sendChunks(new Uint8Array(100), { maxPayload: 20, window: 8, ackEvery: 4 }, io, { ackTimeoutMs: 0, maxRetries: 2 }))
      .rejects.toMatchObject({ reason: 'timeout' });
  });
  it('can be cancelled', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(sendChunks(new Uint8Array(100), { maxPayload: 20, window: 8, ackEvery: 4 }, { write: async () => {}, nextEvent: async () => null }, { signal: ac.signal }))
      .rejects.toMatchObject({ reason: 'cancelled' });
  });
});

describe('messages', () => {
  it('round-trips info and settings', () => {
    const info = { proto: 1, fw: '1.2.3', mtu: 247, pairing: true, storageTotal: 13_000_000, storageFree: 9_000_000, batteryMv: 3900, itemCount: 5, currentId: 0xdeadbeef };
    const m = parseStatus(st.info(9, info));
    expect(m.type).toBe(St.Info);
    expect(m.reqId).toBe(9);
    expect(dec.info(m.body)).toEqual(info);
    const s = { brightness: 40, landscape: true, flip: false, sleepMin: 30 };
    expect(dec.settings(parseStatus(st.settings(1, s)).body)).toEqual(s);
  });
  it('builds control messages', () => {
    expect(toHex(enc.beginUpload(3, 0x01020304, 1000, 0xaabbccdd))).toBe('1003' + '04030201' + 'e8030000' + 'ddccbbaa');
    expect(enc.setPlaylist(1, { ids: [1, 2], durationS: 10, shuffle: true })[0]).toBe(Op.SetPlaylist);
  });
});
