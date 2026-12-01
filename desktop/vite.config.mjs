import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  root,
  base: '/',
  publicDir: path.resolve(root, '../public'),
  plugins: [react()],
  build: {
    outDir: path.resolve(root, '../.desktop-build/app/renderer'),
    emptyOutDir: true,
    target: 'chrome136',
    rolldownOptions: {
      output: {
        // Vite's imported asset and ONNX's runtime override share one packaged file.
        assetFileNames: ({ names }) => names.includes('ort-wasm-simd-threaded.jsep.wasm')
          ? 'wasm/[name][extname]'
          : 'assets/[name]-[hash][extname]',
      },
    },
  },
  css: { postcss: path.resolve(root, '..') },
});
