import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function copyGhosttyWasmPlugin(): Plugin {
  return {
    name: 'copy-ghostty-vt-wasm',
    closeBundle() {
      const src = path.resolve(__dirname, 'node_modules/ghostty-web/ghostty-vt.wasm');
      const dst = path.resolve(__dirname, 'dist/renderer/ghostty-vt.wasm');
      if (fs.existsSync(src)) {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [react(), copyGhosttyWasmPlugin()],
  // Guard xterm.js 6.0.0 against esbuild minifyIdentifiers / requestMode ReferenceError in prod builds
  esbuild: {
    minifyIdentifiers: false,
    keepNames: true,
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    sourcemap: false,
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('vite/preload-helper')) return 'vendor-react';
          if (id.includes('node_modules')) {
            if (id.includes('ghostty-web')) return 'vendor-ghostty-wasm';
            if (id.includes('@xterm/addon-image')) return 'vendor-xterm-image';
            if (id.includes('@xterm/addon-ligatures') || id.includes('font-ligatures')) {
              return 'vendor-xterm-ligatures';
            }
            if (id.includes('@xterm/addon-search')) return 'vendor-xterm-search';
            if (id.includes('@xterm/addon-unicode11')) return 'vendor-xterm-unicode';
            if (id.includes('@xterm')) return 'vendor-xterm';
            if (id.includes('@radix-ui')) return 'vendor-radix';
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('react-dom') || id.includes('react/') || id.includes('scheduler')) {
              return 'vendor-react';
            }
            if (id.includes('zod') || id.includes('zustand')) return 'vendor-state';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/node_modules/**', '**/dist/**', '**/release/**'],
    },
  },
});
