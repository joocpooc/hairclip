// Simulated clip: a TypeScript model of the firmware's behaviour (firmware/src/*). It speaks the
// real byte protocol, validates uploads the same way, keeps its "flash" in IndexedDB, and draws
// its screen through the same Player the previews use.
import {
  Op, Err, st, R, UploadReceiver, MAX_PLAYLIST, LIST_PAGE, PROTO_VERSION,
  type DeviceSettings, type Playlist,
} from '../core/protocol';
import { crc32 } from '../core/crc32';
import { parseContainer } from '../core/container';
import { MAX_FILE_BYTES, HEADER_SIZE } from '../core/constants';
import { db } from '../store/db';
import type { ClipView } from '../ui/clip';

export const FW_VERSION = '1.0.0';
const STORAGE_TOTAL = 13_500_416; // littlefs partition size (firmware/partitions.csv)
const BLOCK = 4096;
const MTU = 247;
const BLE_WINDOW_MS = 3 * 60_000;
const UPLOAD_IDLE_MS = 15_000;
const MAX_BRIGHTNESS = 80;
const HOLD_PAIR_MS = 5000;
const HOLD_ERASE_MS = 15_000;
const DOUBLE_MS = 350;

interface Persisted {
  items: { id: number; bytes: Uint8Array }[];
  playlist: Playlist;
  settings: DeviceSettings;
  currentId: number;
  bonded: boolean;
}
const DEFAULTS = (): Persisted => ({
  items: [], playlist: { ids: [], durationS: 0, shuffle: false },
  settings: { brightness: 40, landscape: false, flip: false, sleepMin: 0 },
  currentId: 0, bonded: false,
});

type Message = { lines: string[]; big?: boolean; until: number };

export class SimDevice {
  private s: Persisted = DEFAULTS();
  private view: ClipView | null = null;
  private notify: ((b: Uint8Array) => void) | null = null;
  private dropLink: (() => void) | null = null;
  private bleUntil = 0;
  private pairUntil = 0;
  private connected = false;
  private asleep = false;
  private passkey = '';
  private msg: Message | null = null;
  private holdStart = 0;
  private holdTimer = 0;
  private clickTimer = 0;
  private rotateTimer = 0;
  private sleepTimer = 0;
  private upload: { id: number; crc: number; rx: UploadReceiver; buf: Uint8Array; idle: number } | null = null;
  private listeners = new Set<() => void>();
  /** Debug: fraction of data chunks to drop, to exercise recovery. */
  dropRate = Number(localStorage.getItem('sim-drop') ?? 0);

  async boot() {
    const saved = await db.getKV<Persisted | null>('sim-device', null);
    this.s = saved ? { ...DEFAULTS(), ...saved } : DEFAULTS();
    this.asleep = false;
    this.bleUntil = Date.now() + BLE_WINDOW_MS;
    await this.showCurrent();
    this.applySettings();
    this.scheduleRotate();
    this.armSleep();
    this.changed();
  }

  private async save() { await db.setKV('sim-device', this.s); }
  onChange(l: () => void) { this.listeners.add(l); return () => this.listeners.delete(l); }
  private changed() { this.listeners.forEach((l) => l()); }

  get bleOn() { return !this.asleep && (this.connected || Date.now() < this.bleUntil); }
  get pairingOpen() { return !this.s.bonded || Date.now() < this.pairUntil; }
  get isAsleep() { return this.asleep; }

  attach(view: ClipView) {
    this.view = view;
    view.player.overlay = (ctx, w, h, now) => this.drawOverlay(ctx, w, h, now);
    this.applySettings();
    void this.showCurrent();
  }

  // ---------- screen ----------
  private applySettings() {
    if (!this.view) return;
    this.view.setScreen(this.s.settings.landscape, this.s.settings.flip);
    this.view.setBrightness(this.s.settings.brightness);
    this.view.setOff(this.asleep);
  }
  private async showCurrent() {
    const item = this.s.items.find((i) => i.id === this.s.currentId) ?? null;
    if (!item) this.s.currentId = 0;
    await this.view?.player.load(item?.bytes ?? null).catch(() => this.view?.player.load(null));
  }
  private say(lines: string[], ms = 2000, big = false) { this.msg = { lines, until: performance.now() + ms, big }; }

