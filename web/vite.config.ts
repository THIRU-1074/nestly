import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The Java server serves dist/ from the same origin in production. In development Vite proxies
// /api to the local server on :8080, so cookies, CSRF checks and SSE behave the same way.
const backend = 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: 'assets',
    // The server's CSP forbids inline scripts; skip Vite's inline module-preload polyfill.
    modulePreload: { polyfill: false },
    sourcemap: false,
    target: 'es2020',
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: backend,
        changeOrigin: false,
        // Server-sent events: keep the connection open and do not buffer the response.
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes) => {
            if (String(proxyRes.headers['content-type'] ?? '').includes('text/event-stream')) {
              proxyRes.headers['cache-control'] = 'no-cache';
              proxyRes.headers['x-accel-buffering'] = 'no';
            }
          });
        },
        timeout: 0,
        proxyTimeout: 0,
      },
    },
  },
});
