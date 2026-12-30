// Preview-before-send sheet: plays the exact bytes in a clip frame, then uploads with progress.
import { h, icon, sheet, fmtBytes } from '../ui/dom';
import { clipView } from '../ui/clip';
import { conn } from './conn';
import { friendlyError } from '../transport/client';
import { crc32 } from '../core/crc32';
import { db, type Item } from '../store/db';
import { parseContainer } from '../core/container';
import { clipScreen } from './prefs';

export function openPreview(item: Item, opts: { onDone?: () => void } = {}) {
  const view = clipView({ scale: 1.15 });
  // Show it the way the clip will: its screen setting, not the item's (letterboxed or turned if they differ).
  const scr = clipScreen();
  view.setScreen(scr.landscape, scr.flip);
  void view.player.load(item.rendered);
  const parsed = parseContainer(item.rendered);
  const frames = parsed.ok ? parsed.header.frameCount : 0;

  const status = h('div', { class: 'send-status' });
  const bar = h('div', { class: 'bar' });
  const progress = h('div', { class: 'progress', hidden: true }, bar);
  const sendBtn = h('button', { class: 'btn primary big' }, icon('send'), 'Send to clip');
  const cancelBtn = h('button', { class: 'btn ghost', hidden: true }, 'Cancel');
  const doneBtn = h('button', { class: 'btn ghost' }, 'Keep in library');
  let ac: AbortController | null = null;

  const setStatus = (text: string, kind: '' | 'error' | 'ok' = '') => { status.textContent = text; status.className = `send-status ${kind}`; };

  sendBtn.onclick = async () => {
    ac = new AbortController();
    sendBtn.disabled = true;
    doneBtn.hidden = true;
    cancelBtn.hidden = false;
    progress.hidden = false;
    bar.style.width = '0%';
    setStatus('Connecting…');
    try {
      const client = await conn.ensure();
      setStatus('Sending…');
      const started = performance.now();
      await client.upload(item.id, item.rendered, {
        signal: ac.signal,
        onProgress: (sent, total) => {
          const pct = Math.round((sent / total) * 100);
          bar.style.width = `${pct}%`;
          const secs = (performance.now() - started) / 1000;
          const left = sent > 0 ? Math.max(0, Math.round((secs / sent) * (total - sent))) : 0;
          setStatus(pct < 100 ? `Sending… ${pct}%${left > 2 ? ` · about ${left}s left` : ''}` : 'Checking…');
        },
      });
      item.sentCrc = crc32(item.rendered);
      await db.put(item);
      conn.currentId = item.id;
      void conn.refresh();
      bar.style.width = '100%';
      setStatus('On your clip now ✓', 'ok');
      sendBtn.hidden = true;
      cancelBtn.hidden = true;
      doneBtn.hidden = false;
      doneBtn.textContent = 'Done';
      doneBtn.className = 'btn primary big';
    } catch (e) {
      setStatus(friendlyError(e), 'error');
      sendBtn.disabled = false;
      sendBtn.lastChild!.textContent = 'Try again';
      cancelBtn.hidden = true;
      doneBtn.hidden = false;
      progress.hidden = true;
    } finally {
      ac = null;
    }
  };
  cancelBtn.onclick = () => ac?.abort();
  doneBtn.onclick = () => close();

  const close = sheet(
    h('div', { class: 'stack center' },
      h('h2', null, item.name),
      h('p', { class: 'muted small' }, `${fmtBytes(item.rendered.length)}${frames > 1 ? ` · ${frames} frames` : ''} · exactly as it will look`),
      view.el,
      progress, status,
      h('div', { class: 'stack' }, sendBtn, cancelBtn, doneBtn)),
    {
      dismissable: true,
      onClose: () => { ac?.abort(); view.destroy(); opts.onDone?.(); },
    });
}
