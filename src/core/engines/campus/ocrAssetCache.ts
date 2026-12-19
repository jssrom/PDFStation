import { PdfToolboxDomainError } from '../../errors';

export const OCR_PACK_CACHE_NAME = 'pdftoolbox-ocr-pack-v1';

// Pinned single-origin jsDelivr URLs matching Tesseract.js 5.1.1 & Workbox CacheFirst rule (Bugs 01 & 12)
export const PINNED_OCR_ASSETS = {
  workerUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
  coreJsUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/tesseract-core.wasm.js',
  coreWasmUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/tesseract-core.wasm',
  langBaseUrl: 'https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0',
} as const;

export interface OcrAssetIntegritySpec {
  readonly kind: 'js' | 'wasm' | 'gzip';
  readonly minBytes: number;
  readonly expectedSha256?: string;
}

export const PINNED_OCR_INTEGRITY: Readonly<Record<string, OcrAssetIntegritySpec>> = {
  [PINNED_OCR_ASSETS.workerUrl]: { kind: 'js', minBytes: 5_000 },
  [PINNED_OCR_ASSETS.coreJsUrl]: { kind: 'js', minBytes: 10_000 },
  [PINNED_OCR_ASSETS.coreWasmUrl]: { kind: 'wasm', minBytes: 100_000 },
};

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

export async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || typeof crypto.subtle === 'undefined') return '';
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Bug 12: Validates downloaded OCR assets (magic headers, minimum size, optional pinned SHA-256)
 * so corrupted, HTML-error, or truncated payloads are never cached or activated.
 */
export async function validateOcrAssetBytes(
  url: string,
  bytes: Uint8Array,
  spec: OcrAssetIntegritySpec,
): Promise<void> {
  if (bytes.byteLength < spec.minBytes) {
    throw new PdfToolboxDomainError(
      'OCR_MODELS_NOT_INSTALLED',
      `OCR asset integrity check failed (too small: ${String(bytes.byteLength)} B): ${url}`,
    );
  }
  if (spec.kind === 'wasm') {
    const isWasmMagic =
      bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d;
    if (!isWasmMagic) {
      throw new PdfToolboxDomainError(
        'OCR_MODELS_NOT_INSTALLED',
        `OCR WASM asset failed magic header verification: ${url}`,
      );
    }
  } else if (spec.kind === 'gzip') {
    const isGzipMagic = bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (!isGzipMagic) {
      throw new PdfToolboxDomainError(
        'OCR_MODELS_NOT_INSTALLED',
        `OCR language pack failed gzip header verification: ${url}`,
      );
    }
  } else {
    const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 64)).trimStart();
    if (head.startsWith('<!DOCTYPE') || head.startsWith('<html') || head.startsWith('<HTML')) {
      throw new PdfToolboxDomainError(
        'OCR_MODELS_NOT_INSTALLED',
        `OCR script asset returned HTML instead of JavaScript: ${url}`,
      );
    }
  }

  if (spec.expectedSha256 !== undefined && spec.expectedSha256.length === 64) {
    const actual = await computeBytesSha256Hex(bytes);
    if (actual.length === 64 && actual !== spec.expectedSha256.toLowerCase()) {
      throw new PdfToolboxDomainError(
        'OCR_MODELS_NOT_INSTALLED',
        `OCR asset SHA-256 mismatch for ${url}`,
      );
    }
  }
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

export const OCR_CACHE_SHA256_HEADER = 'X-PDFStation-SHA256';

export interface OcrCacheReadinessStatus {
  readonly runtimeReady: boolean;
  readonly languageReady: boolean;
  readonly serviceWorkerControlling: boolean;
  readonly missingLanguages: readonly string[];
}

/**
 * Bug 12: Separates OCR runtime readiness (worker + WASM core) from language-pack readiness.
 */
