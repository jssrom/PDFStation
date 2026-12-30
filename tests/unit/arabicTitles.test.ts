/** Arabic titles, names and captions on the sheets that small tools make. They used to vanish without a word. */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractArabicTextFromPdfBuffer } from '@core/engines/campus/arabicTextFixer';
import { exportPressCorrectionsPackPdf } from '@core/engines/designer/pressReadinessEngine';
import { executeClientProofSheet, executePortfolioBuilder } from '@core/engines/designer/designerPrepressEngine';
import { executeQrStamper } from '@core/engines/everyday/everydayEngine';
import { executeWalletCardCopy } from '@core/engines/everyday/formRenewalAndCopiesEngine';
import { executeFormulaIndexPdf } from '@core/engines/student/formulaIndexEngine';
import { executeSubmissionReceipt } from '@core/engines/student/thesisAndStudyAidsEngine';
import { executeWeeklyReadingPacket } from '@core/engines/student/universityCourseworkEngine';
import { executeGradeReportPdf } from '@core/engines/teacher/teacherAssessmentEngine';
import { asDocumentId } from '@core/types';
import { createAnyTextWriter } from '@core/utils/anyTextWriter';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';

const ID = asDocumentId('d');
const nothing = (): void => undefined;
const bufferOf = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;
let source: ArrayBuffer;

beforeAll(async () => {
  setBundledArabicFontBytesForTesting(bufferOf(fs.readFileSync(path.resolve(__dirname, '../../public/fonts/DejaVuSans-ArabicLatin.ttf'))));
  const doc = await PDFDocument.create();
  doc.addPage([420, 595]).drawRectangle({ x: 40, y: 40, width: 100, height: 100 });
  source = bufferOf(await doc.save());
});
afterAll(() => { setBundledArabicFontBytesForTesting(null); });

const textOf = async (buffer: ArrayBuffer | undefined): Promise<string> => {
  if (buffer === undefined) throw new Error('no file');
  const read = await extractArabicTextFromPdfBuffer(buffer);
  return `${read.rawText}\n${read.repairedText}`;
};
const box = { pageIndex: 0, xRatio: 0.1, yRatio: 0.1, widthRatio: 0.4, heightRatio: 0.2 };

describe('Arabic stays on the sheets', () => {
  it.each<[string, readonly string[], () => Promise<ArrayBuffer | undefined>]>([
    ['wallet card', ['تذكرة القطار', 'تذكرتي'], async () => (await executeWalletCardCopy(source, { pageNumber1: 1, quietZoneMm: 6, cardTitle: 'تذكرة القطار', originalFileName: 'تذكرتي.pdf' })).artifact.buffer],
    ['formula sheet', ['قوانين الفيزياء', 'قانون نيوتن', 'الكتلة'], async () => (await executeFormulaIndexPdf(source, [{ id: 'a', box, title: 'قانون نيوتن', variablesAndUnits: 'الكتلة', workedExamplePage1: null }], 'قوانين الفيزياء', 'o.pdf')).artifact.buffer],
    ['caption under a QR code', ['امسح الرمز'], async () => (await executeQrStamper({ tool: 'qr-stamper', documentId: ID, payload: 'https://example.com', caption: 'امسح الرمز', placement: 'bottom-right', sizeMm: 30, pageNumber: 0, outputFileName: 'o.pdf' }, { [ID]: source }, nothing))[0]?.buffer],
    ['portfolio', ['أعمالي', 'تصميم شعارات'], async () => (await executePortfolioBuilder({ tool: 'portfolio-builder', documentId: ID, title: 'أعمالي', subtitle: 'تصميم شعارات', columns: 2, orientation: 'portrait', outputFileName: 'o.pdf' }, { [ID]: source }, nothing))[0]?.buffer],
    ['proof sheet', ['غلاف الكتاب', 'دار النشر'], async () => (await executeClientProofSheet({ tool: 'client-proof-sheet', documentId: ID, clientName: 'دار النشر', projectTitle: 'غلاف الكتاب', jobCode: 'A1', outputFileName: 'o.pdf' }, { [ID]: source }, nothing))[0]?.buffer],
    ['grade report', ['تقرير الصف التاسع'], async () => (await executeGradeReportPdf({ tool: 'grade-report-pdf', marksCsvText: 'name,score\nA,80\nB,40', courseTitle: 'تقرير الصف التاسع', passThresholdPercent: 50, maxScore: 100, outputFileName: 'o.pdf' }, nothing)).artifacts[0]?.buffer],
    ['proof of submission', ['مقرر الأحياء', 'بحثي'], async () => (await executeSubmissionReceipt({ tool: 'submission-receipt', documentId: ID, fileName: 'بحثي.pdf', courseName: 'مقرر الأحياء', maxSizeMb: 10, requireA4: false, outputBaseName: 'o' }, { [ID]: source }, nothing)).artifacts.find((a) => a.mimeType === 'application/pdf')?.buffer],
    ['corrections for the printer', ['غيّر اللون الأزرق'], async () => (await exportPressCorrectionsPackPdf(source, [{ pinNumber: 1, pageNumber1: 1, xRatio: 0.5, yRatio: 0.5, instruction: 'غيّر اللون الأزرق' }], 'o.pdf')).buffer],
    ['reading packet', ['كتاب التاريخ'], async () => (await executeWeeklyReadingPacket({ courseTitle: 'C', term: 'T', lecturerName: 'L', outputFileName: 'o.pdf', excerpts: [{ id: '1', weekNumber: 1, readingTitle: 'R', documentId: ID, sourceCitation: 'كتاب التاريخ', originalPageRange: '1-2', usagePermission: 'x' }] }, { [ID]: source }, nothing)).artifacts[0]?.buffer],
  ])('%s', async (_, words, make) => {
    const text = (await textOf(await make())).replace(/[\u064B-\u0652]/g, '');
    for (const word of words) expect(text).toContain(word.replace(/[\u064B-\u0652]/g, ''));
  });

  it('a sheet without Arabic does not carry the Arabic font, and long text is cut to fit', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const typed = await createAnyTextWriter(doc, ['Only English']);
    typed.write(doc.addPage([200, 100]), 'A title that is much too long for this small page', { x: 10, y: 50, size: 12, font, maxWidth: 120 });
    const bytes = await doc.save();
    expect(bytes.byteLength).toBeLessThan(5000);
    const text = await textOf(bufferOf(bytes));
    expect(text).toMatch(/^A title.*\.\.\./);
    expect(text).not.toContain('page');
  });
});
