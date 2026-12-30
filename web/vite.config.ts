import { defineConfig } from 'vite';

// GitHub Pages serves the app from /<repo>/, so build with relative asset paths.
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { host: true },
});
