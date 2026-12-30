import { h } from '../ui/dom';
import { conn } from '../app/conn';

export function settingsScreen(): HTMLElement {
  const sim = h('input', { type: 'checkbox', checked: conn.simulated, onchange: () => conn.setSimulated(sim.checked) });
  return h('section', { class: 'screen-pad' },
    h('h1', { class: 'title' }, 'Settings'),
    h('label', { class: 'card row between' }, h('span', null, 'Simulated clip'), sim));
}
