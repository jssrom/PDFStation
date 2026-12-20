import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  analyzeCitationCrossCheck,
  cleanNotebookPageRgba,
  evaluateThesisFormatMetrics,
  executeCoursePackBuilder,
  executePastPaperSelfTest,
} from '@core/engines/student/studentRevisionEngine';
import { extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import {
  buildShuffledQuestionOrder,
  computeGradeDistributionStats,
  executeGradeReportPdf,
  executeMinistryPlanTemplate,
  executeQuestionBankExam,
  executeReportCardMerge,
  measureSignatureBoxInkRatio,
} from '@core/engines/teacher/teacherAssessmentEngine';
import { asDocumentId } from '@core/types';
import { DEFAULT_BANK_QUESTIONS } from '@core/utils/questionBankStore';

async function makeSimplePdf(title: string): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const p = doc.addPage(PageSizes.A4);
  p.drawText(title, { x: 56, y: 740, size: 14 });
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v4.0 Stage 6 Student Revision & Teacher Assessment Suite (12 Features)', () => {
  it('Student 1 & 2: cross-checks APA/IEEE citations and evaluates thesis margins/font/spacing rules', () => {
    const sampleDoc = [
      'As shown by (Al-Harthi, 2025) and (MissingAuthor, 2024), offline tools excel [1].',
      '',
      'References',
      'Al-Harthi, F. (2025). Offline PDF Architecture. Journal of Open Web.',
      'UncitedGuy, Z. (2023). Never Mentioned Study. Archive Press.',
      '[1] IEEE Local Reference.',
      '[2] Uncited IEEE Entry.',
    ].join('\n');

    const cc = analyzeCitationCrossCheck(sampleDoc);
    expect(cc.missingInReferences).toContain('missingauthor (2024)');
    expect(cc.uncitedReferences).toContain('uncitedguy (2023)');
    expect(cc.uncitedReferences).toContain('[2]');
    expect(cc.missingInReferences).not.toContain('al-harthi (2025)');

    const failAudit = evaluateThesisFormatMetrics(14.2, 10, 1.05, {
      minMarginMm: 20,
      minFontSizePt: 11,
      maxFontSizePt: 14,
      minLineSpacingRatio: 1.25,
    });
    expect(failAudit.passed).toBe(false);
    expect(failAudit.issues).toHaveLength(3);
  });

  it('Student 4, 5, 6: builds Course Pack with TOC/bookmarks, removes coloured notebook grids, and creates Past-Paper Self-Test ZIP', async () => {
    const d1 = asDocumentId('lec1');
    const d2 = asDocumentId('lec2');
    const b1 = await makeSimplePdf('Lecture 1 Thermodynamics');
    const b2 = await makeSimplePdf('Lecture 2 Entropy Laws');

    const pack = await executeCoursePackBuilder(
      {
        tool: 'course-pack-builder',
        documentIds: [d1, d2],
        fileNamesById: { [d1]: 'lec1.pdf', [d2]: 'lec2.pdf' },
        courseTitle: 'MECH 310',
        semesterLabel: 'Fall 2026',
        outputFileName: 'pack.pdf',
      },
      { [d1]: b1, [d2]: b2 },
      () => {},
    );
    const loadedPack = await PDFDocument.load(new Uint8Array(pack[0]?.buffer ?? new ArrayBuffer(0)));
    // TOC (1) + 2*(Divider + 1 lecture page) = 5 pages
    expect(loadedPack.getPageCount()).toBe(5);
    expect(extractRootOutlines(loadedPack).length).toBeGreaterThanOrEqual(3);

    // Light blue notebook rule pixel (150, 200, 240) -> white (255); dark ink pixel (40, 40, 40) -> dark!
    const raw = new Uint8ClampedArray([150, 200, 240, 255, 40, 40, 40, 255]);
    const cleaned = cleanNotebookPageRgba(raw, true, 2);
    expect(cleaned[0]).toBe(255);
    expect(cleaned[4]).toBeLessThan(35);

    const selfTest = await executePastPaperSelfTest(
      {
        tool: 'past-paper-selftest',
        documentId: d1,
        answerBoxes: [{ pageIndex: 0, xRatio: 0.1, yRatio: 0.2, widthRatio: 0.5, heightRatio: 0.12 }],
        bundleAnswerKeyZip: true,
        outputBaseName: 'midterm2025',
      },
      { [d1]: b1 },
      () => {},
    );
    const entries = unzipSync(new Uint8Array(selfTest[0]?.buffer ?? new ArrayBuffer(0)));
    expect(Object.keys(entries)).toContain('midterm2025-practice-blank.pdf');
    expect(Object.keys(entries)).toContain('midterm2025-original-answer-key.pdf');
  });

  it('Teacher 1, 3, 4, 5, 6: truly shuffles Question Bank exams, renders Grade Report chart, detects signature ink, mail-merges report cards, and exports Ministry plans', async () => {
    const orderB = buildShuffledQuestionOrder(5);
    expect(orderB).toHaveLength(5);
    expect(orderB.some((val, idx) => val !== idx)).toBe(true);

    const examPack = await executeQuestionBankExam(
      {
        tool: 'question-bank-exam',
        questions: DEFAULT_BANK_QUESTIONS,
        examTitle: 'Physics Quiz',
        courseCode: 'PHYS101',
        direction: 'ltr',
        includeVersionB: true,
        outputBaseName: 'phys-quiz',
      },
      () => {},
    );
    const examEntries = unzipSync(new Uint8Array(examPack.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(Object.keys(examEntries)).toContain('phys-quiz-Version-A.pdf');
    expect(Object.keys(examEntries)).toContain('phys-quiz-Version-B-Shuffled.pdf');
    expect(Object.keys(examEntries)).toContain('Answer-Key-Map-A-to-B.csv');

    const stats = computeGradeDistributionStats('Name,ID,Score\nA,1,95\nB,2,82\nC,3,74\nD,4,62\nE,5,45', 100, 60);
    expect(stats.studentCount).toBe(5);
    expect(stats.passRatePercent).toBe(80);
    expect(stats.buckets).toEqual({ A: 1, B: 1, C: 1, D: 1, F: 1 });

    const gradeReport = await executeGradeReportPdf(
      { tool: 'grade-report-pdf', marksCsvText: 'Name,ID,Score\nA,1,95\nB,2,50', courseTitle: 'CS101', passThresholdPercent: 60, maxScore: 100, outputFileName: 'report.pdf' },
      () => {},
    );
    expect(gradeReport.artifacts[0]?.byteLength).toBeGreaterThan(500);

    // 4x2 image: top row white (empty box), bottom row black ink (signed box)
    const sigImg = new Uint8ClampedArray([
      255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
      10, 10, 10, 255, 10, 10, 10, 255, 10, 10, 10, 255, 10, 10, 10, 255,
    ]);
    expect(measureSignatureBoxInkRatio(sigImg, 4, 2, 0, 0, 1, 0.5)).toBe(0);
    expect(measureSignatureBoxInkRatio(sigImg, 4, 2, 0, 0.5, 1, 1)).toBe(1);

    const rcZip = await executeReportCardMerge(
      {
        tool: 'report-card-merge',
        studentsCsvText: 'Name,ID,Mark,Comment\nAhmed,101,94%,Great work\nFatima,102,88%,Strong effort',
        schoolName: 'Al-Batinah Academy',
        termLabel: 'Fall 2026',
        language: 'en',
        introTemplate: '',
        outputZipName: 'reports.zip',
      },
      () => {},
    );
    expect(Object.keys(unzipSync(new Uint8Array(rcZip[0]?.buffer ?? new ArrayBuffer(0))))).toHaveLength(2);

    const planPdf = await executeMinistryPlanTemplate(
      {
        tool: 'ministry-plan-template',
        planKind: 'lesson-plan',
        language: 'en',
        schoolName: 'Seeb High School',
        teacherName: 'Jalal',
        subjectName: 'Physics',
        gradeLevel: 'Grade 11',
        unitOrWeekTitle: 'Unit 2 — Motion',
        rows: [{ id: '1', dayOrPhase: 'Warm-up', topic: 'Velocity', objectives: 'Define speed vs velocity', activities: 'Demo', assessment: 'Q&A' }],
        homeworkNote: 'Exercises 1-5 on p.42',
        outputFileName: 'lesson-plan.pdf',
      },
      () => {},
    );
    expect(planPdf[0]?.byteLength).toBeGreaterThan(500);
  });
});
