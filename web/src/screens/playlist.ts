// Playlist: choose items, how long each shows, shuffle; sends missing items then the playlist.
import { h, icon, toast, segmented } from '../ui/dom';
import { db, type Item } from '../store/db';
import { conn } from '../app/conn';
import { friendlyError } from '../transport/client';
import { crc32 } from '../core/crc32';
import { MAX_PLAYLIST } from '../core/protocol';
import { thumbUrl } from '../ui/thumbs';

export interface PlaylistState { ids: number[]; durationS: number; shuffle: boolean }
export const DURATIONS = [
  { s: 5, label: '5 sec' }, { s: 15, label: '15 sec' }, { s: 30, label: '30 sec' },
  { s: 60, label: '1 min' }, { s: 300, label: '5 min' }, { s: 900, label: '15 min' },
];
/** True while a playlist is being sent; the library must not re-render the view then. */
export let playlistBusy = false;
let afterBusy: (() => void) | null = null;
export const whenIdle = (fn: () => void) => { if (playlistBusy) afterBusy = fn; else fn(); };

export const loadPlaylist = () => db.getKV<PlaylistState>('playlist', { ids: [], durationS: 30, shuffle: false });

/** Upload every item that isn't already on the clip, in order. */
export async function ensureOnClip(items: Item[], onStep: (text: string, pct: number) => void, signal: AbortSignal) {
  const client = await conn.ensure();
  const missing = items.filter((i) => !conn.isOnClip(i.id, i.sentCrc, i.rendered.length));
  const total = missing.reduce((s, i) => s + i.rendered.length, 0);
  let done = 0;
  for (const [n, item] of missing.entries()) {
    onStep(`Sending ${n + 1} of ${missing.length}: ${item.name}`, total ? done / total : 0);
    await client.upload(item.id, item.rendered, { signal, onProgress: (sent) => onStep(`Sending ${n + 1} of ${missing.length}: ${item.name}`, (done + sent) / total) });
    done += item.rendered.length;
    item.sentCrc = crc32(item.rendered);
    conn.clipItems.set(item.id, item.rendered.length);
    await db.put(item);
  }
  return client;
}

export async function playlistView(items: Item[]): Promise<HTMLElement> {
  const pl = await loadPlaylist();
  const valid = new Set(items.map((i) => i.id));
  pl.ids = pl.ids.filter((id) => valid.has(id));
  const save = () => db.setKV('playlist', pl);

  const status = h('p', { class: 'send-status' });
  const bar = h('div', { class: 'bar' });
  const progress = h('div', { class: 'progress', hidden: true }, bar);
  const sendBtn = h('button', { class: 'btn primary big' }, icon('send'), 'Start playlist on clip');
  const cancelBtn = h('button', { class: 'btn ghost', hidden: true }, 'Cancel');
  let ac: AbortController | null = null;

  const count = h('span', { class: 'muted small' });
  const updateCount = () => { count.textContent = `${pl.ids.length} chosen`; sendBtn.disabled = pl.ids.length === 0; };

  const list = h('div', { class: 'pl-list' }, items.map((item) => {
    const cb = h('input', { type: 'checkbox', checked: pl.ids.includes(item.id), onchange: () => {
      if (cb.checked) {
        if (pl.ids.length >= MAX_PLAYLIST) { cb.checked = false; toast(`A playlist can have up to ${MAX_PLAYLIST} things.`); return; }
        // Keep library order.
        pl.ids = items.filter((i) => i.id === item.id || pl.ids.includes(i.id)).map((i) => i.id);
      } else pl.ids = pl.ids.filter((id) => id !== item.id);
      void save(); updateCount();
    } });
    return h('label', { class: 'pl-row' }, cb, h('img', { src: thumbUrl(item), alt: '' }), h('span', null, item.name));
  }));

  sendBtn.onclick = async () => {
    ac = new AbortController();
    playlistBusy = true;
    sendBtn.disabled = true; cancelBtn.hidden = false; progress.hidden = false;
    status.className = 'send-status'; status.textContent = 'Connecting…';
    try {
      const chosen = pl.ids.map((id) => items.find((i) => i.id === id)!).filter(Boolean);
      const client = await ensureOnClip(chosen, (t, p) => { status.textContent = t; bar.style.width = `${Math.round(p * 100)}%`; }, ac.signal);
      await client.setPlaylist({ ids: pl.ids, durationS: pl.ids.length > 1 ? pl.durationS : 0, shuffle: pl.shuffle });
      if (pl.ids.length && !pl.ids.includes(conn.currentId)) await client.show(pl.ids[0]);
      bar.style.width = '100%';
      status.className = 'send-status ok';
      status.textContent = pl.ids.length > 1 ? 'Playlist is playing on your clip ✓' : 'On your clip ✓';
      void conn.refresh();
    } catch (e) {
      status.className = 'send-status error';
      status.textContent = friendlyError(e);
    } finally {
      ac = null; sendBtn.disabled = false; cancelBtn.hidden = true;
      playlistBusy = false;
      const f = afterBusy; afterBusy = null;
      // Refresh badges elsewhere later, but keep this result on screen.
      if (f) setTimeout(f, 0);
    }
  };
  cancelBtn.onclick = () => ac?.abort();

  const stopBtn = h('button', { class: 'btn ghost', onclick: async () => {
    try { const c = await conn.ensure(); await c.setPlaylist({ ids: [], durationS: 0, shuffle: false }); toast('Playlist stopped. The clip keeps showing the current one.', 'ok'); }
    catch (e) { toast(friendlyError(e), 'error'); }
  } }, 'Stop rotating');

  updateCount();
  if (!items.length) return h('p', { class: 'muted' }, 'Make a few things first, then pick them here to rotate on your clip.');
  return h('div', { class: 'stack' },
    h('div', { class: 'card stack' },
      h('b', null, 'Show each for'),
      Object.assign(segmented(DURATIONS.map((d) => ({ value: String(d.s), label: d.label })), String(pl.durationS), (v) => { pl.durationS = Number(v); void save(); }), { className: 'seg grid3' }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: pl.shuffle, onchange: (e: Event) => { pl.shuffle = (e.target as HTMLInputElement).checked; void save(); } }), icon('shuffle', 18), 'Shuffle'),
      h('p', { class: 'muted small' }, 'Tip: the button on the clip also skips to the next one.')),
    h('div', { class: 'row between' }, h('b', null, 'In the playlist'), count),
    list, progress, status, sendBtn, cancelBtn, stopBtn);
}
