// Pixel art: grid editor at the screen's ratio, nearest-neighbour scaling only, multi-frame with onion skin.
import { h, icon, slider, segmented, toast } from '../ui/dom';
import { screenSize, type Orientation } from '../core/constants';
import type { Item } from '../store/db';
import { openPage, topBar, buildContainer, saveItem, finish, makeThumb, defaultName, blobBytes, toBlob, Codec } from './common';
import { History, floodFill, hexToPacked, packedToHex, toolbar, swatches, undoRedo } from './tools';
import { defaultOrientation } from '../app/prefs';

/** Grids whose integer scale fits the 172×320 screen (portrait sizes; landscape swaps them). */
export const GRIDS = [
  { w: 17, h: 32, scale: 10, label: 'Chunky' },
  { w: 21, h: 40, scale: 8, label: 'Big' },
  { w: 43, h: 80, scale: 4, label: 'Medium' },
  { w: 86, h: 160, scale: 2, label: 'Fine' },
] as const;

export const PALETTES: Record<string, string[]> = {
  Candy: ['#ffffff', '#000000', '#ffb3c6', '#ff4d6d', '#c9184a', '#ffd6a5', '#fdffb6', '#caffbf', '#9bf6ff', '#a0c4ff', '#bdb2ff', '#ffc6ff'],
  Bright: ['#ffffff', '#000000', '#e63946', '#f77f00', '#fcbf49', '#2a9d8f', '#06d6a0', '#118ab2', '#3a0ca3', '#7209b7', '#f72585', '#6c757d'],
  Retro: ['#0f0f1b', '#565a75', '#c6b7be', '#fafbf6', '#7b3f00', '#d4a373', '#ff6b35', '#ffd23f', '#3bceac', '#0ead69', '#3d5a80', '#ee4266'],
  Earth: ['#fefae0', '#283618', '#606c38', '#dda15e', '#bc6c25', '#8d5524', '#c68642', '#e0ac69', '#f1c27d', '#ffdbac', '#4a4e69', '#9a8c98'],
};

export interface PixelSource { grid: number; orientation: Orientation; bg: string; fps: number; frames: Uint32Array[]; palette: string }
type Tool = 'pencil' | 'eraser' | 'fill' | 'picker';

export function gridDims(grid: number, o: Orientation) {
  const g = GRIDS[grid];
  return o === 'portrait' ? { gw: g.w, gh: g.h, scale: g.scale } : { gw: g.h, gh: g.w, scale: g.scale };
}

/** Render one frame at full screen size with nearest-neighbour scaling. */
export function renderPixelFrame(px: Uint32Array, gw: number, gh: number, scale: number, o: Orientation, bg: string): OffscreenCanvas {
  const small = new OffscreenCanvas(gw, gh);
  small.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.slice().buffer as ArrayBuffer), gw, gh), 0, 0);
  const { w, h: hh } = screenSize(o);
  const out = new OffscreenCanvas(w, hh);
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, hh);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, Math.floor((w - gw * scale) / 2), Math.floor((hh - gh * scale) / 2), gw * scale, gh * scale);
  return out;
}

