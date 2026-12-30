// Settings: clip brightness/orientation/flip/sleep/screen off, battery, firmware; app options.
import { h, icon, slider, segmented, toast, confirmSheet } from '../ui/dom';
import { conn, hasWebBluetooth } from '../app/conn';
import { rememberOrientation } from '../app/prefs';
import { friendlyError } from '../transport/client';
import { batteryText } from './clip';
import type { DeviceSettings } from '../core/protocol';

export const APP_VERSION = '1.0.0';
const SLEEP = [{ v: 0, label: 'Never' }, { v: 15, label: '15 min' }, { v: 30, label: '30 min' }, { v: 60, label: '1 hour' }, { v: 120, label: '2 hours' }, { v: 240, label: '4 hours' }];

export function settingsScreen(): HTMLElement {
  const root = h('section', { class: 'screen-pad' });
  const clipCard = h('div', { class: 'card stack' });
  let pending: DeviceSettings | null = null;
  let timer = 0;

  const apply = (patch: Partial<DeviceSettings>) => {
    if (!conn.settings) return;
    pending = { ...(pending ?? conn.settings), ...patch };
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const s = pending!;
      pending = null;
      try {
        const c = await conn.ensure();
        conn.settings = await c.setSettings(s);
        rememberOrientation(conn.settings.landscape);
      } catch (e) { toast(friendlyError(e), 'error'); }
    }, 250);
  };

  const renderClip = () => {
    const s = conn.settings;
    if (conn.state !== 'ready' || !s || !conn.info) {
      clipCard.replaceChildren(
        h('h2', null, 'Your clip'),
        h('p', { class: 'muted' }, 'Connect to change brightness, shape and sleep settings.'),
        !conn.simulated && !hasWebBluetooth() ? h('p', { class: 'error-text' }, 'Bluetooth isn’t available in this browser. See the Clip tab for help.') :
          h('button', { class: 'btn primary', disabled: conn.state === 'connecting', onclick: () => conn.ensure().catch((e) => toast(friendlyError(e), 'error')) }, icon('bt'), conn.state === 'connecting' ? 'Connecting…' : 'Connect'));
      return;
    }
    const i = conn.info;
    const bat = batteryText(i.batteryMv);
    clipCard.replaceChildren(
      h('h2', null, 'Your clip'),
      slider('Brightness', 5, 80, s.brightness, (v) => apply({ brightness: v }), 5, (v) => `${v}%`),
      h('p', { class: 'muted small' }, 'Lower brightness makes the battery last longer.'),
      h('div', { class: 'stack tight' }, h('span', { class: 'lbl' }, 'Shape'),
        segmented([{ value: 'p', label: 'Tall' }, { value: 'l', label: 'Wide' }], s.landscape ? 'l' : 'p', (v) => apply({ landscape: v === 'l' })),
        h('p', { class: 'muted small' }, 'New things are made in this shape. Ones made in the other shape show smaller, with borders.')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.flip, onchange: (e: Event) => apply({ flip: (e.target as HTMLInputElement).checked }) }), 'Turn upside down'),
      h('div', { class: 'stack tight' }, h('span', { class: 'lbl' }, 'Go to sleep after'),
        h('select', { class: 'select', onchange: (e: Event) => apply({ sleepMin: Number((e.target as HTMLSelectElement).value) }) },
          SLEEP.map((o) => h('option', { value: o.v, selected: o.v === s.sleepMin }, o.label)))),
      h('button', { class: 'btn ghost', onclick: async () => {
        if (!(await confirmSheet('Turn the clip off?', 'The screen and Bluetooth turn off. Press the clip button to wake it up.', 'Turn off'))) return;
        try { await conn.client?.sleep(); toast('Clip is sleeping. Press its button to wake it.', 'ok'); } catch (e) { toast(friendlyError(e), 'error'); }
      } }, 'Turn screen off now'),
      h('dl', { class: 'facts' },
        h('dt', null, 'Battery'), h('dd', null, bat ? bat[0].toUpperCase() + bat.slice(1) : 'Not available'),
        h('dt', null, 'Storage'), h('dd', null, `${((i.storageTotal - i.storageFree) / 1048576).toFixed(1)} of ${(i.storageTotal / 1048576).toFixed(1)} MB used`),
        h('dt', null, 'Firmware'), h('dd', null, i.fw)));
  };

  const sim = h('input', { type: 'checkbox', checked: conn.simulated, onchange: () => conn.setSimulated(sim.checked) });
  root.append(
    h('h1', { class: 'title' }, 'Settings'),
    clipCard,
    h('details', { class: 'card help' },
      h('summary', null, 'How Bluetooth works on the clip'),
      h('p', null, 'To save battery, the clip only listens for your phone for 3 minutes after it turns on. After that, Bluetooth sleeps.'),
      h('ul', null,
        h('li', null, h('b', null, 'Double-press'), ' the clip button to wake Bluetooth for 3 minutes.'),
        h('li', null, 'Press it once to show the next picture.'),
        h('li', null, 'Hold it for ', h('b', null, '5 seconds'), ' to pair a new phone.'),
        h('li', null, 'Hold it for ', h('b', null, '15 seconds'), ' to erase everything (a countdown shows first).'))),
    h('div', { class: 'card stack' },
      h('h2', null, 'App'),
      h('label', { class: 'row between' }, h('span', null, 'Simulated clip', h('br'), h('span', { class: 'muted small' }, 'Try everything without the real clip')), sim),
      h('p', { class: 'muted small' }, `Version ${APP_VERSION} · works offline · nothing leaves your phone except to your clip`)));
  conn.subscribe(() => { if (!pending) renderClip(); });
  renderClip();
  return root;
}
