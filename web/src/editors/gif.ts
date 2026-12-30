// GIF: decode in the browser (WebCodecs ImageDecoder), crop/zoom/rotate, trim, speed, fit to storage.
import { h, slider, segmented, toast, icon, fmtBytes } from '../ui/dom';
import { screenSize, MAX_FILE_BYTES, MAX_FRAMES, type Orientation } from '../core/constants';
import type { Item } from '../store/db';
import { openPage, topBar, encodeJpegFrames, buildContainer, saveItem, finish, makeThumb, defaultName, Codec } from './common';
import { drawAdjusted, attachPanZoom, pickFile, defaultAdjust, type Adjust } from './photo';
import { planFrames, normalizeDelay } from './gifplan';
import { defaultOrientation } from '../app/prefs';
import { conn } from '../app/conn';

export interface GifSource { file: Blob; adjust: Adjust; trimStart: number; trimEnd: number; speed: number; orientation: Orientation }

const MAX_DECODE = 600;

declare class ImageDecoder {
  constructor(init: { data: BufferSource | ReadableStream; type: string });
  static isTypeSupported(type: string): Promise<boolean>;
  readonly tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
  readonly completed: Promise<void>;
  decode(opts: { frameIndex: number }): Promise<{ image: VideoFrame }>;
  close(): void;
}

export async function decodeGif(file: Blob, onProgress?: (n: number, total: number) => void) {
  if (typeof ImageDecoder === 'undefined') throw new Error('unsupported');
  const dec = new ImageDecoder({ data: await file.arrayBuffer(), type: file.type || 'image/gif' });
  await dec.tracks.ready;
  await dec.completed;
  const total = Math.min(MAX_DECODE, dec.tracks.selectedTrack?.frameCount ?? 0);
  const frames: ImageBitmap[] = [];
  const delays: number[] = [];
  for (let i = 0; i < total; i++) {
    const { image } = await dec.decode({ frameIndex: i });
    delays.push(Math.round((image.duration ?? 100_000) / 1000));
    frames.push(await createImageBitmap(image));
    image.close();
    onProgress?.(i + 1, total);
  }
  dec.close();
  if (!frames.length) throw new Error('empty');
  return { frames, delays };
}

