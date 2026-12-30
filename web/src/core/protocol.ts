// BLE protocol, documented in PROTOCOL.md. Mirrors firmware/src/protocol.h.
export const PROTO_VERSION = 1;

export const SERVICE_UUID = '6a1c0001-5e1f-4c1b-9d4a-8f7d2c3b0001';
export const CONTROL_UUID = '6a1c0002-5e1f-4c1b-9d4a-8f7d2c3b0001';
export const DATA_UUID = '6a1c0003-5e1f-4c1b-9d4a-8f7d2c3b0001';
export const STATUS_UUID = '6a1c0004-5e1f-4c1b-9d4a-8f7d2c3b0001';

export const Op = {
  Hello: 0x01, BeginUpload: 0x10, EndUpload: 0x11, Cancel: 0x12,
  List: 0x20, Delete: 0x21, Show: 0x22, SetPlaylist: 0x23,
  GetSettings: 0x30, SetSettings: 0x31, Sleep: 0x32,
} as const;

export const St = {
  Ok: 0x80, Error: 0x81, Info: 0x82, UploadReady: 0x83, List: 0x84, Settings: 0x85, Showing: 0x86,
  Ack: 0x90, Nak: 0x91, More: 0xfe,
} as const;

export const Err = {
  BadRequest: 1, Busy: 2, NoSpace: 3, TooLarge: 4, BadCrc: 5, BadContainer: 6, NotFound: 7,
  Timeout: 8, NoUpload: 9, Io: 10, Unsupported: 11,
} as const;

export const MAX_CONTROL_LEN = 512;
export const MAX_PLAYLIST = 100;
export const LIST_PAGE = 60;

export interface Info {
  proto: number; fw: string; mtu: number; pairing: boolean;
  storageTotal: number; storageFree: number; batteryMv: number; itemCount: number; currentId: number;
}
export interface DeviceSettings { brightness: number; landscape: boolean; flip: boolean; sleepMin: number }
export interface Playlist { ids: number[]; durationS: number; shuffle: boolean }
export interface UploadParams { maxPayload: number; window: number; ackEvery: number }
export interface ListPage { total: number; start: number; items: { id: number; size: number }[] }

export interface StatusMsg { type: number; reqId: number; body: Uint8Array }

