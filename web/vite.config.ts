import { defineConfig, type Plugin } from 'vite';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

/** Emits sw.js with a precache list of every built file, so the app works fully offline. */
function serviceWorker(): Plugin {
  return {
    name: 'hairclip-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const pub = join(__dirname, 'public');
      const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [relative(pub, join(d, f)).replace(/\\/g, '/')]));
      const files = ['./', ...Object.keys(bundle), ...walk(pub).filter((f) => !f.endsWith('.txt'))].map((f) => (f === './' ? f : `./${f}`));
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `// Generated at build time. Cache-first, fully offline.
const CACHE = 'hairclip-${version}';
const FILES = ${JSON.stringify(files)};
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const opts = { ignoreSearch: true, ignoreVary: true };
  e.respondWith(caches.match(req, opts).then((hit) => hit || fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('./', opts) : undefined)).then((r) => r || Response.error())));
});
`,
      });
    },
  };
}

// GitHub Pages serves the app from /<repo>/, so build with relative asset paths.
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { host: true },
  plugins: [serviceWorker()],
});