export async function openGifEditor(existing?: Item) {
  let src = existing?.source as GifSource | undefined;
  if (!src) {
    const file = await pickFile('image/gif');
    if (!file) return;
    src = { file, adjust: defaultAdjust(), trimStart: 0, trimEnd: Infinity, speed: 1, orientation: defaultOrientation() };
  }
  const loading = h('div', { class: 'busy' }, 'Opening GIF…');
  document.body.append(loading);
  let decoded: { frames: ImageBitmap[]; delays: number[] };
  try {
    decoded = await decodeGif(src.file, (n, t) => (loading.textContent = `Opening GIF… ${Math.round((n / t) * 100)}%`));
  } catch (e) {
    toast((e as Error).message === 'unsupported' ? 'GIFs need Chrome. Please open this app in Chrome.' : "That GIF couldn't be opened.", 'error');
    return;
  } finally { loading.remove(); }

  const { frames, delays } = decoded;
  const a: Adjust = { ...src.adjust };
  let orientation = src.orientation;
  let trimStart = Math.min(src.trimStart, frames.length - 1);
  let trimEnd = Math.min(src.trimEnd, frames.length - 1);
  let speed = src.speed;
  let dirty = false;
  const fmtT = (i: number) => `${(delays.slice(0, i).reduce((s, d) => s + normalizeDelay(d), 0) / 1000).toFixed(1)}s`;

  openPage((close) => {
    const canvas = h('canvas', { class: 'edit-canvas' });
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const frame = h('div', { class: 'edit-frame' }, canvas);
    const info = h('p', { class: 'muted small center' });
    let raf = 0, idx = trimStart, nextAt = 0;

    const size = () => screenSize(orientation);
    const updateInfo = () => {
      const plan = planFrames(delays, trimStart, trimEnd, speed, MAX_FRAMES);
      const secs = plan.reduce((s, f) => s + f.durationMs, 0) / 1000;
      info.textContent = `${plan.length} frames · ${secs.toFixed(1)} s${frames.length >= MAX_DECODE ? ` (first ${MAX_DECODE} frames)` : ''}`;
    };
    const tick = (now: number) => {
      if (!canvas.isConnected) return;
      const { w, h: hh } = size();
      if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; frame.classList.toggle('landscape', orientation === 'landscape'); }
      if (now >= nextAt) {
        if (idx < trimStart || idx > trimEnd) idx = trimStart;
        drawAdjusted(ctx, frames[idx], w, hh, a);
        nextAt = now + normalizeDelay(delays[idx]) / speed;
        idx = idx >= trimEnd ? trimStart : idx + 1;
      }
      raf = requestAnimationFrame(tick);
    };
    const changed = () => { dirty = true; nextAt = 0; idx = Math.max(trimStart, idx - 1); updateInfo(); };

    const zoomSlider = slider('Zoom', 30, 600, Math.round(a.zoom * 100), (v) => { a.zoom = v / 100; changed(); }, 1, (v) => `${v}%`);
    const zoomInput = zoomSlider.querySelector('input')!;
    attachPanZoom(canvas, () => canvas.getBoundingClientRect().width / canvas.width, a, changed, () => { zoomInput.value = String(Math.round(a.zoom * 100)); zoomInput.dispatchEvent(new Event('input')); });

    const startS = slider('Start', 0, frames.length - 1, trimStart, (v) => {
      trimStart = v; if (trimEnd < v) { trimEnd = v; endInput.value = String(v); endS.querySelector('.val')!.textContent = fmtT(v + 1); } changed();
    }, 1, fmtT);
    const endS = slider('End', 0, frames.length - 1, trimEnd, (v) => {
      trimEnd = v; if (trimStart > v) { trimStart = v; startInput.value = String(v); startS.querySelector('.val')!.textContent = fmtT(v); } changed();
    }, 1, (v) => fmtT(v + 1));
    const startInput = startS.querySelector('input')!, endInput = endS.querySelector('input')!;

    const next = async () => {
      cancelAnimationFrame(raf);
      const busy = h('div', { class: 'busy' }, 'Preparing…');
      page.append(busy);
      try {
        const { w, h: hh } = size();
        const free = conn.state === 'ready' && conn.info ? conn.info.storageFree - 64 * 1024 : Infinity;
        const budget = Math.min(MAX_FILE_BYTES - 1024, free);
        if (budget < 20_000) throw new Error('full');
        let cap = MAX_FRAMES;
        let result: { plan: ReturnType<typeof planFrames>; jpegs: Uint8Array[] } | null = null;
        while (!result && cap >= 2) {
          const plan = planFrames(delays, trimStart, trimEnd, speed, cap);
          const canvases = plan.map((p) => { const c = new OffscreenCanvas(w, hh); drawAdjusted(c.getContext('2d', { willReadFrequently: true })!, frames[p.index], w, hh, a); return c; });
          const enc = await encodeJpegFrames(canvases, budget, (q) => (busy.textContent = `Fitting to your clip… ${plan.length} frames, quality ${Math.round(q * 100)}%`));
          if (enc) result = { plan, jpegs: enc.frames };
          else cap = Math.floor(Math.min(cap, plan.length) * 0.7);
        }
        if (!result) throw new Error('too big');
        const { plan, jpegs } = result;
        const rendered = buildContainer({
          orientation, codec: Codec.Jpeg, bg: a.bg,
          frames: jpegs.map((data, i) => ({ data, durationMs: plan[i].durationMs })),
        });
        if (plan.length < planFrames(delays, trimStart, trimEnd, speed, MAX_FRAMES).length)
          toast(`Made smaller to fit: ${plan.length} frames, ${fmtBytes(rendered.length)}`);
        const first = new OffscreenCanvas(w, hh);
        drawAdjusted(first.getContext('2d', { willReadFrequently: true })!, frames[plan[0].index], w, hh, a);
        const item = await saveItem(existing, {
          type: 'gif', name: defaultName('gif'), orientation,
          source: { file: src!.file, adjust: { ...a }, trimStart, trimEnd, speed, orientation } satisfies GifSource,
          rendered, thumb: await makeThumb(first, w, hh),
        });
        dirty = false;
        frames.forEach((f) => f.close());
        finish(item, close);
      } catch (e) {
        const m = (e as Error).message;
        toast(m === 'full' ? 'Your clip is nearly full. Delete something in the Library first.' : m === 'too big' ? 'That GIF is too big. Trim it shorter and try again.' : "Couldn't prepare the GIF. Please try again.", 'error');
        raf = requestAnimationFrame(tick);
      } finally { busy.remove(); }
    };

    const page = h('div', { class: 'editor' },
      topBar(existing ? 'Edit GIF' : 'New GIF', () => history.back(), { label: 'Next', onclick: next }),
      h('div', { class: 'edit-stage' }, frame, info),
      h('div', { class: 'controls' },
        segmented<Orientation>([{ value: 'portrait', label: 'Tall' }, { value: 'landscape', label: 'Wide' }], orientation, (v) => { orientation = v; a.panX = a.panY = 0; changed(); }),
        h('div', { class: 'card flat stack' }, h('b', null, 'Trim'), startS, endS),
        slider('Speed', 25, 400, Math.round(speed * 100), (v) => { speed = v / 100; changed(); }, 25, (v) => `${(v / 100).toFixed(2).replace(/\.?0+$/, '')}×`),
        zoomSlider,
        slider('Brightness', -100, 100, a.brightness, (v) => { a.brightness = v; changed(); }),
        slider('Contrast', -100, 100, a.contrast, (v) => { a.contrast = v; changed(); }),
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost', onclick: () => { a.rot = (a.rot + 1) % 4; changed(); } }, icon('rotate'), 'Rotate'),
          h('label', { class: 'color-btn' }, 'Edges', h('input', { type: 'color', value: a.bg, oninput: (e: Event) => { a.bg = (e.target as HTMLInputElement).value; changed(); } })))));
    updateInfo();
    raf = requestAnimationFrame(tick);
    return page;
  }, { confirmLeave: () => dirty });
}
