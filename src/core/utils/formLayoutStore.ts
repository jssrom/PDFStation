import { isUniversityLabModeActive } from './preferencesStore';
import type { FormFillOverlayItem } from '../types.everyday';

const FORM_LAYOUTS_KEY = 'pdftoolbox.form.layouts.v1';

export interface SavedFormLayout {
  readonly id: string;
  readonly name: string;
  readonly savedAt: number;
  readonly items: readonly FormFillOverlayItem[];
}

function isValidItem(raw: unknown): raw is FormFillOverlayItem {
  if (typeof raw !== 'object' || raw === null) return false;
  const o = raw as Record<string, unknown>;
  return (
    typeof o['id'] === 'string' &&
    typeof o['pageNumber'] === 'number' &&
    (o['kind'] === 'text' || o['kind'] === 'checkmark' || o['kind'] === 'circle') &&
    typeof o['text'] === 'string' &&
    typeof o['xRatio'] === 'number' &&
    typeof o['yRatio'] === 'number' &&
    typeof o['fontSize'] === 'number'
  );
}

export function loadSavedFormLayouts(): readonly SavedFormLayout[] {
  try {
    const raw = window.localStorage.getItem(FORM_LAYOUTS_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: SavedFormLayout[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) continue;
      const o = entry as Record<string, unknown>;
      if (
        typeof o['id'] === 'string' &&
        typeof o['name'] === 'string' &&
        typeof o['savedAt'] === 'number' &&
        Array.isArray(o['items'])
      ) {
        const items = o['items'].filter(isValidItem);
        if (items.length > 0) {
          valid.push({ id: o['id'], name: o['name'], savedAt: o['savedAt'], items });
        }
      }
    }
    return valid.slice(0, 20);
  } catch {
    return [];
  }
}

export function saveFormLayouts(layouts: readonly SavedFormLayout[]): void {
  try {
    if (!isUniversityLabModeActive()) window.localStorage.setItem(FORM_LAYOUTS_KEY, JSON.stringify(layouts.slice(0, 20)));
  } catch {
    // Ignore restricted storage
  }
}

export function addSavedFormLayout(
  existing: readonly SavedFormLayout[],
  name: string,
  items: readonly FormFillOverlayItem[],
): readonly SavedFormLayout[] {
  const cleanName = name.trim();
  if (cleanName.length === 0 || items.length === 0) return existing;
  const next: SavedFormLayout = {
    id: `layout-${String(Date.now())}`,
    name: cleanName.slice(0, 60),
    savedAt: Date.now(),
    items: items.map((it, idx) => ({ ...it, id: `lf-${String(idx)}` })),
  };
  const updated = [next, ...existing.filter((l) => l.name !== cleanName)].slice(0, 20);
  saveFormLayouts(updated);
  return updated;
}

export function deleteSavedFormLayout(
  existing: readonly SavedFormLayout[],
  layoutId: string,
): readonly SavedFormLayout[] {
  const updated = existing.filter((l) => l.id !== layoutId);
  saveFormLayouts(updated);
  return updated;
}
