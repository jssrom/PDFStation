import { describe, expect, it } from 'vitest';
import {
  getPrimaryToolFor,
  getVisibleSidebarToolCount,
  getVisibleSidebarTools,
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

  it('folds the 6 near-duplicate sibling tools into primary mode-switched entries (62 -> 56 visible)', () => {
    expect(TOOL_REGISTRY.length).toBe(131);
    expect(getVisibleSidebarToolCount(false)).toBe(87);
    expect(getPrimaryToolFor('compress-target-size').id).toBe('compress');
    expect(getPrimaryToolFor('redact-by-search').id).toBe('true-redaction');
    expect(getPrimaryToolFor('per-page-qr').id).toBe('qr-stamper');
    expect(getPrimaryToolFor('arabic-text-fixer').id).toBe('bayan-arabic-studio');
    expect(getPrimaryToolFor('strip-header-footer').id).toBe('auto-crop');
    expect(getPrimaryToolFor('desktop-batch').id).toBe('browser-batch');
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
