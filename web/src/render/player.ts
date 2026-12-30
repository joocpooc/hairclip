// Plays an HCL1 container onto a canvas the way the clip does: frames are decoded from the
// real bytes, quantised to RGB565, and shown with the same timing, letterboxing and scrolling.
// Used by both the send preview and the simulated clip.
import { parseContainer, frameBytes, rgb565ToCss, type ContainerHeader, type FrameEntry } from '../core/container';
import { Codec, Kind, screenSize } from '../core/constants';

export interface Decoded { header: ContainerHeader; frames: FrameEntry[]; bitmaps: ImageBitmap[] }

export async function decodeContainer(bytes: Uint8Array): Promise<Decoded> {
  const r = parseContainer(bytes);
  if (!r.ok) throw new Error(`invalid container (${r.error})`);
  const type = r.header.codec === Codec.Jpeg ? 'image/jpeg' : 'image/png';
  const bitmaps: ImageBitmap[] = [];
  for (const f of r.frames) {
    const bmp = await createImageBitmap(new Blob([frameBytes(bytes, f).slice()], { type }));
    bitmaps.push(await quantize565(bmp));
    bmp.close();
  }
  return { header: r.header, frames: r.frames, bitmaps };
}

/** Reduce to what the ST7789 can show (5-6-5 bits) so the preview isn't nicer than reality. */
export async function quantize565(src: ImageBitmap): Promise<ImageBitmap> {
  const c = new OffscreenCanvas(src.width, src.height);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] & 0xf8, g = d[i + 1] & 0xfc, b = d[i + 2] & 0xf8;
    d[i] = r | (r >> 5); d[i + 1] = g | (g >> 6); d[i + 2] = b | (b >> 5); d[i + 3] = 255;
  }
  return createImageBitmap(img);
}

export type Overlay = (ctx: CanvasRenderingContext2D, w: number, h: number, now: number) => void;

export class Player {
  private ctx: CanvasRenderingContext2D;
  private content: Decoded | null = null;
  private raf = 0;
  private t0 = 0;
  private frameIdx = 0;
  private frameStart = 0;
  landscape = false;
  flip = false;
  overlay: Overlay | null = null;
  /** Called when a non-looping animation finishes. */
  onEnd: (() => void) | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  setScreen(landscape: boolean, flip: boolean) {
    this.landscape = landscape;
    this.flip = flip;
    this.resize();
  }

  private resize() {
    const s = screenSize(this.landscape ? 'landscape' : 'portrait');
    if (this.canvas.width !== s.w || this.canvas.height !== s.h) { this.canvas.width = s.w; this.canvas.height = s.h; }
  }

  async load(bytes: Uint8Array | null) {
    const next = bytes ? await decodeContainer(bytes) : null;
    this.content?.bitmaps.forEach((b) => b.close());
    this.content = next;
    this.t0 = performance.now();
    this.frameIdx = 0;
    this.frameStart = this.t0;
  }

  get loaded() { return this.content !== null; }

