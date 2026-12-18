import { PDFDocument, PDFName, PDFString, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeNupHandout } from '@core/engines/campus/studyEngine';
import {
  computeCurrencyTotals,
  executeBrowserBatch,
  executeCollateDuplex,
  executeGroupProjectMerge,
  executeHighlightsToNotes,
  executeLmsSubmissionCheck,
  executeThesisWizard,
} from '@core/engines/student/studentAndBatchEngine';
import { extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { asDocumentId } from '@core/types';
import { exifOrientationToDegrees, readJpegExifOrientation } from '@core/utils/imageExif';

async function makeSimplePdf(pageCount: number, withHighlight = false): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    if (withHighlight && i === 0) {
      const ref = doc.context.register(
        doc.context.obj({
          Type: PDFName.of('Annot'),
          Subtype: PDFName.of('Highlight'),
          Rect: [20, 20, 200, 40],
          Contents: PDFString.of('Key formula: F = m * a'),
        }),
      );
      p.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
    }
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Stage 5 Everyday Power Tools & Student Academic Suite', () => {
  it('Normal User 13: computes multi-currency receipt totals accurately', () => {
    const totals = computeCurrencyTotals(['12.50 OMR', '7.50 ر.ع', '$19.99', '10.01 USD', '50 SAR']);
    expect(totals['OMR']).toBe(20);
    expect(totals['USD']).toBe(30);
    expect(totals['SAR']).toBe(50);
  });

  it('Normal User 7: maps EXIF orientation tags cleanly', () => {
    expect(exifOrientationToDegrees(6)).toBe(90);
    expect(exifOrientationToDegrees(3)).toBe(180);
    expect(exifOrientationToDegrees(8)).toBe(270);
    expect(readJpegExifOrientation(new Uint8Array([0, 1, 2]))).toBe(1);
  });

  it('Normal User 9: Browser Batch processes multiple PDFs into a single ZIP', async () => {
    const id1 = asDocumentId('b1');
    const id2 = asDocumentId('b2');
    const b1 = await makeSimplePdf(1);
    const b2 = await makeSimplePdf(2);

    const out = await executeBrowserBatch(
      {
        tool: 'browser-batch',
        documentIds: [id1, id2],
        fileNamesById: { [id1]: 'alpha.pdf', [id2]: 'beta.pdf' },
        action: 'wipe-metadata',
        namePattern: '{n}_{name}-clean',
        outputZipName: 'batch.zip',
      },
      { [id1]: b1, [id2]: b2 },
      () => {},
    );
    expect(out[0]?.mimeType).toBe('application/zip');
    expect(out[0]?.byteLength).toBeGreaterThan(100);
  });

  it('Student 6 & 7: collates one-sided scans and merges group projects with dividers', async () => {
    const fId = asDocumentId('fronts');
    const bId = asDocumentId('backs');
    const fronts = await makeSimplePdf(3);
    const backs = await makeSimplePdf(3);

    const collated = await executeCollateDuplex(
      { tool: 'collate-duplex', frontsDocumentId: fId, backsDocumentId: bId, reverseBacks: true, outputFileName: 'collated.pdf' },
      { [fId]: fronts, [bId]: backs },
      () => {},
    );
    const collatedDoc = await PDFDocument.load(new Uint8Array(collated[0]?.buffer ?? new ArrayBuffer(0)));
    expect(collatedDoc.getPageCount()).toBe(6);

    const groupOut = await executeGroupProjectMerge(
      {
        tool: 'group-project-merge',
        members: [
          { documentId: fId, memberName: 'Alice', sectionTitle: 'Introduction' },
          { documentId: bId, memberName: 'Bob', sectionTitle: 'Results' },
        ],
        projectTitle: 'MECH 401 Capstone',
        addContinuousNumbers: true,
        outputFileName: 'group.pdf',
      },
      { [fId]: fronts, [bId]: backs },
      () => {},
    );
    const groupDoc = await PDFDocument.load(new Uint8Array(groupOut[0]?.buffer ?? new ArrayBuffer(0)));
    // 2 divider pages + 3 + 3 = 8 pages
    expect(groupDoc.getPageCount()).toBe(8);
    expect(extractRootOutlines(groupDoc)).toHaveLength(2);
  });

  it('Student 3, 4, 5: checks Moodle/Blackboard readiness, RTL N-up slides, and exports highlights to Markdown + Anki CSV', async () => {
    const id = asDocumentId('study-doc');
    const buf = await makeSimplePdf(3, true);

    const lmsReport = await executeLmsSubmissionCheck(
      { tool: 'lms-submission-check', documentId: id, fileName: 'lab01_report.pdf', maxSizeMb: 5, requireA4: true },
      { [id]: buf },
      () => {},
    );
    expect(lmsReport.readyForPrint).toBe(true);

    const nupOut = await executeNupHandout(
      {
        tool: 'nup-handout',
        documentId: id,
        slidesPerPage: 4,
        includeNotesLines: true,
        orientation: 'portrait',
        rtlOrder: true,
        includeSlideNumbers: true,
        trimHeaderPercent: 8,
        outputFileName: 'rtl-nup.pdf',
      },
      { [id]: buf },
      () => {},
    );
    expect(nupOut[0]?.byteLength).toBeGreaterThan(0);

    const notesRes = await executeHighlightsToNotes(
      { tool: 'highlights-to-notes', documentId: id, outputBaseName: 'physics' },
      { [id]: buf },
      () => {},
    );
    expect(notesRes.artifacts).toHaveLength(2);
    expect(notesRes.extractedText).toContain('Key formula: F = m * a');
  });

  it('Student 1 & 2: Thesis-Ready Wizard builds Cover + Declaration + TOC + Outlines + /PageLabels', async () => {
    const id = asDocumentId('thesis-body');
    const body = await makeSimplePdf(4);
    const out = await executeThesisWizard(
      {
        tool: 'thesis-wizard',
        documentId: id,
        direction: 'ltr',
        template: 'modern',
        accentColorHex: '#0f4c81',
        university: 'SQU',
        department: 'Mechanical Engineering',
        title: 'Thermal Simulation Study',
        studentName: 'Jalal',
        studentId: '123456',
        supervisor: 'Dr. Advisor',
        dateText: '2026-12-17',
        includeDeclarationPage: true,
        declarationText: 'Original work declaration.',
        includeTocPage: true,
        chapters: [
          { id: 'c1', title: 'Chapter 1: Intro', pageNumber: 1 },
          { id: 'c2', title: 'Chapter 2: Method', pageNumber: 3 },
        ],
        frontMatterStyle: 'roman',
        mainDigitStyle: 'western',
        outputFileName: 'thesis-final.pdf',
      },
      { [id]: body },
      () => {},
    );

    const loaded = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    // Cover + Declaration + TOC + 4 body pages = 7 pages
    expect(loaded.getPageCount()).toBe(7);
    expect(loaded.catalog.has(PDFName.of('PageLabels'))).toBe(true);
    expect(extractRootOutlines(loaded)).toHaveLength(2);
  });
});