export async function getOcrCacheReadiness(language: string): Promise<OcrCacheReadinessStatus> {
  const langs = parseOcrLanguageCodes(language);
  const swControlling =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    navigator.serviceWorker.controller !== null;
  if (typeof caches === 'undefined') {
    return { runtimeReady: false, languageReady: false, serviceWorkerControlling: swControlling, missingLanguages: langs };
  }
  try {
    const cache = await caches.open(OCR_PACK_CACHE_NAME);
    const runtimeUrls = [
      PINNED_OCR_ASSETS.workerUrl,
      PINNED_OCR_ASSETS.coreJsUrl,
      PINNED_OCR_ASSETS.coreWasmUrl,
    ];
    let runtimeReady = true;
    for (const url of runtimeUrls) {
      if ((await cache.match(url)) === undefined) {
        runtimeReady = false;
        break;
      }
    }
    const missingLanguages: string[] = [];
    for (const code of langs) {
      if ((await cache.match(getPinnedTrainedDataUrl(code))) === undefined) {
        missingLanguages.push(code);
      }
    }
    return {
      runtimeReady,
      languageReady: missingLanguages.length === 0,
      serviceWorkerControlling: swControlling,
      missingLanguages,
    };
  } catch {
    return { runtimeReady: false, languageReady: false, serviceWorkerControlling: swControlling, missingLanguages: langs };
  }
}

export async function isOcrPackInstalledLocally(language: string): Promise<boolean> {
  const status = await getOcrCacheReadiness(language);
  return status.runtimeReady && status.languageReady;
}

async function fetchAndValidateAsset(
  url: string,
  spec: OcrAssetIntegritySpec,
): Promise<{ readonly response: Response; readonly bytes: Uint8Array }> {
  const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!resp.ok) {
    throw new PdfToolboxDomainError(
      'OCR_MODELS_NOT_INSTALLED',
      `Failed to download OCR asset (${String(resp.status)}): ${url}`,
    );
  }
  const ab = await resp.arrayBuffer();
  const bytes = new Uint8Array(ab);
  await validateOcrAssetBytes(url, bytes, spec);
  const contentType =
    spec.kind === 'wasm'
      ? 'application/wasm'
      : spec.kind === 'gzip'
        ? 'application/gzip'
        : 'application/javascript; charset=utf-8';
  const digestHex = await computeBytesSha256Hex(bytes);
  const cleanCopy = new Uint8Array(bytes.byteLength);
  cleanCopy.set(bytes);
  const headers: Record<string, string> = { 'Content-Type': contentType };
  if (digestHex.length === 64) {
    headers[OCR_CACHE_SHA256_HEADER] = digestHex;
  }
  return {
    response: new Response(cleanCopy.buffer, {
      status: 200,
      headers,
    }),
    bytes,
  };
}

