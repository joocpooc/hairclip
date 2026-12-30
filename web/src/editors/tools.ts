// Shared editor helpers: undo history, flood fill, toolbars, colour swatches.
import { h, icon } from '../ui/dom';

export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(private present: T, private limit = 40) {}
  get value() { return this.present; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  push(next: T) {
    this.past.push(this.present);
    if (this.past.length > this.limit) this.past.shift();
    this.present = next;
    this.future = [];
  }
  undo() { if (this.past.length) { this.future.push(this.present); this.present = this.past.pop()!; } return this.present; }
  redo() { if (this.future.length) { this.past.push(this.present); this.present = this.future.pop()!; } return this.present; }
  reset(v: T) { this.past = []; this.future = []; this.present = v; }
}

/**
 * Scanline flood fill on packed 32-bit pixels. `tolerance` is the max per-channel difference
 * (0 = exact match, used by pixel art). Returns false if nothing changed.
 */
export function floodFill(px: Uint32Array, w: number, hgt: number, x: number, y: number, color: number, tolerance = 0): boolean {
  if (x < 0 || y < 0 || x >= w || y >= hgt) return false;
  const target = px[y * w + x];
  if (target === color) return false;
  const tr = target & 255, tg = (target >>> 8) & 255, tb = (target >>> 16) & 255, ta = target >>> 24;
  const match = tolerance === 0
    ? (c: number) => c === target
    : (c: number) => Math.abs((c & 255) - tr) <= tolerance && Math.abs(((c >>> 8) & 255) - tg) <= tolerance &&
      Math.abs(((c >>> 16) & 255) - tb) <= tolerance && Math.abs((c >>> 24) - ta) <= tolerance;
  const seen = new Uint8Array(w * hgt);
  const stack = [x, y];
  while (stack.length) {
    const sy = stack.pop()!, sx0 = stack.pop()!;
    let sx = sx0;
    while (sx >= 0 && !seen[sy * w + sx] && match(px[sy * w + sx])) sx--;
    sx++;
    let up = false, down = false;
    for (; sx < w && !seen[sy * w + sx] && match(px[sy * w + sx]); sx++) {
      const i = sy * w + sx;
      px[i] = color;
      seen[i] = 1;
      if (sy > 0) {
        const m = !seen[i - w] && match(px[i - w]);
        if (m && !up) { stack.push(sx, sy - 1); up = true; } else if (!m) up = false;
      }
      if (sy < hgt - 1) {
        const m = !seen[i + w] && match(px[i + w]);
        if (m && !down) { stack.push(sx, sy + 1); down = true; } else if (!m) down = false;
      }
    }
  }
  return true;
}

/** '#rrggbb' → packed ABGR (ImageData little-endian order), opaque. */
export function hexToPacked(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (0xff000000 | ((n & 255) << 16) | (n & 0xff00) | ((n >> 16) & 255)) >>> 0;
}
export function packedToHex(c: number): string {
  const r = c & 255, g = (c >>> 8) & 255, b = (c >>> 16) & 255;
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

export type ToolDef<T extends string> = { key: T; label: string; icon: string };
export function toolbar<T extends string>(tools: ToolDef<T>[], value: T, onchange: (t: T) => void) {
  const el = h('div', { class: 'toolbar', role: 'toolbar' });
  const render = (v: T) => el.replaceChildren(...tools.map((t) =>
    h('button', { class: `tool${t.key === v ? ' on' : ''}`, 'aria-pressed': String(t.key === v), title: t.label, onclick: () => { render(t.key); onchange(t.key); } },
      icon(t.icon), h('span', null, t.label))));
  render(value);
  return { el, set: render };
}

export function swatches(colors: string[], value: string, onpick: (c: string) => void) {
  const el = h('div', { class: 'swatches' });
  let current = value;
  const custom = h('input', { type: 'color', value, 'aria-label': 'Custom colour', oninput: () => pick(custom.value) });
  const render = () => {
    el.replaceChildren(
      ...colors.map((c) => h('button', { class: `sw${c.toLowerCase() === current.toLowerCase() ? ' on' : ''}`, style: `--c:${c}`, 'aria-label': c, onclick: () => pick(c) })),
      h('label', { class: 'sw custom', title: 'More colours' }, custom));
  };
  const pick = (c: string) => { current = c; custom.value = c; render(); onpick(c); };
  render();
  return { el, set: (c: string) => { current = c; custom.value = c; render(); }, setColors: (cs: string[]) => { colors = cs; render(); } };
}

export function undoRedo(onUndo: () => void, onRedo: () => void) {
  const u = h('button', { class: 'icon-btn', 'aria-label': 'Undo', onclick: onUndo }, icon('undo'));
  const r = h('button', { class: 'icon-btn', 'aria-label': 'Redo', onclick: onRedo }, icon('redo'));
  return { el: h('div', { class: 'row tight' }, u, r), update: (canU: boolean, canR: boolean) => { u.disabled = !canU; r.disabled = !canR; } };
}

export const BASIC_COLORS = ['#ffffff', '#000000', '#ff4d6d', '#ff9f1c', '#ffd23f', '#3ddc97', '#2ec4f1', '#4361ee', '#9b5de5', '#f15bb5', '#8d6e63', '#9e9e9e'];