  start() {
    if (this.raf) return;
    const loop = (now: number) => { this.draw(now); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  stop() { cancelAnimationFrame(this.raf); this.raf = 0; }
  destroy() { this.stop(); this.content?.bitmaps.forEach((b) => b.close()); this.content = null; }

  private draw(now: number) {
    const { ctx } = this;
    const W = this.canvas.width, H = this.canvas.height;
    ctx.save();
    if (this.flip) { ctx.translate(W, H); ctx.rotate(Math.PI); }
    ctx.imageSmoothingEnabled = false;
    const c = this.content;
    if (!c) drawDefault(ctx, W, H, now);
    else {
      ctx.fillStyle = rgb565ToCss(c.header.bg565);
      ctx.fillRect(0, 0, W, H);
      // A "rotate" item made for the other orientation is turned 90° clockwise to fill the screen
      // (firmware/src/player.cpp does the same).
      let w = W, h = H;
      if (rotatesOn(c.header, W > H)) { ctx.translate(W, 0); ctx.rotate(Math.PI / 2); w = H; h = W; }
      if (c.header.kind === Kind.Scroll) this.drawScroll(c, w, h, now);
      else this.drawFrame(c, w, h, now);
    }
    ctx.restore();
    this.overlay?.(ctx, W, H, now);
  }

  private drawFrame(c: Decoded, W: number, H: number, now: number) {
    if (c.header.kind === Kind.Anim) {
      // Catch up through as many frames as elapsed (same as the device's scheduler).
      while (now - this.frameStart >= c.frames[this.frameIdx].durationMs) {
        const last = this.frameIdx === c.frames.length - 1;
        if (last && !c.header.loop) { this.onEnd?.(); break; }
        this.frameStart += c.frames[this.frameIdx].durationMs;
        this.frameIdx = last ? 0 : this.frameIdx + 1;
        if (now - this.frameStart > 5000) this.frameStart = now; // tab was hidden
      }
    }
    const bmp = c.bitmaps[this.frameIdx];
    const s = Math.min(W / bmp.width, H / bmp.height, 1);
    const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
    this.ctx.drawImage(bmp, (W - w) >> 1, (H - h) >> 1, w, h);
  }

  private drawScroll(c: Decoded, W: number, H: number, now: number) {
    const strip = c.bitmaps[0];
    const s = Math.min(H / strip.height, 1); // a strip made for the other orientation is scaled to fit
    const sw = Math.round(strip.width * s), sh = Math.round(strip.height * s);
    const y = (H - sh) >> 1;
    const x = Math.floor(((now - this.t0) * c.header.scrollSpeed) / 1000) % sw;
    this.ctx.drawImage(strip, -x, y, sw, sh);
    if (sw - x < W) this.ctx.drawImage(strip, sw - x, y, sw, sh);
  }
}

/** True if this item is turned 90° on a screen of the given orientation. */
export function rotatesOn(h: ContainerHeader, screenLandscape: boolean): boolean {
  const itemLandscape = h.kind === Kind.Scroll ? h.height === 172 : h.width > h.height;
  return !!h.rotate && itemLandscape !== screenLandscape;
}

/** The built-in animation shown when the clip is empty. firmware/src/default_anim.cpp draws the same thing. */
export function drawDefault(ctx: CanvasRenderingContext2D, W: number, H: number, now: number) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const t = now / 1000;
  const hue = (t * 40) % 360;
  const pulse = 1 + 0.08 * Math.sin(t * Math.PI * 2 * 0.8);
  const r = Math.min(W, H) * 0.22 * pulse;
  const cx = W / 2, cy = H / 2 - r * 0.15;
  ctx.fillStyle = `hsl(${hue} 85% 62%)`;
  // Heart = two circles + a triangle (cheap to draw identically on the device).
  ctx.beginPath(); ctx.arc(cx - r * 0.5, cy, r * 0.55, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + r * 0.5, cy, r * 0.55, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(cx - r * 1.03, cy + r * 0.2); ctx.lineTo(cx + r * 1.03, cy + r * 0.2); ctx.lineTo(cx, cy + r * 1.25); ctx.fill();
  // Sparkles on a fixed pseudo-random layout.
  for (let i = 0; i < 10; i++) {
    const sx = ((i * 73) % 100) / 100 * W, sy = ((i * 41 + 17) % 100) / 100 * H;
    const a = 0.5 + 0.5 * Math.sin(t * 3 + i * 1.7);
    ctx.fillStyle = `hsl(${(hue + i * 36) % 360} 90% ${50 + a * 30}%)`;
    const s = 1 + Math.round(a * 2);
    ctx.fillRect(Math.round(sx) - s, Math.round(sy), s * 2 + 1, 1);
    ctx.fillRect(Math.round(sx), Math.round(sy) - s, 1, s * 2 + 1);
  }
}
