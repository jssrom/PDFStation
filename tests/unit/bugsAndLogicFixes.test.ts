import { PDFDocument, PDFName, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeReplacePage } from '@core/engines/everyday/everydayEngine';
import { executeLmsSubmissionCheck, executeThesisWizard } from '@core/engines/student/studentAndBatchEngine';
import { executeAccessibleHandout, executeClassListPersonalize, parseClassRosterText } from '@core/engines/teacher/teacherEngine';
import { attachRootOutlines, extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { asDocumentId } from '@core/types';

async function buildFormAndBookmarkedPdf(title: string, fieldName: string): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const p1 = doc.addPage(PageSizes.A4);
  doc.addPage(PageSizes.A4);
  const form = doc.getForm();
  const tf = form.createTextField(fieldName);
  tf.setText('Sample');
  tf.addToPage(p1, { x: 50, y: 700, width: 180, height: 24 });
  attachRootOutlines(doc, [
    { title: `${title} Ch 1`, targetPageIndex: 0 },
    { title: `${title} Ch 2`, targetPageIndex: 1 },
  ]);
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Bugs & Logic Regression Suite', () => {
  it('parses RFC-4180 quoted CSV roster names containing commas cleanly', () => {
    expect(parseClassRosterText('Name,ID\n"Al-Harthi, Fatima", 104202\n"O'Connor, Liam",104203')).toEqual([
      { name: 'Al-Harthi, Fatima', id: '104202' },
      { name: "O'Connor, Liam", id: '104203' },
    ]);
  });

  it('rejects oversized QR payloads instead of silently truncating them', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const id = asDocumentId('qr-limit');

    await expect(
      executeClassListPersonalize(
        { tool: 'class-list-personalize', documentId: id, csvText: `${'A'.repeat(115)},1001`, includeQrCode: true, outputZipName: 'class.zip' },
        { [id]: copy.buffer },
        () => {},
      ),
    ).rejects.toThrow(PdfToolboxDomainError);
  });

  it('Merge preserves source chapter bookmarks AND /AcroForm fillable fields', async () => {
    const idA = asDocumentId('form-a');
    const idB = asDocumentId('form-b');
    const bufA = await buildFormAndBookmarkedPdf('DocA', 'fieldA');
    const bufB = await buildFormAndBookmarkedPdf('DocB', 'fieldB');

    const merged = await executeStructuralOperation(
      {
        tool: 'merge',
        pages: [
          { documentId: idA, sourcePageIndex: 0, rotation: 0 },
          { documentId: idA, sourcePageIndex: 1, rotation: 0 },
          { documentId: idB, sourcePageIndex: 0, rotation: 0 },
          { documentId: idB, sourcePageIndex: 1, rotation: 0 },
        ],
        preserveOutline: true,
        outputFileName: 'merged-forms.pdf',
      },
      { [idA]: bufA, [idB]: bufB },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(merged[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loaded.catalog.has(PDFName.of('AcroForm'))).toBe(true);
    expect(loaded.getForm().getFields().length).toBeGreaterThanOrEqual(2);
    expect(extractRootOutlines(loaded)).toEqual([
      { title: 'DocA Ch 1', targetPageIndex: 0 },
      { title: 'DocA Ch 2', targetPageIndex: 1 },
      { title: 'DocB Ch 1', targetPageIndex: 2 },
      { title: 'DocB Ch 2', targetPageIndex: 3 },
    ]);
  });

  it('Replace Single Page remaps bookmarks pointing at the replaced page', async () => {
    const baseId = asDocumentId('base-bm');
    const replId = asDocumentId('repl-bm');
    const baseBuf = await buildFormAndBookmarkedPdf('Book', 'f1');
    const replDoc = await PDFDocument.create();
    replDoc.addPage(PageSizes.A4);
    const rBytes = await replDoc.save();
    const rCopy = new Uint8Array(rBytes.byteLength);
    rCopy.set(rBytes);

    const replaced = await executeReplacePage(
      { tool: 'replace-page', baseDocumentId: baseId, replacementDocumentId: replId, targetPageNumber: 2, replacementSourcePage: 1, outputFileName: 'replaced.pdf' },
      { [baseId]: baseBuf, [replId]: rCopy.buffer },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(replaced[0]?.buffer ?? new ArrayBuffer(0)));
    expect(extractRootOutlines(loaded)).toEqual([
      { title: 'Book Ch 1', targetPageIndex: 0 },
      { title: 'Book Ch 2', targetPageIndex: 1 },
    ]);
  });

  it('Thesis Wizard paginates a 30-chapter TOC onto continuation pages without truncation', async () => {
    const id = asDocumentId('thesis-30ch');
    const bodyDoc = await PDFDocument.create();
    bodyDoc.addPage(PageSizes.A4);
    const bytes = await bodyDoc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const chapters = Array.from({ length: 30 }, (_, i) => ({ id: `ch-${String(i + 1)}`, title: `Chapter ${String(i + 1)}`, pageNumber: 1 }));

    const out = await executeThesisWizard(
      {
        tool: 'thesis-wizard', documentId: id, direction: 'ltr', template: 'classic', accentColorHex: '#0369a1',
        university: 'SQU', department: 'Computer Science', title: 'Long TOC Test', studentName: 'Jalal', studentId: '101', supervisor: 'Dr.',
        dateText: '2026-12-17', includeDeclarationPage: false, declarationText: '', includeTocPage: true, chapters,
        frontMatterStyle: 'roman', mainDigitStyle: 'western', outputFileName: 'thesis-30.pdf',
      },
      { [id]: copy.buffer },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loaded.getPageCount()).toBe(4);
    expect(extractRootOutlines(loaded)).toHaveLength(30);
  });

  it('LMS Checker accepts Arabic filenames and uses dedicated codes without misreporting LOW_DPI_IMAGES', async () => {
    const id = asDocumentId('lms-ar');
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const report = await executeLmsSubmissionCheck(
      { tool: 'lms-submission-check', documentId: id, fileName: 'تقرير_الفيزياء_2026.pdf', maxSizeMb: 5, requireA4: true },
      { [id]: copy.buffer },
      () => {},
    );
    expect(report.issues.find((i) => i.code === 'FILENAME_SAFE')?.severity).toBe('pass');
    expect(report.issues.some((i) => i.code === 'PDFA_MISSING')).toBe(true);
    expect(report.issues.some((i) => i.code === 'LOW_DPI_IMAGES')).toBe(false);
  });

  it('Accessible 150% Large Print tiles each A4 page onto 2 landscape A4 sheets', async () => {
    const id = asDocumentId('lp-150');
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const out = await executeAccessibleHandout(
      { tool: 'accessible-handout', documentId: id, mode: 'zoom-150', outputFileName: 'lp.pdf' },
      { [id]: copy.buffer },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loaded.getPageCount()).toBe(2);
    expect(Math.round(loaded.getPage(0).getWidth())).toBe(Math.round(PageSizes.A4[1]));
  });
});
