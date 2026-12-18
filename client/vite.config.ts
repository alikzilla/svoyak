import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import path from 'node:path';
import { adsTxt, readAdsConfig } from './src/ads/config.js';

/** Локальный Cloudflare (`wrangler dev`): API, комнаты и медиа. */
const WORKER_URL = 'http://localhost:8787';

/** ads.txt в корне сайта для AdSense: собирается из тех же переменных, что и реклама. */
function adsTxtPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'svoyak-ads-txt',
    apply: 'build',
    generateBundle() {
      const source = adsTxt(readAdsConfig(env));
      if (source) this.emitFile({ type: 'asset', fileName: 'ads.txt', source });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwind(), adsTxtPlugin(loadEnv(mode, import.meta.dirname, 'VITE_'))],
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
}));

