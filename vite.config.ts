import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "connect-src 'self' blob: data:",
].join('; ');

function strictProductionCspPlugin(): Plugin {
  return {
    name: 'pdftoolbox-strict-csp',
    apply: 'build',
    transformIndexHtml(html: string): string {
      const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${PROD_CSP}" />`;
      return html.replace('<!-- __CSP_META_INJECTION__ -->', cspMeta);
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? '/',
  plugins: [
    react(),
    strictProductionCspPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm,mjs}'],
        globIgnores: ['**/engine-ocr*'],
        maximumFileSizeToCacheInBytes: 35 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/.*(?:tesseract|tessdata)/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'pdftoolbox-ocr-pack-v1',
              expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'PDF Studio — استوديو PDF المحلي',
        short_name: 'PDF Studio',
        description: 'Zero-backend local-first PDF suite powered by WebAssembly.',
        lang: 'ar',
        dir: 'rtl',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        start_url: '.',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        file_handlers: [
          {
            action: './',
            accept: {
              'application/pdf': ['.pdf'],
              'image/jpeg': ['.jpg', '.jpeg'],
              'image/png': ['.png'],
              'image/webp': ['.webp'],
            },
          },
        ],
        share_target: {
          action: './?share-target=1',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title',
            text: 'text',
            files: [
              {
                name: 'shared_files',
                accept: ['application/pdf', '.pdf', 'image/jpeg', 'image/png', 'image/webp'],
              },
            ],
          },
        },
      },
    }),
  ],
  resolve: {
    alias: {
      '@core': resolve(__dirname, 'src/core'),
      '@i18n': resolve(__dirname, 'src/i18n'),
      '@ui': resolve(__dirname, 'src/ui'),
      '@pwa': resolve(__dirname, 'src/pwa'),
    },
  },
  optimizeDeps: {
    exclude: ['mupdf', 'tesseract.js'],
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 300,
    rollupOptions: {
      output: {
        manualChunks(id: string): string | undefined {
          if (id.includes('node_modules/react')) return 'vendor-react';
          if (id.includes('node_modules/pdf-lib') || id.includes('node_modules/@pdf-lib')) {
            return 'engine-structural';
          }
          if (id.includes('node_modules/pdfjs-dist')) return 'engine-pdfjs';
          if (id.includes('node_modules/fflate')) return 'engine-zip';
          if (id.includes('node_modules/mupdf')) return 'engine-mupdf-wasm';
          if (id.includes('node_modules/tesseract.js')) return 'engine-ocr';
          return undefined;
        },
      },
    },
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
});
