import { isUniversityLabModeActive } from './preferencesStore';

export interface LocalArabicFontAsset {
  readonly id: string;
  readonly familyName: string;
  readonly license: string;
  readonly relativePath: string;
  readonly format: 'ttf' | 'otf';
}

export const BUNDLED_LOCAL_ARABIC_FONT: LocalArabicFontAsset = {
  id: 'dejavu-sans-arabic-latin',
  familyName: 'DejaVu Sans (Arabic + Latin)',
  license: 'Bitstream Vera / Arev',
  relativePath: 'fonts/DejaVuSans-ArabicLatin.ttf',
  format: 'ttf',
};

const USER_FONT_CACHE_NAME = 'pdftoolbox-arabic-font-v1';
const USER_FONT_CACHE_URL = '/__pdftoolbox_persisted_arabic_font__';
const USER_FONT_NAME_HEADER = 'X-PdfStation-Font-Name';

let cachedUserVectorFontBytes: ArrayBuffer | null = null;
let cachedUserVectorFontName: string | null = null;
let cachedBundledFontBytes: ArrayBuffer | null = null;
let bundledFontLoadPromise: Promise<ArrayBuffer | null> | null = null;

export function setSessionArabicVectorFont(bytes: ArrayBuffer | null, name?: string | null): void {
  cachedUserVectorFontBytes = bytes !== null && bytes.byteLength > 0 ? bytes.slice(0) : null;
  cachedUserVectorFontName =
    bytes !== null && bytes.byteLength > 0 ? (name ?? cachedUserVectorFontName ?? 'Custom Arabic Font') : null;
}

export function getSessionArabicVectorFont(): ArrayBuffer | null {
  return cachedUserVectorFontBytes !== null ? cachedUserVectorFontBytes.slice(0) : null;
}

export function getSessionArabicVectorFontName(): string | null {
  return cachedUserVectorFontName;
}

export function setBundledArabicFontBytesForTesting(bytes: ArrayBuffer | null): void {
  cachedBundledFontBytes = bytes !== null && bytes.byteLength > 0 ? bytes.slice(0) : null;
  bundledFontLoadPromise = null;
}

export async function persistUserArabicFont(name: string, bytes: ArrayBuffer): Promise<void> {
  setSessionArabicVectorFont(bytes, name);
  if (isUniversityLabModeActive() || typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(USER_FONT_CACHE_NAME);
    const resp = new Response(bytes.slice(0), {
      headers: {
        'Content-Type': 'font/ttf',
        [USER_FONT_NAME_HEADER]: encodeURIComponent(name),
      },
    });
    await cache.put(USER_FONT_CACHE_URL, resp);
  } catch {
    // Ignore quota / private browsing errors
  }
}

export async function restorePersistedUserArabicFont(): Promise<{ readonly name: string; readonly bytes: ArrayBuffer } | null> {
  if (isUniversityLabModeActive() || typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(USER_FONT_CACHE_NAME);
    const resp = await cache.match(USER_FONT_CACHE_URL);
    if (resp === undefined) return null;
    const bytes = await resp.arrayBuffer();
    if (bytes.byteLength < 128) return null;
    const rawName = resp.headers.get(USER_FONT_NAME_HEADER);
    const name = rawName !== null ? decodeURIComponent(rawName) : 'Saved Arabic Font.ttf';
    setSessionArabicVectorFont(bytes, name);
    return { name, bytes };
  } catch {
    return null;
  }
}

export async function clearPersistedUserArabicFont(): Promise<void> {
  setSessionArabicVectorFont(null, null);
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(USER_FONT_CACHE_NAME);
  } catch {
    // Ignore
  }
}

function buildBundledFontCandidateUrls(customAssetUrl?: string): readonly string[] {
  if (customAssetUrl !== undefined && customAssetUrl.length > 0) return [customAssetUrl];
  const rel = BUNDLED_LOCAL_ARABIC_FONT.relativePath;
  const out: string[] = [];

  if (typeof document !== 'undefined' && document.baseURI.length > 0) {
    try {
      out.push(new URL(rel, document.baseURI).href);
    } catch {
      // Ignore
    }
  }
  if (typeof self !== 'undefined' && 'location' in self && self.location.href.startsWith('http')) {
    try {
      out.push(new URL(`../${rel}`, self.location.href).href);
      out.push(new URL(`/${rel}`, self.location.origin).href);
    } catch {
      // Ignore
    }
  }
  out.push(`./${rel}`);
  return Array.from(new Set(out));
}

function isValidTrueTypeOrOpenTypeHeader(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 256) return false;
  const b = new Uint8Array(buf, 0, 4);
  const isTtf = b[0] === 0x00 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00;
  const isTrue = b[0] === 0x74 && b[1] === 0x72 && b[2] === 0x75 && b[3] === 0x65;
  const isOtf = b[0] === 0x4f && b[1] === 0x54 && b[2] === 0x54 && b[3] === 0x4f;
  return isTtf || isTrue || isOtf;
}

export async function loadOnDemandLocalArabicFontBytes(
  customAssetUrl?: string,
): Promise<{ readonly bytes: ArrayBuffer | null; readonly source: 'session-ttf' | 'bundled-local' | 'fallback-canvas' }> {
  if (cachedUserVectorFontBytes !== null && cachedUserVectorFontBytes.byteLength > 0) {
    return { bytes: cachedUserVectorFontBytes.slice(0), source: 'session-ttf' };
  }
  if (cachedBundledFontBytes !== null && cachedBundledFontBytes.byteLength > 0) {
    return { bytes: cachedBundledFontBytes.slice(0), source: 'bundled-local' };
  }
  if (typeof globalThis.fetch === 'undefined') {
    return { bytes: null, source: 'fallback-canvas' };
  }

  if (bundledFontLoadPromise === null) {
    bundledFontLoadPromise = (async (): Promise<ArrayBuffer | null> => {
      const urls = buildBundledFontCandidateUrls(customAssetUrl);
      for (const url of urls) {
        if (url.startsWith('http') && typeof self !== 'undefined' && 'location' in self && self.location.origin !== 'null') {
          if (!url.startsWith(self.location.origin)) continue;
        }
        try {
          const res = await fetch(url, { credentials: 'same-origin' });
          if (!res.ok) continue;
          const buf = await res.arrayBuffer();
          if (isValidTrueTypeOrOpenTypeHeader(buf)) {
            cachedBundledFontBytes = buf.slice(0);
            return buf;
          }
        } catch {
          // Try next URL
        }
      }
      return null;
    })();
  }

  const loaded = await bundledFontLoadPromise;
  if (loaded === null) {
    bundledFontLoadPromise = null;
    return { bytes: null, source: 'fallback-canvas' };
  }
  return { bytes: loaded.slice(0), source: 'bundled-local' };
}

export async function resolveDefaultArabicFontBytes(
  explicitBytes?: ArrayBuffer | null,
): Promise<ArrayBuffer | null> {
  if (explicitBytes !== undefined && explicitBytes !== null && explicitBytes.byteLength > 0) {
    return explicitBytes;
  }
  const loaded = await loadOnDemandLocalArabicFontBytes();
  return loaded.bytes;
}
