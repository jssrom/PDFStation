import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCENT_PRESETS, CURRENT_WHATS_NEW_VERSION } from '@core/utils/preferencesStore';
import {
  evaluatePdfAgainstUploadRule,
  matchEverydayQuestions,
  parseUploadRuleText,
} from '@core/utils/uxIntelligence';

const REPO_ROOT = path.resolve(__dirname, '../../..');

function hexToRgb(hex: string): readonly [number, number, number] {
  const c = hex.replace('#', '');
  return [
    Number.parseInt(c.slice(0, 2), 16),
    Number.parseInt(c.slice(2, 4), 16),
    Number.parseInt(c.slice(4, 6), 16),
  ];
}

function contrastRatio(hexA: string, hexB: string): number {
  const lum = (hex: string): number => {
    const [r, g, b] = hexToRgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  };
  const l1 = lum(hexA);
  const l2 = lum(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('v5.1.0 Stage D Visual System, Mobile Hierarchy & UX Suite (R01, R37, R55–R63)', () => {
  it('R01: parses English & Arabic portal upload rules (including Arabic-Indic digits) and evaluates PDFs accurately', () => {
    const enRule = parseUploadRuleText('one PDF under 2 MB, A4, no password');
    expect(enRule.maxSizeMb).toBe(2);
    expect(enRule.requireA4).toBe(true);
    expect(enRule.requireUnencrypted).toBe(true);
    expect(enRule.singleFileOnly).toBe(true);

    const arRule = parseUploadRuleText('ملف واحد تحت ٢ ميجا، A4، بدون كلمة مرور');
    expect(arRule.maxSizeMb).toBe(2);
    expect(arRule.requireA4).toBe(true);
    expect(arRule.requireUnencrypted).toBe(true);
    expect(arRule.singleFileOnly).toBe(true);

    const passEval = evaluatePdfAgainstUploadRule(enRule, {
      fileSizeBytes: 1_800_000,
      isEncrypted: false,
      isUniformA4: true,
      fileCount: 1,
    });
    expect(passEval.allPassed).toBe(true);
    expect(passEval.checks).toHaveLength(4);

    const failEval = evaluatePdfAgainstUploadRule(enRule, {
      fileSizeBytes: 2_584_986,
      isEncrypted: true,
      isUniformA4: false,
      fileCount: 2,
    });
    expect(failEval.allPassed).toBe(false);
    expect(failEval.checks.find((c) => c.id === 'size')?.labelEn).toContain('584,986 bytes');
    expect(failEval.checks.find((c) => c.id === 'password')?.passed).toBe(false);
  });

  it('R37: matches everyday English and Arabic phrases like "make it smaller", "remove my ID", and "صغر الملف"', () => {
    expect(matchEverydayQuestions('make it smaller')[0]?.toolId).toBe('compress-target-size');
    expect(matchEverydayQuestions('صغر الملف')[0]?.toolId).toBe('compress-target-size');
    expect(matchEverydayQuestions('remove my ID')[0]?.toolId).toBe('true-redaction');
    expect(matchEverydayQuestions('اخفاء الهوية')[0]?.toolId).toBe('true-redaction');
  });

  it('R57–R60: satisfies WCAG AA/AAA contrast for the v5.1 dark and light palettes, with the violet of the logo as the default', () => {
    const defaultAccent = ACCENT_PRESETS[0];
    expect(defaultAccent?.darkPrimary).toBe('#b69bff');
    expect(defaultAccent?.lightPrimary).toBe('#6835df');
    expect(contrastRatio('#b69bff', '#10132b')).toBeGreaterThanOrEqual(7.0);
    expect(contrastRatio('#6835df', '#ffffff')).toBeGreaterThanOrEqual(5.5);
    expect(contrastRatio('#69decf', '#09201e')).toBeGreaterThanOrEqual(10.0);
    expect(contrastRatio('#69decf', '#090f1d')).toBeGreaterThanOrEqual(11.0);
    expect(contrastRatio('#72dfab', '#090f1d')).toBeGreaterThanOrEqual(10.5);
    expect(contrastRatio('#ffd17a', '#090f1d')).toBeGreaterThanOrEqual(12.0);
    expect(contrastRatio('#ff929b', '#090f1d')).toBeGreaterThanOrEqual(8.0);
    expect(contrastRatio('#ffffff', '#00695f')).toBeGreaterThanOrEqual(6.5);
    expect(contrastRatio('#17253c', '#f3f6fa')).toBeGreaterThanOrEqual(13.0);
    expect(CURRENT_WHATS_NEW_VERSION).toBe('5.10.0');
  });

  it('R55, R56, R63: places quick-file-hero before WelcomeRoleCard and hides desktop shortcut hints on coarse touch screens', () => {
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    expect(appSrc.indexOf('className="studio-hero"')).toBeGreaterThan(-1);
    expect(appSrc.indexOf('className="studio-hero"')).toBeLessThan(appSrc.indexOf('<WelcomeRoleCard'));

    const utilCss = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/styles/utilities.css'), 'utf8');
    expect(utilCss).toContain('@media (hover: none) and (pointer: coarse)');
    expect(utilCss).toContain('.kbd-hint');
  });
});
