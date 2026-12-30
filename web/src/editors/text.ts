// Text: font, size, colours, alignment, outline, emoji; effects static / scroll / blink / rainbow.
import { h, slider, segmented, toast } from '../ui/dom';
import { screenSize, MAX_STRIP_PIXELS, type Orientation } from '../core/constants';
import type { Item } from '../store/db';
import { openPage, topBar, buildContainer, saveItem, finish, makeThumb, defaultName, blobBytes, toBlob, Codec } from './common';
import { swatches, BASIC_COLORS } from './tools';
import { defaultOrientation } from '../app/prefs';

export const FONTS = [
  { key: 'rounded', label: 'Rounded', family: '"Baloo 2"', weight: 700 },
  { key: 'script', label: 'Script', family: 'Pacifico', weight: 400 },
  { key: 'hand', label: 'Handwritten', family: 'Caveat', weight: 700 },
  { key: 'block', label: 'Block', family: 'Bungee', weight: 400 },
  { key: 'pixel', label: 'Pixel', family: '"Press Start 2P"', weight: 400 },
  { key: 'sans', label: 'Plain', family: 'system-ui, sans-serif', weight: 700 },
  { key: 'serif', label: 'Classic', family: 'Georgia, serif', weight: 700 },
] as const;
const EMOJI = '"Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji"';

export type Effect = 'static' | 'scroll' | 'blink' | 'rainbow';
export interface TextSource {
  text: string; font: string; size: number; color: string; bg: string; align: 'left' | 'center' | 'right';
  outline: boolean; outlineColor: string; outlineWidth: number; effect: Effect; speed: number; orientation: Orientation;
}
/** Sideways text runs along the clip's long side: laid out wide and turned to fill a tall clip. */
const sideways = (s: TextSource) => s.orientation === 'landscape';

const defaults = (o: Orientation): TextSource => ({
  text: 'Hello ✨', font: 'rounded', size: 44, color: '#ffffff', bg: '#000000', align: 'center',
  outline: false, outlineColor: '#e4577f', outlineWidth: 3, effect: 'static', speed: 5, orientation: o,
});

const fontCss = (s: TextSource) => {
  const f = FONTS.find((x) => x.key === s.font) ?? FONTS[0];
  return `${f.weight} ${s.size}px ${f.family}, ${EMOJI}, sans-serif`;
};
export async function loadFont(s: TextSource) {
  try { await document.fonts.load(fontCss(s), s.text || 'A'); } catch { /* falls back to system font */ }
}

/** Speed slider 1–10 → effect timing. */
export const scrollPxPerSec = (speed: number) => 15 + speed * 18; // 33…195 px/s
export const frameMs = (speed: number) => Math.round(1100 - speed * 95); // 1005…150 ms

