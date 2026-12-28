import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { buildSiteFiles } from './src/site';

const OCR_CDN_PATHS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/',
  'https://cdn.jsdelivr.net/gh/naptha/tessdata@f3b43dc/4.0.0/',
  'https://cdn.jsdelivr.net/gh/naptha/tessdata@f3b43dc/4.0.0-best/',
].join(' ');

/** Set by `npm run build:android`: the site inside the Android app needs no service worker and no pages for search engines. */
const FOR_ANDROID = process.env.PDFSTATION_TARGET === 'android';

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

/**
 * Security #1: Copies Tesseract worker + WASM core from node_modules into dist/ocr/
 * and generates dist/ocr/integrity.json with build-time SHA-256 hashes so executable
 * OCR code is served same-origin and hash-verified before execution.
 */
function selfHostOcrRuntimePlugin(): Plugin {
  return {
    name: 'pdftoolbox-self-host-ocr',
    apply: 'build',
    closeBundle(): void {
      const outDir = resolve(__dirname, 'dist/ocr');
      const sources: readonly (readonly [string, string])[] = [
        ['worker.min.js', resolve(__dirname, 'node_modules/tesseract.js/dist/worker.min.js')],
        ['tesseract-core.wasm.js', resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core.wasm.js')],
        ['tesseract-core.wasm', resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core.wasm')],
      ];
      if (!sources.every(([, src]) => existsSync(src))) return;
      mkdirSync(outDir, { recursive: true });
      const files: Record<string, string> = {};
      for (const [name, src] of sources) {
        const dest = resolve(outDir, name);
        copyFileSync(src, dest);
        files[name] = createHash('sha256').update(readFileSync(dest)).digest('hex');
      }
      // Phase 6 (Guideline 2.5.2): Also hash any bundled native language packs placed in public/ocr/
      let hasBundledArabic = false;
      for (const langFile of ['ara.traineddata.gz', 'eng.traineddata.gz']) {
        const bundledLang = resolve(outDir, langFile);
        if (existsSync(bundledLang)) {
          files[langFile] = createHash('sha256').update(readFileSync(bundledLang)).digest('hex');
          if (langFile === 'ara.traineddata.gz') hasBundledArabic = true;
        }
      }
      writeFileSync(
        resolve(outDir, 'integrity.json'),
        `${JSON.stringify({ pinnedCommit: 'f3b43dc', selfContainedNativeBundle: hasBundledArabic, files }, null, 2)}\n`,
      );
    },
  };
}

/**
 * Suggestion 17 (v5.9): the two web fonts were only requested once the app had rendered text, so
 * the page re-flowed ~0.4 s after load (Lighthouse layout shift 0.59). Preloading them from the HTML
 * starts both downloads with the page.
 */
function preloadWebFontsPlugin(): Plugin {
  let base = '/';
  return {
    name: 'pdfstation-preload-fonts',
    apply: 'build',
    configResolved(config): void {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const fonts = Object.keys(ctx.bundle ?? {}).filter((f) => f.endsWith('.woff2') && /(dm-sans|alexandria)/i.test(f));
        const links = fonts
          .map((f) => `<link rel="preload" href="${base}${f}" as="font" type="font/woff2" crossorigin />`)
          .join('\n    ');
        return links.length > 0 ? html.replace('</title>', `</title>\n    ${links}`) : html;
      },
    },
  };
}

/**
 * Writes the pages for search engines and links: /ar/ and /en/ with a page for every tool, the pages
 * for teachers, students, Arabic text and the comparison, sitemap.xml and robots.txt. See src/site/.
 */
function sitePagesPlugin(): Plugin {
  const origin = process.env.SITE_ORIGIN ?? 'https://jssrom.github.io';
  let base = '/';
  return {
    name: 'pdfstation-site-pages',
    apply: 'build',
    configResolved(config): void {
      base = config.base;
    },
    // The addresses in index.html follow the place the app is built for.
    transformIndexHtml: (html) => html.replaceAll('https://jssrom.github.io/PDFStation/', `${origin}${base}`),
    generateBundle(): void {
      if (FOR_ANDROID) return;
      const lastModified = new Date().toISOString().slice(0, 10);
      for (const file of buildSiteFiles({ origin, base }, lastModified)) {
        this.emitFile({ type: 'asset', fileName: file.fileName, source: file.source });
      }
    },
  };
}

const PKG_VERSION = (JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { readonly version: string }).version;

type ModuleInfoLookup = (id: string) => { isEntry: boolean; importers: readonly string[] } | null;
const loadedAtStart = new Map<string, boolean>();

/** True when a module is reached from the page entry through static imports only. */
function isLoadedAtStart(id: string, getModuleInfo: ModuleInfoLookup, seen = new Set<string>()): boolean {
  const known = loadedAtStart.get(id);
  if (known !== undefined) return known;
  if (seen.has(id)) return false;
  seen.add(id);
  const info = getModuleInfo(id);
  if (!info) return false;
  if (info.isEntry) return false; // the entry itself stays in index.js
  const result = info.importers.some((importer) => {
    const importerInfo = getModuleInfo(importer);
    return importerInfo?.isEntry === true || isLoadedAtStart(importer, getModuleInfo, seen);
  });
  if (result) loadedAtStart.set(id, true);
  return result;
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(PKG_VERSION),
  },
  base: process.env.VITE_BASE_PATH ?? '/',
  plugins: [
    react(),
    strictProductionCspPlugin(),
    preloadWebFontsPlugin(),
    sitePagesPlugin(),
    selfHostOcrRuntimePlugin(),
    VitePWA({
      disable: FOR_ANDROID,
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      workbox: {
        importScripts: ['./sw-worker-csp.js'],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,ttf,wasm,mjs}', 'samples/*.pdf'],
        // The pages for search engines and links are not needed offline.
        globIgnores: ['**/engine-ocr*', '**/ocr/**', '**/tools/**', 'ar/**', 'en/**', 'link/**', 'sitemap.xml', 'robots.txt'],
        maximumFileSizeToCacheInBytes: 35 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        // These pages load themselves, also when the service worker controls the site.
        navigateFallbackDenylist: [/\/tools\//, /\/(?:ar|en)\//],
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
    rolldownOptions: {
      output: {
        hoistTransitiveImports: false,
        codeSplitting: {
          groups: [
            {
              // React plus the small helpers every page needs.
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]|__vite-browser-external|commonjsHelpers|preload-helper|modulepreload-polyfill|dynamic-import-helper/,
              priority: 50,
            },
            { name: 'engine-structural', test: /node_modules[\\/](pdf-lib|@pdf-lib)[\\/]/, priority: 40 },
            // Without its worker part: the page loads that as a file of its own, so it would come twice.
            { name: 'engine-pdfjs', test: /node_modules[\\/]pdfjs-dist[\\/](?!.*pdf\.worker)/, priority: 40 },
            { name: 'engine-zip', test: /node_modules[\\/]fflate[\\/]/, priority: 40 },
            { name: 'engine-ocr', test: /node_modules[\\/]tesseract\.js[\\/]/, priority: 40 },
            // `mupdf` splits naturally from its dynamic import() in wasmLoader.ts.
            {
              // Everything the start page loads anyway, kept in one file instead of
              // many small shared chunks (Rolldown splits more finely than Rollup did).
              name: (id, ctx) => (isLoadedAtStart(id, (m) => ctx.getModuleInfo(m)) ? 'app-shell' : null),
              test: (id) => !/node_modules[\\/]mupdf[\\/]/.test(id),
              priority: 10,
            },
          ],
        },
      },
    },
  },
  // No Cross-Origin-Embedder-Policy: the live site does not send it, nothing here needs it, and with it
  // desktop Safari refuses a second PDF worker once the service worker answers for its script.
  server: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin' } },
  preview: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin' } },
});