export async function openPixelEditor(existing?: Item, opts: { grid?: number; orientation?: Orientation } = {}) {
  const src = existing?.source as PixelSource | undefined;
  const grid = src?.grid ?? opts.grid ?? 1;
  const orientation: Orientation = src?.orientation ?? opts.orientation ?? defaultOrientation();
  const { gw, gh, scale } = gridDims(grid, orientation);
  let bg = src?.bg ?? '#000000';
  let fps = src?.fps ?? 4;
  let paletteName = src?.palette ?? 'Candy';
  let color = PALETTES[paletteName][3];
  let tool: Tool = 'pencil';
  let mirror = false;
  let onion = true;
  let cur = 0;
  let dirty = false;
  let playing = 0;
  const hist = new History<Uint32Array[]>(src?.frames.map((f) => f.slice()) ?? [new Uint32Array(gw * gh)], 60);

  openPage((close) => {
    const cell = Math.max(4, Math.floor(Math.min(window.innerWidth - 40, 400) / gw));
    const fitH = Math.floor((window.innerHeight * 0.48) / gh);
    const cs = Math.max(3, Math.min(cell, fitH));
    const canvas = h('canvas', { class: 'pixel-canvas', width: gw * cs, height: gh * cs });
    const ctx = canvas.getContext('2d')!;
    const strip = h('div', { class: 'frames' });

    const frames = () => hist.value;
    const draw = () => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const paint = (px: Uint32Array, alpha: number) => {
        ctx.globalAlpha = alpha;
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
          const c = px[y * gw + x];
          if (c >>> 24) { ctx.fillStyle = packedToHex(c); ctx.fillRect(x * cs, y * cs, cs, cs); }
        }
        ctx.globalAlpha = 1;
      };
      if (onion && cur > 0 && !playing) paint(frames()[cur - 1], 0.28);
      paint(frames()[playing ? playIdx : cur], 1);
      if (cs >= 6 && !playing) {
        ctx.strokeStyle = 'rgba(128,128,128,0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 1; x < gw; x++) { ctx.moveTo(x * cs + 0.5, 0); ctx.lineTo(x * cs + 0.5, gh * cs); }
        for (let y = 1; y < gh; y++) { ctx.moveTo(0, y * cs + 0.5); ctx.lineTo(gw * cs, y * cs + 0.5); }
        ctx.stroke();
        if (mirror) { ctx.strokeStyle = 'rgba(228,87,127,0.7)'; ctx.beginPath(); ctx.moveTo((gw * cs) / 2, 0); ctx.lineTo((gw * cs) / 2, gh * cs); ctx.stroke(); }
      }
    };
    const thumbs = () => {
      strip.replaceChildren(...frames().map((px, i) => {
        const t = h('canvas', { width: gw, height: gh, class: `frame-thumb${i === cur ? ' on' : ''}`, onclick: () => { cur = i; refresh(); } });
        const tc = t.getContext('2d')!;
        tc.fillStyle = bg; tc.fillRect(0, 0, gw, gh);
        const tmp = new OffscreenCanvas(gw, gh);
        tmp.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.slice().buffer as ArrayBuffer), gw, gh), 0, 0);
        tc.drawImage(tmp, 0, 0);
        return t;
      }), h('button', { class: 'frame-add', 'aria-label': 'Add frame', onclick: addFrame }, icon('plus')));
    };
    const refresh = () => { cur = Math.min(cur, frames().length - 1); draw(); thumbs(); ur.update(hist.canUndo, hist.canRedo); delBtn.disabled = frames().length < 2; };

    // ---- editing (copy-on-write per stroke so undo only stores changed frames) ----
    let working: Uint32Array | null = null;
    const begin = () => { working = frames()[cur].slice(); };
    const finishStroke = () => {
      if (!working) return;
      const before = frames()[cur];
      if (working.some((v, i) => v !== before[i])) { const next = frames().slice(); next[cur] = working; hist.push(next); dirty = true; }
      working = null;
      refresh();
    };
    const setPx = (x: number, y: number, c: number) => {
      if (!working || x < 0 || y < 0 || x >= gw || y >= gh) return;
      working[y * gw + x] = c;
      if (mirror) working[y * gw + (gw - 1 - x)] = c;
    };
    const cellAt = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return [Math.floor(((e.clientX - r.left) / r.width) * gw), Math.floor(((e.clientY - r.top) / r.height) * gh)];
    };
    const drawLive = () => {
      if (!working) return;
      const saved = frames()[cur];
      hist.value[cur] = working; // temporary view of the working copy
      draw();
      hist.value[cur] = saved;
    };
    let down = false, lastCell = [-1, -1];
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', (e) => {
      if (playing) return;
      const [x, y] = cellAt(e);
      if (tool === 'picker') {
        const c = frames()[cur][y * gw + x];
        if (c >>> 24) { color = packedToHex(c); sw.set(color); tool = 'pencil'; tb.set('pencil'); }
        return;
      }
      begin();
      if (tool === 'fill') {
        floodFill(working!, gw, gh, x, y, hexToPacked(color));
        if (mirror) floodFill(working!, gw, gh, gw - 1 - x, y, hexToPacked(color));
        finishStroke();
        return;
      }
      down = true;
      canvas.setPointerCapture(e.pointerId);
      setPx(x, y, tool === 'eraser' ? 0 : hexToPacked(color));
      lastCell = [x, y];
      drawLive();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!down) return;
      const [x, y] = cellAt(e);
      if (x === lastCell[0] && y === lastCell[1]) return;
      // Bresenham between cells so fast swipes leave no gaps.
      let [x0, y0] = lastCell;
      const dx = Math.abs(x - x0), dy = -Math.abs(y - y0), sx = x0 < x ? 1 : -1, sy = y0 < y ? 1 : -1;
      let err = dx + dy;
      const c = tool === 'eraser' ? 0 : hexToPacked(color);
      for (;;) {
        setPx(x0, y0, c);
        if (x0 === x && y0 === y) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
      lastCell = [x, y];
      drawLive();
    });
    const up = () => { if (down) { down = false; finishStroke(); } };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);

    function addFrame() {
      if (frames().length >= 60) { toast('That’s the most frames for pixel art.'); return; }
      const next = frames().slice();
      next.splice(cur + 1, 0, frames()[cur].slice());
      hist.push(next); cur++; dirty = true; refresh();
    }
    const delBtn = h('button', { class: 'btn ghost small', onclick: async () => {
      if (frames().length < 2) return;
      const next = frames().slice(); next.splice(cur, 1); hist.push(next); dirty = true; refresh();
    } }, icon('trash', 18), 'Frame');

    // ---- playback preview ----
    let playIdx = 0;
    const playBtn = h('button', { class: 'btn ghost small', onclick: () => {
      if (playing) { clearInterval(playing); playing = 0; playBtn.lastChild!.textContent = 'Play'; draw(); return; }
      if (frames().length < 2) { toast('Add a second frame to animate.'); return; }
      playIdx = 0;
      playing = window.setInterval(() => { playIdx = (playIdx + 1) % frames().length; draw(); }, 1000 / fps);
      playBtn.lastChild!.textContent = 'Stop';
      draw();
    } }, icon('play', 18), 'Play');

    const ur = undoRedo(() => { hist.undo(); refresh(); }, () => { hist.redo(); refresh(); });
    const tb = toolbar<Tool>([
      { key: 'pencil', label: 'Pencil', icon: 'pencil' }, { key: 'eraser', label: 'Eraser', icon: 'eraser' },
      { key: 'fill', label: 'Fill', icon: 'fill' }, { key: 'picker', label: 'Pick', icon: 'picker' },
    ], tool, (t) => (tool = t));
    const sw = swatches(PALETTES[paletteName], color, (c) => { color = c; if (tool === 'eraser' || tool === 'picker') { tool = 'pencil'; tb.set('pencil'); } });
    const mirrorBtn = h('button', { class: 'icon-btn', 'aria-label': 'Mirror', 'aria-pressed': 'false', title: 'Mirror', onclick: () => {
      mirror = !mirror; mirrorBtn.classList.toggle('on', mirror); mirrorBtn.setAttribute('aria-pressed', String(mirror)); draw();
    } }, icon('mirror'));
    const onionBtn = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: onion, onchange: (e: Event) => { onion = (e.target as HTMLInputElement).checked; draw(); } }), 'Onion skin');

    const next = async () => {
      if (playing) { clearInterval(playing); playing = 0; }
      const busy = h('div', { class: 'busy' }, 'Preparing…');
      page.append(busy);
      try {
        const fr = frames();
        const durationMs = Math.round(1000 / fps);
        const pngs = [];
        for (const px of fr) pngs.push({ data: await blobBytes(await toBlob(renderPixelFrame(px, gw, gh, scale, orientation, bg), 'image/png')), durationMs });
        const rendered = buildContainer({ orientation, codec: Codec.Png, frames: pngs, bg });
        const first = renderPixelFrame(fr[0], gw, gh, scale, orientation, bg);
        const item = await saveItem(existing, {
          type: 'pixel', name: defaultName('pixel'), orientation,
          source: { grid, orientation, bg, fps, frames: fr.map((f) => f.slice()), palette: paletteName } satisfies PixelSource,
          rendered, thumb: await makeThumb(first, first.width, first.height),
        });
        dirty = false;
        finish(item, close);
      } catch { toast("Couldn't prepare the pixel art. Please try again.", 'error'); } finally { busy.remove(); }
    };

    const palettePick = h('select', { class: 'select', 'aria-label': 'Palette', onchange: () => {
      paletteName = palettePick.value; sw.setColors(PALETTES[paletteName]);
    } }, Object.keys(PALETTES).map((p) => h('option', { value: p, selected: p === paletteName }, p)));

    const page = h('div', { class: 'editor' },
      topBar(existing ? 'Edit pixel art' : 'Pixel art', () => history.back(), { label: 'Next', onclick: next }),
      h('div', { class: 'edit-stage' }, h('div', { class: 'pixel-wrap' }, canvas)),
      h('div', { class: 'controls' },
        h('div', { class: 'row between' }, tb.el, h('div', { class: 'row tight' }, mirrorBtn, ur.el)),
        h('div', { class: 'row between' }, palettePick, h('label', { class: 'color-btn' }, 'Background',
          h('input', { type: 'color', value: bg, oninput: (e: Event) => { bg = (e.target as HTMLInputElement).value; dirty = true; refresh(); } }))),
        sw.el,
        h('div', { class: 'card flat' },
          h('div', { class: 'row between' }, h('b', null, 'Frames'), h('div', { class: 'row tight' }, playBtn, delBtn)),
          strip,
          h('div', { class: 'row between' }, onionBtn),
          slider('Speed', 1, 12, fps, (v) => { fps = v; dirty = true; if (playing) { playBtn.click(); playBtn.click(); } }, 1, (v) => `${v} fps`))));
    refresh();
    return page;
  }, { confirmLeave: () => dirty });
}

