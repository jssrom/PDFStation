import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildBlockAwareShuffledOrder } from '@core/engines/teacher/teacherAssessmentEngine';
import {
  auditScannedSplitGroups,
  classifyBubbleRowFill,
  compareTeacherRubrics,
  executeAccessibleExamVariants,
  executeModerateRubricGrading,
  executePrivateFeedbackReturn,
  parseAnswerKeyText,
} from '@core/engines/teacher/omrAndModerationEngine';
import { asDocumentId } from '@core/types';
import type { SavedBankQuestion } from '@core/types.teacher';
import { executePracticePaper } from '@core/engines/teacher/teacherExpansionEngine';
import { embedArabicTextOverlay } from '@core/utils/arabicCanvasFallback';
import { DEFAULT_BANK_QUESTIONS } from '@core/utils/questionBankStore';

async function makeGradedPdf(label: string): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage(PageSizes.A4);
  p.drawText(label, { x: 48, y: 760, size: 14, font });
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.0 Stage 5 Teacher Pro Suite (Items 15–20)', () => {
  it('Teacher 15: classifies clear, blank, light, and double-marked OMR bubbles and parses answer keys', () => {
    expect(classifyBubbleRowFill(['A', 'B', 'C', 'D'], [0.05, 0.72, 0.04, 0.03]).status).toBe('MARKED');
    expect(classifyBubbleRowFill(['A', 'B', 'C', 'D'], [0.05, 0.72, 0.04, 0.03]).detectedChoice).toBe('B');
    expect(classifyBubbleRowFill(['A', 'B', 'C', 'D'], [0.05, 0.06, 0.04, 0.03]).status).toBe('BLANK');
    expect(classifyBubbleRowFill(['A', 'B', 'C', 'D'], [0.55, 0.51, 0.02, 0.02]).status).toBe('AMBIGUOUS_MULTI');
    expect(classifyBubbleRowFill(['A', 'B', 'C', 'D'], [0.04, 0.28, 0.03, 0.02]).status).toBe('AMBIGUOUS_LIGHT');

    const key = parseAnswerKeyText('1:A, 2:C, 3:B');
    expect(key.get(1)).toBe('A');
    expect(key.get(2)).toBe('C');
    expect(key.get(3)).toBe('B');
  });

  it('Teacher 16: keeps locked question blocks contiguous in exact internal order when shuffling Version B', () => {
    const qs: readonly SavedBankQuestion[] = [
      { id: '1', topic: 'Passage', difficulty: 'medium', points: 4, promptText: 'Read passage A', answerKey: 'A', blockGroupId: 'BLK-1' },
      { id: '2', topic: 'Passage', difficulty: 'medium', points: 4, promptText: 'Follow-up Q2', answerKey: 'B', blockGroupId: 'BLK-1' },
      { id: '3', topic: 'Standalone', difficulty: 'easy', points: 2, promptText: 'Q3', answerKey: 'C' },
      { id: '4', topic: 'Standalone', difficulty: 'hard', points: 6, promptText: 'Q4', answerKey: 'D' },
    ];
    const order = buildBlockAwareShuffledOrder(qs);
    expect(order).toHaveLength(4);
    // Index 0 and index 1 MUST stay immediately adjacent and in exact [0, 1] order!
    const pos0 = order.indexOf(0);
    expect(order[pos0 + 1]).toBe(1);
  });

  it('Teacher 17: moderates grading across two teachers and flags criterion differences above tolerance', async () => {
    const csvA = 'Code,Criterion,Score\nANON-001,Analysis,18\nANON-001,Clarity,9';
    const csvB = 'Code,Criterion,Score\nANON-001,Analysis,13\nANON-001,Clarity,8';
    const rows = compareTeacherRubrics(csvA, csvB, 2, 'average');
    expect(rows).toHaveLength(2);
    const analysis = rows.find((r) => r.criterion === 'Analysis');
    const clarity = rows.find((r) => r.criterion === 'Clarity');
    expect(analysis?.flagged).toBe(true);
    expect(analysis?.agreedScore).toBe(15.5);
    expect(clarity?.flagged).toBe(false);

    const out = await executeModerateRubricGrading(
      { tool: 'moderate-rubric-grading', markerACsv: csvA, markerBCsv: csvB, tolerancePoints: 2, resolutionStrategy: 'average', outputBaseName: 'mod' },
      () => {},
    );
    expect(out.artifacts[0]?.mimeType).toBe('text/csv');
  });

  it('Teacher 18, 19, 20: returns private feedback PDFs, audits scanned splits against attendance, and exports Accessible Exam Variants', async () => {
    const id1 = asDocumentId('anon1');
    const buf1 = await makeGradedPdf('Graded Exam ANON-001');
    const fb = await executePrivateFeedbackReturn(
      {
        tool: 'private-feedback-return',
        documentIds: [id1],
        fileNamesById: { [id1]: 'ANON-001.pdf' },
        mappingCsvText: 'Code,Original File\nANON-001,Noor Al-Balushi',
        feedbackNote: 'Well structured derivation.',
        outputZipName: 'feedback.zip',
      },
      { [id1]: buf1 },
      () => {},
    );
    const fbEntries = Object.keys(unzipSync(new Uint8Array(fb.artifacts[0]?.buffer ?? new ArrayBuffer(0))));
    expect(fbEntries[0]).toContain('Noor_Al-Balushi');

    const splitAudit = auditScannedSplitGroups(
      [
        { pageIndices: [0, 1], coverText: 'ANON-001 Midterm', blankBackCount: 0 },
        { pageIndices: [2], coverText: 'Missing code header', blankBackCount: 1 },
      ],
      3,
      2,
      'ANON-',
    );
    expect(splitAudit.readyToCommit).toBe(false);
    expect(splitAudit.warnings.length).toBeGreaterThanOrEqual(3);

    const accOut = await executeAccessibleExamVariants(
      {
        tool: 'accessible-exam-variants',
        questions: DEFAULT_BANK_QUESTIONS,
        examTitle: 'Physics Midterm',
        courseCode: 'PHYS101',
        direction: 'ltr',
        variants: ['large-type', 'extra-spacing', 'high-contrast'],
        outputBaseName: 'phys101',
      },
      () => {},
    );
    const accFiles = Object.keys(unzipSync(new Uint8Array(accOut[0]?.buffer ?? new ArrayBuffer(0))));
    expect(accFiles).toEqual(['phys101-large-type.pdf', 'phys101-extra-spacing.pdf', 'phys101-high-contrast.pdf']);
  });

  it('Practice Paper Arabic fallback: handles Arabic titles cleanly without crashing when no TTF font is uploaded', async () => {
    const out = await executePracticePaper(
      {
        tool: 'practice-paper',
        kind: 'squared-math',
        paperSize: 'A4',
        pageCount: 2,
        title: 'ورقة تدريب رياضيات',
        outputFileName: 'practice-ar.pdf',
      },
      () => {},
    );
    expect(out).toHaveLength(1);
    const loaded = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loaded.getPageCount()).toBe(2);

    // In headless Node without OffscreenCanvas, embedArabicTextOverlay returns null safely
    const probeDoc = await PDFDocument.create();
    const overlay = await embedArabicTextOverlay(probeDoc, 'ورقة تدريب', { fontSizePt: 13, colorHex: '#1f335c', bold: true });
    expect(overlay === null || overlay.widthPt > 0).toBe(true);
  });
});
