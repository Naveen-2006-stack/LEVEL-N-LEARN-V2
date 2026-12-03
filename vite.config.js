import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { precachePlugin } from './scripts/vite-precache-plugin.js';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), precachePlugin()],
  server: {
    port: 3000,
    open: false,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
