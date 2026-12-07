import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { viteSingleFile } from 'vite-plugin-singlefile';

// DEMO=1 собирает один html-файл для показа прототипа (без service worker)
const demo = process.env.DEMO === '1';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    demo
      ? viteSingleFile()
      : VitePWA({
          registerType: 'autoUpdate',
          workbox: { globPatterns: ['**/*.{js,css,html,png,svg}'], maximumFileSizeToCacheInBytes: 4_000_000 },
          manifest: {
            name: 'Судья. Биатлон',
            short_name: 'Судья',
            description: 'Электронный протокол для судей лыжных гонок и биатлона',
            lang: 'ru',
            display: 'fullscreen',
            orientation: 'portrait',
            background_color: '#000000',
            theme_color: '#000000',
            icons: [
              { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
              { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
            ],
          },
        }),
  ],
  build: { outDir: demo ? 'dist-demo' : 'dist' },
});
