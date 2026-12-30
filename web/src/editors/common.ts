import { h, icon, toast, confirmSheet } from '../ui/dom';
import { db, newId, type Item, type ItemType } from '../store/db';
import { encodeContainer, type FrameInput } from '../core/container';
import { Kind, Codec, MAX_FILE_BYTES, type Orientation } from '../core/constants';
import { openPreview } from '../app/send';

/** Full-screen page with Android back-button support. */
export function openPage(build: (close: () => void) => HTMLElement, opts: { confirmLeave?: () => boolean } = {}) {
  const page = h('div', { class: 'page' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('popstate', onPop);
    page.classList.remove('open');
    setTimeout(() => page.remove(), 220);
    if (history.state?.page) history.back();
  };
  const onPop = async () => {
    if (closed) return;
    if (opts.confirmLeave?.() && !(await confirmSheet('Leave without saving?', 'Your changes will be lost.', 'Leave', true))) {
      history.pushState({ page: true }, '');
      return;
    }
    closed = true;
    window.removeEventListener('popstate', onPop);
    page.classList.remove('open');
    setTimeout(() => page.remove(), 220);
  };
  history.pushState({ page: true }, '');
  window.addEventListener('popstate', onPop);
  page.append(build(close));
  document.body.append(page);
  requestAnimationFrame(() => page.classList.add('open'));
  return close;
}

export function topBar(title: string, onBack: () => void, action?: { label: string; onclick: () => void }) {
  const btn = action ? h('button', { class: 'btn primary small', onclick: action.onclick }, action.label) : h('span');
  return h('header', { class: 'topbar' },
    h('button', { class: 'icon-btn', 'aria-label': 'Back', onclick: onBack }, icon('back')),
    h('h1', null, title), btn);
}

export async function toBlob(c: HTMLCanvasElement | OffscreenCanvas, type: 'image/jpeg' | 'image/png', q?: number): Promise<Blob> {
  if (c instanceof OffscreenCanvas) return c.convertToBlob({ type, quality: q });
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, q));
}
export const blobBytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

export async function makeThumb(src: CanvasImageSource, w: number, h: number): Promise<Blob> {
  const s = 96 / Math.max(w, h);
  const c = new OffscreenCanvas(Math.round(w * s), Math.round(h * s));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c.convertToBlob({ type: 'image/png' });
}

/**
 * Encode frames as JPEG, lowering quality until the container fits `budget`.
 * Returns null if even the lowest quality is too big.
 */
export async function encodeJpegFrames(canvases: (HTMLCanvasElement | OffscreenCanvas)[], budget: number, onStep?: (q: number) => void) {
  for (const q of [0.88, 0.8, 0.7, 0.6, 0.5, 0.4]) {
    onStep?.(q);
    const out: Uint8Array[] = [];
    let total = 32 + canvases.length * 12;
    for (const c of canvases) {
      const b = await blobBytes(await toBlob(c, 'image/jpeg', q));
      total += b.length;
      if (total > budget) break;
      out.push(b);
    }
    if (out.length === canvases.length) return { frames: out, quality: q };
  }
  return null;
}

export function bg565(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return (((n >> 16) & 0xf8) << 8) | (((n >> 8) & 0xfc) << 3) | ((n & 255) >> 3);
}

export function buildContainer(o: { orientation: Orientation; codec: Codec; frames: FrameInput[]; bg?: string; scroll?: { width: number; height: number; speed: number }; rotate?: boolean }) {
  const portrait = o.orientation === 'portrait';
  const kind = o.scroll ? Kind.Scroll : o.frames.length > 1 ? Kind.Anim : Kind.Still;
  const bytes = encodeContainer({
    kind, codec: o.codec, loop: true, rotate: o.rotate,
    width: o.scroll?.width ?? (portrait ? 172 : 320),
    height: o.scroll?.height ?? (portrait ? 320 : 172),
    frameCount: o.frames.length, scrollSpeed: o.scroll?.speed ?? 0, bg565: bg565(o.bg ?? '#000000'),
  }, o.frames);
  if (bytes.length > MAX_FILE_BYTES) throw new Error('too big');
  return bytes;
}

/** Save (create or update) and open the send preview. */
export async function saveItem(existing: Item | undefined, fields: { type: ItemType; name: string; orientation: Orientation; source: unknown; rendered: Uint8Array; thumb: Blob }) {
  const now = Date.now();
  const item: Item = existing
    ? { ...existing, ...fields, name: existing.name, updated: now, sentCrc: undefined }
    : { id: newId(), created: now, updated: now, order: await db.nextOrder(), favourite: false, ...fields };
  void navigator.storage?.persist?.(); // ask the browser not to evict her originals
  try {
    await db.put(item);
  } catch {
    toast("Couldn't save. Your phone may be low on storage.", 'error');
    throw new Error('save failed');
  }
  return item;
}

export function finish(item: Item, closePage: () => void) {
  closePage();
  setTimeout(() => openPreview(item), 120);
}

export function defaultName(type: ItemType) {
  const d = new Date();
  const label = { photo: 'Photo', gif: 'GIF', draw: 'Drawing', pixel: 'Pixel art', text: 'Text' }[type];
  return `${label} ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

export { Codec };
