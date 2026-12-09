import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import path from 'node:path';

/** Локальный Cloudflare (`wrangler dev`): API, комнаты и медиа. */
const WORKER_URL = 'http://localhost:8787';

export default defineConfig({
  plugins: [react(), tailwind()],
  resolve: {
    alias: {
      '@svoyak/shared': path.resolve(import.meta.dirname, '../shared/src/index.ts'),
    },
  },
  server: {
    host: true,
    port: 5173,
    // Host не подменяем: по нему сервер строит ссылку и QR для игроков,
    // и они должны вести на этот же адрес в домашней сети.
    proxy: {
      '/api': { target: WORKER_URL, changeOrigin: false },
      '/uploads': { target: WORKER_URL, changeOrigin: false },
      '/ws': { target: WORKER_URL, ws: true, changeOrigin: false },
    },
  },
});
