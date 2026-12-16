import type { ActiveWorkspaceTool } from '../types.unified';

const PREFS_KEY = 'pdftoolbox.user.prefs.v1';

export interface UserPreferences {
  readonly uiMode: 'simple' | 'advanced';
  readonly pinnedTools: readonly ActiveWorkspaceTool[];
  readonly recentTools: readonly ActiveWorkspaceTool[];
}

export const DEFAULT_PREFS: UserPreferences = {
  uiMode: 'simple',
  pinnedTools: ['compress-target-size', 'merge', 'id-card-merge', 'sign-handwritten'],
  recentTools: [],
};

export function loadUserPreferences(): UserPreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (raw === null) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      uiMode: parsed.uiMode === 'advanced' ? 'advanced' : 'simple',
      pinnedTools: Array.isArray(parsed.pinnedTools) ? parsed.pinnedTools : DEFAULT_PREFS.pinnedTools,
      recentTools: Array.isArray(parsed.recentTools) ? parsed.recentTools : [],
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
