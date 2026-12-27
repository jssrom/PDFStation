import type { ActiveWorkspaceTool } from '../types.unified';
import { TOOL_MICRO_GUIDES } from './toolMicroGuides';

const PREFS_KEY = 'pdftoolbox.user.prefs.v1';

let universityLabModeRuntimeActive = false;

export function setUniversityLabModeActive(active: boolean): void {
  universityLabModeRuntimeActive = active;
}

export function isUniversityLabModeActive(): boolean {
  return universityLabModeRuntimeActive;
}

export type PreferredDigitStyle = 'western' | 'arabic-indic';
export type SidebarDensity = 'comfortable' | 'compact';
export type OnboardedRole = '' | 'everyday' | 'student' | 'teacher';
export type DocumentDirectionPref = 'auto' | 'rtl' | 'ltr';

export interface UserPreferences {
  readonly uiMode: 'simple' | 'advanced';
  readonly pinnedTools: readonly ActiveWorkspaceTool[];
  readonly recentTools: readonly ActiveWorkspaceTool[];
  readonly enableSessionBackup: boolean;
  readonly defaultDigits: PreferredDigitStyle;
  readonly dismissedWhatsNewVersion: string;
  readonly sidebarDensity: SidebarDensity;
  readonly onboardedRole: OnboardedRole;
  readonly easyMode: boolean;
  readonly lowVisionMode?: boolean;
  readonly universityLabMode?: boolean;
  readonly documentDirection: DocumentDirectionPref;
}

export const CURRENT_WHATS_NEW_VERSION = '5.10.0';

export const DEFAULT_PREFS: UserPreferences = {
  uiMode: 'simple',
  pinnedTools: [],
  recentTools: [],
  enableSessionBackup: false,
  defaultDigits: 'western',
  dismissedWhatsNewVersion: '',
  sidebarDensity: 'comfortable',
  onboardedRole: '',
  easyMode: false,
  lowVisionMode: false,
  universityLabMode: false,
  documentDirection: 'auto',
};

export function isValidTool(value: unknown): value is ActiveWorkspaceTool {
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
      sidebarDensity: obj['sidebarDensity'] === 'compact' ? 'compact' : 'comfortable',
      onboardedRole:
        obj['onboardedRole'] === 'everyday' ||
        obj['onboardedRole'] === 'student' ||
        obj['onboardedRole'] === 'teacher'
          ? obj['onboardedRole']
          : '',
      easyMode: obj['easyMode'] === true,
      lowVisionMode: obj['lowVisionMode'] === true,
      universityLabMode: false,
      documentDirection:
        obj['documentDirection'] === 'rtl' || obj['documentDirection'] === 'ltr'
          ? obj['documentDirection']
          : 'auto',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveUserPreferences(prefs: UserPreferences): void {
  // Suggestion 53 (University Lab Mode): Never persist user customization or history on shared lab PCs!
  if (prefs.universityLabMode === true || universityLabModeRuntimeActive) return;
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

export type ThemePreference = 'dark' | 'light' | 'system';
export type AccentPresetId = 'ocean' | 'teal' | 'emerald' | 'indigo' | 'terracotta';

export interface AccentPresetSpec {
  readonly id: AccentPresetId;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly darkPrimary: string;
  readonly darkStrong: string;
  readonly darkOnPrimary?: string;
  readonly lightPrimary: string;
  readonly lightStrong: string;
  readonly lightOnPrimary?: string;
}

export const ACCENT_PRESETS: readonly AccentPresetSpec[] = [
  // 'ocean' was stored on every device as the default, so it stays the name of the default: the logo's violet.
  { id: 'ocean', labelEn: 'Violet (default)', labelAr: 'بنفسجي (افتراضي)', darkPrimary: '#b69bff', darkStrong: '#a78bfa', darkOnPrimary: '#10132b', lightPrimary: '#6835df', lightStrong: '#5828c9', lightOnPrimary: '#ffffff' },
  { id: 'teal', labelEn: 'Teal', labelAr: 'فيروزي', darkPrimary: '#69decf', darkStrong: '#69decf', darkOnPrimary: '#09201e', lightPrimary: '#00695f', lightStrong: '#00695f', lightOnPrimary: '#ffffff' },
  { id: 'emerald', labelEn: 'Emerald Green', labelAr: 'زمردي هادئ', darkPrimary: '#72dfab', darkStrong: '#72dfab', darkOnPrimary: '#06281c', lightPrimary: '#047857', lightStrong: '#047857', lightOnPrimary: '#ffffff' },
  { id: 'indigo', labelEn: 'Royal Indigo', labelAr: 'نيلي ملكي', darkPrimary: '#a5b4fc', darkStrong: '#4338ca', darkOnPrimary: '#ffffff', lightPrimary: '#4338ca', lightStrong: '#4338ca', lightOnPrimary: '#ffffff' },
  { id: 'terracotta', labelEn: 'Warm Terracotta', labelAr: 'عقيقي دافئ', darkPrimary: '#ffd17a', darkStrong: '#b45309', darkOnPrimary: '#ffffff', lightPrimary: '#9a3412', lightStrong: '#9a3412', lightOnPrimary: '#ffffff' },
];

const THEME_MODE_KEY = 'pdftoolbox.theme.mode.v1';
const ACCENT_PRESET_KEY = 'pdftoolbox.accent.preset.v1';

export function loadThemePreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_MODE_KEY);
    if (raw === 'dark' || raw === 'light' || raw === 'system') return raw;
  } catch { /* ignore */ }
  // Nothing chosen yet: follow the phone or computer.
  return 'system';
}

export function saveThemePreference(mode: ThemePreference): void {
  if (universityLabModeRuntimeActive) return;
  try { window.localStorage.setItem(THEME_MODE_KEY, mode); } catch { /* ignore */ }
}

export function loadAccentPreset(): AccentPresetId {
  try {
    const raw = window.localStorage.getItem(ACCENT_PRESET_KEY);
    if (raw === 'ocean' || raw === 'teal' || raw === 'emerald' || raw === 'indigo' || raw === 'terracotta') return raw;
  } catch { /* ignore */ }
  return 'ocean';
}

export function saveAccentPreset(id: AccentPresetId): void {
  if (universityLabModeRuntimeActive) return;
  try { window.localStorage.setItem(ACCENT_PRESET_KEY, id); } catch { /* ignore */ }
}

export function resolveEffectiveTheme(pref: ThemePreference): 'dark' | 'light' {
  if (pref === 'dark' || pref === 'light') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}
