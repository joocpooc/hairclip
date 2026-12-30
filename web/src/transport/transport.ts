/**
 * Byte-level link to the clip. BleTransport talks Web Bluetooth; MockTransport talks to the
 * in-page simulated clip. Everything above this (ClipClient) is shared, so the simulator
 * exercises the real protocol code.
 */
export interface Transport {
  readonly kind: 'ble' | 'mock';
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** Control characteristic, write with response. ≤ 512 bytes. */
  writeControl(b: Uint8Array): Promise<void>;
  /** Data characteristic, write without response. */
  writeData(b: Uint8Array): Promise<void>;
  /** Long-read of the status characteristic (used when a notification says MORE). */
  readStatus(): Promise<Uint8Array>;
  onNotify: (b: Uint8Array) => void;
  onDisconnect: () => void;
}

export class LinkError extends Error {
  constructor(readonly reason: 'unsupported' | 'cancelled' | 'not-found' | 'asleep' | 'rejected' | 'pairing' | 'lost', message: string) { super(message); }
}
