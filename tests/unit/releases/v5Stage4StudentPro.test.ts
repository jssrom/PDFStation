import { PDFDocument, PDFName, PDFString, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  analyzeThesisConsistency,
  computeSha256Hex,
  executeArabicTechGlossary,
  executeReadingQueueBuilder,
  executeSourceLinkedCitations,
  executeSubmissionReceipt,
  extractBilingualTermsFromText,
  planReadingQueuePacket,
} from '@core/engines/student/thesisAndStudyAidsEngine';
import { attachRootOutlines } from '@core/engines/structural/outlineBuilder';
import { asDocumentId } from '@core/types';

async function makeHighlightedDoc(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage(PageSizes.A4);
  const p2 = doc.addPage(PageSizes.A4);
  p1.drawText('Chapter 1: Introduction to Local WebAssembly PDF Tools', { x: 48, y: 760, size: 14, font });
  p2.drawText('WebAssembly keeps all student documents private on the device.', { x: 48, y: 760, size: 12, font });
  attachRootOutlines(doc, [{ title: 'Chapter 1: Introduction', targetPageIndex: 0 }]);

  // Attach a real /Highlight annotation on page 2
  const annot = doc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Highlight'),
    Rect: [48, 750, 320, 772],
    Contents: PDFString.of('WebAssembly keeps all student documents private'),
  });
  p2.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(annot)]));

  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.0 Stage 4 Student Pro Suite (Items 09–14)', () => {
  it('Student 09: exports source-linked highlight citations with PDF index, chapter, and uncertain page label flag', async () => {
    const id = asDocumentId('hl-doc');
    const buf = await makeHighlightedDoc();
    const res = await executeSourceLinkedCitations(
      { tool: 'source-linked-citations', documentId: id, contextChars: 80, outputBaseName: 'study' },
      { [id]: buf },
      () => {},
    );
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.pdfPageIndex1).toBe(2);
    expect(res.items[0]?.chapterTitle).toBe('Chapter 1: Introduction');
    expect(res.items[0]?.uncertainPageMapping).toBe(true); // no /PageLabels present
    expect(res.artifacts).toHaveLength(2); // .md + .csv
  });

  it('Student 11: detects chapter numbering gaps, TOC page mismatches, and bookmark drift', () => {
    const pages = [
      'Table of Contents\nChapter 1: Intro ....... 2\nChapter 3: Results ..... 5',
      'Chapter 1: Intro\nBody text.',
      'Chapter 3: Results\nActual page is 3, not 5!',
    ];
    const bookmarks = [{ title: 'Chapter 3: Results', pageNumber: 4 }];
    const report = analyzeThesisConsistency(pages, bookmarks);
    expect(report.consistent).toBe(false);
    expect(report.mismatches.some((m) => m.kind === 'chapter-gap')).toBe(true);
    expect(report.mismatches.some((m) => m.kind === 'toc-vs-heading')).toBe(true);
    expect(report.mismatches.some((m) => m.kind === 'bookmark-vs-heading')).toBe(true);
  });

  it('Student 12: auto-extracts bilingual Arabic/English terms and exports Glossary PDF + CSV', async () => {
    const found = extractBilingualTermsFromText('ندرس اليوم الإنتروبيا (Entropy) والقوة الدافعة (Electromotive Force) في الفيزياء.', 4);
    expect(found).toHaveLength(2);
    expect(found[0]?.englishTerm).toBe('Entropy');
    expect(found[0]?.pageRef).toBe('p.4');

    const glossary = await executeArabicTechGlossary(
      {
        tool: 'arabic-tech-glossary',
        title: 'Physics Symbols',
        entries: [{ id: '1', arabicTerm: 'Velocity', englishTerm: 'Velocity', symbol: 'v = d/t', pageRef: 'p.2' }],
        autoExtractFromPdf: false,
        outputBaseName: 'phys',
      },
      {},
      () => {},
    );
    expect(glossary.artifacts).toHaveLength(2); // PDF + CSV
  });

  it('Student 13: plans an N-minute reading queue packet with resume point and excluded reference pages', async () => {
    // 6 pages: 4 content pages of 1000 words each + 2 trailing reference pages excluded
    // 200 WPM * 10 min = 2000 word budget -> pages 1..2, next resume page = 3!
    const plan = planReadingQueuePacket([1000, 1000, 1000, 1000, 500, 500], 200, 10, 1, 2);
    expect(plan.startPage1).toBe(1);
    expect(plan.endPage1).toBe(2);
    expect(plan.nextResumePage1).toBe(3);
    expect(plan.excludedReferencePages).toBe(2);

    const id = asDocumentId('read-doc');
    const buf = await makeHighlightedDoc();
    const packet = await executeReadingQueueBuilder(
      { tool: 'reading-queue-builder', documentId: id, wordsPerMinute: 180, targetMinutes: 20, startPage1: 1, excludeLastRefPages: 0, outputBaseName: 'study' },
      { [id]: buf },
      () => {},
    );
    expect(packet.artifacts[0]?.mimeType).toBe('application/pdf');
  });

  it('Student 14: computes real SHA-256 checksum and generates Submission Receipt PDF + JSON', async () => {
    const id = asDocumentId('sub-doc');
    const buf = await makeHighlightedDoc();
    const expectedHash = await computeSha256Hex(new Uint8Array(buf));
    expect(expectedHash).toMatch(/^[0-9a-f]{64}$/);

    const res = await executeSubmissionReceipt(
      { tool: 'submission-receipt', documentId: id, fileName: 'final-thesis.pdf', courseName: 'CS301', maxSizeMb: 5, requireA4: true, outputBaseName: 'final-thesis' },
      { [id]: buf },
      () => {},
    );
    expect(res.receipt.sha256).toBe(expectedHash);
    expect(res.receipt.pageCount).toBe(2);
    expect(res.artifacts).toHaveLength(2); // PDF receipt + JSON manifest
  });
});
