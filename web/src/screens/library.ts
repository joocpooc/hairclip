// Library: thumbnails, rename, duplicate, edit, delete, favourites, reorder, storage; playlist tab.
import { h, icon, sheet, toast, confirmSheet, promptSheet, segmented, fmtBytes } from '../ui/dom';
import { db, newId, onItemsChanged, type Item } from '../store/db';
import { conn } from '../app/conn';
import { openPreview } from '../app/send';
import { friendlyError } from '../transport/client';
import { playlistView, whenIdle } from './playlist';
import { goTab } from '../ui/nav';
import { thumbUrl } from '../ui/thumbs';
import { openPhotoEditor } from '../editors/photo';
import { openGifEditor } from '../editors/gif';
import { openDrawEditor } from '../editors/draw';
import { openPixelEditor } from '../editors/pixel';
import { openTextEditor } from '../editors/text';

type View = 'all' | 'fav' | 'playlist';

export async function openEditorFor(item: Item) {
  switch (item.type) {
    case 'photo': return openPhotoEditor(item);
    case 'gif': return openGifEditor(item);
    case 'draw': return openDrawEditor(item);
    case 'pixel': return openPixelEditor(item);
    case 'text': return openTextEditor(item);
  }
}

export function libraryScreen(): HTMLElement {
  let view: View = 'all';
  const root = h('section', { class: 'screen-pad' });
  const body = h('div', { class: 'stack' });
  const usage = h('p', { class: 'muted small' });

  const render = async () => {
    const items = await db.items();
    const est = await navigator.storage?.estimate?.().catch(() => null);
    const clip = conn.state === 'ready' && conn.info ? ` · clip: ${fmtBytes(conn.info.storageFree)} free` : '';
    usage.textContent = `${items.length} saved${est?.usage ? ` · ${fmtBytes(est.usage)} on this phone` : ''}${clip}`;
    if (view === 'playlist') { body.replaceChildren(await playlistView(items)); return; }
    const shown = view === 'fav' ? items.filter((i) => i.favourite) : items;
    if (!shown.length) {
      body.replaceChildren(h('div', { class: 'empty' },
        h('p', null, view === 'fav' ? 'Tap ★ on anything you love to find it here.' : 'Nothing here yet.'),
        view === 'all' ? h('button', { class: 'btn primary', onclick: () => goTab('create') }, icon('plus'), 'Make something') : null));
      return;
    }
    body.replaceChildren(h('div', { class: 'lib-grid' }, shown.map((item) => card(item, items))));
  };

  const card = (item: Item, all: Item[]) => {
    const onClip = conn.state === 'ready' && conn.isOnClip(item.id, item.sentCrc, item.rendered.length);
    const showing = conn.currentId === item.id && onClip;
    return h('button', { class: `lib-card${item.orientation === 'landscape' ? ' wide' : ''}`, onclick: () => actions(item, all) },
      h('span', { class: 'lib-thumb' }, h('img', { src: thumbUrl(item), alt: '' }),
        item.favourite ? h('span', { class: 'badge fav', 'aria-label': 'Favourite' }, icon('star', 14)) : null,
        showing ? h('span', { class: 'badge now' }, 'Showing') : onClip ? h('span', { class: 'badge on', 'aria-label': 'On clip' }, icon('check', 14)) : null),
      h('span', { class: 'lib-name' }, item.name));
  };

  const actions = (item: Item, all: Item[]) => {
    const idx = all.findIndex((i) => i.id === item.id);
    const act = (label: string, ic: string, fn: () => void | Promise<void>, cls = '') =>
      h('button', { class: `action ${cls}`, onclick: async () => { close(); await fn(); } }, icon(ic), label);
    const close = sheet(h('div', { class: 'stack' },
      h('div', { class: 'row' },
        h('img', { class: 'sheet-thumb', src: thumbUrl(item), alt: '' }),
        h('div', null, h('h2', null, item.name), h('p', { class: 'muted small' }, `${fmtBytes(item.rendered.length)} · ${new Date(item.updated).toLocaleDateString()}`))),
      h('div', { class: 'actions' },
        act('Show on clip', 'send', () => showOnClip(item)),
        act('Preview', 'play', () => openPreview(item)),
        act('Edit', 'edit', () => openEditorFor(item)),
        act(item.favourite ? 'Unfavourite' : 'Favourite', 'star', async () => { await db.put({ ...item, favourite: !item.favourite }); }),
        act('Rename', 'pencil', async () => { const n = await promptSheet('Rename', item.name); if (n) await db.put({ ...item, name: n }); }),
        act('Duplicate', 'copy', () => duplicate(item, all)),
        idx > 0 ? act('Move earlier', 'up', () => move(all, idx, -1)) : null,
        idx < all.length - 1 ? act('Move later', 'down', () => move(all, idx, 1)) : null,
        act('Delete', 'trash', () => remove(item), 'danger'))));
  };

  const tabs = segmented<View>([{ value: 'all', label: 'All' }, { value: 'fav', label: 'Favourites' }, { value: 'playlist', label: 'Playlist' }], view, (v) => { view = v; void render(); });
  root.append(h('div', { class: 'row between' }, h('h1', { class: 'title' }, 'Library')), usage, tabs, body);
  // The playlist tab keeps its own state while open; only re-render it on explicit tab switches.
  const refresh = () => { if (view !== 'playlist') whenIdle(() => void render()); };
  onItemsChanged(refresh);
  conn.subscribe(refresh);
  void render();
  return root;
}

async function showOnClip(item: Item) {
  try {
    const c = await conn.ensure();
    if (conn.isOnClip(item.id, item.sentCrc, item.rendered.length)) {
      await c.show(item.id);
      conn.currentId = item.id;
      toast('Showing on your clip', 'ok');
    } else openPreview(item);
  } catch (e) { toast(friendlyError(e), 'error'); }
}

async function duplicate(item: Item, all: Item[]) {
  const copy: Item = { ...item, id: newId(), name: `${item.name} copy`.slice(0, 40), created: Date.now(), updated: Date.now(), sentCrc: undefined, favourite: false };
  // Insert right after the original.
  const reordered = all.slice();
  reordered.splice(all.findIndex((i) => i.id === item.id) + 1, 0, copy);
  await db.putMany(reordered.map((it, i) => ({ ...it, order: i })));
  toast('Duplicated');
}

async function move(all: Item[], idx: number, dir: -1 | 1) {
  const a = all.slice();
  [a[idx], a[idx + dir]] = [a[idx + dir], a[idx]];
  await db.putMany(a.map((it, i) => ({ ...it, order: i })));
}

async function remove(item: Item) {
  if (!(await confirmSheet(`Delete “${item.name}”?`, 'It will be removed from this phone and from your clip.', 'Delete', true))) return;
  await db.delete(item.id);
  const pl = await db.getKV<{ ids: number[] } | null>('playlist', null);
  if (pl?.ids.includes(item.id)) await db.setKV('playlist', { ...pl, ids: pl.ids.filter((i) => i !== item.id) });
  if (item.sentCrc === undefined) return;
  if (conn.state === 'ready' && conn.client) {
    try { await conn.client.remove(item.id); await conn.refresh(); } catch { await conn.queueDelete(item.id); }
  } else {
    await conn.queueDelete(item.id);
    toast('Deleted. It will also leave your clip next time you connect.');
  }
}
