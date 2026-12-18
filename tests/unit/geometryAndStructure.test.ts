import { PDFDocument, PDFName, PageSizes, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeAcademicCover, executeMixedNumbering } from '@core/engines/campus/academicEngine';
import { normalizeArabicExtractedText } from '@core/engines/campus/arabicTextFixer';
import { clusterTextItemsToCsvRows, escapeCsvCell } from '@core/engines/campus/extractionEngine';
import { executeMarkdownToPdf } from '@core/engines/campus/markdownToPdfEngine';
import { executeInsertNotePages } from '@core/engines/campus/studyEngine';
import { executeReplacePage, executeReversePages } from '@core/engines/everyday/everydayEngine';
import { attachRootOutlines, extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { asDocumentId } from '@core/types';
import { getVisualPageGeometry, resolveHorizontalVisualX, visualToPdfCoords } from '@core/utils/pageGeometry';
import { getLocalIsoDate, sanitizeForWinAnsi } from '@core/utils/securityUtils';

async function buildBookmarkedPdf(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  doc.setTitle('Original Thesis');
  doc.addPage(PageSizes.A4);
  doc.addPage(PageSizes.A4);
  doc.addPage(PageSizes.A4);
  attachRootOutlines(doc, [
    { title: 'Chapter 1', targetPageIndex: 0 },
    { title: 'Chapter 2', targetPageIndex: 2 },
  ]);
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Stage 2 Regression Suite (Geometry, Structure, Text & Labels)', () => {
  it('C8 & L7: maps visual coordinates accurately on /Rotate 90 pages and RTL start/end', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    page.setRotation(degrees(90));
    const geom = getVisualPageGeometry(page);
    expect(geom.visualWidth).toBe(800);
    expect(geom.visualHeight).toBe(600);

    const pos = visualToPdfCoords(geom, 100, 50);
    expect(pos.x).toBe(550);
    expect(pos.y).toBe(100);
    expect(pos.rotate.angle).toBe(90);

    // L7: RTL bottom-end sits on the left margin; LTR bottom-end sits on the right
    expect(resolveHorizontalVisualX(600, 100, 40, 'end', true)).toBe(40);
    expect(resolveHorizontalVisualX(600, 100, 40, 'end', false)).toBe(460);
  });

  it('B2 & B3: preserves bookmarks & metadata in Reverse, Replace, Insert Notes, and Cover; extracts existing bookmarks', async () => {
    const buf = await buildBookmarkedPdf();
    const id = asDocumentId('doc-bm');

    const report = await inspectPdfBuffer(id, 'thesis.pdf', buf);
    expect(report.existingBookmarks).toEqual([
      { title: 'Chapter 1', pageNumber: 1 },
      { title: 'Chapter 2', pageNumber: 3 },
    ]);

    const reversed = await executeReversePages({ tool: 'reverse-pages', documentId: id, outputFileName: 'rev.pdf' }, { [id]: buf }, () => {});
    const revDoc = await PDFDocument.load(new Uint8Array(reversed[0]?.buffer ?? new ArrayBuffer(0)));
    expect(revDoc.getTitle()).toBe('Original Thesis');
    expect(extractRootOutlines(revDoc)).toHaveLength(2);

    const noted = await executeInsertNotePages({ tool: 'insert-note-pages', documentId: id, pattern: 'blank', mode: 'at-end', interval: 1, outputFileName: 'notes.pdf' }, { [id]: buf }, () => {});
    const notedDoc = await PDFDocument.load(new Uint8Array(noted[0]?.buffer ?? new ArrayBuffer(0)));
    expect(notedDoc.getPageCount()).toBe(4);
    expect(extractRootOutlines(notedDoc)).toHaveLength(2);

    const replDoc = await PDFDocument.create();
    replDoc.addPage(PageSizes.A4);
    const replBytes = await replDoc.save();
    const replCopy = new Uint8Array(replBytes.byteLength);
    replCopy.set(replBytes);
    const replId = asDocumentId('repl');
    const replaced = await executeReplacePage({ tool: 'replace-page', baseDocumentId: id, replacementDocumentId: replId, targetPageNumber: 2, replacementSourcePage: 1, outputFileName: 'rep.pdf' }, { [id]: buf, [replId]: replCopy.buffer }, () => {});
    const repLoaded = await PDFDocument.load(new Uint8Array(replaced[0]?.buffer ?? new ArrayBuffer(0)));
    expect(repLoaded.getTitle()).toBe('Original Thesis');
    expect(extractRootOutlines(repLoaded)).toHaveLength(2);

    const covered = await executeAcademicCover({ tool: 'academic-cover', documentId: id, direction: 'ltr', university: 'SQU', department: 'CS', course: 'CS301', title: 'A Very Long Academic Thesis Title That Must Wrap Cleanly Inside The Decorative Border Frame', studentName: 'Jalal', studentId: '101', instructor: 'Dr.', dateText: getLocalIsoDate(), outputFileName: 'cov.pdf' }, { [id]: buf }, () => {});
    const covLoaded = await PDFDocument.load(new Uint8Array(covered[0]?.buffer ?? new ArrayBuffer(0)));
    expect(covLoaded.getPageCount()).toBe(4);
    expect(covLoaded.getTitle()).toBe('Original Thesis');
  });

  it('L13: Mixed Numbering writes a real PDF /PageLabels tree to doc.catalog', async () => {
    const buf = await buildBookmarkedPdf();
    const id = asDocumentId('doc-labels');
    const out = await executeMixedNumbering(
      { tool: 'mixed-numbering', documentId: id, skipFirstPages: 1, frontMatterEndPage: 2, frontMatterStyle: 'roman', mainDigitStyle: 'western', outputFileName: 'labeled.pdf' },
      { [id]: buf },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loaded.catalog.has(PDFName.of('PageLabels'))).toBe(true);
  });

  it('B18, B19, B20, B23, B25: preserves accents, Arabic-Indic digits, negative CSV numbers, RTL tables, Markdown tables, and local date', async () => {
    expect(sanitizeForWinAnsi('José Müller')).toBe('José Müller');
    expect(normalizeArabicExtractedText('٢٠٢٤ ةنس', true)).toContain('٢٠٢٤');
    expect(escapeCsvCell('-12.50')).toBe('-12.50');
    expect(escapeCsvCell('+968 9123 4567')).toBe('+968 9123 4567');
    expect(escapeCsvCell('- Breadth-First')).toBe('- Breadth-First');
    expect(escapeCsvCell('+SUM(A1:A10)')).toBe("'+SUM(A1:A10)");

    // B20: Arabic RTL table reverses columns so rightmost column is first
    const rtlRows = clusterTextItemsToCsvRows([
      { x: 50, y: 700, text: 'الدرجة' },
      { x: 250, y: 700, text: 'الاسم' },
    ]);
    expect(rtlRows).toEqual([['الاسم', 'الدرجة']]);

    // B23: Markdown with indented code, table, numbered list, and link
    const mdOut = await executeMarkdownToPdf(
      {
        tool: 'markdown-to-pdf',
        markdown: '# Lab\n\n| ColA | ColB |\n| --- | --- |\n| 1 | 2 |\n\n1. First [Link](https://example.com)\n\n```\n  indented()\n```',
        direction: 'ltr',
        paperSize: 'A4',
        outputFileName: 'md.pdf',
      },
      () => {},
    );
    expect(mdOut[0]?.byteLength).toBeGreaterThan(0);
    expect(getLocalIsoDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
