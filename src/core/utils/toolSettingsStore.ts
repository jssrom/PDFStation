import { isUniversityLabModeActive } from './preferencesStore';
const TOOL_SETTINGS_KEY = 'pdftoolbox.tool.settings.v1';

export interface PersistedToolSettings {
  readonly compressionPreset?: 'web' | 'balanced' | 'print';
  readonly imageDpi?: 72 | 150 | 300;
  readonly grayscaleDpi?: 110 | 150 | 200;
  readonly ocrDpi?: 150 | 200;
  readonly targetSizeMb?: number;
  readonly cropPaddingPt?: number;
  readonly cropUniformAllPages?: boolean;
  readonly stampSealStyle?: 'classic-box' | 'gulf-round-seal';
}

export function loadPersistedToolSettings(): PersistedToolSettings {
  try {
    const raw = window.localStorage.getItem(TOOL_SETTINGS_KEY);
    if (raw === null) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return {};
    const o = parsed as Record<string, unknown>;
    return {
      ...(o['compressionPreset'] === 'web' || o['compressionPreset'] === 'balanced' || o['compressionPreset'] === 'print'
        ? { compressionPreset: o['compressionPreset'] }
        : {}),
      ...(o['imageDpi'] === 72 || o['imageDpi'] === 150 || o['imageDpi'] === 300
        ? { imageDpi: o['imageDpi'] }
        : {}),
      ...(o['grayscaleDpi'] === 110 || o['grayscaleDpi'] === 150 || o['grayscaleDpi'] === 200
        ? { grayscaleDpi: o['grayscaleDpi'] }
        : {}),
      ...(o['ocrDpi'] === 150 || o['ocrDpi'] === 200 ? { ocrDpi: o['ocrDpi'] } : {}),
      ...(typeof o['targetSizeMb'] === 'number' && Number.isFinite(o['targetSizeMb']) && o['targetSizeMb'] > 0
        ? { targetSizeMb: o['targetSizeMb'] }
        : {}),
      ...(typeof o['cropPaddingPt'] === 'number' && Number.isFinite(o['cropPaddingPt']) && o['cropPaddingPt'] >= 0
        ? { cropPaddingPt: o['cropPaddingPt'] }
        : {}),
      ...(typeof o['cropUniformAllPages'] === 'boolean' ? { cropUniformAllPages: o['cropUniformAllPages'] } : {}),
      ...(o['stampSealStyle'] === 'classic-box' || o['stampSealStyle'] === 'gulf-round-seal'
        ? { stampSealStyle: o['stampSealStyle'] }
        : {}),
    };
  } catch {
    return {};
  }
}

export function savePersistedToolSettings(settings: PersistedToolSettings): void {
  try {
    if (!isUniversityLabModeActive()) window.localStorage.setItem(TOOL_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore restricted storage
  }
}

/** Drops values that only came from an opened link, so a link never overwrites what the user saved. */
export function keepOwnSettings(current: PersistedToolSettings, own: PersistedToolSettings, fromLink: PersistedToolSettings): PersistedToolSettings {
  const kept = Object.entries(current).filter(([key, value]) => !Object.is(fromLink[key as keyof PersistedToolSettings], value));
  return { ...own, ...Object.fromEntries(kept) };
}

export function clearPersistedToolSettings(): void {
  try {
    window.localStorage.removeItem(TOOL_SETTINGS_KEY);
  } catch {
    // Ignore restricted storage
  }
}
