// Freehand drawing: brush, eraser, fill, colour, size, undo/redo, clear → one PNG frame.
import { h, slider, segmented, toast, confirmSheet, icon } from '../ui/dom';
import { screenSize, type Orientation } from '../core/constants';
import type { Item } from '../store/db';
import { openPage, topBar, buildContainer, saveItem, finish, makeThumb, defaultName, blobBytes, toBlob, Codec } from './common';
import { History, floodFill, hexToPacked, toolbar, swatches, undoRedo, BASIC_COLORS } from './tools';
import { defaultOrientation } from '../app/prefs';

export interface DrawSource { layer: Blob; bg: string; orientation: Orientation }
type Tool = 'brush' | 'eraser' | 'fill';

export async function openDrawEditor(existing?: Item, startOrientation?: Orientation) {
  const src = existing?.source as DrawSource | undefined;
  let orientation: Orientation = src?.orientation ?? startOrientation ?? defaultOrientation();
  let bg = src?.bg ?? '#000000';
  let color = '#ff4d6d';
  let size = 6;
  let tool: Tool = 'brush';
  let dirty = false;
  const initial = src ? await createImageBitmap(src.layer) : null;

  openPage((close) => {
    const { w, h: hh } = screenSize(orientation);
    // Transparent drawing layer; the background colour is composited on export.
    const layer = h('canvas', { class: 'edit-canvas', width: w, height: hh });
    const lctx = layer.getContext('2d', { willReadFrequently: true })!;
    if (initial) lctx.drawImage(initial, 0, 0);
    const frame = h('div', { class: 'edit-frame', style: `--bg:${bg}` }, layer);
    frame.classList.toggle('landscape', orientation === 'landscape');
    const paintBg = () => { layer.style.background = bg; };
    paintBg();

    const hist = new History<ImageData>(lctx.getImageData(0, 0, w, hh));
    const ur = undoRedo(() => { lctx.putImageData(hist.undo(), 0, 0); sync(); }, () => { lctx.putImageData(hist.redo(), 0, 0); sync(); });
    const sync = () => ur.update(hist.canUndo, hist.canRedo);
    const commit = () => { hist.push(lctx.getImageData(0, 0, w, hh)); dirty = true; sync(); };
    sync();

    // ---- pointer drawing ----
    let drawing = false, lx = 0, ly = 0;
    const toPx = (e: PointerEvent) => {
      const r = layer.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * w, ((e.clientY - r.top) / r.height) * hh];
    };
    const stroke = (x0: number, y0: number, x1: number, y1: number) => {
      lctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
      lctx.strokeStyle = color;
      lctx.lineWidth = size;
      lctx.lineCap = lctx.lineJoin = 'round';
      lctx.beginPath(); lctx.moveTo(x0, y0); lctx.lineTo(x1, y1); lctx.stroke();
    };
    layer.style.touchAction = 'none';
    layer.addEventListener('pointerdown', (e) => {
      const [x, y] = toPx(e);
      if (tool === 'fill') {
        const img = lctx.getImageData(0, 0, w, hh);
        if (floodFill(new Uint32Array(img.data.buffer), w, hh, Math.floor(x), Math.floor(y), hexToPacked(color), 40)) { lctx.putImageData(img, 0, 0); commit(); }
        return;
      }
      layer.setPointerCapture(e.pointerId);
      drawing = true; lx = x; ly = y;
      stroke(x, y, x + 0.01, y);
    });
    layer.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const evs = e.getCoalescedEvents?.() ?? [];
      for (const ce of evs.length ? evs : [e]) { const [x, y] = toPx(ce); stroke(lx, ly, x, y); lx = x; ly = y; }
    });
    const end = () => { if (drawing) { drawing = false; lctx.globalCompositeOperation = 'source-over'; commit(); } };
    layer.addEventListener('pointerup', end);
    layer.addEventListener('pointercancel', end);

    const tools = toolbar<Tool>([
      { key: 'brush', label: 'Brush', icon: 'brush' }, { key: 'eraser', label: 'Eraser', icon: 'eraser' }, { key: 'fill', label: 'Fill', icon: 'fill' },
    ], tool, (t) => (tool = t));
    const sw = swatches(BASIC_COLORS, color, (c) => { color = c; if (tool === 'eraser') { tool = 'brush'; tools.set('brush'); } });

    const next = async () => {
      const busy = h('div', { class: 'busy' }, 'Preparing…');
      page.append(busy);
      try {
        const out = new OffscreenCanvas(w, hh);
        const o = out.getContext('2d')!;
        o.fillStyle = bg; o.fillRect(0, 0, w, hh); o.drawImage(layer, 0, 0);
        const png = await blobBytes(await toBlob(out, 'image/png'));
        const rendered = buildContainer({ orientation, codec: Codec.Png, frames: [{ data: png, durationMs: 1000 }], bg });
        const item = await saveItem(existing, {
          type: 'draw', name: defaultName('draw'), orientation,
          source: { layer: await toBlob(layer, 'image/png'), bg, orientation } satisfies DrawSource,
          rendered, thumb: await makeThumb(out, w, hh),
        });
        dirty = false;
        finish(item, close);
      } catch { toast("Couldn't prepare the drawing. Please try again.", 'error'); } finally { busy.remove(); }
    };

    const page = h('div', { class: 'editor' },
      topBar(existing ? 'Edit drawing' : 'Draw', () => history.back(), { label: 'Next', onclick: next }),
      h('div', { class: 'edit-stage' }, frame),
      h('div', { class: 'controls' },
        h('div', { class: 'row between' }, tools.el, ur.el),
        sw.el,
        slider('Size', 1, 40, size, (v) => (size = v), 1, (v) => `${v}px`),
        h('div', { class: 'row' },
          h('label', { class: 'color-btn' }, 'Background', h('input', { type: 'color', value: bg, oninput: (e: Event) => { bg = (e.target as HTMLInputElement).value; paintBg(); dirty = true; } })),
          h('button', { class: 'btn ghost', onclick: async () => { if (await confirmSheet('Clear the drawing?', 'You can undo this.', 'Clear', true)) { lctx.clearRect(0, 0, w, hh); commit(); } } }, icon('trash'), 'Clear')),
        existing ? null : orientSeg()));
    // Switching orientation on a new drawing starts a fresh canvas at the other size.
    function orientSeg(): HTMLElement {
      const seg = segmented<Orientation>([{ value: 'portrait', label: 'Tall' }, { value: 'landscape', label: 'Wide' }], orientation, async (v) => {
        if (v === orientation) return;
        if (dirty && !(await confirmSheet('Start a new canvas?', 'Changing shape clears this drawing.', 'Clear', true))) {
          seg.replaceWith(orientSeg());
          return;
        }
        dirty = false;
        close();
        setTimeout(() => void openDrawEditor(undefined, v), 250);
      });
      return seg;
    }
    return page;
  }, { confirmLeave: () => dirty });
}
