import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const OCR_CDN_PATHS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/',
  'https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0/',
].join(' ');

const PROD_CSP = [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' ${OCR_CDN_PATHS}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  `worker-src 'self' blob: ${OCR_CDN_PATHS}`,
  "child-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  `connect-src 'self' blob: data: ${OCR_CDN_PATHS}`,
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
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,wasm,mjs}'],
        globIgnores: ['**/engine-ocr*'],
        maximumFileSizeToCacheInBytes: 35 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/(?:npm\/(?:@?tesseract\.js[^/]*)|gh\/naptha\/tessdata)/i,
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
        name: 'PDF Station — محطة PDF الشاملة',
        short_name: 'PDF Station',
        description: 'All-in-one offline PDF workspace (130+ tools) — merge, compress, sign, redact, grade, and Arabic OCR 100% locally.',
        lang: 'ar',
        dir: 'rtl',
        theme_color: '#10132B',
        background_color: '#10132B',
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
        // F11: share_target POST disabled until a dedicated local Service Worker POST receiver
        // is verified offline on a signed device (prevents OS shares reaching the host).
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
    modulePreload: {
      resolveDependencies(filename: string, deps: string[]): string[] {
        if (filename.includes('mupdf')) return deps;
        return deps.filter(
          (dep) =>
            !dep.includes('mupdf') &&
            !dep.includes('engine-pdfjs') &&
            !dep.includes('engine-ocr'),
        );
      },
    },
    rollupOptions: {
      output: {
        hoistTransitiveImports: false,
        manualChunks(id: string): string | undefined {
          const norm = id.replace(/\\/g, '/');
          if (
            norm.includes('__vite-browser-external') ||
            norm.includes('commonjsHelpers') ||
            norm.includes('preload-helper') ||
            norm.includes('modulepreload-polyfill') ||
            norm.includes('dynamic-import-helper') ||
            norm.includes('node_modules/react') ||
            norm.includes('node_modules/scheduler')
          ) {
            return 'vendor-react';
          }
          if (norm.includes('node_modules/pdf-lib') || norm.includes('node_modules/@pdf-lib')) {
            return 'engine-structural';
          }
          if (norm.includes('node_modules/pdfjs-dist')) return 'engine-pdfjs';
          if (norm.includes('node_modules/fflate')) return 'engine-zip';
          if (norm.includes('node_modules/tesseract.js')) return 'engine-ocr';
          // Let `mupdf` split naturally from its dynamic import() in wasmLoader.ts
          // so Rollup never attaches shared helpers or hoists it into index.js.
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
