// HCL1 content container. Byte layout is documented in PROTOCOL.md §Container.
// parseContainer() mirrors firmware/src/container.cpp exactly; both are checked
// against shared/test-vectors/container.json.
import {
  CONTAINER_MAGIC, CONTAINER_VERSION, HEADER_SIZE, FRAME_ENTRY_SIZE, MAX_FILE_BYTES, MAX_FRAMES,
  MIN_FRAME_MS, MAX_FRAME_MS, MAX_STRIP_PIXELS, MIN_SCROLL_SPEED, MAX_SCROLL_SPEED, MIN_FRAME_BYTES,
  SCREEN_W, SCREEN_H, Kind, Codec,
} from './constants';
import { crc32 } from './crc32';

export const ContainerError = {
  Ok: 0, TooShort: 1, TooLarge: 2, BadMagic: 3, BadVersion: 4, BadHeaderCrc: 5, BadKind: 6,
  BadCodec: 7, BadDimensions: 8, BadFrameCount: 9, BadDuration: 10, BadFrameBounds: 11,
  BadFrameSignature: 12, BadScrollSpeed: 13,
} as const;
export type ContainerError = (typeof ContainerError)[keyof typeof ContainerError];
export const containerErrorName = (e: number) =>
  (Object.keys(ContainerError) as (keyof typeof ContainerError)[]).find((k) => ContainerError[k] === e) ?? `E${e}`;

export interface ContainerHeader {
  kind: Kind; codec: Codec; loop: boolean;
  /** flags bit1: on a screen of the other orientation, turn 90° clockwise to fill it instead of letterboxing. */
  rotate?: boolean;
  width: number; height: number; frameCount: number;
  scrollSpeed: number; bg565: number;
}
export interface FrameEntry { offset: number; size: number; durationMs: number }
export interface FrameInput { data: Uint8Array; durationMs: number }

const JPEG_SIG = [0xff, 0xd8, 0xff];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function encodeContainer(h: ContainerHeader, frames: FrameInput[]): Uint8Array {
  if (frames.length !== h.frameCount) throw new Error('frameCount mismatch');
  const tableEnd = HEADER_SIZE + frames.length * FRAME_ENTRY_SIZE;
  const total = tableEnd + frames.reduce((s, f) => s + f.data.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = CONTAINER_MAGIC.charCodeAt(i);
  out[4] = CONTAINER_VERSION;
  out[5] = h.kind;
  out[6] = h.codec;
  out[7] = (h.loop ? 1 : 0) | (h.rotate ? 2 : 0);
  dv.setUint16(8, h.width, true);
  dv.setUint16(10, h.height, true);
  dv.setUint16(12, h.frameCount, true);
  dv.setUint16(14, h.scrollSpeed, true);
  dv.setUint16(16, h.bg565, true);
  dv.setUint32(28, crc32(out.subarray(0, 28)), true);
  let off = tableEnd;
  frames.forEach((f, i) => {
    const e = HEADER_SIZE + i * FRAME_ENTRY_SIZE;
    dv.setUint32(e, off, true);
    dv.setUint32(e + 4, f.data.length, true);
    dv.setUint16(e + 8, f.durationMs, true);
    out.set(f.data, off);
    off += f.data.length;
  });
  return out;
}

export type ParseResult =
  | { ok: true; header: ContainerHeader; frames: FrameEntry[] }
  | { ok: false; error: ContainerError };

export function parseContainer(buf: Uint8Array): ParseResult {
  const fail = (error: ContainerError): ParseResult => ({ ok: false, error });
  const len = buf.length;
  if (len < HEADER_SIZE) return fail(ContainerError.TooShort);
  if (len > MAX_FILE_BYTES) return fail(ContainerError.TooLarge);
  for (let i = 0; i < 4; i++) if (buf[i] !== CONTAINER_MAGIC.charCodeAt(i)) return fail(ContainerError.BadMagic);
  if (buf[4] !== CONTAINER_VERSION) return fail(ContainerError.BadVersion);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(28, true) !== crc32(buf.subarray(0, 28))) return fail(ContainerError.BadHeaderCrc);

  const kind = buf[5];
  const codec = buf[6];
  const width = dv.getUint16(8, true);
  const height = dv.getUint16(10, true);
  const frameCount = dv.getUint16(12, true);
  const scrollSpeed = dv.getUint16(14, true);
  if (kind > Kind.Scroll) return fail(ContainerError.BadKind);
  if (codec !== Codec.Jpeg && codec !== Codec.Png) return fail(ContainerError.BadCodec);

  if (kind === Kind.Scroll) {
    if (height !== SCREEN_W && height !== SCREEN_H) return fail(ContainerError.BadDimensions);
    const minW = height === SCREEN_H ? SCREEN_W : SCREEN_H;
    if (width < minW || width * height > MAX_STRIP_PIXELS) return fail(ContainerError.BadDimensions);
    if (scrollSpeed < MIN_SCROLL_SPEED || scrollSpeed > MAX_SCROLL_SPEED) return fail(ContainerError.BadScrollSpeed);
  } else {
    const portrait = width === SCREEN_W && height === SCREEN_H;
    const landscape = width === SCREEN_H && height === SCREEN_W;
    if (!portrait && !landscape) return fail(ContainerError.BadDimensions);
  }
  const fcOk = kind === Kind.Anim ? frameCount >= 2 && frameCount <= MAX_FRAMES : frameCount === 1;
  if (!fcOk) return fail(ContainerError.BadFrameCount);

  const tableEnd = HEADER_SIZE + frameCount * FRAME_ENTRY_SIZE;
  if (tableEnd > len) return fail(ContainerError.TooShort);
  const sig = codec === Codec.Jpeg ? JPEG_SIG : PNG_SIG;
  const frames: FrameEntry[] = [];
  for (let i = 0; i < frameCount; i++) {
    const e = HEADER_SIZE + i * FRAME_ENTRY_SIZE;
    const offset = dv.getUint32(e, true);
    const size = dv.getUint32(e + 4, true);
    const durationMs = dv.getUint16(e + 8, true);
    if (durationMs < MIN_FRAME_MS || durationMs > MAX_FRAME_MS) return fail(ContainerError.BadDuration);
    // Written so no intermediate can overflow 32 bits on the device either.
    if (offset < tableEnd || offset > len || size < MIN_FRAME_BYTES || size > len - offset)
      return fail(ContainerError.BadFrameBounds);
    for (let k = 0; k < sig.length; k++) if (buf[offset + k] !== sig[k]) return fail(ContainerError.BadFrameSignature);
    frames.push({ offset, size, durationMs });
  }
  return {
    ok: true,
    header: { kind: kind as Kind, codec: codec as Codec, loop: (buf[7] & 1) === 1, rotate: (buf[7] & 2) === 2, width, height, frameCount, scrollSpeed, bg565: dv.getUint16(16, true) },
    frames,
  };
}

export function frameBytes(buf: Uint8Array, f: FrameEntry): Uint8Array {
  return buf.subarray(f.offset, f.offset + f.size);
}

export function rgbTo565(r: number, g: number, b: number): number {
  return ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
}
export function hexTo565(hex: string): number {
  const n = parseInt(hex.replace('#', ''), 16);
  return rgbTo565((n >> 16) & 255, (n >> 8) & 255, n & 255);
}
export function rgb565ToCss(c: number): string {
  const r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
  return `rgb(${(r << 3) | (r >> 2)},${(g << 2) | (g >> 4)},${(b << 3) | (b >> 2)})`;
}