/** Grid/orientation picker shown before a new pixel-art canvas opens. */
export function choosePixelGrid(): Promise<{ grid: number; orientation: Orientation } | null> {
  return import('../ui/dom').then(({ sheet }) => new Promise((resolve) => {
    let orientation: Orientation = defaultOrientation();
    let result: { grid: number; orientation: Orientation } | null = null;
    const list = h('div', { class: 'grid-choices' });
    const render = () => list.replaceChildren(...GRIDS.map((g, i) => {
      const d = gridDims(i, orientation);
      return h('button', { class: 'grid-choice', onclick: () => { result = { grid: i, orientation }; close(); } },
        h('span', { class: `grid-swatch${orientation === 'landscape' ? ' wide' : ''}`, style: `--cells:${d.gw}` }),
        h('b', null, g.label), h('span', { class: 'muted small' }, `${d.gw} × ${d.gh}`));
    }));
    render();
    const close = sheet(h('div', { class: 'stack' },
      h('h2', null, 'Pick a canvas'),
      segmented<Orientation>([{ value: 'portrait', label: 'Tall' }, { value: 'landscape', label: 'Wide' }], orientation, (v) => { orientation = v; render(); }),
      list), { onClose: () => resolve(result) });
  }));
}

export async function startPixelArt() {
  const choice = await choosePixelGrid();
  if (choice) await openPixelEditor(undefined, choice);
}
