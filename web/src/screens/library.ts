import { h } from '../ui/dom';

export function libraryScreen(): HTMLElement {
  return h('section', { class: 'screen-pad' }, h('h1', { class: 'title' }, 'Library'), h('p', { class: 'muted' }, 'Coming in the next update.'));
}