// ---- byte helpers ----
class W {
  private a: number[] = [];
  u8(v: number) { this.a.push(v & 255); return this; }
  u16(v: number) { this.a.push(v & 255, (v >>> 8) & 255); return this; }
  u32(v: number) { this.a.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); return this; }
  bytes() { return Uint8Array.from(this.a); }
}
export class R {
  private dv: DataView; o = 0;
  constructor(private b: Uint8Array) { this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  get left() { return this.b.length - this.o; }
  private need(n: number) { if (this.o + n > this.b.length) throw new RangeError('short message'); }
  u8() { this.need(1); return this.b[this.o++]; }
  u16() { this.need(2); const v = this.dv.getUint16(this.o, true); this.o += 2; return v; }
  u32() { this.need(4); const v = this.dv.getUint32(this.o, true); this.o += 4; return v; }
}

export const ctrl = (op: number, reqId: number, body?: (w: W) => void) => {
  const w = new W().u8(op).u8(reqId);
  body?.(w);
  return w.bytes();
};
export const status = (type: number, reqId: number, body?: (w: W) => void) => {
  const w = new W().u8(type).u8(reqId);
  body?.(w);
  return w.bytes();
};
export const parseStatus = (b: Uint8Array): StatusMsg => {
  if (b.length < 2) throw new RangeError('short status');
  return { type: b[0], reqId: b[1], body: b.subarray(2) };
};

// ---- command builders (app side) ----
export const enc = {
  hello: (id: number) => ctrl(Op.Hello, id),
  beginUpload: (id: number, itemId: number, size: number, crc: number) =>
    ctrl(Op.BeginUpload, id, (w) => w.u32(itemId).u32(size).u32(crc)),
  endUpload: (id: number) => ctrl(Op.EndUpload, id),
  cancel: (id: number) => ctrl(Op.Cancel, id),
  list: (id: number, start: number) => ctrl(Op.List, id, (w) => w.u16(start)),
  del: (id: number, itemId: number) => ctrl(Op.Delete, id, (w) => w.u32(itemId)),
  show: (id: number, itemId: number) => ctrl(Op.Show, id, (w) => w.u32(itemId)),
  setPlaylist: (id: number, p: Playlist) => {
    if (p.ids.length > MAX_PLAYLIST) throw new RangeError('playlist too long');
    return ctrl(Op.SetPlaylist, id, (w) => { w.u16(p.durationS).u8(p.shuffle ? 1 : 0).u8(p.ids.length); p.ids.forEach((x) => w.u32(x)); });
  },
  getSettings: (id: number) => ctrl(Op.GetSettings, id),
  setSettings: (id: number, s: DeviceSettings) => ctrl(Op.SetSettings, id, (w) => writeSettings(w, s)),
  sleep: (id: number) => ctrl(Op.Sleep, id),
};

export function writeSettings(w: W, s: DeviceSettings) {
  w.u8(s.brightness).u8(s.landscape ? 1 : 0).u8(s.flip ? 1 : 0).u16(s.sleepMin);
}
export const readSettings = (r: R): DeviceSettings =>
  ({ brightness: r.u8(), landscape: r.u8() === 1, flip: r.u8() === 1, sleepMin: r.u16() });

// ---- status builders (device side, used by the simulator) ----
export const st = {
  ok: (id: number) => status(St.Ok, id),
  error: (id: number, code: number, sub = 0) => status(St.Error, id, (w) => w.u8(code).u8(sub)),
  info: (id: number, i: Info) => status(St.Info, id, (w) => {
    const [a, b, c] = i.fw.split('.').map(Number);
    w.u8(i.proto).u8(a).u8(b).u8(c).u16(i.mtu).u8(i.pairing ? 1 : 0)
      .u32(i.storageTotal).u32(i.storageFree).u16(i.batteryMv).u16(i.itemCount).u32(i.currentId);
  }),
  uploadReady: (id: number, p: UploadParams) => status(St.UploadReady, id, (w) => w.u16(p.maxPayload).u8(p.window).u8(p.ackEvery)),
  list: (id: number, p: ListPage) => status(St.List, id, (w) => {
    w.u16(p.total).u16(p.start).u8(p.items.length);
    p.items.forEach((x) => w.u32(x.id).u32(x.size));
  }),
  settings: (id: number, s: DeviceSettings) => status(St.Settings, id, (w) => writeSettings(w, s)),
  showing: (itemId: number) => status(St.Showing, 0, (w) => w.u32(itemId)),
  ack: (seq: number) => status(St.Ack, 0, (w) => w.u16(seq)),
  nak: (seq: number) => status(St.Nak, 0, (w) => w.u16(seq)),
};

// ---- status decoders (app side) ----
export const dec = {
  info: (b: Uint8Array): Info => {
    const r = new R(b);
    const proto = r.u8();
    const fw = `${r.u8()}.${r.u8()}.${r.u8()}`;
    return { proto, fw, mtu: r.u16(), pairing: r.u8() === 1, storageTotal: r.u32(), storageFree: r.u32(), batteryMv: r.u16(), itemCount: r.u16(), currentId: r.u32() };
  },
  uploadReady: (b: Uint8Array): UploadParams => { const r = new R(b); return { maxPayload: r.u16(), window: r.u8(), ackEvery: r.u8() }; },
  list: (b: Uint8Array): ListPage => {
    const r = new R(b);
    const total = r.u16(), start = r.u16(), n = r.u8();
    const items = [];
    for (let i = 0; i < n; i++) items.push({ id: r.u32(), size: r.u32() });
    return { total, start, items };
  },
  settings: (b: Uint8Array) => readSettings(new R(b)),
  error: (b: Uint8Array) => { const r = new R(b); return { code: r.u8(), sub: r.left ? r.u8() : 0 }; },
  seq: (b: Uint8Array) => new R(b).u16(),
  u32: (b: Uint8Array) => new R(b).u32(),
};

// ---- chunk framing ----
export function makeChunk(data: Uint8Array, index: number, maxPayload: number): Uint8Array {
  const start = index * maxPayload;
  const payload = data.subarray(start, Math.min(start + maxPayload, data.length));
  const out = new Uint8Array(2 + payload.length);
  out[0] = index & 255;
  out[1] = (index >>> 8) & 255;
  out.set(payload, 2);
  return out;
}
export const chunkCount = (size: number, maxPayload: number) => Math.ceil(size / maxPayload);

/** Resolve a 16-bit wire sequence to an absolute index near `base`. */
export const resolveSeq = (seq16: number, base: number) => base + ((seq16 - (base & 0xffff)) & 0xffff);

// ---- device-side receiver (mirrored by firmware/src/receiver.cpp) ----
export type RxResult =
  | { kind: 'append'; payload: Uint8Array; reply?: Uint8Array }
  | { kind: 'reply'; reply: Uint8Array }
  | { kind: 'ignore' }
  | { kind: 'error'; code: number };

export class UploadReceiver {
  expected = 0;
  received = 0;
  private nakSent = false;
  constructor(readonly size: number, readonly maxPayload: number, readonly ackEvery: number) {}
  get complete() { return this.received === this.size; }

