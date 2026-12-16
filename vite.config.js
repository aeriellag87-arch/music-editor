import { defineConfig } from 'vite';

// relative paths, so the built site works from any folder (GitHub Pages serves it under /music-editor/)
export default defineConfig({
  base: './',
  build: { target: 'es2020', outDir: 'dist', assetsInlineLimit: 0 },
});
