import { PDFDocument, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  executeAccessibleHandout,
  executeBubbleAnswerSheet,
  executeClassListPersonalize,
  executeExamBuilder,
  executePerPageQr,
  executeSignInSheetGenerator,
  executeTapToGrade,
  parseClassRosterText,
} from '@core/engines/teacher/teacherEngine';
import { asDocumentId } from '@core/types';

async function makePdf(pages: number): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    doc.addPage(PageSizes.A4);
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Stage 6 Teacher Classroom Suite (v2.0.0)', () => {
  it('parses CSV and plain-text class rosters while skipping header rows', () => {
    const parsed = parseClassRosterText('Name,ID\nAhmed,101\nFatima,102\nSalim');
    expect(parsed).toEqual([
      { name: 'Ahmed', id: '101' },
      { name: 'Fatima', id: '102' },
      { name: 'Salim', id: '003' },
    ]);
  });

  it('Teacher 1: Exam Builder merges sheets and outputs Version A & B ZIP', async () => {
    const qId = asDocumentId('q');
    const aId = asDocumentId('a');
    const qBuf = await makePdf(2);
    const aBuf = await makePdf(1);

    const out = await executeExamBuilder(
      {
        tool: 'exam-builder',
        documentIds: [qId, aId],
        examTitle: 'Midterm Exam',
        courseCode: 'CS301',
        includeVersionB: true,
        addStudentHeaderBox: true,
        outputBaseName: 'cs301-midterm',
      },
      { [qId]: qBuf, [aId]: aBuf },
      () => {},
    );
    expect(out[0]?.mimeType).toBe('application/zip');
    expect(out[0]?.byteLength).toBeGreaterThan(200);
  });

  it('Teacher 2: Class-List Personalizer generates QR-tagged per-student ZIP', async () => {
    const id = asDocumentId('tpl');
    const buf = await makePdf(1);
    const out = await executeClassListPersonalize(
      {
        tool: 'class-list-personalize',
        documentId: id,
        csvText: 'Name,ID\nAlice,2001\nBob,2002',
        includeQrCode: true,
        outputZipName: 'class.zip',
      },
      { [id]: buf },
      () => {},
    );
    expect(out[0]?.mimeType).toBe('application/zip');
    expect(out[0]?.byteLength).toBeGreaterThan(200);
  });

  it('Teacher 3: Tap-to-Grade applies marks and appends a total-score summary page', async () => {
    const id = asDocumentId('sub');
    const buf = await makePdf(2);
    const out = await executeTapToGrade(
      {
        tool: 'tap-to-grade',
        documentId: id,
        marks: [
          { id: 'm1', pageNumber: 1, kind: 'tick', xRatio: 0.2, yRatio: 0.3, text: '' },
          { id: 'm2', pageNumber: 1, kind: 'score', xRatio: 0.7, yRatio: 0.2, text: '8/10', pointsEarned: 8, pointsMax: 10 },
          { id: 'm3', pageNumber: 2, kind: 'cross', xRatio: 0.3, yRatio: 0.4, text: '' },
          { id: 'm4', pageNumber: 2, kind: 'comment', xRatio: 0.5, yRatio: 0.5, text: 'Check units' },
        ],
        addSummaryPage: true,
        studentLabel: 'Student 2001',
        outputFileName: 'graded.pdf',
      },
      { [id]: buf },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loaded.getPageCount()).toBe(3); // 2 original + 1 summary
  });

  it('Teacher 4, 6, 8, 9: builds OMR Bubble Sheet, A3 Large Print, Per-Page QR, and multi-page Sign-In Sheet', async () => {
    const omr = await executeBubbleAnswerSheet(
      {
        tool: 'bubble-answer-sheet',
        examTitle: 'Physics 101 Final',
        questionCount: 50,
        choicesPerQuestion: 5,
        qrPayload: 'PHYS101-A',
        outputFileName: 'omr.pdf',
      },
      () => {},
    );
    expect(omr[0]?.byteLength).toBeGreaterThan(500);

    const id = asDocumentId('handout');
    const buf = await makePdf(2);
    const large = await executeAccessibleHandout(
      { tool: 'accessible-handout', documentId: id, mode: 'a3-large-print', outputFileName: 'a3.pdf' },
      { [id]: buf },
      () => {},
    );
    const largeDoc = await PDFDocument.load(new Uint8Array(large[0]?.buffer ?? new ArrayBuffer(0)));
    expect(Math.round(largeDoc.getPage(0).getWidth())).toBe(Math.round(PageSizes.A3[0]));

    const qrHandout = await executePerPageQr(
      {
        tool: 'per-page-qr',
        documentId: id,
        linksText: 'https://example.com/p1\nhttps://example.com/p2',
        placement: 'bottom-right',
        sizeMm: 24,
        outputFileName: 'qr-handout.pdf',
      },
      { [id]: buf },
      () => {},
    );
    expect(qrHandout[0]?.byteLength).toBeGreaterThan(buf.byteLength);

    const roster30 = Array.from({ length: 30 }, (_, i) => `Student ${String(i + 1)},ID${String(1000 + i)}`).join('\n');
    const signIn = await executeSignInSheetGenerator(
      {
        tool: 'signin-sheet-generator',
        title: 'Lab Attendance',
        dateText: '2026-12-17',
        direction: 'ltr',
        rosterText: roster30,
        outputFileName: 'signin.pdf',
      },
      () => {},
    );
    const signInDoc = await PDFDocument.load(new Uint8Array(signIn[0]?.buffer ?? new ArrayBuffer(0)));
    expect(signInDoc.getPageCount()).toBe(2); // 24 rows/page -> 30 students = 2 pages
  });
});
