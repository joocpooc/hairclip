import { h, icon } from '../ui/dom';
import { openPhotoEditor } from '../editors/photo';
import { openGifEditor } from '../editors/gif';
import { openDrawEditor } from '../editors/draw';
import { startPixelArt } from '../editors/pixel';
import { openTextEditor } from '../editors/text';

type Maker = { key: string; title: string; desc: string; icon: string; open: () => void | Promise<void> };

export function createScreen(): HTMLElement {
  const makers: Maker[] = [
    { key: 'photo', title: 'Photo', desc: 'Crop a picture', icon: 'photo', open: () => openPhotoEditor() },
    { key: 'gif', title: 'GIF', desc: 'Animated picture', icon: 'gif', open: () => openGifEditor() },
    { key: 'draw', title: 'Draw', desc: 'Paint with your finger', icon: 'brush', open: () => openDrawEditor() },
    { key: 'pixel', title: 'Pixel art', desc: 'Little squares, big style', icon: 'pixel', open: () => startPixelArt() },
    { key: 'text', title: 'Text', desc: 'Words, emoji, scrolling', icon: 'text', open: () => openTextEditor() },
  ];
  return h('section', { class: 'screen-pad' },
    h('h1', { class: 'title' }, 'Make something'),
    h('div', { class: 'tiles' }, makers.map((m) =>
      h('button', { class: `tile t-${m.key}`, onclick: () => void m.open() },
        h('span', { class: 'tile-icon' }, icon(m.icon, 28)),
        h('span', { class: 'tile-title' }, m.title),
        h('span', { class: 'tile-desc' }, m.desc)))));
}