  onChunk(chunk: Uint8Array): RxResult {
    if (chunk.length < 3) return { kind: 'error', code: Err.BadRequest };
    const seq = chunk[0] | (chunk[1] << 8);
    const exp = this.expected & 0xffff;
    if (seq !== exp) {
      const ahead = ((seq - exp) & 0xffff) < 0x8000;
      if (ahead && !this.nakSent) { this.nakSent = true; return { kind: 'reply', reply: st.nak(exp) }; }
      // A duplicate we already have means the sender missed an ACK: re-ACK so it can move on.
      if (!ahead) return { kind: 'reply', reply: st.ack(exp) };
      return { kind: 'ignore' };
    }
    const n = chunk.length - 2;
    const remaining = this.size - this.received;
    // Every chunk but the last must be exactly maxPayload, so offsets stay index * maxPayload.
    if (n > this.maxPayload || n > remaining || (n < this.maxPayload && n !== remaining))
      return { kind: 'error', code: Err.BadRequest };
    this.received += n;
    this.expected++;
    this.nakSent = false;
    const ack = this.expected % this.ackEvery === 0 || this.complete;
    return { kind: 'append', payload: chunk.subarray(2), reply: ack ? st.ack(this.expected & 0xffff) : undefined };
  }
}

// ---- app-side sender ----
export class TransferError extends Error {
  constructor(readonly reason: 'timeout' | 'cancelled' | 'device' | 'link', message: string, readonly code = 0) { super(message); }
}

export interface SenderIO {
  write(chunk: Uint8Array): Promise<void>;
  /** Resolves with the next ACK/NAK status, or null after timeoutMs. */
  nextEvent(timeoutMs: number): Promise<StatusMsg | null>;
}

export async function sendChunks(
  data: Uint8Array, p: UploadParams, io: SenderIO,
  opts: { signal?: AbortSignal; onProgress?: (sent: number, total: number) => void; ackTimeoutMs?: number; maxRetries?: number } = {},
): Promise<void> {
  const total = chunkCount(data.length, p.maxPayload);
  const ackTimeout = opts.ackTimeoutMs ?? 3000;
  const maxRetries = opts.maxRetries ?? 3;
  let acked = 0, next = 0, retries = 0;
  const check = () => { if (opts.signal?.aborted) throw new TransferError('cancelled', 'Cancelled'); };

  while (acked < total) {
    check();
    if (next < total && next - acked < p.window) {
      await io.write(makeChunk(data, next, p.maxPayload));
      next++;
      // Drain any events that arrived without blocking.
      const ev = await io.nextEvent(0);
      if (ev) apply(ev);
      continue;
    }
    const ev = await io.nextEvent(ackTimeout);
    if (!ev) {
      if (++retries > maxRetries) throw new TransferError('timeout', 'The clip stopped answering');
      next = acked;
      continue;
    }
    apply(ev);
  }
  opts.onProgress?.(data.length, data.length);

  function apply(ev: StatusMsg) {
    if (ev.type !== St.Ack && ev.type !== St.Nak) {
      if (ev.type === St.Error) { const e = dec.error(ev.body); throw new TransferError('device', 'Device error', e.code); }
      return;
    }
    const abs = resolveSeq(dec.seq(ev.body), acked);
    if (abs > next) return; // stale or bogus
    if (abs > acked) { acked = abs; retries = 0; }
    if (ev.type === St.Nak) next = abs;
    opts.onProgress?.(Math.min(acked * p.maxPayload, data.length), data.length);
  }
}
