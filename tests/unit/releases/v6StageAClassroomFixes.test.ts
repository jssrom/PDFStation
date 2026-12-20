import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts, degrees, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  computeGradeDistributionStats,
  executeAttendanceFromScan,
  executeGradeReportPdf,
  parseGradeReportRows,
} from '@core/engines/teacher/teacherAssessmentEngine';
import {
  executeBubbleAnswerSheet,
  executeSignInSheetGenerator,
} from '@core/engines/teacher/teacherEngine';
import {
  buildAnonymousMaskBoxesForPages,
  executeAnonymousMarking,
} from '@core/engines/teacher/teacherExpansionEngine';
import {
  compareTeacherRubrics,
  evaluateOmrItemOutcome,
  executeModerateRubricGrading,
  executeOmrBubbleReader,
  executePrivateFeedbackReturn,
} from '@core/engines/teacher/omrAndModerationEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { asDocumentId } from '@core/types';
import {
  buildUniqueFeedbackZipName,
  computeFeedbackApprovalKey,
  parseFeedbackMappingCsv,
} from '@core/utils/feedbackMapping';
import { getSignatureCellBoundsRatio } from '@core/utils/signinSheetLayout';

async function makeSimplePdf(text: string, rotateSecondPage90 = false): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage(PageSizes.A4);
  p1.drawText(text, { x: 48, y: 800, size: 12, font });
  if (rotateSecondPage90) {
    const p2 = doc.addPage(PageSizes.A4);
    p2.setRotation(degrees(90));
    p2.drawText(`Student: ${text}`, { x: 48, y: 800, size: 12, font });
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.0.2 Stage A Audit Remediation Suite (F01–F06, F13–F20)', () => {
  it('F01: halts Anonymous Marking on rotated pages under require-review and guards rotated edges under dual-edge', async () => {
    const { boxes: reviewBoxes, rotatedPages } = buildAnonymousMaskBoxesForPages([0, 90], 0.02, 0.08, 'require-review');
    expect(rotatedPages).toEqual([{ pageNumber: 2, rotation: 90 }]);
    expect(reviewBoxes).toHaveLength(2);

    const { boxes: dualBoxes } = buildAnonymousMaskBoxesForPages([0, 90], 0.02, 0.08, 'dual-edge');
    expect(dualBoxes).toHaveLength(4);

    const id = asDocumentId('rot-stu');
    const buf = await makeSimplePdf('Noor Test', true);
    await expect(
      executeAnonymousMarking(
        {
          tool: 'anonymous-marking',
          documentIds: [id],
          fileNamesById: { [id]: 'Alpha.pdf' },
          codePrefix: 'ANON',
          maskTopRatio: 0.02,
          maskHeightRatio: 0.08,
          rotatedPageStrategy: 'require-review',
          outputZipName: 'anon.zip',
        },
        { [id]: buf },
        () => {},
      ),
    ).rejects.toThrow(PdfToolboxDomainError);

    const dualOut = await executeAnonymousMarking(
      {
        tool: 'anonymous-marking',
        documentIds: [id],
        fileNamesById: { [id]: 'Alpha.pdf' },
        codePrefix: 'ANON',
        maskTopRatio: 0.02,
        maskHeightRatio: 0.08,
        rotatedPageStrategy: 'dual-edge',
        outputZipName: 'anon.zip',
      },
      { [id]: buf },
      () => {},
    );
    expect(dualOut).toHaveLength(2);
  });

  it('F02: Anonymous Marking fails closed with zero outputs if redaction throws or returns an empty buffer', async () => {
    const id = asDocumentId('fail-stu');
    const buf = await makeSimplePdf('Private Student');

    await expect(
      executeAnonymousMarking(
        {
          tool: 'anonymous-marking',
          documentIds: [id],
          fileNamesById: { [id]: 'Alpha.pdf' },
          codePrefix: 'ANON',
          maskTopRatio: 0.02,
          maskHeightRatio: 0.08,
          outputZipName: 'anon.zip',
        },
        { [id]: buf },
        () => {},
        () => Promise.reject(new Error('Simulated raster failure')),
      ),
    ).rejects.toThrow('Simulated raster failure');

    await expect(
      executeAnonymousMarking(
        {
          tool: 'anonymous-marking',
          documentIds: [id],
          fileNamesById: { [id]: 'Alpha.pdf' },
          codePrefix: 'ANON',
          maskTopRatio: 0.02,
          maskHeightRatio: 0.08,
          outputZipName: 'anon.zip',
        },
        { [id]: buf },
        () => {},
        () => Promise.resolve([]),
      ),
    ).rejects.toThrow(PdfToolboxDomainError);
  });

  it('F03, F04, F05, F06: preserves colliding display names, quoted commas, blocks duplicates & unmatched codes, and invalidates approval on edit', async () => {
    const quotedCsv = [
      'Code,Student',
      'Alpha,"Jones, Sara"',
      'Beta,"Al-Harthi, ""Noor"""',
    ].join('\n');
    const quoted = parseFeedbackMappingCsv(quotedCsv);
    expect(quoted.codeToRecipient.get('ALPHA')).toBe('Jones, Sara');
    expect(quoted.codeToRecipient.get('BETA')).toBe('Al-Harthi, "Noor"');
    expect(quoted.duplicateCodes).toHaveLength(0);

    const dupMap = parseFeedbackMappingCsv('Code,Student\nAlpha,Sara\nAlpha,Noor');
    expect(dupMap.duplicateCodes).toEqual(['ALPHA']);

    const docsMeta = [{ id: '1', fileName: 'Alpha.pdf' }, { id: '2', fileName: 'Beta.pdf' }];
    const k1 = computeFeedbackApprovalKey(docsMeta, 'Alpha,Sara\nBeta,Noor', [], 'Note 1');
    const k2 = computeFeedbackApprovalKey(docsMeta, 'Alpha,Noor\nBeta,Sara', [], 'Note 1');
    const k3 = computeFeedbackApprovalKey(docsMeta, 'Alpha,Sara\nBeta,Noor', ['BETA'], 'Note 1');
    expect(k1).not.toBe(k2);
    expect(k1).not.toBe(k3);

    const idA = asDocumentId('alpha');
    const idB = asDocumentId('beta');
    const bufA = await makeSimplePdf('Paper Alpha');
    const bufB = await makeSimplePdf('Paper Beta');
    const fbSameName = await executePrivateFeedbackReturn(
      {
        tool: 'private-feedback-return',
        documentIds: [idA, idB],
        fileNamesById: { [idA]: 'Alpha.pdf', [idB]: 'Beta.pdf' },
        mappingCsvText: 'Code,Student\nAlpha,Test Name\nBeta,Test Name',
        feedbackNote: 'Good effort',
        outputZipName: 'feedback.zip',
      },
      { [idA]: bufA, [idB]: bufB },
      () => {},
    );
    const entries = Object.keys(unzipSync(new Uint8Array(fbSameName.artifacts[0]?.buffer ?? new ArrayBuffer(0)))).sort();
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(['Test_Name__ALPHA_feedback.pdf', 'Test_Name__BETA_feedback.pdf']);

    const reserved = new Set<string>();
    const n1 = buildUniqueFeedbackZipName('Jones, Sara', 'ALPHA', reserved);
    const n2 = buildUniqueFeedbackZipName('Jones, Sara', 'ALPHA', reserved);
    expect(n1).toBe('Jones_Sara__ALPHA_feedback.pdf');
    expect(n2).toBe('Jones_Sara__ALPHA_2_feedback.pdf');

    await expect(
      executePrivateFeedbackReturn(
        {
          tool: 'private-feedback-return',
          documentIds: [idA, idB],
          fileNamesById: { [idA]: 'Alpha.pdf', [idB]: 'Beta.pdf' },
          mappingCsvText: 'Code,Student\nAlpha,"Jones, Sara"',
          feedbackNote: '',
          outputZipName: 'feedback.zip',
        },
        { [idA]: bufA, [idB]: bufB },
        () => {},
      ),
    ).rejects.toThrow(PdfToolboxDomainError);

    const fbWithExcl = await executePrivateFeedbackReturn(
      {
        tool: 'private-feedback-return',
        documentIds: [idA, idB],
        fileNamesById: { [idA]: 'Alpha.pdf', [idB]: 'Beta.pdf' },
        mappingCsvText: 'Code,Student\nAlpha,"Jones, Sara"',
        feedbackNote: '',
        excludedCodes: ['Beta'],
        outputZipName: 'feedback.zip',
      },
      { [idA]: bufA, [idB]: bufB },
      () => {},
    );
    const exclEntries = Object.keys(unzipSync(new Uint8Array(fbWithExcl.artifacts[0]?.buffer ?? new ArrayBuffer(0))));
    expect(exclEntries).toEqual(['Jones_Sara__ALPHA_feedback.pdf']);
    expect(fbWithExcl.extractedText).toContain('Skipped: **BETA**');
  });

  it('F13, F14, F15: normalizes Arabic/Persian scores, separates blank marks from IDs, and averages even-count medians', async () => {
    const arCsv = 'Name,ID,Score\nAli,012,۹۰\nFatma,013,۸۰';
    const arPreview = parseGradeReportRows(arCsv, 100);
    expect(arPreview.rows[0]?.studentId).toBe('012');
    expect(arPreview.rows[0]?.parsedScore).toBe(90);
    expect(arPreview.rows[1]?.parsedScore).toBe(80);
    const arStats = computeGradeDistributionStats(arCsv, 100, 60);
    expect(arStats.studentCount).toBe(2);
    expect(arStats.averageScore).toBe(85);
    expect(arStats.passCount).toBe(2);
    expect(arStats.passRatePercent).toBe(100);

    const blankCsv = 'Name,ID,Score\nA,001,\nB,002,90';
    const exclStats = computeGradeDistributionStats(blankCsv, 100, 60, { missingPolicy: 'exclude-missing' });
    expect(exclStats.studentCount).toBe(1);
    expect(exclStats.missingCount).toBe(1);
    expect(exclStats.averageScore).toBe(90);
    expect(exclStats.passRatePercent).toBe(100);

    const zeroStats = computeGradeDistributionStats(blankCsv, 100, 60, { missingPolicy: 'count-as-zero' });
    expect(zeroStats.studentCount).toBe(2);
    expect(zeroStats.missingCount).toBe(1);
    expect(zeroStats.averageScore).toBe(45);
    expect(zeroStats.passRatePercent).toBe(50);

    expect(computeGradeDistributionStats('Name,Score\nA,90\nB,75', 100, 60).medianScore).toBe(82.5);
    expect(computeGradeDistributionStats('Name,Score\nA,70', 100, 60).medianScore).toBe(70);
    expect(computeGradeDistributionStats('Name,Score\nA,60\nB,80\nC,90', 100, 60).medianScore).toBe(80);
    expect(computeGradeDistributionStats('Name,Score\nA,60.5\nB,70.5\nC,80.5\nD,90.5', 100, 60).medianScore).toBe(75.5);

    const pdfOut = await executeGradeReportPdf(
      { tool: 'grade-report-pdf', marksCsvText: arCsv, courseTitle: 'CS101', passThresholdPercent: 60, maxScore: 100, outputFileName: 'grades.pdf' },
      () => {},
    );
    expect(pdfOut.stats.averageScore).toBe(85);
    expect(pdfOut.extractedText).toContain('Median: 85');
  });

  it('F16: Moderation comparator exports the full union with MISSING_A and MISSING_B for unpaired entries', async () => {
    const markerA = 'Code,Criterion,Score\nA,Essay,18\nB,Essay,15';
    const markerB = 'Code,Criterion,Score\nA,Essay,16\nC,Essay,14';
    const rows = compareTeacherRubrics(markerA, markerB, 2, 'average');
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.code === 'A')?.status).toBe('PAIRED');
    expect(rows.find((r) => r.code === 'B')?.status).toBe('MISSING_B');
    expect(rows.find((r) => r.code === 'C')?.status).toBe('MISSING_A');

    const out = await executeModerateRubricGrading(
      { tool: 'moderate-rubric-grading', markerACsv: markerA, markerBCsv: markerB, tolerancePoints: 2, resolutionStrategy: 'average', outputBaseName: 'mod' },
      () => {},
    );
    const csv = new TextDecoder().decode(new Uint8Array(out.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(csv).toContain('MISSING_A');
    expect(csv).toContain('MISSING_B');
  });

  it('F17, F18, F19: OMR recovers 20 pt shifted A as A, marks ambiguous bubbles REVIEW, and rejects non-exam pages', async () => {
    expect(evaluateOmrItemOutcome('AMBIGUOUS_LIGHT', 'A?', 'C')).toEqual({ resultLabel: 'REVIEW', isCorrect: undefined });
    expect(evaluateOmrItemOutcome('AMBIGUOUS_MULTI', 'A+B', 'A')).toEqual({ resultLabel: 'REVIEW', isCorrect: undefined });
    expect(evaluateOmrItemOutcome('MARKED', 'A', 'A')).toEqual({ resultLabel: 'CORRECT', isCorrect: true });

    const blankArt = await executeBubbleAnswerSheet(
      { tool: 'bubble-answer-sheet', examTitle: 'OMR Audit Test', questionCount: 30, choicesPerQuestion: 4, qrPayload: '', outputFileName: 'omr.pdf' },
      () => {},
    );
    const origDoc = await PDFDocument.load(new Uint8Array(blankArt[0]?.buffer ?? new ArrayBuffer(0)));
    const page = origDoc.getPage(0);
    const { width, height } = page.getSize();
    const startY = height - 134;
    const rowStep = 24;
    page.drawCircle({ x: 48 + 26 + 0 * 20, y: startY - 0 * rowStep, size: 6.2, color: rgb(0, 0, 0) });
    page.drawCircle({ x: 48 + 26 + 2 * 20, y: startY - 1 * rowStep, size: 6.2, color: rgb(0, 0, 0) });
    page.drawCircle({ x: 48 + 26 + 1 * 20, y: startY - 2 * rowStep, size: 6.2, color: rgb(0, 0, 0) });
    const markedBytes = await origDoc.save();

    const shiftedDoc = await PDFDocument.create();
    const [embPage] = await shiftedDoc.embedPdf(markedBytes, [0]);
    const sp = shiftedDoc.addPage([width, height]);
    if (embPage !== undefined) {
      sp.drawPage(embPage, { x: 20, y: 0, width, height });
    }
    const shiftedBytes = await shiftedDoc.save();
    const shiftedCopy = new Uint8Array(shiftedBytes.byteLength);
    shiftedCopy.set(shiftedBytes);

    const shiftId = asDocumentId('omr-shifted');
    const omrRes = await executeOmrBubbleReader(
      { tool: 'omr-bubble-reader', documentId: shiftId, questionCount: 30, choicesPerQuestion: 4, answerKeyText: 'A,C,B', outputBaseName: 'shift' },
      { [shiftId]: shiftedCopy.buffer },
      () => {},
    );
    expect(omrRes.readings[0]?.detectedChoice).toBe('A');
    expect(omrRes.readings[0]?.isCorrect).toBe(true);
    expect(omrRes.readings[1]?.detectedChoice).toBe('C');
    expect(omrRes.readings[1]?.isCorrect).toBe(true);
    expect(omrRes.readings[2]?.detectedChoice).toBe('B');
    expect(omrRes.readings[2]?.isCorrect).toBe(true);

    const nonExamId = asDocumentId('non-exam');
    const nonExamBuf = await makeSimplePdf('Ordinary 4-page report without OMR markers');
    await expect(
      executeOmrBubbleReader(
        { tool: 'omr-bubble-reader', documentId: nonExamId, questionCount: 30, choicesPerQuestion: 4, answerKeyText: 'A,C,B', outputBaseName: 'bad' },
        { [nonExamId]: nonExamBuf },
        () => {},
      ),
    ).rejects.toThrow(PdfToolboxDomainError);
  });

  it('F20: Attendance from scan detects a 3 pt stroke inside the first signature cell at (438,129)-(519,131)', async () => {
    const roster = 'Name,ID\nStudent One,101\nStudent Two,102';
    const sheetArt = await executeSignInSheetGenerator(
      { tool: 'signin-sheet-generator', title: 'Attendance Audit', dateText: '2026-12-18', direction: 'ltr', rosterText: roster, outputFileName: 'signin.pdf' },
      () => {},
    );
    const doc = await PDFDocument.load(new Uint8Array(sheetArt[0]?.buffer ?? new ArrayBuffer(0)));
    const p = doc.getPage(0);
    const { width, height } = p.getSize();

    const bounds = getSignatureCellBoundsRatio(width, height, 0, 'ltr');
    expect(bounds.x0 * width).toBeLessThan(438);
    expect(bounds.x1 * width).toBeGreaterThan(519);
    expect(bounds.y0 * height).toBeLessThan(129);
    expect(bounds.y1 * height).toBeGreaterThan(131);

    p.drawLine({
      start: { x: 438, y: height - 129 },
      end: { x: 519, y: height - 131 },
      thickness: 3,
      color: rgb(0, 0, 0),
    });
    const signedBytes = await doc.save();
    const signedCopy = new Uint8Array(signedBytes.byteLength);
    signedCopy.set(signedBytes);

    const id = asDocumentId('att-scan');
    const attOut = await executeAttendanceFromScan(
      { tool: 'attendance-from-scan', documentId: id, rosterCsvText: roster, rowsPerPage: 24, direction: 'ltr', outputBaseName: 'att' },
      { [id]: signedCopy.buffer },
      () => {},
    );
    const csv = new TextDecoder().decode(new Uint8Array(attOut.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(csv).toContain('Student One,101,Present');
    expect(csv).toContain('Student Two,102,Absent');
  });
});
