import { isUniversityLabModeActive } from './preferencesStore';
const READING_POS_KEY = 'pdftoolbox.viewer.lastpage.v1';

type ReadingPosMap = Readonly<Record<string, number>>;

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

export function loadSavedReadingPage(fileKey: string): number {
  const clean = fileKey.trim();
  if (clean.length === 0) return 1;
  const all = loadAllPositions();
  return all[clean] ?? 1;
}

export function saveReadingPage(fileKey: string, pageNumber: number): void {
  const clean = fileKey.trim();
  if (clean.length === 0 || !Number.isInteger(pageNumber) || pageNumber < 1) return;
  try {
    const all = loadAllPositions();
    all[clean] = pageNumber;
    // Keep most recent 40 files
    const entries = Object.entries(all).slice(-40);
    const trimmed: ReadingPosMap = Object.fromEntries(entries);
    if (!isUniversityLabModeActive()) window.localStorage.setItem(READING_POS_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore restricted storage
  }
}

export function clearAllReadingPositions(): void {
  try {
    window.localStorage.removeItem(READING_POS_KEY);
  } catch {
    // Ignore restricted storage
  }
}
