import { describe, expect, it } from 'vitest';
import { ACCENT_PRESETS, DEFAULT_PREFS, resolveEffectiveTheme } from '@core/utils/preferencesStore';

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const rgb = [0, 2, 4].map((offset) => {
    const c = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0);
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('v4.0 Stage 3 Look, Colour, Theme & Organization Suite', () => {
  it('Org 2: hides Pinned/Recent strip by default until user pins or uses a tool', () => {
    expect(DEFAULT_PREFS.pinnedTools).toEqual([]);
    expect(DEFAULT_PREFS.recentTools).toEqual([]);
  });

  it('Colour 21 & 22: provides WCAG AA-compliant accent presets in both themes and resolves system/dark/light', () => {
    expect(ACCENT_PRESETS.map((p) => p.id)).toEqual(['ocean', 'teal', 'emerald', 'indigo', 'terracotta']);
    for (const preset of ACCENT_PRESETS) {
      expect(contrastRatio(preset.darkOnPrimary ?? '#ffffff', preset.darkStrong)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(preset.lightOnPrimary ?? '#ffffff', preset.lightStrong)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(preset.darkPrimary, '#131f36')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(preset.lightPrimary, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    }
    expect(resolveEffectiveTheme('dark')).toBe('dark');
    expect(resolveEffectiveTheme('light')).toBe('light');
    expect(['dark', 'light']).toContain(resolveEffectiveTheme('system'));
  });
});
