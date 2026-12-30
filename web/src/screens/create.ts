import { h, icon, toast } from '../ui/dom';
import { openPhotoEditor } from '../editors/photo';

type Maker = { key: string; title: string; desc: string; icon: string; open?: () => void | Promise<void> };

export function createScreen(): HTMLElement {
  const makers: Maker[] = [
    { key: 'photo', title: 'Photo', desc: 'Crop a picture', icon: 'photo', open: () => openPhotoEditor() },
    { key: 'gif', title: 'GIF', desc: 'Animated picture', icon: 'gif' },
    { key: 'draw', title: 'Draw', desc: 'Paint with your finger', icon: 'brush' },
    { key: 'pixel', title: 'Pixel art', desc: 'Little squares, big style', icon: 'pixel' },
    { key: 'text', title: 'Text', desc: 'Words, emoji, scrolling', icon: 'text' },
  ];
  return h('section', { class: 'screen-pad' },
    h('h1', { class: 'title' }, 'Make something'),
    h('div', { class: 'tiles' }, makers.map((m) =>
      h('button', { class: `tile t-${m.key}`, onclick: () => (m.open ? m.open() : toast('Coming soon')) },
        h('span', { class: 'tile-icon' }, icon(m.icon, 28)),
        h('span', { class: 'tile-title' }, m.title),
        h('span', { class: 'tile-desc' }, m.desc)))));
}
