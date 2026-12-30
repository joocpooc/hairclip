// Holds the one connection to the clip and tells the UI when it changes.
import { ClipClient, friendlyError } from '../transport/client';
import { MockTransport } from '../transport/mock';
import type { Transport } from '../transport/transport';
import type { Info, DeviceSettings } from '../core/protocol';
import { h, sheet } from '../ui/dom';

export type ConnState = 'idle' | 'connecting' | 'ready';
const IDLE_DISCONNECT_MS = 5 * 60_000;

/** Is real Bluetooth available in this browser? */
export const hasWebBluetooth = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

class Connection {
  state: ConnState = 'idle';
  client: ClipClient | null = null;
  info: Info | null = null;
  settings: DeviceSettings | null = null;
  currentId = 0;
  lastError = '';
  simulated = true;
  private listeners = new Set<() => void>();
  private idleTimer = 0;
  private connecting: Promise<ClipClient> | null = null;

  subscribe(l: () => void) { this.listeners.add(l); return () => this.listeners.delete(l); }
  private emit() { this.listeners.forEach((l) => l()); }

  setSimulated(v: boolean) {
    if (v === this.simulated) return;
    void this.disconnect();
    this.simulated = v;
    localStorage.setItem('use-sim', v ? '1' : '0');
    this.emit();
  }

  private async makeTransport(): Promise<Transport> {
    if (!this.simulated) {
      const { BleTransport } = await import('../transport/ble');
      return new BleTransport();
    }
    return new MockTransport(askSimPasskey);
  }

  /** Connects if needed. Must be called from a tap (Web Bluetooth needs a user gesture). */
  ensure(): Promise<ClipClient> {
    if (this.client && this.state === 'ready') { this.touch(); return Promise.resolve(this.client); }
    this.connecting ??= this.doConnect().finally(() => (this.connecting = null));
    return this.connecting;
  }

  private async doConnect(): Promise<ClipClient> {
    this.state = 'connecting';
    this.lastError = '';
    this.emit();
    try {
      const c = new ClipClient(await this.makeTransport());
      c.onShowing = (id) => { this.currentId = id; this.emit(); };
      c.onClose = () => { if (this.client === c) { this.client = null; this.state = 'idle'; this.emit(); } };
      await c.connect();
      this.client = c;
      this.info = c.info;
      this.currentId = c.info?.currentId ?? 0;
      this.settings = await c.getSettings();
      this.state = 'ready';
      this.touch();
      this.emit();
      return c;
    } catch (e) {
      this.state = 'idle';
      this.lastError = friendlyError(e);
      this.emit();
      throw e;
    }
  }

  /** Re-reads storage/battery info. */
  async refresh() {
    if (!this.client) return;
    try { this.info = await this.client.hello(); this.emit(); } catch { /* reported by onClose */ }
  }

  touch() {
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => void this.disconnect(), IDLE_DISCONNECT_MS);
  }

  async disconnect() {
    clearTimeout(this.idleTimer);
    const c = this.client;
    this.client = null;
    this.state = 'idle';
    this.emit();
    await c?.disconnect().catch(() => {});
  }
}

export const conn = new Connection();
conn.simulated = localStorage.getItem('use-sim') !== null ? localStorage.getItem('use-sim') === '1' : !hasWebBluetooth();

/** Stand-in for Android's "Bluetooth pairing request" dialog when using the simulated clip. */
function askSimPasskey(onClip: string): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null;
    const input = h('input', { class: 'input code', inputMode: 'numeric', maxLength: 6, autocomplete: 'one-time-code', placeholder: '000000' });
    const close = sheet(
      h('form', { class: 'stack', onsubmit: (e: Event) => { e.preventDefault(); result = input.value.trim(); close(); } },
        h('p', { class: 'eyebrow' }, 'Simulated Android dialog'),
        h('h2', null, 'Bluetooth pairing request'),
        h('p', { class: 'muted' }, 'Type the 6-digit code shown on the clip.'),
        h('p', { class: 'muted small' }, `The simulated clip is showing ${onClip}.`),
        input,
        h('div', { class: 'row end' },
          h('button', { type: 'button', class: 'btn ghost', onclick: () => close() }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn primary' }, 'Pair'))),
      { onClose: () => resolve(result), dismissable: false });
    setTimeout(() => input.focus(), 250);
  });
}
