import './styles.css';
import { h, icon } from './ui/dom';
import { clipScreen } from './screens/clip';
import { createScreen } from './screens/create';
import { libraryScreen } from './screens/library';
import { settingsScreen } from './screens/settings';
import { simDevice } from './sim/device';
import { setTabHandler } from './ui/nav';

type Tab = { key: string; label: string; icon: string; build: () => HTMLElement };
const tabs: Tab[] = [
  { key: 'clip', label: 'Clip', icon: 'clip', build: clipScreen },
  { key: 'create', label: 'Create', icon: 'plus', build: createScreen },
  { key: 'library', label: 'Library', icon: 'grid', build: libraryScreen },
  { key: 'settings', label: 'Settings', icon: 'gear', build: settingsScreen },
];

const main = h('main', { id: 'main' });
const built = new Map<string, HTMLElement>();
const nav = h('nav', { class: 'tabbar', 'aria-label': 'Sections' });

function show(key: string) {
  for (const t of tabs) {
    let el = built.get(t.key);
    if (t.key === key && !el) { el = t.build(); built.set(t.key, el); main.append(el); }
    if (el) el.hidden = t.key !== key;
  }
  nav.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.key === key)));
  sessionStorage.setItem('tab', key);
  window.scrollTo(0, 0);
}
setTabHandler(show);

nav.append(...tabs.map((t) => h('button', { 'data-key': t.key, onclick: () => show(t.key) }, icon(t.icon, 24), h('span', null, t.label))));
document.getElementById('app')!.append(main, nav);

await simDevice.boot();
show(sessionStorage.getItem('tab') ?? 'clip');

// Test hook for the automated browser checks (dev server only).
if (import.meta.env.DEV) (window as unknown as { __sim: typeof simDevice }).__sim = simDevice;

// Offline support (production builds only).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* app still works online */ });
}
