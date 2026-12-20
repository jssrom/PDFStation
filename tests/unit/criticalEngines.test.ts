import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { computeCurrencyTotals, formatCurrencyTotal } from '@core/engines/student/studentAndBatchEngine';
import { computeExamVersionBOrder, executeExamBuilder } from '@core/engines/teacher/teacherEngine';
import { normalizeMuPdfPixelsToOpaqueRgba } from '@core/engines/raster/mupdfRasterizer';
import { asDocumentId } from '@core/types';
import { splitBiDiVisualRuns } from '@core/utils/bidiPdfDraw';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { getVisualPageGeometry, visualToPdfCoords } from '@core/utils/pageGeometry';

async function makeMultiPageExamPdf(pageCount: number): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    p.drawText(`Question Page ${String(i + 1)}`, { x: 50, y: 720, size: 16 });
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v3.0 Stage 1 Critical Bug Regression Suite (Critical 1–8)', () => {
  it('C1: normalizes blank white RGB & transparent RGBA (0,0,0,0) MuPDF buffers to opaque white (255)', () => {
    const rgbWhite = new Uint8Array([255, 255, 255, 255, 255, 255]);
    const outFromRgb = normalizeMuPdfPixelsToOpaqueRgba(rgbWhite, 2, 1);
    expect(Array.from(outFromRgb)).toEqual([255, 255, 255, 255, 255, 255, 255, 255]);

    const rgbaTransparent = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255]);
    const outFromRgba = normalizeMuPdfPixelsToOpaqueRgba(rgbaTransparent, 2, 1);
    expect(Array.from(outFromRgba)).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
  });

  it('C2: splits mixed Arabic + English + Western & Arabic-Indic numbers into accurate visual runs', () => {
    const pageRuns = splitBiDiVisualRuns('صفحة ١٢ من ٣٤');
    expect(pageRuns.map((r) => `${r.kind}:${r.text}`)).toEqual([
      'an:٣٤',
      'neutral: ',
      'rtl:من',
      'neutral: ',
      'an:١٢',
      'neutral: ',
      'rtl:صفحة',
    ]);

    const yearRuns = splitBiDiVisualRuns('سنة 2024');
    expect(yearRuns.map((r) => `${r.kind}:${r.text}`)).toEqual([
      'ltr:2024',
      'neutral: ',
      'rtl:سنة',
    ]);

    const rosterRuns = splitBiDiVisualRuns('أحمد البلوشي — ID: 104201');
    expect(rosterRuns.some((r) => r.kind === 'ltr' && r.text === 'ID: 104201')).toBe(true);
    expect(rosterRuns.some((r) => r.kind === 'rtl' && r.text === 'أحمد البلوشي')).toBe(true);

    const dateRuns = splitBiDiVisualRuns('التاريخ: 2026-12-17');
    expect(dateRuns[0]).toEqual({ kind: 'ltr', text: '2026-12-17' });

    const dividerRuns = splitBiDiVisualRuns('Section 2 — الفصل الثاني');
    expect(dividerRuns[0]).toEqual({ kind: 'ltr', text: 'Section 2' });
    expect(dividerRuns.at(-1)).toEqual({ kind: 'rtl', text: 'الفصل الثاني' });
  });

  it('C3: maps all 4 corners accurately across 0°, 90°, 180°, and 270° rotated pages with CropBox offset', async () => {
    const doc = await PDFDocument.create();

    const p90 = doc.addPage([600, 800]);
    p90.setCropBox(20, 30, 560, 740);
    p90.setRotation(degrees(90));
    const g90 = getVisualPageGeometry(p90);
    expect(g90.visualWidth).toBe(740);
    expect(g90.visualHeight).toBe(560);
    expect(visualToPdfCoords(g90, 0, 0)).toMatchObject({ x: 580, y: 30, rotate: degrees(90) });
    expect(visualToPdfCoords(g90, 0, 560)).toMatchObject({ x: 20, y: 30 });
    expect(visualToPdfCoords(g90, 740, 560)).toMatchObject({ x: 20, y: 770 });
    expect(visualToPdfCoords(g90, 740, 0)).toMatchObject({ x: 580, y: 770 });

    const p270 = doc.addPage([600, 800]);
    p270.setRotation(degrees(270));
    const g270 = getVisualPageGeometry(p270);
    expect(visualToPdfCoords(g270, 0, 0)).toMatchObject({ x: 0, y: 800, rotate: degrees(270) });
    expect(visualToPdfCoords(g270, 800, 600)).toMatchObject({ x: 600, y: 0 });

    const p180 = doc.addPage([600, 800]);
    p180.setRotation(degrees(180));
    const g180 = getVisualPageGeometry(p180);
    expect(visualToPdfCoords(g180, 0, 0)).toMatchObject({ x: 600, y: 800, rotate: degrees(180) });
    expect(visualToPdfCoords(g180, 600, 800)).toMatchObject({ x: 0, y: 0 });
  });

  it('C6: localizes OCR_MODELS_NOT_INSTALLED cleanly in Arabic and English without raw dev paths', () => {
    const arMsg = localizeToolboxError({ code: 'OCR_MODELS_NOT_INSTALLED', message: 'missing' }, 'ar');
    expect(arMsg).toContain('OCR');
    expect(arMsg).not.toContain('public/ocr');
    expect(arMsg).not.toContain('tesseract-core');

    const enMsg = localizeToolboxError({ code: 'OCR_MODELS_NOT_INSTALLED', message: 'missing' }, 'en');
    expect(enMsg).toContain('20.9 MB');
  });

  it('C7: accurately sums multi-currency receipts with thousands commas, Arabic-Indic numerals, and 3-decimal OMR', () => {
    const totals = computeCurrencyTotals([
      '1,250.500 OMR',
      '0.375 OMR',
      '0.375 OMR',
      '١٢٫٥٠ ر.ع',
      '$24.99',
      '120 SAR',
    ]);
    expect(totals['OMR']).toBe(1263.75);
    expect(formatCurrencyTotal(totals['OMR'] ?? 0, 'OMR')).toBe('1,263.750');
    expect(totals['USD']).toBe(24.99);
    expect(formatCurrencyTotal(totals['USD'] ?? 0, 'USD')).toBe('24.99');
    expect(totals['SAR']).toBe(120);
  });

  it('C8: Exam Builder Version B genuinely shuffles pages and includes an Answer Key Map in the ZIP', async () => {
    const perm = computeExamVersionBOrder(5, 20261217);
    expect(perm).toHaveLength(5);
    expect(perm[0]).toBe(0);
    expect(perm).not.toEqual([0, 1, 2, 3, 4]);

    const id = asDocumentId('exam-5p');
    const buf = await makeMultiPageExamPdf(5);
    const out = await executeExamBuilder(
      {
        tool: 'exam-builder',
        documentIds: [id],
        examTitle: 'Final Exam',
        courseCode: 'MECH301',
        includeVersionB: true,
        addStudentHeaderBox: true,
        outputBaseName: 'mech301',
      },
      { [id]: buf },
      () => {},
    );
    expect(out[0]?.mimeType).toBe('application/zip');
    const entries = unzipSync(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    const names = Object.keys(entries);
    expect(names).toContain('mech301-Version-A.pdf');
    expect(names).toContain('mech301-Version-B.pdf');
    expect(names).toContain('mech301-Answer-Key-Map.pdf');
  });
});
