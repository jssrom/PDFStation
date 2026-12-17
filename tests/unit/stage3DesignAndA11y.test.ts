import { PDFDocument, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeAcademicCover } from '@core/engines/campus/academicEngine';
import { executeQuickStamp } from '@core/engines/everyday/everydayEngine';
import { parseRangeExpression } from '@core/engines/structural/pageRangeParser';
import { asDocumentId } from '@core/types';
import { formatPageCount, normalizeForSearch } from '@core/utils/i18nHelpers';

describe('Stage 3 Design System, Bilingual UI & Forgiving Input Suite', () => {
  it('UI 5: normalizes Arabic search queries across alef, taa marbuta, and diacritics', () => {
    expect(normalizeForSearch('أداة')).toBe(normalizeForSearch('اداة'));
    expect(normalizeForSearch('صفحة')).toBe(normalizeForSearch('صفحه'));
    expect(normalizeForSearch('عَلَامَةٌ مَائِيَّة')).toBe('علامه مائيه');
  });

  it('UI 8: formats Arabic & English page pluralization accurately', () => {
    expect(formatPageCount(1, 'ar')).toBe('صفحة واحدة');
    expect(formatPageCount(2, 'ar')).toBe('صفحتان');
    expect(formatPageCount(4, 'ar')).toBe('4 صفحات');
    expect(formatPageCount(10, 'ar')).toBe('10 صفحات');
    expect(formatPageCount(11, 'ar')).toBe('11 صفحة');
    expect(formatPageCount(1, 'en')).toBe('1 page');
    expect(formatPageCount(4, 'en')).toBe('4 pages');
  });

  it('User-Friendliness 9: accepts en-dash, Arabic comma, Arabic-Indic digits, and آخر in page ranges', () => {
    expect(parseRangeExpression('١–٣، ٥، ٨—آخر', 10)).toEqual([
      [0, 1, 2],
      [4],
      [7, 8, 9],
    ]);
  });

  it('Designer 13 & 14: renders Gulf Round Seal and Modern/Calligraphic Cover Templates cleanly', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const id = asDocumentId('seal-doc');

    const stamped = await executeQuickStamp(
      {
        tool: 'quick-stamp',
        documentId: id,
        stampKind: 'approved',
        sealStyle: 'gulf-round-seal',
        placement: 'top-right',
        applyToAllPages: true,
        targetPageNumber: 1,
        scale: 1,
        outputFileName: 'sealed.pdf',
      },
      { [id]: copy.buffer },
      () => {},
    );
    expect(stamped[0]?.byteLength).toBeGreaterThan(0);

    for (const template of ['classic', 'modern', 'calligraphic'] as const) {
      const covered = await executeAcademicCover(
        {
          tool: 'academic-cover',
          direction: 'ltr',
          template,
          accentColorHex: '#0f4c81',
          university: 'Sultan Qaboos University',
          department: 'Engineering',
          course: 'MECH 401',
          title: 'Design Report',
          studentName: 'Jalal',
          studentId: '101',
          instructor: 'Dr. Advisor',
          dateText: '2026-12-17',
          outputFileName: `cover-${template}.pdf`,
        },
        {},
        () => {},
      );
      expect(covered[0]?.byteLength).toBeGreaterThan(0);
    }
  });
});
