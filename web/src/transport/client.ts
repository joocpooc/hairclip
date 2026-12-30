// Protocol client: request/response matching, MORE handling, uploads. Transport-agnostic.
import {
  enc, dec, St, Err, parseStatus, sendChunks, TransferError, LIST_PAGE,
  type StatusMsg, type Info, type DeviceSettings, type Playlist,
} from '../core/protocol';
import { crc32 } from '../core/crc32';
import { LinkError, type Transport } from './transport';

export class ClipError extends Error {
  constructor(message: string, readonly code = 0) { super(message); }
}

const FRIENDLY: Record<number, string> = {
  [Err.NoSpace]: 'Your clip is full. Delete something in the Library, then try again.',
  [Err.TooLarge]: "That's too big for the clip. Try fewer frames or a shorter GIF.",
  [Err.BadCrc]: 'The picture got scrambled on the way. Please try again.',
  [Err.BadContainer]: "The clip didn't understand that file. Try making it again.",
  [Err.Timeout]: 'The connection was too slow. Move your phone closer and try again.',
  [Err.Busy]: 'The clip is busy. Try again in a moment.',
  [Err.NotFound]: "That isn't on the clip any more.",
  [Err.Io]: "The clip couldn't save that. Try again, or restart the clip.",
};
export const friendlyError = (e: unknown): string => {
  if (e instanceof ClipError || e instanceof LinkError) return e.message;
  if (e instanceof TransferError) {
    if (e.reason === 'cancelled') return 'Cancelled.';
    if (e.reason === 'device') return FRIENDLY[e.code] ?? 'Something went wrong on the clip.';
    return 'Lost touch with your clip. Move closer and try again.';
  }
  return 'Something went wrong. Please try again.';
};

export class ClipClient {
  private nextReq = 1;
  private pending = new Map<number, { resolve: (m: StatusMsg) => void; reject: (e: Error) => void; timer: number }>();
  private xferQueue: StatusMsg[] = [];
  private xferWaiter: ((m: StatusMsg | null) => void) | null = null;
  private closed = false;
  info: Info | null = null;
  onShowing: ((id: number) => void) | null = null;
  onClose: (() => void) | null = null;

  constructor(readonly transport: Transport) {
    transport.onNotify = (b) => void this.handle(b);
    transport.onDisconnect = () => this.fail(new LinkError('lost', 'Lost connection to your clip.'));
  }

  async connect() {
    await this.transport.connect();
    this.info = await this.hello();
  }
  async disconnect() { this.closed = true; await this.transport.disconnect(); this.fail(new LinkError('lost', 'Disconnected.')); }

  private fail(e: Error) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(e); }
    this.pending.clear();
    this.xferWaiter?.(null);
    this.xferWaiter = null;
    if (!this.closed) { this.closed = true; }
    this.onClose?.();
  }

  private async handle(raw: Uint8Array) {
    let m: StatusMsg;
    try {
      m = parseStatus(raw);
      if (m.type === St.More) m = parseStatus(await this.transport.readStatus());
    } catch { return; }
    if (m.reqId !== 0) {
      const p = this.pending.get(m.reqId);
      if (!p) return;
      this.pending.delete(m.reqId);
      clearTimeout(p.timer);
      if (m.type === St.Error) {
        const { code } = dec.error(m.body);
        p.reject(new ClipError(FRIENDLY[code] ?? 'Something went wrong on the clip.', code));
      } else p.resolve(m);
      return;
    }
    if (m.type === St.Showing) { this.onShowing?.(dec.u32(m.body)); return; }
    if (m.type === St.Ack || m.type === St.Nak || m.type === St.Error) {
      if (this.xferWaiter) { const w = this.xferWaiter; this.xferWaiter = null; w(m); } else this.xferQueue.push(m);
    }
  }

  private async request(build: (id: number) => Uint8Array, expect: number, timeoutMs = 6000): Promise<StatusMsg> {
    const id = this.nextReq;
    this.nextReq = (this.nextReq % 255) + 1;
    const msg = new Promise<StatusMsg>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new ClipError('The clip took too long to answer. Move closer and try again.', Err.Timeout));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    try {
      await this.transport.writeControl(build(id));
    } catch {
      this.pending.get(id) && clearTimeout(this.pending.get(id)!.timer);
      this.pending.delete(id);
      throw new LinkError('lost', 'Lost connection to your clip.');
    }
    const m = await msg;
    if (m.type !== expect) throw new ClipError('The clip sent an unexpected reply.');
    return m;
  }

  async hello() { return (this.info = dec.info((await this.request(enc.hello, St.Info)).body)); }
  async list() {
    const items: { id: number; size: number }[] = [];
    let total = Infinity;
    while (items.length < total) {
      const page = dec.list((await this.request((id) => enc.list(id, items.length), St.List)).body);
      total = page.total;
      if (!page.items.length) break;
      items.push(...page.items);
      if (page.items.length < LIST_PAGE && items.length < total) break;
    }
    return items;
  }
  async remove(itemId: number) { await this.request((id) => enc.del(id, itemId), St.Ok); }
  async show(itemId: number) { await this.request((id) => enc.show(id, itemId), St.Ok); }
  async setPlaylist(p: Playlist) { await this.request((id) => enc.setPlaylist(id, p), St.Ok); }
  async getSettings() { return dec.settings((await this.request(enc.getSettings, St.Settings)).body); }
  async setSettings(s: DeviceSettings) { return dec.settings((await this.request((id) => enc.setSettings(id, s), St.Settings)).body); }
  async sleep() { await this.request(enc.sleep, St.Ok); }

  async upload(itemId: number, bytes: Uint8Array, opts: { onProgress?: (sent: number, total: number) => void; signal?: AbortSignal } = {}) {
    const crc = crc32(bytes);
    this.xferQueue = [];
    const params = dec.uploadReady((await this.request((id) => enc.beginUpload(id, itemId, bytes.length, crc), St.UploadReady)).body);
    try {
      await sendChunks(bytes, params, {
        write: (c) => this.transport.writeData(c),
        nextEvent: (timeoutMs) => {
          const q = this.xferQueue.shift();
          if (q || timeoutMs === 0) return Promise.resolve(q ?? null);
          if (this.closed) return Promise.resolve(null);
          return new Promise((resolve) => {
            const t = setTimeout(() => { this.xferWaiter = null; resolve(null); }, timeoutMs);
            this.xferWaiter = (m) => { clearTimeout(t); resolve(m); };
          });
        },
      }, { signal: opts.signal, onProgress: opts.onProgress });
      if (this.closed) throw new LinkError('lost', 'Lost connection to your clip.');
      // The clip re-reads and checks the whole file before replacing anything.
      await this.request(enc.endUpload, St.Ok, 20000);
    } catch (e) {
      if (!this.closed) await this.request(enc.cancel, St.Ok).catch(() => {});
      if (this.closed && !(e instanceof TransferError && e.reason === 'cancelled')) throw new LinkError('lost', 'Lost connection to your clip. Nothing on it was changed.');
      throw e;
    }
  }
}
