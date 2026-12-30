// The clip-shaped frame around a screen canvas. Used for previews and the simulated clip.
import { h } from './dom';
import { Player } from '../render/player';

export interface ClipView {
  el: HTMLElement;
  player: Player;
  setScreen(landscape: boolean, flip: boolean): void;
  setBrightness(pct: number): void;
  setOff(off: boolean): void;
  destroy(): void;
}

export function clipView(opts: { scale?: number; button?: HTMLElement } = {}): ClipView {
  const canvas = h('canvas', { class: 'screen', width: 172, height: 320, 'aria-label': 'Clip screen' });
  const screenWrap = h('div', { class: 'screen-wrap' }, canvas);
  const body = h('div', { class: 'clip-body' }, screenWrap);
  const el = h('div', { class: 'clip', style: `--s:${opts.scale ?? 1.25}` }, h('div', { class: 'clip-bar' }), body, opts.button ?? null);
  const player = new Player(canvas);
  player.start();

  // Stop drawing while off-screen so previews don't waste battery.
  const io = new IntersectionObserver(([e]) => (e.isIntersecting ? player.start() : player.stop()));
  io.observe(el);

  return {
    el,
    player,
    setScreen(landscape, flip) { player.setScreen(landscape, flip); el.classList.toggle('landscape', landscape); },
    setBrightness(pct) { canvas.style.filter = `brightness(${0.35 + 0.65 * Math.min(1, pct / 80)})`; },
    setOff(off) { el.classList.toggle('off', off); },
    destroy() { io.disconnect(); player.destroy(); },
  };
}
