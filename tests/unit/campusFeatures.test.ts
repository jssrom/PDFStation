import { PDFDocument, PDFName, PDFString, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  executeAcademicCover,
  executeEditBookmarks,
  executeMixedNumbering,
  formatDigits,
  toArabicAbjad,
  toRomanNumeral,
} from '@core/engines/campus/academicEngine';
import { normalizeArabicExtractedText } from '@core/engines/campus/arabicTextFixer';
import { clusterTextItemsToCsvRows } from '@core/engines/campus/extractionEngine';
import { executeMarkdownToPdf } from '@core/engines/campus/markdownToPdfEngine';
import { executePrintPreflight, executeStripHeaderFooter } from '@core/engines/campus/reviewPrivacyEngine';
import { executeExtractAnnotated, executeInsertNotePages, executeNormalizePages, executeNupHandout } from '@core/engines/campus/studyEngine';
import { asDocumentId } from '@core/types';
import { generateBuiltInSamplePdf } from '@core/utils/samplePdfGenerator';

async function makeMultiSizePdf(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  doc.addPage(PageSizes.A4);
  doc.addPage([720, 405]);
  const p3 = doc.addPage(PageSizes.Letter);
  const annotRef = doc.context.register(doc.context.obj({ Type: PDFName.of('Annot'), Subtype: PDFName.of('Highlight'), Rect: [10, 10, 100, 30], Contents: PDFString.of('Exam note') }));
  p3.node.set(PDFName.of('Annots'), doc.context.obj([annotRef]));
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Campus Edition Features (1-30) Unit Suite', () => {
  it('builds N-up handout, inserts notes, extracts annotated, and normalizes pages', async () => {
    const id = asDocumentId('doc-study');
    const buf = await makeMultiSizePdf();

    const nup = await executeNupHandout({ tool: 'nup-handout', documentId: id, slidesPerPage: 2, includeNotesLines: true, orientation: 'portrait', outputFileName: 'handout.pdf' }, { [id]: buf }, () => {});
    expect((await PDFDocument.load(new Uint8Array(nup[0]?.buffer ?? new ArrayBuffer(0)))).getPageCount()).toBe(2);

    const notes = await executeInsertNotePages({ tool: 'insert-note-pages', documentId: id, pattern: 'ruled', mode: 'after-each', interval: 1, outputFileName: 'notes.pdf' }, { [id]: buf }, () => {});
    expect((await PDFDocument.load(new Uint8Array(notes[0]?.buffer ?? new ArrayBuffer(0)))).getPageCount()).toBe(6);

    const annotated = await executeExtractAnnotated({ tool: 'extract-annotated', documentId: id, outputFileName: 'annot.pdf' }, { [id]: buf }, () => {});
    expect((await PDFDocument.load(new Uint8Array(annotated[0]?.buffer ?? new ArrayBuffer(0)))).getPageCount()).toBe(1);

    const norm = await executeNormalizePages({ tool: 'normalize-pages', documentId: id, targetSize: 'A4', orientation: 'portrait', marginMm: 8, outputFileName: 'a4.pdf' }, { [id]: buf }, () => {});
    const preflight = await executePrintPreflight({ tool: 'print-preflight', documentId: id }, { [id]: norm[0]?.buffer ?? new ArrayBuffer(0) }, () => {});
    expect(preflight.uniquePageSizes).toHaveLength(1);
  });

  it('generates cover, bookmarks, mixed numbering, Arabic text fix, CSV clustering, Markdown & Sample PDF', async () => {
    const id = asDocumentId('doc-acad');
    const buf = await makeMultiSizePdf();
    const covered = await executeAcademicCover({ tool: 'academic-cover', documentId: id, direction: 'ltr', university: 'SQU', department: 'CS', course: 'CS301', title: 'Report', studentName: 'Ali', studentId: '101', instructor: 'Dr.', dateText: '2026-12-17', outputFileName: 'c.pdf' }, { [id]: buf }, () => {});
    const bm = await executeEditBookmarks({ tool: 'edit-bookmarks', documentId: id, bookmarks: [{ id: '1', title: 'Intro', pageNumber: 1 }], outputFileName: 'bm.pdf' }, { [id]: covered[0]?.buffer ?? new ArrayBuffer(0) }, () => {});
    expect((await PDFDocument.load(new Uint8Array(bm[0]?.buffer ?? new ArrayBuffer(0)))).getPageCount()).toBe(4);

    expect(toRomanNumeral(4)).toBe('iv');
    expect(toArabicAbjad(3)).toBe('ج');
    expect(formatDigits(2026, 'arabic-indic')).toBe('٢٠٢٦');

    const numbered = await executeMixedNumbering({ tool: 'mixed-numbering', documentId: id, skipFirstPages: 1, frontMatterEndPage: 2, frontMatterStyle: 'roman', mainDigitStyle: 'western', outputFileName: 'num.pdf' }, { [id]: buf }, () => {});
    expect(numbered[0]?.byteLength).toBeGreaterThan(0);

    const fixed = normalizeArabicExtractedText('2026 ةعماجلا', true);
    expect(fixed).toContain('الجامعة');
    expect(fixed).toContain('2026');

    expect(clusterTextItemsToCsvRows([{ x: 50, y: 700, text: 'A' }, { x: 200, y: 700, text: 'B' }])).toEqual([['A', 'B']]);

    const md = await executeMarkdownToPdf({ tool: 'markdown-to-pdf', markdown: '# Title\n\n- Item', direction: 'ltr', paperSize: 'A4', outputFileName: 'md.pdf' }, () => {});
    const stripped = await executeStripHeaderFooter({ tool: 'strip-header-footer', documentId: id, topMm: 10, bottomMm: 10, leftMm: 0, rightMm: 0, whiteoutInsteadOfCrop: true, outputFileName: 's.pdf' }, { [id]: md[0]?.buffer ?? new ArrayBuffer(0) }, () => {});
    expect(stripped[0]?.byteLength).toBeGreaterThan(0);

    const sample = await generateBuiltInSamplePdf();
    expect((await PDFDocument.load(new Uint8Array(await sample.arrayBuffer()))).getPageCount()).toBe(4);
  });
});
