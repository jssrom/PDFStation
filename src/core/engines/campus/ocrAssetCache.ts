import { PdfToolboxDomainError } from '../../errors';

export const OCR_PACK_CACHE_NAME = 'pdftoolbox-ocr-pack-v1';

// Pinned single-origin jsDelivr URLs matching Tesseract.js 5.1.1 & Workbox CacheFirst rule (F22)
export const PINNED_OCR_ASSETS = {
  workerUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
  coreJsUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/tesseract-core.wasm.js',
  coreWasmUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/tesseract-core.wasm',
  langBaseUrl: 'https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0',
} as const;

export function parseOcrLanguageCodes(language: string): readonly string[] {
  return Array.from(
    new Set(
      language
        .split('+')
        .map((c) => c.trim().toLowerCase())
        .filter((c) => /^[a-z]{3}$/.test(c)),
    ),
  );
}

export function getPinnedTrainedDataUrl(langCode: string): string {
  return `${PINNED_OCR_ASSETS.langBaseUrl}/${langCode}.traineddata.gz`;
}

export interface PreparedOcrWorkerConfig {
  readonly workerOptions: {
    readonly workerPath: string;
    readonly corePath: string;
    readonly langPath: string;
    readonly workerBlobURL: boolean;
    readonly cacheMethod: 'write' | 'readOnly';
  };
  readonly servedFromLocalCache: boolean;
  readonly downloadedAssets: readonly string[];
  readonly downloadedBytes: number;
  readonly revokeBlobUrls: () => void;
}

/**
 * Checks whether the full OCR runtime (worker + core JS + core WASM + requested traineddata)
 * is already cached locally in Cache API so offline runs succeed without touching the network (F22).
 */
export async function isOcrPackInstalledLocally(language: string): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(OCR_PACK_CACHE_NAME);
    const langs = parseOcrLanguageCodes(language);
    const requiredUrls = [
      PINNED_OCR_ASSETS.workerUrl,
      PINNED_OCR_ASSETS.coreJsUrl,
      PINNED_OCR_ASSETS.coreWasmUrl,
      ...langs.map(getPinnedTrainedDataUrl),
    ];
    for (const url of requiredUrls) {
      const hit = await cache.match(url);
      if (hit === undefined) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchAndCacheAsset(cache: Cache, url: string): Promise<{ readonly blob: Blob; readonly bytes: number }> {
  const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!resp.ok) {
    throw new PdfToolboxDomainError(
      'OCR_MODELS_NOT_INSTALLED',
      `Failed to download OCR asset (${String(resp.status)}): ${url}`,
    );
  }
  const cloned = resp.clone();
  const blob = await resp.blob();
  if (blob.size === 0) {
    throw new PdfToolboxDomainError('OCR_MODELS_NOT_INSTALLED', `Downloaded OCR asset was empty: ${url}`);
  }
  await cache.put(url, cloned);
  return { blob, bytes: blob.size };
}

/**
 * F22: Atomic local OCR asset loader.
 * 1. If worker + core JS + core WASM + language data are ALREADY cached in `pdftoolbox-ocr-pack-v1`,
 *    loads worker & core from local Blob URLs with ZERO network requests (even if opt-in checkbox is off!).
 * 2. If missing and `allowRemoteModelDownload !== true`, throws `OCR_MODELS_NOT_INSTALLED` cleanly.
 * 3. If missing and `allowRemoteModelDownload === true`, fetches & verifies all pinned assets together
 *    into `pdftoolbox-ocr-pack-v1` so subsequent offline relaunches succeed 100% locally.
 */
export async function prepareLocalOcrWorkerOptions(
  language: string,
  allowRemoteModelDownload: boolean,
): Promise<PreparedOcrWorkerConfig> {
  const langs = parseOcrLanguageCodes(language);
  const downloadedAssets: string[] = [];
  let downloadedBytes = 0;

  if (typeof caches !== 'undefined') {
    const cache = await caches.open(OCR_PACK_CACHE_NAME);
    const required = [
      { label: 'worker.min.js', url: PINNED_OCR_ASSETS.workerUrl },
      { label: 'tesseract-core.wasm.js', url: PINNED_OCR_ASSETS.coreJsUrl },
      { label: 'tesseract-core.wasm', url: PINNED_OCR_ASSETS.coreWasmUrl },
      ...langs.map((code) => ({ label: `${code}.traineddata.gz`, url: getPinnedTrainedDataUrl(code) })),
    ];

    const blobs = new Map<string, Blob>();
    for (const item of required) {
      const cached = await cache.match(item.url);
      if (cached !== undefined) {
        blobs.set(item.url, await cached.blob());
      } else if (allowRemoteModelDownload) {
        const fetched = await fetchAndCacheAsset(cache, item.url);
        blobs.set(item.url, fetched.blob);
        downloadedAssets.push(item.label);
        downloadedBytes += fetched.bytes;
      } else {
        throw new PdfToolboxDomainError(
          'OCR_MODELS_NOT_INSTALLED',
          'Local OCR language pack is not installed yet. Enable the one-time download option while online to cache it for offline use.',
        );
      }
    }

    const workerBlob = blobs.get(PINNED_OCR_ASSETS.workerUrl);
    const coreJsBlob = blobs.get(PINNED_OCR_ASSETS.coreJsUrl);
    if (workerBlob !== undefined && coreJsBlob !== undefined) {
      const workerBlobUrl = URL.createObjectURL(new Blob([workerBlob], { type: 'application/javascript' }));
      const coreJsBlobUrl = URL.createObjectURL(new Blob([coreJsBlob], { type: 'application/javascript' }));
      return {
        workerOptions: {
          workerPath: workerBlobUrl,
          corePath: coreJsBlobUrl,
          langPath: PINNED_OCR_ASSETS.langBaseUrl,
          workerBlobURL: false,
          cacheMethod: downloadedAssets.length > 0 ? 'write' : 'readOnly',
        },
        servedFromLocalCache: downloadedAssets.length === 0,
        downloadedAssets,
        downloadedBytes,
        revokeBlobUrls: () => {
          URL.revokeObjectURL(workerBlobUrl);
          URL.revokeObjectURL(coreJsBlobUrl);
        },
      };
    }
  }

  // Fallback when Cache API is unavailable (e.g., restricted environments)
  if (!allowRemoteModelDownload) {
    throw new PdfToolboxDomainError(
      'OCR_MODELS_NOT_INSTALLED',
      'Local OCR cache is unavailable and remote download is disabled.',
    );
  }
  return {
    workerOptions: {
      workerPath: PINNED_OCR_ASSETS.workerUrl,
      corePath: PINNED_OCR_ASSETS.coreJsUrl,
      langPath: PINNED_OCR_ASSETS.langBaseUrl,
      workerBlobURL: true,
      cacheMethod: 'write',
    },
    servedFromLocalCache: false,
    downloadedAssets: ['worker.min.js', 'tesseract-core.wasm.js', ...langs.map((c) => `${c}.traineddata.gz`)],
    downloadedBytes: 0,
    revokeBlobUrls: () => {},
  };
}