/**
 * Bugs 01 & 12: Atomic local OCR asset loader with real `.js` corePath.
 * - Never passes a `blob:` URL as `corePath` (Tesseract.js treats any `corePath` not ending
 *   in `.js` as a directory and appends a subfile path, breaking both OCR paths).
 * - Keeps the exact pinned `.js` URLs (`workerUrl` & `coreJsUrl`) which are atomically
 *   pre-cached & verified in `pdftoolbox-ocr-pack-v1` and served offline via Workbox CacheFirst.
 * - Rolls back staged entries if any download is interrupted or fails integrity validation.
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
    const required: { readonly label: string; readonly url: string; readonly spec: OcrAssetIntegritySpec }[] = [
      { label: 'worker.min.js', url: PINNED_OCR_ASSETS.workerUrl, spec: PINNED_OCR_INTEGRITY[PINNED_OCR_ASSETS.workerUrl] ?? { kind: 'js', minBytes: 5_000 } },
      { label: 'tesseract-core.wasm.js', url: PINNED_OCR_ASSETS.coreJsUrl, spec: PINNED_OCR_INTEGRITY[PINNED_OCR_ASSETS.coreJsUrl] ?? { kind: 'js', minBytes: 10_000 } },
      { label: 'tesseract-core.wasm', url: PINNED_OCR_ASSETS.coreWasmUrl, spec: PINNED_OCR_INTEGRITY[PINNED_OCR_ASSETS.coreWasmUrl] ?? { kind: 'wasm', minBytes: 100_000 } },
      ...langs.map((code) => ({
        label: `${code}.traineddata.gz`,
        url: getPinnedTrainedDataUrl(code),
        spec: { kind: 'gzip' as const, minBytes: 50_000 },
      })),
    ];

    const staged: { readonly url: string; readonly response: Response }[] = [];
    let cachedWorkerBlob: Blob | null = null;
    for (const item of required) {
      const cached = await cache.match(item.url);
      if (cached !== undefined) {
        const pinnedDigest = cached.headers.get(OCR_CACHE_SHA256_HEADER);
        const cachedBytes = new Uint8Array(await cached.clone().arrayBuffer());
        if (pinnedDigest !== null && pinnedDigest.length === 64) {
          const actualDigest = await computeBytesSha256Hex(cachedBytes);
          if (actualDigest.length === 64 && actualDigest !== pinnedDigest.toLowerCase()) {
            await cache.delete(item.url);
            if (!allowRemoteModelDownload) {
              throw new PdfToolboxDomainError(
                'OCR_MODELS_NOT_INSTALLED',
                `Cached OCR asset failed SHA-256 integrity re-verification (${item.label}). Re-download while online.`,
              );
            }
          } else {
            if (item.url === PINNED_OCR_ASSETS.workerUrl) {
              cachedWorkerBlob = new Blob([cachedBytes], { type: 'application/javascript' });
            }
            continue;
          }
        } else {
          if (item.url === PINNED_OCR_ASSETS.workerUrl) {
            cachedWorkerBlob = new Blob([cachedBytes], { type: 'application/javascript' });
          }
          continue;
        }
      }
      if (!allowRemoteModelDownload) {
        throw new PdfToolboxDomainError(
          'OCR_MODELS_NOT_INSTALLED',
          'Local OCR language pack is not installed yet. Enable the one-time download option while online to cache it for offline use.',
        );
      }
      const fetched = await fetchAndValidateAsset(item.url, item.spec);
      staged.push({ url: item.url, response: fetched.response });
      downloadedAssets.push(item.label);
      downloadedBytes += fetched.bytes.byteLength;
    }

    if (staged.length > 0) {
      const committedUrls: string[] = [];
      try {
        for (const entry of staged) {
          await cache.put(entry.url, entry.response);
          committedUrls.push(entry.url);
        }
      } catch (err) {
        await Promise.all(committedUrls.map((u) => cache.delete(u)));
        throw new PdfToolboxDomainError(
          'OCR_MODELS_NOT_INSTALLED',
          'Interrupted while saving OCR pack to local cache; rolled back cleanly.',
          err instanceof Error ? err.message : undefined,
        );
      }
    }

    const swControlling =
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker.controller !== null;
    const workerBlobUrl = !swControlling && cachedWorkerBlob !== null ? URL.createObjectURL(cachedWorkerBlob) : null;

    return {
      workerOptions: {
        workerPath: workerBlobUrl ?? PINNED_OCR_ASSETS.workerUrl,
        corePath: PINNED_OCR_ASSETS.coreJsUrl,
        langPath: PINNED_OCR_ASSETS.langBaseUrl,
        workerBlobURL: workerBlobUrl === null,
        cacheMethod: downloadedAssets.length > 0 ? 'write' : 'readOnly',
      },
      servedFromLocalCache: downloadedAssets.length === 0,
      downloadedAssets,
      downloadedBytes,
      revokeBlobUrls: () => {
        if (workerBlobUrl !== null) URL.revokeObjectURL(workerBlobUrl);
      },
    };
  }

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

export interface OcrCacheRecoveryReport {
  readonly checkedEntries: number;
  readonly purgedCorruptedCount: number;
  readonly healthyEntries: number;
}

/**
 * Suggestion #46: Audits cached OCR entries and removes any truncated, mismatched-digest,
 * or interrupted partial responses so a clean re-download succeeds automatically.
 */
export async function recoverInterruptedOcrCache(
  expectedDigests: Readonly<Record<string, string>> = {},
): Promise<OcrCacheRecoveryReport> {
  if (typeof caches === 'undefined') {
    return { checkedEntries: 0, purgedCorruptedCount: 0, healthyEntries: 0 };
  }
  const cache = await caches.open(OCR_PACK_CACHE_NAME);
  const keys = await cache.keys();
  let purgedCorruptedCount = 0;
  let healthyEntries = 0;

  for (const req of keys) {
    const res = await cache.match(req);
    if (res === undefined) continue;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const pinnedSpec = PINNED_OCR_INTEGRITY[req.url] ?? { kind: 'gzip' as const, minBytes: 1_000 };
    const pinnedSha = expectedDigests[req.url] ?? pinnedSpec.expectedSha256;
    try {
      await validateOcrAssetBytes(req.url, bytes, {
        ...pinnedSpec,
        ...(pinnedSha !== undefined ? { expectedSha256: pinnedSha } : {}),
      });
      healthyEntries += 1;
    } catch {
      await cache.delete(req);
      purgedCorruptedCount += 1;
    }
  }

  return {
    checkedEntries: keys.length,
    purgedCorruptedCount,
    healthyEntries,
  };
}
