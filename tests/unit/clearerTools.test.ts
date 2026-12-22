import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOL_REGISTRY } from '@core/registry/toolRegistry';
import type { PdfInspectionReport } from '@core/types';
import { findFileIssue } from '@core/utils/fileIssues';
import { formatBytes } from '@core/utils/formatBytes';
import { searchTools, suggestOtherKeyboard } from '@core/utils/toolSearch';
import { buildConcreteJobSummary } from '@core/utils/uxPolishBatch1Utils';

/** December 2026: UX suggestions 2-9 and 12-15. */
const itemsFor = (locale: 'ar' | 'en') =>
  TOOL_REGISTRY.map((t) => ({
    id: `tool-${t.id}`,
    label: locale === 'ar' ? t.nameAr : t.nameEn,
    category: '',
    keywords: t.keywords,
    ...(t.foldedInto !== undefined ? { pathHint: 'Parent' } : {}),
  }));
const top = (query: string, locale: 'ar' | 'en' = 'ar'): string => (searchTools(itemsFor(locale), query)[0]?.id ?? '').replace('tool-', '');

describe('search by everyday words', () => {
  it.each([
    ['باسورد', 'encrypt'],
    ['ازالة الباسورد', 'unlock'],
    ['حذف صفحة', 'organize'],
    ['تفريغ', 'offline-ocr'],
    ['كتابة على pdf', 'type-and-fill'],
    ['امضاء', 'sign-handwritten'],
    ['فحص التوقيع', 'verify-signature'],
    ['signature check', 'verify-signature'],
    ['الملف ما يفتح', 'repair-pdf'],
    ['make smaller', 'compress'],
    ['كيف أدمج ملفات', 'merge'],
    ['passwrd', 'encrypt'],
  ])('"%s" finds %s first', (query, tool) => {
    expect(top(query)).toBe(tool);
    expect(top(query, 'en')).toBe(tool);
  });

  it('finds every tool by its own name in both languages', () => {
    for (const locale of ['ar', 'en'] as const) {
      const items = itemsFor(locale);
      for (const item of items) expect(searchTools(items, item.label).slice(0, 14).map((i) => i.id), item.label).toContain(item.id);
    }
  });

  it('suggests the other keyboard only when that finds something', () => {
    const items = itemsFor('ar');
    expect(suggestOtherKeyboard(items, ']l[')).toBe('دمج');
    expect(suggestOtherKeyboard(items, 'fhs,v]')).toBe('باسورد');
    for (const nonsense of ['شسيبش', 'qwerty', 'zzzz', 'شاشة كبيرة جدا']) expect(suggestOtherKeyboard(items, nonsense)).toBeNull();
  });
});

describe('one way to write a file size', () => {
  it('counts 1 MB as 1,000,000 bytes, like phones and website limits', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1_500)).toBe('1.5 KB');
    expect(formatBytes(63_685)).toBe('64 KB');
    expect(formatBytes(999_600)).toBe('1 MB');
    expect(formatBytes(2_000_000)).toBe('2 MB');
    expect(formatBytes(2_340_000)).toBe('2.34 MB');
    expect(formatBytes(123_400_000)).toBe('123 MB');
  });

  it('no other file keeps its own version', () => {
    const src = path.resolve(__dirname, '../../src');
    const own = fs.readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('formatBytes.ts'))
      .filter((f) => /function (?:formatBytes|fmtSize|formatCompactSize)\b/.test(fs.readFileSync(path.join(src, f), 'utf8')));
    expect(own).toEqual([]);
  });
});

describe('problems shown on the file itself', () => {
  const report = (o: Partial<PdfInspectionReport>): PdfInspectionReport => ({ pageCount: 3, isEncrypted: false, isCorrupted: false, estimatedHasTextLayer: true, ...o }) as PdfInspectionReport;

  it('names one problem and its fix', () => {
    expect(findFileIssue(report({}), 'merge')).toBeNull();
    expect(findFileIssue(report({ isEncrypted: true, pageCount: 0 }), 'merge')?.fix.tool).toBe('unlock');
    expect(findFileIssue(report({ isCorrupted: true, pageCount: 0, estimatedHasTextLayer: false }), 'merge')?.fix.tool).toBe('repair-pdf');
    expect(findFileIssue(report({ estimatedHasTextLayer: false }), 'merge')?.fix.tool).toBe('offline-ocr');
    expect(findFileIssue(report({ estimatedHasTextLayer: false }), 'offline-ocr')).toBeNull();
  });
});

describe('words around the Run button', () => {
  it('explain only what the settings do not', () => {
    const base = { totalPages: 4, isAr: false };
    expect(buildConcreteJobSummary({ ...base, activeTool: 'compress', docCount: 1 })).toBe('');
    expect(buildConcreteJobSummary({ ...base, activeTool: 'merge', docCount: 2 })).toBe('2 files (4 pages) become one PDF, in this order.');
    expect(buildConcreteJobSummary({ ...base, activeTool: 'split', docCount: 1, splitKind: 'extract-all' })).toBe('Every page becomes its own file.');
  });
});

describe('file buttons follow the app language', () => {
  it('no visible browser file button is left in the tool panels', () => {
    const dir = path.resolve(__dirname, '../../src/ui/components');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.tsx') && f !== 'FilePick.tsx')) {
      const source = fs.readFileSync(path.join(dir, file), 'utf8');
      for (const [tag] of source.matchAll(/<input(?:(?!<input)[\s\S])*?type="file"[\s\S]*?\/>/g)) {
        expect(/display: 'none'|className="sr-only"|hidden/.test(tag), `${file}: ${tag.slice(0, 120)}`).toBe(true);
      }
    }
  });
});
