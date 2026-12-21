import { PdfToolboxDomainError } from '../../errors';

export const OCR_PACK_CACHE_NAME = 'pdftoolbox-ocr-pack-v1';

// Security #1: Executable OCR runtime is self-hosted under ./ocr/ with build-time SHA-256 integrity.json.
// Remote language traineddata is pinned to immutable commit f3b43dc (never mutable @gh-pages branch).
export const PINNED_TESSDATA_COMMIT = 'f3b43dc';

export const SELF_HOSTED_OCR_PATHS = {
  workerRel: 'ocr/worker.min.js',
  coreJsRel: 'ocr/tesseract-core.wasm.js',
  coreWasmRel: 'ocr/tesseract-core.wasm',
  integrityRel: 'ocr/integrity.json',
} as const;

export const PINNED_OCR_ASSETS = {
  workerUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
  coreJsUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/tesseract-core.wasm.js',
  coreWasmUrl: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/tesseract-core.wasm',
  langBaseUrl: `https://cdn.jsdelivr.net/gh/naptha/tessdata@${PINNED_TESSDATA_COMMIT}/4.0.0`,
} as const;

/**
 * Optional high-accuracy models ("best" LSTM, float) from the same pinned commit: about 11 MB
 * for Arabic and 12 MB for English instead of 1.7 MB and 10.9 MB. Hashes pinned at build time.
 */
export type OcrModelQuality = 'standard' | 'best';

export const BEST_TESSDATA_BASE_URL = `https://cdn.jsdelivr.net/gh/naptha/tessdata@${PINNED_TESSDATA_COMMIT}/4.0.0-best`;

export const BEST_TESSDATA_SHA256: Readonly<Record<string, string>> = {
  ara: '25c2033f39754d769029183f5f8d9726bd062990260dd1434968e70aa42b6add',
  eng: '341ff75b44432480cf6cab965c3e7c23fae4de240dfb49fa9604e6008f95a708',
};

/** Download size of the high-accuracy pack for these languages, in MB, for the UI. */
export function bestModelDownloadMb(language: string): number {
  const sizes: Readonly<Record<string, number>> = { ara: 11.5, eng: 12.8 };
  return parseOcrLanguageCodes(language).reduce((sum, code) => sum + (sizes[code] ?? 0), 0);
}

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

