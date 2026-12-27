import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { port: 5173, strictPort: true },
  // nom fixe pour republier la version en ligne sans changer la page
  build: { rollupOptions: { output: { entryFileNames: 'assets/sensible-opus.js' } } },
});
