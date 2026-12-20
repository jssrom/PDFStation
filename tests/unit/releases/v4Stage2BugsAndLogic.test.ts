import { PDFDocument, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeAcademicCover } from '@core/engines/campus/academicEngine';
import { computeCurrencyTotals } from '@core/engines/student/studentAndBatchEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { TOOL_JOB_GROUPS } from '@core/registry/toolRegistry';
import { asDocumentId } from '@core/types';

describe('v4.0 Stage 2 Regression Suite (9 Bugs & 9 Logical Fixes)', () => {
  it('Bug 1: rejects Arabic Academic Cover when no Arabic TTF/OTF font is provided instead of silently stripping Arabic', async () => {
    const id = asDocumentId('ar-cover');
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    await expect(
      executeAcademicCover(
        {
          tool: 'academic-cover',
          documentId: id,
          direction: 'rtl',
          university: 'جامعة السلطان قابوس',
          department: 'الهندسة',
          course: 'تصميم',
          title: 'تقرير مختبر',
          studentName: 'جلال',
          studentId: '101',
          instructor: 'د. أحمد',
          dateText: '2026-12-17',
          outputFileName: 'cover.pdf',
        },
        { [id]: copy.buffer },
        () => {},
      ),
    ).rejects.toThrow(PdfToolboxDomainError);
  });

  it('Bug 8: rebalances sidebar groups into 8 focused job groups (Study and Teach separated)', () => {
    const ids = TOOL_JOB_GROUPS.map((g) => g.id);
    expect(ids).toContain('study');
    expect(ids).toContain('teach');
    expect(ids).not.toContain('study-teach');
  });

  it('Logic 7: keeps unspecified Riyal and currency-less amounts separate instead of lumping into OTHER', () => {
    const totals = computeCurrencyTotals(['50 ريال', '60', '10.500 OMR']);
    expect(totals['RIYAL']).toBe(50);
    expect(totals['UNSPECIFIED']).toBe(60);
    expect(totals['OMR']).toBe(10.5);
    expect(totals['OTHER']).toBeUndefined();
  });
});
