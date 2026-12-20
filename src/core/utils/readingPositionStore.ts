import { isUniversityLabModeActive } from './preferencesStore';

const READING_POS_KEY = 'pdftoolbox.viewer.lastpage.v2';
const LEGACY_POS_KEY = 'pdftoolbox.viewer.lastpage.v1';
const MAX_SAVED_POSITIONS = 40;

type ReadingPosMap = Readonly<Record<string, number>>;

/**
 * Logical #5: Computes a fast, privacy-preserving short fingerprint from the first 4 KB
 * and exact byte length of a PDF buffer (never storing sensitive filenames in localStorage
 * and preventing two different files both named `scan.pdf` from colliding).
 */
export function computeDocumentPositionHash(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const sampleLen = Math.min(bytes.byteLength, 4096);
  // FNV-1a 64-bit split across two 32-bit lanes for low collision probability
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i] ?? 0;
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= b ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `doc_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${String(bytes.byteLength)}`;
}

function loadAllPositions(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(READING_POS_KEY);
    if (raw === null) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 1) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadSavedReadingPage(docKey: string): number {
  const clean = docKey.trim();
  if (clean.length === 0) return 1;
  const all = loadAllPositions();
  return all[clean] ?? 1;
}

/**
 * Logical #5: True LRU update — deletes an existing key before reinserting it so
 * `Object.entries(all).slice(-40)` always keeps the 40 MOST RECENTLY opened documents.
 */
export function saveReadingPage(docKey: string, pageNumber: number): void {
  const clean = docKey.trim();
  if (clean.length === 0 || !Number.isInteger(pageNumber) || pageNumber < 1) return;
  try {
    const all = loadAllPositions();
    if (Object.prototype.hasOwnProperty.call(all, clean)) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete all[clean];
    }
    all[clean] = pageNumber;
    const entries = Object.entries(all).slice(-MAX_SAVED_POSITIONS);
    const trimmed: ReadingPosMap = Object.fromEntries(entries);
    if (!isUniversityLabModeActive()) {
      window.localStorage.setItem(READING_POS_KEY, JSON.stringify(trimmed));
    }
  } catch {
    // Ignore restricted storage
  }
}

export function clearAllReadingPositions(): void {
  try {
    window.localStorage.removeItem(READING_POS_KEY);
    window.localStorage.removeItem(LEGACY_POS_KEY);
  } catch {
    // Ignore restricted storage
  }
}
