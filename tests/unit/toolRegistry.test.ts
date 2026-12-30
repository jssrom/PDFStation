import { describe, expect, it } from 'vitest';
import {
  getPrimaryToolFor,
  getVisibleSidebarToolCount,
  getVisibleSidebarTools,
  isForSpecialists,
  TOOL_JOB_GROUPS,
  TOOL_REGISTRY,
} from '@core/registry/toolRegistry';

describe('Modular Tool Registry (Job Groups, Folded Modes & Audience Filters)', () => {
  it('assigns every registered tool to a valid job group with unique IDs and bracket-free names', () => {
    const ids = new Set(TOOL_REGISTRY.map((t) => t.id));
    expect(ids.size).toBe(TOOL_REGISTRY.length);
    const validGroups = new Set(TOOL_JOB_GROUPS.map((g) => g.id));
    for (const entry of TOOL_REGISTRY) {
      expect(validGroups.has(entry.group)).toBe(true);
      expect(entry.nameEn).not.toMatch(/[()]/);
      expect(entry.nameAr).not.toMatch(/[()]/);
    }
  });

  it('folds near-duplicate tools into primary mode-switched entries (141 registered, 43 shown to everyone)', () => {
    expect(TOOL_REGISTRY.length).toBe(141);
    expect(getVisibleSidebarToolCount(false)).toBe(43);
    // The rest waits in one group for specialists. Together they are the whole menu, so nothing is lost.
    const menu = getVisibleSidebarTools('all', false);
    expect(menu.filter((t) => isForSpecialists(t.id))).toHaveLength(menu.length - 43);
    expect(menu.length).toBeGreaterThan(65);
    expect(getPrimaryToolFor('compress-target-size').id).toBe('compress');
    expect(getPrimaryToolFor('redact-by-search').id).toBe('true-redaction');
    expect(getPrimaryToolFor('per-page-qr').id).toBe('qr-stamper');
    expect(getPrimaryToolFor('arabic-text-fixer').id).toBe('bayan-arabic-studio');
    expect(getPrimaryToolFor('strip-header-footer').id).toBe('auto-crop');
    expect(getPrimaryToolFor('desktop-batch').id).toBe('browser-batch');
  });

  it('merges overlapping tools into one tool with a tab for each mode', () => {
    const folds: ReadonlyArray<readonly [string, string]> = [
      ['application-packet', 'merge'],
      ['group-project-merge', 'merge'],
      ['course-pack-builder', 'merge'],
      ['reading-queue-builder', 'merge'],
      ['reverse-pages', 'organize'],
      ['replace-page', 'organize'],
      ['collate-duplex', 'organize'],
      ['remove-blank-pages', 'organize'],
      ['errand-presets', 'compress'],
      ['invert-dark-slides', 'grayscale-pdf'],
      ['booklet-maker', 'nup-handout'],
      ['accessible-handout', 'nup-handout'],
      ['strip-hyperlinks', 'share-safe-preset'],
      ['academic-cover', 'thesis-wizard'],
      ['mixed-numbering', 'thesis-wizard'],
      ['extract-annotated', 'highlights-to-notes'],
      ['clean-notebook-scans', 'camera-scanner'],
      ['attendance-from-scan', 'signin-sheet-generator'],
      ['report-card-merge', 'class-list-personalize'],
      ['tap-to-grade', 'exam-builder'],
      ['omr-bubble-reader', 'exam-builder'],
      ['private-feedback-return', 'exam-builder'],
      ['grade-report-pdf', 'exam-builder'],
      ['exam-room-labels', 'exam-builder'],
    ];
    for (const [child, parent] of folds) {
      expect(getPrimaryToolFor(child as never).id).toBe(parent);
      // Every folded tool stays reachable as a tab on its parent's page.
      expect(getPrimaryToolFor(parent as never).modeTabs?.some((t) => t.toolId === child)).toBe(true);
    }
    // No tab points at a tool that is folded somewhere else, and folds are never nested.
    for (const entry of TOOL_REGISTRY) {
      for (const tab of entry.modeTabs ?? []) {
        if (tab.toolId !== entry.id) expect(TOOL_REGISTRY.find((t) => t.id === tab.toolId)?.foldedInto).toBe(entry.id);
      }
      if (entry.foldedInto !== undefined) expect(getPrimaryToolFor(entry.foldedInto).foldedInto).toBeUndefined();
    }
  });

  it('shows print-shop tools under a Designer filter, not under Everyday', () => {
    const everyday = getVisibleSidebarTools('everyday', false);
    const designer = getVisibleSidebarTools('designer', false);
    expect(everyday.some((t) => t.group === 'print-studio' && t.id !== 'print-preflight')).toBe(false);
    expect(everyday.some((t) => t.id === 'extract-palette')).toBe(false);
    expect(designer.some((t) => t.id === 'cmyk-soft-proof')).toBe(true);
    expect(designer.some((t) => t.id === 'extract-palette')).toBe(true);
    expect(designer.some((t) => t.id === 'print-preflight')).toBe(true);
  });

  it('filters sidebar tools cleanly by audience role (everyday, student, teacher)', () => {
    const studentTools = getVisibleSidebarTools('student', false);
    const teacherTools = getVisibleSidebarTools('teacher', false);
    expect(studentTools.some((t) => t.id === 'thesis-wizard')).toBe(true);
    expect(studentTools.some((t) => t.id === 'exam-builder')).toBe(false);
    expect(teacherTools.some((t) => t.id === 'exam-builder')).toBe(true);
    expect(teacherTools.some((t) => t.id === 'thesis-wizard')).toBe(false);
  });
});