  private drawOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, now: number) {
    let lines: string[] | null = null, big = false;
    if (this.holdStart) {
      const held = Date.now() - this.holdStart;
      if (held >= HOLD_PAIR_MS) {
        const left = Math.ceil((HOLD_ERASE_MS - held) / 1000);
        lines = left > 0 ? ['Release: pair phone', `Hold: erase in ${left}`] : ['Erasing…'];
      }
    } else if (this.passkey) { lines = ['Pairing code', this.passkey]; big = true; }
    else if (this.msg && now < this.msg.until) { lines = this.msg.lines; big = !!this.msg.big; }
    if (!lines) return;
    ctx.fillStyle = 'rgba(0,0,0,0.78)';
    ctx.fillRect(0, h / 2 - 44, w, 88);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => {
      const isBig = big && i === 1;
      ctx.font = isBig ? 'bold 30px ui-monospace, monospace' : '14px system-ui, sans-serif';
      ctx.fillText(l, w / 2, h / 2 + (i - (lines!.length - 1) / 2) * (isBig ? 36 : 22));
    });
  }

  // ---------- button ----------
  buttonDown() {
    if (this.asleep) { void this.wake(); return; }
    this.holdStart = Date.now();
    this.holdTimer = window.setInterval(() => {
      if (Date.now() - this.holdStart >= HOLD_ERASE_MS) { this.holdStart = 0; clearInterval(this.holdTimer); void this.factoryReset(); }
    }, 100);
  }
  buttonUp() {
    if (!this.holdStart) return;
    const held = Date.now() - this.holdStart;
    this.holdStart = 0;
    clearInterval(this.holdTimer);
    this.armSleep();
    if (held >= HOLD_PAIR_MS) { this.openPairing(); return; }
    if (this.clickTimer) {
      clearTimeout(this.clickTimer);
      this.clickTimer = 0;
      this.bleUntil = Date.now() + BLE_WINDOW_MS;
      this.say(['Bluetooth on', 'for 3 minutes']);
      this.changed();
    } else {
      this.clickTimer = window.setTimeout(() => { this.clickTimer = 0; void this.next(); }, DOUBLE_MS);
    }
  }
  private openPairing() {
    this.pairUntil = Date.now() + BLE_WINDOW_MS;
    this.bleUntil = this.pairUntil;
    this.say(['Pairing mode', 'Connect from the app'], 4000);
    this.changed();
  }

  private playOrder(): number[] {
    const ids = this.s.items.map((i) => i.id);
    const pl = this.s.playlist.ids.filter((id) => ids.includes(id));
    return pl.length ? pl : ids;
  }
  private async next(random = false) {
    const order = this.playOrder();
    if (!order.length) return;
    let idx = order.indexOf(this.s.currentId);
    if (random && order.length > 1) { let n; do n = Math.floor(Math.random() * order.length); while (n === idx); idx = n; }
    else idx = (idx + 1) % order.length;
    await this.setCurrent(order[idx]);
  }
  private async setCurrent(id: number) {
    this.s.currentId = id;
    await this.save();
    await this.showCurrent();
    this.notify?.(st.showing(id));
    this.scheduleRotate();
    this.changed();
  }
  private scheduleRotate() {
    clearTimeout(this.rotateTimer);
    const p = this.s.playlist;
    if (this.asleep || p.durationS <= 0 || this.playOrder().length < 2) return;
    this.rotateTimer = window.setTimeout(() => void this.next(p.shuffle), p.durationS * 1000);
  }
  private armSleep() {
    clearTimeout(this.sleepTimer);
    if (this.s.settings.sleepMin > 0 && !this.asleep)
      this.sleepTimer = window.setTimeout(() => void this.goToSleep(), this.s.settings.sleepMin * 60_000);
  }
  private async goToSleep() {
    this.asleep = true;
    this.passkey = '';
    clearTimeout(this.rotateTimer);
    this.applySettings();
    this.dropLink?.();
    this.changed();
  }
  /** Deep-sleep wake is a reboot on the real clip. */
  private async wake() { await this.boot(); }

  private async factoryReset() {
    this.s = DEFAULTS();
    this.upload = null;
    await this.save();
    this.dropLink?.();
    this.say(['Erased', 'Ready to pair'], 3000);
    await this.boot();
  }

  // ---------- link ----------
  /** Phone connects. Resolves when the link is encrypted and authenticated. */
  async connect(notify: (b: Uint8Array) => void, dropLink: () => void, askPasskey: (onClip: string) => Promise<string | null>) {
    if (!this.bleOn) throw Object.assign(new Error('asleep'), { reason: 'asleep' });
    if (!this.s.bonded) {
      if (!this.pairingOpen) throw Object.assign(new Error('rejected'), { reason: 'rejected' });
      this.passkey = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
      const entered = await askPasskey(this.passkey);
      const ok = entered === this.passkey;
      this.passkey = '';
      if (!ok) throw Object.assign(new Error('pairing'), { reason: entered === null ? 'cancelled' : 'pairing' });
      this.s.bonded = true;
      this.pairUntil = 0;
      await this.save();
      this.say(['Paired!'], 2000);
    }
    this.connected = true;
    this.notify = notify;
    this.dropLink = dropLink;
    this.armSleep();
    this.changed();
  }
  disconnect() {
    this.connected = false;
    this.notify = null;
    this.dropLink = null;
    this.upload = null;
    if (Date.now() > this.bleUntil) this.bleUntil = Date.now(); // Bluetooth goes back to sleep
    this.changed();
  }

  private reply(b: Uint8Array) {
    const n = this.notify;
    if (n) setTimeout(() => n(b), 3);
  }

  private used() { return this.s.items.reduce((s, i) => s + Math.ceil(i.bytes.length / BLOCK) * BLOCK + BLOCK, 0); }
  private free() { return Math.max(0, STORAGE_TOTAL - this.used() - 8 * BLOCK); }

  async onControl(b: Uint8Array) {
    if (!this.connected) return;
    this.armSleep();
    if (b.length < 2) return;
    const op = b[0], id = b[1];
    const r = new R(b.subarray(2));
    const bad = () => this.reply(st.error(id, Err.BadRequest));
    try {
      switch (op) {
        case Op.Hello:
          return this.reply(st.info(id, {
            proto: PROTO_VERSION, fw: FW_VERSION, mtu: MTU, pairing: this.pairingOpen,
            storageTotal: STORAGE_TOTAL, storageFree: this.free(), batteryMv: 3920,
            itemCount: this.s.items.length, currentId: this.s.currentId,
          }));
        case Op.BeginUpload: {
          const itemId = r.u32(), size = r.u32(), crc = r.u32();
          if (itemId === 0 || itemId === 0xffffffff || size < HEADER_SIZE) return bad();
          if (size > MAX_FILE_BYTES) return this.reply(st.error(id, Err.TooLarge));
          const existing = this.s.items.find((i) => i.id === itemId)?.bytes.length ?? 0;
          if (size + 2 * BLOCK > this.free() + existing) return this.reply(st.error(id, Err.NoSpace));
          const maxPayload = Math.min(MTU - 3 - 2, 510);
          this.upload = { id: itemId, crc, rx: new UploadReceiver(size, maxPayload, 4), buf: new Uint8Array(size), idle: Date.now() };
          this.watchUpload();
          return this.reply(st.uploadReady(id, { maxPayload, window: 8, ackEvery: 4 }));
        }
        case Op.EndUpload: {
          const u = this.upload;
          this.upload = null;
          if (!u || !u.rx.complete) return this.reply(st.error(id, Err.NoUpload));
          if (crc32(u.buf) !== u.crc) return this.reply(st.error(id, Err.BadCrc));
          const p = parseContainer(u.buf);
          if (!p.ok) return this.reply(st.error(id, Err.BadContainer, p.error));
          // "Atomic replace": the old version stays until this point.
          const i = this.s.items.findIndex((x) => x.id === u.id);
          if (i >= 0) this.s.items[i] = { id: u.id, bytes: u.buf }; else this.s.items.push({ id: u.id, bytes: u.buf });
          this.reply(st.ok(id));
          await this.setCurrent(u.id);
          return;
        }
        case Op.Cancel: this.upload = null; return this.reply(st.ok(id));
        case Op.List: {
          const start = r.u16();
          const page = this.s.items.slice(start, start + LIST_PAGE).map((x) => ({ id: x.id, size: x.bytes.length }));
          return this.reply(st.list(id, { total: this.s.items.length, start, items: page }));
        }
        case Op.Delete: {
          const itemId = r.u32();
          const i = this.s.items.findIndex((x) => x.id === itemId);
          if (i < 0) return this.reply(st.error(id, Err.NotFound));
          this.s.items.splice(i, 1);
          this.s.playlist.ids = this.s.playlist.ids.filter((x) => x !== itemId);
          if (this.s.currentId === itemId) { this.s.currentId = this.playOrder()[0] ?? 0; await this.showCurrent(); this.notify?.(st.showing(this.s.currentId)); }
          await this.save();
          this.changed();
          return this.reply(st.ok(id));
        }
        case Op.Show: {
          const itemId = r.u32();
          if (!this.s.items.some((x) => x.id === itemId)) return this.reply(st.error(id, Err.NotFound));
          this.reply(st.ok(id));
          await this.setCurrent(itemId);
          return;
        }
        case Op.SetPlaylist: {
          const durationS = r.u16(), shuffle = r.u8() === 1, n = r.u8();
          if (n > MAX_PLAYLIST || r.left !== n * 4) return bad();
          const ids = Array.from({ length: n }, () => r.u32());
          this.s.playlist = { ids, durationS, shuffle };
          await this.save();
          this.scheduleRotate();
          return this.reply(st.ok(id));
        }
        case Op.GetSettings: return this.reply(st.settings(id, this.s.settings));
        case Op.SetSettings: {
          const brightness = r.u8(), landscape = r.u8(), flip = r.u8(), sleepMin = r.u16();
          if (landscape > 1 || flip > 1 || sleepMin > 720) return bad();
          this.s.settings = { brightness: Math.max(5, Math.min(MAX_BRIGHTNESS, brightness)), landscape: landscape === 1, flip: flip === 1, sleepMin };
          await this.save();
          this.applySettings();
          this.armSleep();
          return this.reply(st.settings(id, this.s.settings));
        }
        case Op.Sleep:
          this.reply(st.ok(id));
          setTimeout(() => void this.goToSleep(), 300);
          return;
        default:
          return this.reply(st.error(id, Err.Unsupported));
      }
    } catch {
      return bad(); // short / malformed message
    }
  }

  onData(chunk: Uint8Array) {
    const u = this.upload;
    if (!this.connected || !u) return;
    if (this.dropRate && Math.random() < this.dropRate) return;
    u.idle = Date.now();
    const res = u.rx.onChunk(chunk);
    if (res.kind === 'append') {
      u.buf.set(res.payload, u.rx.received - res.payload.length);
      if (res.reply) this.reply(res.reply);
    } else if (res.kind === 'reply') this.reply(res.reply);
    else if (res.kind === 'error') { this.upload = null; this.reply(st.error(0, res.code)); }
  }

  private watchUpload() {
    const check = () => {
      const u = this.upload;
      if (!u) return;
      if (Date.now() - u.idle > UPLOAD_IDLE_MS) { this.upload = null; this.reply(st.error(0, Err.Timeout)); return; }
      setTimeout(check, 1000);
    };
    setTimeout(check, 1000);
  }
}

export const simDevice = new SimDevice();
