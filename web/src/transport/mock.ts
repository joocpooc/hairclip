import { LinkError, type Transport } from './transport';
import { simDevice } from '../sim/device';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Talks to the in-page simulated clip. `askPasskey` stands in for Android's pairing dialog. */
export class MockTransport implements Transport {
  readonly kind = 'mock' as const;
  onNotify: (b: Uint8Array) => void = () => {};
  onDisconnect: () => void = () => {};
  private up = false;
  private last: Uint8Array = new Uint8Array(0);

  constructor(private askPasskey: (onClip: string) => Promise<string | null>) {}

  async connect() {
    await tick(400);
    try {
      await simDevice.connect(
        (b) => { this.last = b; if (this.up) this.onNotify(b); },
        () => this.drop(),
        this.askPasskey,
      );
    } catch (e) {
      const reason = (e as { reason?: string }).reason;
      if (reason === 'asleep') throw new LinkError('asleep', "Couldn't find your clip. Its Bluetooth may be asleep: double-press the button on the clip, then try again.");
      if (reason === 'rejected') throw new LinkError('rejected', 'Your clip is paired with a different phone. To pair this one, hold the clip button for 5 seconds, then connect.');
      if (reason === 'cancelled') throw new LinkError('cancelled', 'Pairing cancelled.');
      throw new LinkError('pairing', "That code didn't match. Try connecting again and type the code shown on the clip.");
    }
    this.up = true;
  }
  private drop() {
    if (!this.up) return;
    this.up = false;
    simDevice.disconnect();
    this.onDisconnect();
  }
  async disconnect() { this.up = false; simDevice.disconnect(); }
  async writeControl(b: Uint8Array) {
    if (!this.up) throw new LinkError('lost', 'Not connected');
    await tick(5);
    void simDevice.onControl(b.slice());
  }
  async writeData(b: Uint8Array) {
    if (!this.up) throw new LinkError('lost', 'Not connected');
    await tick(1); // ~240 KB/s: faster than real BLE, keeps testing quick
    simDevice.onData(b.slice());
  }
  async readStatus() { return this.last; }
}
