// Web Bluetooth transport (Chrome on Android; Bluefy on iPhone).
import { SERVICE_UUID, CONTROL_UUID, DATA_UUID, STATUS_UUID } from '../core/protocol';
import { LinkError, type Transport } from './transport';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bytes = (dv: DataView) => new Uint8Array(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength));

export class BleTransport implements Transport {
  readonly kind = 'ble' as const;
  onNotify: (b: Uint8Array) => void = () => {};
  onDisconnect: () => void = () => {};
  private device: BluetoothDevice | null = null;
  private control: BluetoothRemoteGATTCharacteristic | null = null;
  private data: BluetoothRemoteGATTCharacteristic | null = null;
  private status: BluetoothRemoteGATTCharacteristic | null = null;
  private closing = false;

  async connect() {
    if (!navigator.bluetooth) throw new LinkError('unsupported', 'This browser has no Bluetooth support.');
    try {
      this.device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE_UUID] }] });
    } catch (e) {
      if ((e as DOMException).name === 'NotFoundError')
        throw new LinkError('cancelled', "No clip chosen. If yours wasn't in the list, double-press its button to wake Bluetooth, then try again.");
      throw new LinkError('not-found', 'Bluetooth is off or blocked. Turn on Bluetooth (and allow "Nearby devices" for Chrome), then try again.');
    }
    this.device.addEventListener('gattserverdisconnected', this.handleDisconnect);
    let lastErr: unknown;
    // The first protected access makes Android show its pairing dialog. That access can fail
    // while bonding finishes, so retry a couple of times.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const server = await this.device.gatt!.connect();
        const svc = await server.getPrimaryService(SERVICE_UUID);
        [this.control, this.data, this.status] = await Promise.all([
          svc.getCharacteristic(CONTROL_UUID), svc.getCharacteristic(DATA_UUID), svc.getCharacteristic(STATUS_UUID),
        ]);
        await this.status.readValue(); // triggers pairing on first use
        this.status.addEventListener('characteristicvaluechanged', this.handleNotify);
        await this.status.startNotifications();
        return;
      } catch (e) {
        lastErr = e;
        await sleep(1200);
      }
    }
    this.device.gatt?.disconnect();
    const msg = String((lastErr as Error)?.message ?? '');
    if (/auth|encrypt|insufficient|pair/i.test(msg))
      throw new LinkError('pairing', 'Pairing failed. On the clip, hold the button for 5 seconds to allow pairing, then connect and type the code shown on the clip.');
    throw new LinkError('rejected', "The clip didn't accept this phone. To pair it, hold the clip's button for 5 seconds, then connect again. If the clip was reset, first open Android Bluetooth settings and choose “Forget” on Hairclip.");
  }

  private handleNotify = (e: Event) => {
    const v = (e.target as BluetoothRemoteGATTCharacteristic).value;
    if (v) this.onNotify(bytes(v));
  };
  private handleDisconnect = () => { if (!this.closing) this.onDisconnect(); };

  async disconnect() {
    this.closing = true;
    this.device?.removeEventListener('gattserverdisconnected', this.handleDisconnect);
    this.device?.gatt?.disconnect();
  }
  private need<T>(c: T | null): T {
    if (!c || !this.device?.gatt?.connected) throw new LinkError('lost', 'Not connected');
    return c;
  }
  async writeControl(b: Uint8Array) { await this.need(this.control).writeValueWithResponse(b as Uint8Array<ArrayBuffer>); }
  async writeData(b: Uint8Array) { await this.need(this.data).writeValueWithoutResponse(b as Uint8Array<ArrayBuffer>); }
  async readStatus() { return bytes(await this.need(this.status).readValue()); }
}
