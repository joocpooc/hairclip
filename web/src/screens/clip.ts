// Home tab: the clip (simulated or mirrored), connection and status.
import { h, icon, fmtBytes, toast } from '../ui/dom';
import { clipView } from '../ui/clip';
import { conn, hasWebBluetooth } from '../app/conn';
import { simDevice } from '../sim/device';
import { db, onItemsChanged } from '../store/db';
import { friendlyError } from '../transport/client';

export function batteryText(mv: number): string | null {
  if (!mv) return null;
  if (mv > 4250) return 'on USB power';
  const pct = Math.max(0, Math.min(100, Math.round(((mv - 3300) / (4150 - 3300)) * 100)));
  return `about ${Math.round(pct / 5) * 5}%`;
}

export function clipScreen(): HTMLElement {
  const root = h('section', { class: 'screen-pad' });
  const view = clipView({ scale: 1.35 });
  let mirroredId = -1;

  const simButton = h('button', { class: 'sim-button', 'aria-label': 'Simulated clip button' });
  const press = (down: boolean) => (e: Event) => { e.preventDefault(); if (down) simButton.classList.add('down'); else simButton.classList.remove('down'); down ? simDevice.buttonDown() : simDevice.buttonUp(); };
  simButton.addEventListener('pointerdown', press(true));
  simButton.addEventListener('pointerup', press(false));
  simButton.addEventListener('pointerleave', (e) => { if (simButton.classList.contains('down')) press(false)(e); });
  simButton.addEventListener('contextmenu', (e) => e.preventDefault());

  const stage = h('div', { class: 'clip-stage' });
  const card = h('div', { class: 'card' });
  const help = h('details', { class: 'help card' },
    h('summary', null, "Can't connect?"),
    h('ol', null,
      h('li', null, 'Bluetooth on the clip sleeps to save battery. ', h('b', null, 'Double-press the clip button'), ' to wake it for 3 minutes.'),
      h('li', null, 'Make sure Bluetooth is on and your phone is close to the clip.'),
      h('li', null, 'Tap ', h('b', null, 'Connect'), ' and pick “Hairclip” from the list.'),
      h('li', null, 'First time, or new phone? Hold the clip button for 5 seconds, then connect and type the code shown on the clip.')));

  const renderStage = () => {
    if (conn.simulated) {
      stage.replaceChildren(view.el, simButton,
        h('p', { class: 'hint center' }, 'Simulated clip · tap = next · double-tap = Bluetooth on · hold 5 s = pair · hold 15 s = erase'));
      simDevice.attach(view);
    } else {
      view.player.overlay = null;
      stage.replaceChildren(view.el, h('p', { class: 'hint center' }, conn.state === 'ready' ? 'On your clip now' : 'Last thing sent to your clip'));
      void mirror();
    }
  };

  const mirror = async () => {
    if (conn.simulated) return;
    const id = conn.currentId || Number(localStorage.getItem('last-shown') ?? 0);
    if (id === mirroredId) return;
    mirroredId = id;
    const item = id ? await db.get(id) : undefined;
    if (conn.settings) view.setScreen(conn.settings.landscape, conn.settings.flip);
    await view.player.load(item?.rendered ?? null);
  };

  const renderCard = () => {
    const ready = conn.state === 'ready';
    const i = conn.info;
    const rows: (HTMLElement | null)[] = [];
    if (!conn.simulated && !hasWebBluetooth()) {
      card.replaceChildren(unsupportedNotice());
      return;
    }
    if (ready && i) {
      const used = i.storageTotal - i.storageFree;
      const bat = batteryText(i.batteryMv);
      rows.push(
        h('div', { class: 'meter', title: 'Storage on the clip' },
          h('div', { class: 'meter-fill', style: `width:${Math.min(100, (used / i.storageTotal) * 100).toFixed(1)}%` })),
        h('p', { class: 'muted small' }, `${fmtBytes(i.storageFree)} free on the clip${bat ? ` · battery ${bat}` : ''}`),
      );
    }
    const btn = ready
      ? h('button', { class: 'btn ghost', onclick: () => void conn.disconnect() }, 'Disconnect')
      : h('button', { class: 'btn primary big', disabled: conn.state === 'connecting', onclick: connect }, icon('bt'), conn.state === 'connecting' ? 'Connecting…' : 'Connect to clip');
    card.replaceChildren(...[
      h('div', { class: 'row between' },
        h('div', null,
          h('h2', null, ready ? 'Connected' : conn.state === 'connecting' ? 'Connecting…' : 'Not connected'),
          h('p', { class: 'muted small' }, conn.simulated ? 'Simulated clip (no hardware needed)' : 'Hairclip over Bluetooth')),
        h('span', { class: `dot ${conn.state}` })),
      ...rows,
      conn.lastError && !ready ? h('p', { class: 'error-text' }, conn.lastError) : null,
      btn,
    ].filter((x): x is HTMLElement => !!x)
    );
  };

  const connect = async () => {
    try { await conn.ensure(); toast('Connected to your clip', 'ok'); } catch (e) { if (!conn.lastError) toast(friendlyError(e), 'error'); }
  };

  const update = () => {
    if (conn.currentId) localStorage.setItem('last-shown', String(conn.currentId));
    renderCard();
    if (!conn.simulated) void mirror();
  };
  let lastSim = conn.simulated;
  conn.subscribe(() => { if (lastSim !== conn.simulated) { lastSim = conn.simulated; mirroredId = -1; renderStage(); } update(); });
  onItemsChanged(() => { mirroredId = -1; void mirror(); });
  simDevice.onChange(() => renderCard());

  root.append(stage, card, help);
  renderStage();
  update();
  return root;
}

export function unsupportedNotice(): HTMLElement {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return h('div', { class: 'stack' },
    h('h2', null, 'Bluetooth isn’t available here'),
    ios
      ? h('p', null, 'iPhone’s Safari can’t talk to Bluetooth devices. Install the free ', h('b', null, 'Bluefy'), ' browser from the App Store, then open this page in Bluefy.')
      : h('div', null,
        h('p', null, 'Open this page in ', h('b', null, 'Chrome'), ' on your Android phone.'),
        h('ul', null,
          h('li', null, 'Turn on Bluetooth.'),
          h('li', null, 'If Chrome asks, allow “Nearby devices”.'),
          h('li', null, 'Using another browser (like Samsung Internet or Firefox)? Bluetooth only works in Chrome.'))),
    h('p', { class: 'muted small' }, 'You can still make things and try them on the simulated clip in Settings → Simulated clip.'));
}
