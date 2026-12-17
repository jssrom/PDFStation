import type { ActiveWorkspaceTool } from '../types.unified';
import { TOOL_MICRO_GUIDES } from './toolMicroGuides';

const PREFS_KEY = 'pdftoolbox.user.prefs.v1';

export type PreferredDigitStyle = 'western' | 'arabic-indic';

export interface UserPreferences {
  readonly uiMode: 'simple' | 'advanced';
  readonly pinnedTools: readonly ActiveWorkspaceTool[];
  readonly recentTools: readonly ActiveWorkspaceTool[];
  readonly enableSessionBackup: boolean;
  readonly defaultDigits: PreferredDigitStyle;
  readonly dismissedWhatsNewVersion: string;
}

export const CURRENT_WHATS_NEW_VERSION = '3.0.0';

export const DEFAULT_PREFS: UserPreferences = {
  uiMode: 'simple',
  pinnedTools: ['compress', 'merge', 'id-card-merge', 'sign-handwritten'],
  recentTools: [],
  enableSessionBackup: false,
  defaultDigits: 'western',
  dismissedWhatsNewVersion: '',
};

function isValidTool(value: unknown): value is ActiveWorkspaceTool {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TOOL_MICRO_GUIDES, value);
}

export function loadUserPreferences(): UserPreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw === null) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_PREFS;
    const obj = parsed as Record<string, unknown>;

    const pinned = Array.isArray(obj['pinnedTools'])
      ? obj['pinnedTools'].filter(isValidTool).slice(0, 6)
      : DEFAULT_PREFS.pinnedTools;
    const recent = Array.isArray(obj['recentTools'])
      ? obj['recentTools'].filter(isValidTool).slice(0, 5)
      : [];

    return {
      uiMode: obj['uiMode'] === 'advanced' ? 'advanced' : 'simple',
      pinnedTools: pinned,
      recentTools: recent,
      enableSessionBackup: obj['enableSessionBackup'] === true,
      defaultDigits: obj['defaultDigits'] === 'arabic-indic' ? 'arabic-indic' : 'western',
      dismissedWhatsNewVersion:
        typeof obj['dismissedWhatsNewVersion'] === 'string' ? obj['dismissedWhatsNewVersion'] : '',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveUserPreferences(prefs: UserPreferences): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore restricted storage
  }
}

export function recordRecentTool(
  prev: readonly ActiveWorkspaceTool[],
  tool: ActiveWorkspaceTool,
): readonly ActiveWorkspaceTool[] {
  return [tool, ...prev.filter((t) => t !== tool)].slice(0, 5);
}

export function togglePinnedTool(
  prev: readonly ActiveWorkspaceTool[],
  tool: ActiveWorkspaceTool,
): readonly ActiveWorkspaceTool[] {
  if (prev.includes(tool)) {
    return prev.filter((t) => t !== tool);
  }
  return [tool, ...prev].slice(0, 6);
}
