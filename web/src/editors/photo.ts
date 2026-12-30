// Photo editor: crop (drag/pinch), zoom, rotate, brightness/contrast → one JPEG frame.
import { h, icon, slider, segmented, toast } from '../ui/dom';
import { screenSize, type Orientation } from '../core/constants';
import type { Item } from '../store/db';
import {
  openPage, topBar, encodeJpegFrames, buildContainer, saveItem, finish, makeThumb, defaultName, Codec,
} from './common';
import { defaultOrientation } from '../app/prefs';

export interface Adjust { rot: number; zoom: number; panX: number; panY: number; brightness: number; contrast: number; bg: string }
export interface PhotoSource { file: Blob; adjust: Adjust; orientation: Orientation }

export const defaultAdjust = (): Adjust => ({ rot: 0, zoom: 1, panX: 0, panY: 0, brightness: 0, contrast: 0, bg: '#000000' });

/** Draws `img` into ctx (W×H) with the crop/rotate/zoom transform. Shared with the GIF editor. */
export function drawAdjusted(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, W: number, H: number, a: Adjust) {
  ctx.save();
  ctx.fillStyle = a.bg;
  ctx.fillRect(0, 0, W, H);
  const rotated = a.rot % 2 === 1;
  const iw = rotated ? img.height : img.width, ih = rotated ? img.width : img.height;
  const s = Math.max(W / iw, H / ih) * a.zoom; // "cover" at zoom 1
  ctx.translate(W / 2 + a.panX, H / 2 + a.panY);
  ctx.rotate((a.rot * Math.PI) / 2);
  ctx.scale(s, s);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  ctx.restore();
  applyTone(ctx, W, H, a.brightness, a.contrast);
}

/** Brightness/contrast in plain pixel maths so it looks the same in every browser. */
export function applyTone(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, W: number, H: number, brightness: number, contrast: number) {
  if (!brightness && !contrast) return;
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const b = brightness * 1.28;
  const c = (259 * (contrast * 1.28 + 255)) / (255 * (259 - contrast * 1.28));
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = c * (i + b - 128) + 128;
  for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
  ctx.putImageData(img, 0, 0);
}

/** Drag to pan, pinch / wheel to zoom. Calls onChange after each move. */
export function attachPanZoom(el: HTMLElement, getScale: () => number, a: Adjust, onChange: () => void, onZoom?: () => void) {
  const pts = new Map<number, { x: number; y: number }>();
  let lastDist = 0;
  el.style.touchAction = 'none';
  el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); lastDist = 0; });
  el.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const k = getScale();
    if (pts.size === 1) {
      a.panX += (e.clientX - p.x) / k;
      a.panY += (e.clientY - p.y) / k;
    } else if (pts.size === 2) {
      const [p1, p2] = [...pts.values()];
      const other = p === p1 ? p2 : p1;
      const dist = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (lastDist) { a.zoom = Math.min(6, Math.max(0.3, a.zoom * (dist / lastDist))); onZoom?.(); }
      lastDist = dist;
    }
    p.x = e.clientX; p.y = e.clientY;
    onChange();
  });
  const up = (e: PointerEvent) => { pts.delete(e.pointerId); lastDist = 0; };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', (e) => { e.preventDefault(); a.zoom = Math.min(6, Math.max(0.3, a.zoom * (e.deltaY < 0 ? 1.08 : 0.93))); onZoom?.(); onChange(); }, { passive: false });
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, style: 'display:none' });
    input.onchange = () => { resolve(input.files?.[0] ?? null); input.remove(); };
    input.addEventListener('cancel', () => { resolve(null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

export async function openPhotoEditor(existing?: Item) {
  let src = existing?.source as PhotoSource | undefined;
  if (!src) {
    const file = await pickFile('image/*');
    if (!file) return;
    src = { file, adjust: defaultAdjust(), orientation: defaultOrientation() };
  }
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(src.file, { imageOrientation: 'from-image' });
  } catch {
    toast("That picture couldn't be opened. Try a JPG or PNG.", 'error');
    return;
  }
  const a: Adjust = { ...src.adjust };
  let orientation = src.orientation;
  let dirty = false;

  openPage((close) => {
    const canvas = h('canvas', { class: 'edit-canvas' });
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const frame = h('div', { class: 'edit-frame' }, canvas);
    const render = () => {
      const { w, hh } = { w: screenSize(orientation).w, hh: screenSize(orientation).h };
      if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; frame.classList.toggle('landscape', orientation === 'landscape'); }
      drawAdjusted(ctx, img, w, hh, a);
    };
    let raf = 0;
    const schedule = () => { dirty = true; cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };
    const zoomSlider = slider('Zoom', 30, 600, Math.round(a.zoom * 100), (v) => { a.zoom = v / 100; schedule(); }, 1, (v) => `${v}%`);
    const zoomInput = zoomSlider.querySelector('input')!;
    attachPanZoom(canvas, () => canvas.getBoundingClientRect().width / canvas.width, a, schedule, () => {
      zoomInput.value = String(Math.round(a.zoom * 100));
      zoomInput.dispatchEvent(new Event('input'));
    });

    const next = async () => {
      const busy = h('div', { class: 'busy' }, 'Preparing…');
      page.append(busy);
      try {
        render();
        const enc = await encodeJpegFrames([canvas], 400_000);
        if (!enc) throw new Error('too big');
        const rendered = buildContainer({ orientation, codec: Codec.Jpeg, frames: [{ data: enc.frames[0], durationMs: 1000 }], bg: a.bg });
        const item = await saveItem(existing, {
          type: 'photo', name: defaultName('photo'), orientation,
          source: { file: src!.file, adjust: { ...a }, orientation } satisfies PhotoSource,
          rendered, thumb: await makeThumb(canvas, canvas.width, canvas.height),
        });
        dirty = false;
        finish(item, close);
      } catch {
        toast("Couldn't prepare that picture. Please try again.", 'error');
      } finally { busy.remove(); }
    };

    const page = h('div', { class: 'editor' },
      topBar(existing ? 'Edit photo' : 'New photo', () => history.back(), { label: 'Next', onclick: next }),
      h('div', { class: 'edit-stage' }, frame, h('p', { class: 'hint' }, 'Drag to move · pinch to zoom')),
      h('div', { class: 'controls' },
        segmented<Orientation>([{ value: 'portrait', label: 'Tall' }, { value: 'landscape', label: 'Wide' }], orientation, (v) => { orientation = v; a.panX = a.panY = 0; schedule(); }),
        zoomSlider,
        slider('Brightness', -100, 100, a.brightness, (v) => { a.brightness = v; schedule(); }),
        slider('Contrast', -100, 100, a.contrast, (v) => { a.contrast = v; schedule(); }),
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost', onclick: () => { a.rot = (a.rot + 1) % 4; schedule(); } }, icon('rotate'), 'Rotate'),
          h('button', { class: 'btn ghost', onclick: () => { a.panX = a.panY = 0; a.zoom = 1; zoomInput.value = '100'; zoomInput.dispatchEvent(new Event('input')); schedule(); } }, 'Reset'),
          h('label', { class: 'color-btn', title: 'Background colour' }, 'Edges',
            h('input', { type: 'color', value: a.bg, oninput: (e: Event) => { a.bg = (e.target as HTMLInputElement).value; schedule(); } })))));
    requestAnimationFrame(render);
    return page;
  }, { confirmLeave: () => dirty });
}