function wrapLines(ctx: OffscreenCanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const test = line + w;
      if (ctx.measureText(test).width <= maxW || !line.trim()) line = test;
      else { out.push(line.trimEnd()); line = w.trimStart(); }
      // Break single words that are wider than the screen.
      while (ctx.measureText(line).width > maxW && line.length > 1) {
        let n = line.length - 1;
        while (n > 1 && ctx.measureText(line.slice(0, n)).width > maxW) n--;
        out.push(line.slice(0, n)); line = line.slice(n);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

type Fill = string | ((ctx: OffscreenCanvasRenderingContext2D, x0: number, x1: number) => CanvasGradient);
const rainbowFill = (phase: number): Fill => (ctx, x0, x1) => {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `hsl(${(phase + i * 60) % 360} 95% 60%)`);
  return g;
};

/** Draws a static text page (also used for blink/rainbow frames). */
export function renderPage(s: TextSource, fill: Fill, showText = true): OffscreenCanvas {
  const { w, h: hh } = screenSize(s.orientation);
  const c = new OffscreenCanvas(w, hh);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = s.bg;
  ctx.fillRect(0, 0, w, hh);
  if (!showText) return c;
  ctx.font = fontCss(s);
  ctx.textBaseline = 'middle';
  const pad = 8 + (s.outline ? s.outlineWidth : 0);
  const lines = wrapLines(ctx, s.text, w - pad * 2);
  const lh = s.size * 1.18;
  const y0 = hh / 2 - ((lines.length - 1) * lh) / 2;
  ctx.textAlign = s.align;
  const x = s.align === 'left' ? pad : s.align === 'right' ? w - pad : w / 2;
  ctx.lineJoin = 'round';
  lines.forEach((line, i) => {
    const y = y0 + i * lh;
    if (s.outline) { ctx.strokeStyle = s.outlineColor; ctx.lineWidth = s.outlineWidth * 2; ctx.strokeText(line, x, y); }
    ctx.fillStyle = typeof fill === 'string' ? fill : fill(ctx, 0, w);
    ctx.fillText(line, x, y);
  });
  return c;
}

/** One long strip: a screen-wide gap, then the text on a single line. The clip scrolls it. */
export function renderStrip(s: TextSource): { canvas: OffscreenCanvas; tooLong: boolean } {
  const { w, h: hh } = screenSize(s.orientation);
  const probe = new OffscreenCanvas(1, 1).getContext('2d')!;
  probe.font = fontCss(s);
  const line = s.text.replace(/\s*\n\s*/g, '   ');
  const pad = 16 + (s.outline ? s.outlineWidth : 0);
  const textW = Math.ceil(probe.measureText(line).width) + pad * 2;
  const width = Math.max(w, w + textW);
  const tooLong = width * hh > MAX_STRIP_PIXELS;
  const c = new OffscreenCanvas(tooLong ? w : width, hh);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = s.bg;
  ctx.fillRect(0, 0, c.width, hh);
  if (tooLong) return { canvas: c, tooLong };
  ctx.font = fontCss(s);
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (s.outline) { ctx.strokeStyle = s.outlineColor; ctx.lineWidth = s.outlineWidth * 2; ctx.strokeText(line, w + pad, hh / 2); }
  ctx.fillStyle = s.color;
  ctx.fillText(line, w + pad, hh / 2);
  return { canvas: c, tooLong };
}

export async function buildText(s: TextSource) {
  await loadFont(s);
  if (s.effect === 'scroll') {
    const { canvas, tooLong } = renderStrip(s);
    if (tooLong) throw new Error('too long');
    const png = await blobBytes(await toBlob(canvas, 'image/png'));
    return {
      rendered: buildContainer({ orientation: s.orientation, codec: Codec.Png, frames: [{ data: png, durationMs: 1000 }], bg: s.bg, scroll: { width: canvas.width, height: canvas.height, speed: scrollPxPerSec(s.speed) }, rotate: sideways(s) }),
      thumbSrc: renderPage({ ...s, effect: 'static' }, s.color),
    };
  }
  let pages: OffscreenCanvas[];
  if (s.effect === 'blink') pages = [renderPage(s, s.color), renderPage(s, s.color, false)];
  else if (s.effect === 'rainbow') pages = Array.from({ length: 12 }, (_, i) => renderPage(s, rainbowFill(i * 30)));
  else pages = [renderPage(s, s.color)];
  const ms = s.effect === 'rainbow' ? Math.max(40, Math.round(frameMs(s.speed) / 3)) : frameMs(s.speed);
  const frames = [];
  for (const p of pages) frames.push({ data: await blobBytes(await toBlob(p, 'image/png')), durationMs: ms });
  return { rendered: buildContainer({ orientation: s.orientation, codec: Codec.Png, frames, bg: s.bg, rotate: sideways(s) }), thumbSrc: pages[0] };
}

export async function openTextEditor(existing?: Item) {
  const s: TextSource = { ...(existing?.source as TextSource | undefined ?? defaults(defaultOrientation())) };
  let dirty = false;
  await loadFont(s);

  openPage((close) => {
    const preview = h('canvas', { class: 'edit-canvas' });
    const pctx = preview.getContext('2d')!;
    const frame = h('div', { class: 'edit-frame' }, preview);
    const warn = h('p', { class: 'error-text', hidden: true }, 'That’s too long to scroll at this size. Make the text shorter or smaller.');
    let anim = 0;
    let pages: OffscreenCanvas[] = [];
    let strip: OffscreenCanvas | null = null;

    const rebuild = async () => {
      await loadFont(s);
      const { w, h: hh } = screenSize(s.orientation);
      preview.width = w; preview.height = hh;
      frame.classList.toggle('landscape', s.orientation === 'landscape');
      warn.hidden = true;
      strip = null;
      if (s.effect === 'scroll') {
        const r = renderStrip(s);
        warn.hidden = !r.tooLong;
        strip = r.canvas;
        pages = [];
      } else if (s.effect === 'blink') pages = [renderPage(s, s.color), renderPage(s, s.color, false)];
      else if (s.effect === 'rainbow') pages = Array.from({ length: 12 }, (_, i) => renderPage(s, rainbowFill(i * 30)));
      else pages = [renderPage(s, s.color)];
    };
    const t0 = performance.now();
    const tick = (now: number) => {
      if (!preview.isConnected) return; // page closed
      const W = preview.width;
      if (strip) {
        const x = Math.floor(((now - t0) * scrollPxPerSec(s.speed)) / 1000) % strip.width;
        pctx.drawImage(strip, -x, 0);
        if (strip.width - x < W) pctx.drawImage(strip, strip.width - x, 0);
      } else if (pages.length) {
        const ms = s.effect === 'rainbow' ? Math.max(40, Math.round(frameMs(s.speed) / 3)) : frameMs(s.speed);
        pctx.drawImage(pages[Math.floor((now - t0) / ms) % pages.length], 0, 0);
      }
      anim = requestAnimationFrame(tick);
    };
    let deb = 0;
    const change = () => { dirty = true; clearTimeout(deb); deb = window.setTimeout(() => void rebuild(), 60); };

    const area = h('textarea', { class: 'input text-input', rows: 2, maxLength: 200, value: s.text, placeholder: 'Type something… emoji welcome 💖', oninput: () => { s.text = area.value; change(); } });
    const fontRow = h('div', { class: 'font-row' });
    const renderFonts = () => fontRow.replaceChildren(...FONTS.map((f) =>
      h('button', { class: `font-chip${f.key === s.font ? ' on' : ''}`, style: `font-family:${f.family};font-weight:${f.weight}`, onclick: () => { s.font = f.key; renderFonts(); change(); } }, f.label)));
    renderFonts();
    const outlineBox = h('div', { class: 'stack', hidden: !s.outline },
      h('label', { class: 'color-btn' }, 'Outline colour', h('input', { type: 'color', value: s.outlineColor, oninput: (e: Event) => { s.outlineColor = (e.target as HTMLInputElement).value; change(); } })),
      slider('Thickness', 1, 10, s.outlineWidth, (v) => { s.outlineWidth = v; change(); }));
    const alignSeg = segmented<TextSource['align']>([{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }], s.align, (v) => { s.align = v; change(); });

    const next = async () => {
      const busy = h('div', { class: 'busy' }, 'Preparing…');
      page.append(busy);
      try {
        const { rendered, thumbSrc } = await buildText(s);
        const item = await saveItem(existing, {
          type: 'text', name: s.text.replace(/\s+/g, ' ').trim().slice(0, 24) || defaultName('text'), orientation: s.orientation,
          source: { ...s }, rendered, thumb: await makeThumb(thumbSrc, thumbSrc.width, thumbSrc.height),
        });
        dirty = false;
        cancelAnimationFrame(anim);
        finish(item, close);
      } catch (e) {
        toast((e as Error).message === 'too long' ? 'That’s too long to scroll. Make it shorter or smaller.' : "Couldn't prepare the text. Please try again.", 'error');
      } finally { busy.remove(); }
    };

    const page = h('div', { class: 'editor' },
      topBar(existing ? 'Edit text' : 'Text', () => { cancelAnimationFrame(anim); history.back(); }, { label: 'Next', onclick: next }),
      h('div', { class: 'edit-stage' }, frame, warn),
      h('div', { class: 'controls' },
        area,
        segmented<Orientation>([{ value: 'portrait', label: 'Upright' }, { value: 'landscape', label: 'Sideways' }], s.orientation, (v) => { s.orientation = v; change(); }),
        segmented<Effect>([{ value: 'static', label: 'Still' }, { value: 'scroll', label: 'Scroll' }, { value: 'blink', label: 'Blink' }, { value: 'rainbow', label: 'Rainbow' }], s.effect, (v) => {
          s.effect = v; alignSeg.hidden = v === 'scroll'; change();
        }),
        slider('Speed', 1, 10, s.speed, (v) => { s.speed = v; dirty = true; }),
        fontRow,
        slider('Size', 12, 160, s.size, (v) => { s.size = v; change(); }, 1, (v) => `${v}px`),
        h('div', { class: 'stack tight' }, h('span', { class: 'lbl' }, 'Text colour'), swatches(BASIC_COLORS, s.color, (c) => { s.color = c; change(); }).el),
        h('div', { class: 'stack tight' }, h('span', { class: 'lbl' }, 'Background'), swatches(['#000000', '#ffffff', '#1d1a3a', '#3a0d24', '#0d3a2a', '#ff4d6d', '#ffd23f', '#9b5de5'], s.bg, (c) => { s.bg = c; change(); }).el),
        alignSeg,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.outline, onchange: (e: Event) => { s.outline = (e.target as HTMLInputElement).checked; outlineBox.hidden = !s.outline; change(); } }), 'Outline'),
        outlineBox));
    alignSeg.hidden = s.effect === 'scroll';
    void rebuild().then(() => (anim = requestAnimationFrame(tick)));
    return page;
  }, { confirmLeave: () => dirty });
}
