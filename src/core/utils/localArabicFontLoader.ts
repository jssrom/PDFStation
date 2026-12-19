export interface LocalArabicFontAsset {
  readonly id: string;
  readonly familyName: string;
  readonly license: 'OFL-1.1';
  readonly relativeUrl: string;
  readonly format: 'woff2' | 'ttf' | 'otf';
}

export const BUNDLED_LOCAL_ARABIC_FONT: LocalArabicFontAsset = {
  id: 'alexandria-arabic-ofl',
  familyName: 'Alexandria',
  license: 'OFL-1.1',
  relativeUrl: './fonts/alexandria-arabic-wght-normal.woff2',
  format: 'woff2',
};

let cachedUserVectorFontBytes: ArrayBuffer | null = null;

/**
 * Caches a session-local TrueType/OpenType Arabic font uploaded once by the user
 * so cover pages, receipts, viva briefs, and stamps reuse crisp vector Arabic across tools.
 */
export function setSessionArabicVectorFont(bytes: ArrayBuffer | null): void {
  cachedUserVectorFontBytes = bytes !== null ? bytes.slice(0) : null;
}

export function getSessionArabicVectorFont(): ArrayBuffer | null {
  return cachedUserVectorFontBytes !== null ? cachedUserVectorFontBytes.slice(0) : null;
}

/**
 * Suggestion #49: On-demand offline Arabic font byte loader.
 * Checks session vector TTF/OTF first; if unavailable, attempts same-origin local fetch
 * of the bundled OFL Arabic font asset without making any external network request.
 */
export async function loadOnDemandLocalArabicFontBytes(
  customAssetUrl?: string,
): Promise<{ readonly bytes: ArrayBuffer | null; readonly source: 'session-ttf' | 'bundled-local' | 'fallback-canvas' }> {
  if (cachedUserVectorFontBytes !== null && cachedUserVectorFontBytes.byteLength > 0) {
    return { bytes: cachedUserVectorFontBytes.slice(0), source: 'session-ttf' };
  }
  const url = customAssetUrl ?? BUNDLED_LOCAL_ARABIC_FONT.relativeUrl;
  if (typeof fetch !== 'function' || url.startsWith('http://') || url.startsWith('https://')) {
    return { bytes: null, source: 'fallback-canvas' };
  }
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return { bytes: null, source: 'fallback-canvas' };
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 128) return { bytes: null, source: 'fallback-canvas' };
    return { bytes: buf, source: 'bundled-local' };
  } catch {
    return { bytes: null, source: 'fallback-canvas' };
  }
}