export function getPinnedTrainedDataUrl(langCode: string, quality: OcrModelQuality = 'standard'): string {
  const base = quality === 'best' ? BEST_TESSDATA_BASE_URL : PINNED_OCR_ASSETS.langBaseUrl;
  return `${base}/${langCode}.traineddata.gz`;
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
  readonly sourceLabel: string;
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
export async function getOcrCacheReadiness(
  language: string,
  quality: OcrModelQuality = 'standard',
): Promise<OcrCacheReadinessStatus> {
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
    const selfHosted = await resolveSelfHostedOcrRuntime();
    let runtimeReady = selfHosted !== null;
    if (!runtimeReady) {
      const runtimeUrls = [
        PINNED_OCR_ASSETS.workerUrl,
        PINNED_OCR_ASSETS.coreJsUrl,
        PINNED_OCR_ASSETS.coreWasmUrl,
      ];
      runtimeReady = true;
      for (const url of runtimeUrls) {
        if ((await cache.match(url)) === undefined) {
          runtimeReady = false;
          break;
        }
      }
    }
    const missingLanguages: string[] = [];
    for (const code of langs) {
      const hasBundledLang =
        selfHosted?.langBaseUrl !== null &&
        selfHosted?.langBaseUrl !== undefined &&
        typeof selfHosted.hashes[`${code}.traineddata.gz`] === 'string' &&
        selfHosted.hashes[`${code}.traineddata.gz`]?.length === 64;
      if (hasBundledLang && quality === 'standard') continue;
      if ((await cache.match(getPinnedTrainedDataUrl(code, quality))) === undefined) {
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
  const isSameOrigin =
    typeof self !== 'undefined' &&
    'location' in self &&
    self.location.origin !== 'null' &&
    url.startsWith(self.location.origin);
  const resp = await fetch(url, isSameOrigin ? { credentials: 'same-origin' } : { mode: 'cors', credentials: 'omit' });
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
interface SelfHostedOcrIntegrityManifest {
  readonly selfContainedNativeBundle?: boolean;
  readonly files?: Readonly<Record<string, string>>;
}

async function resolveSelfHostedOcrRuntime(): Promise<{
  readonly workerUrl: string;
  readonly coreJsUrl: string;
  readonly coreWasmUrl: string;
  readonly langBaseUrl: string | null;
  readonly hashes: Readonly<Record<string, string>>;
} | null> {
  if (typeof globalThis.fetch === 'undefined' || typeof self === 'undefined' || !('location' in self) || !self.location.href.startsWith('http')) {
    return null;
  }
  const baseCandidates = [
    new URL(`../${SELF_HOSTED_OCR_PATHS.integrityRel}`, self.location.href).href,
    new URL(`/${SELF_HOSTED_OCR_PATHS.integrityRel}`, self.location.origin).href,
  ];
  for (const manifestUrl of Array.from(new Set(baseCandidates))) {
    if (!manifestUrl.startsWith(self.location.origin)) continue;
    try {
      const resp = await fetch(manifestUrl, { credentials: 'same-origin' });
      if (!resp.ok) continue;
      const manifest = (await resp.json()) as SelfHostedOcrIntegrityManifest;
      const hashes = manifest.files ?? {};
      const baseDir = manifestUrl.replace(/integrity\.json$/, '');
      if (
        typeof hashes['worker.min.js'] === 'string' &&
        hashes['worker.min.js'].length === 64 &&
        typeof hashes['tesseract-core.wasm.js'] === 'string' &&
        hashes['tesseract-core.wasm.js'].length === 64 &&
        typeof hashes['tesseract-core.wasm'] === 'string' &&
        hashes['tesseract-core.wasm'].length === 64
      ) {
        const hasBundledLangs = Object.keys(hashes).some((k) => k.endsWith('.traineddata.gz'));
        return {
          workerUrl: `${baseDir}worker.min.js`,
          coreJsUrl: `${baseDir}tesseract-core.wasm.js`,
          coreWasmUrl: `${baseDir}tesseract-core.wasm`,
          langBaseUrl: hasBundledLangs ? baseDir.replace(/\/$/, '') : null,
          hashes,
        };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export async function prepareLocalOcrWorkerOptions(
  language: string,
  allowRemoteModelDownload: boolean,
  quality: OcrModelQuality = 'standard',
): Promise<PreparedOcrWorkerConfig> {
  const langs = parseOcrLanguageCodes(language);
  const downloadedAssets: string[] = [];
  let downloadedBytes = 0;
  const selfHosted = await resolveSelfHostedOcrRuntime();
  const activeWorkerUrl = selfHosted?.workerUrl ?? PINNED_OCR_ASSETS.workerUrl;
  const activeCoreJsUrl = selfHosted?.coreJsUrl ?? PINNED_OCR_ASSETS.coreJsUrl;
  const activeCoreWasmUrl = selfHosted?.coreWasmUrl ?? PINNED_OCR_ASSETS.coreWasmUrl;
  const wantsBest = quality === 'best' && langs.every((code) => BEST_TESSDATA_SHA256[code] !== undefined);
  const bundledLangBaseUrl =
    !wantsBest &&
    selfHosted !== null &&
    selfHosted.langBaseUrl !== null &&
    langs.every((code) => {
      const h = selfHosted.hashes[`${code}.traineddata.gz`];
      return typeof h === 'string' && h.length === 64;
    })
      ? selfHosted.langBaseUrl
      : null;
  const allLangsBundledLocally = bundledLangBaseUrl !== null;
  const activeLangBaseUrl = bundledLangBaseUrl ?? (wantsBest ? BEST_TESSDATA_BASE_URL : PINNED_OCR_ASSETS.langBaseUrl);
  const sourceLabel = wantsBest
    ? 'high-accuracy language pack (jsDelivr, commit f3b43dc, SHA-256 pinned)'
    : allLangsBundledLocally
    ? 'bundled in-app OCR pack (0 external requests)'
    : selfHosted !== null
      ? 'self-hosted runtime + jsDelivr tessdata (commit f3b43dc)'
      : 'jsDelivr (pinned commit f3b43dc)';

  if (typeof caches !== 'undefined') {
    const cache = await caches.open(OCR_PACK_CACHE_NAME);
    const required: { readonly label: string; readonly url: string; readonly spec: OcrAssetIntegritySpec }[] = [
      {
        label: 'worker.min.js',
        url: activeWorkerUrl,
        spec: {
          kind: 'js',
          minBytes: 5_000,
          ...(selfHosted?.hashes['worker.min.js'] !== undefined ? { expectedSha256: selfHosted.hashes['worker.min.js'] } : {}),
        },
      },
      {
        label: 'tesseract-core.wasm.js',
        url: activeCoreJsUrl,
        spec: {
          kind: 'js',
          minBytes: 10_000,
          ...(selfHosted?.hashes['tesseract-core.wasm.js'] !== undefined ? { expectedSha256: selfHosted.hashes['tesseract-core.wasm.js'] } : {}),
        },
      },
      {
        label: 'tesseract-core.wasm',
        url: activeCoreWasmUrl,
        spec: {
          kind: 'wasm',
          minBytes: 100_000,
          ...(selfHosted?.hashes['tesseract-core.wasm'] !== undefined ? { expectedSha256: selfHosted.hashes['tesseract-core.wasm'] } : {}),
        },
      },
      ...langs.map((code) => {
        const bundledHash = wantsBest
          ? BEST_TESSDATA_SHA256[code]
          : allLangsBundledLocally
            ? selfHosted?.hashes[`${code}.traineddata.gz`]
            : undefined;
        return {
          label: `${code}.traineddata.gz`,
          url: `${activeLangBaseUrl}/${code}.traineddata.gz`,
          spec: {
            kind: 'gzip' as const,
            minBytes: 50_000,
            ...(bundledHash !== undefined ? { expectedSha256: bundledHash } : {}),
          },
        };
      }),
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
            if (!allowRemoteModelDownload && !allLangsBundledLocally) {
              throw new PdfToolboxDomainError(
                'OCR_MODELS_NOT_INSTALLED',
                `Cached OCR asset failed SHA-256 integrity re-verification (${item.label}). Re-download while online.`,
              );
            }
          } else {
            if (item.url === activeWorkerUrl) {
              cachedWorkerBlob = new Blob([cachedBytes], { type: 'application/javascript' });
            }
            continue;
          }
        } else {
          if (item.url === activeWorkerUrl) {
            cachedWorkerBlob = new Blob([cachedBytes], { type: 'application/javascript' });
          }
          continue;
        }
      }
      const isSameOriginAsset =
        typeof self !== 'undefined' &&
        'location' in self &&
        self.location.origin !== 'null' &&
        item.url.startsWith(self.location.origin);
      if (!allowRemoteModelDownload && !isSameOriginAsset) {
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
        workerPath: workerBlobUrl ?? activeWorkerUrl,
        corePath: activeCoreJsUrl,
        langPath: activeLangBaseUrl,
        workerBlobURL: workerBlobUrl === null,
        cacheMethod: downloadedAssets.length > 0 ? 'write' : 'readOnly',
      },
      servedFromLocalCache: downloadedAssets.length === 0 || allLangsBundledLocally,
      downloadedAssets,
      downloadedBytes,
      sourceLabel,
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
      workerPath: activeWorkerUrl,
      corePath: activeCoreJsUrl,
      langPath: activeLangBaseUrl,
      workerBlobURL: true,
      cacheMethod: 'write',
    },
    servedFromLocalCache: allLangsBundledLocally,
    downloadedAssets: ['worker.min.js', 'tesseract-core.wasm.js', ...langs.map((c) => `${c}.traineddata.gz`)],
    downloadedBytes: 0,
    sourceLabel,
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
