import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeTargetSizeCompress } from '@core/engines/campus/academicEngine';
import { detectMissingReferencesSection } from '@core/engines/campus/reviewPrivacyEngine';
import {
  auditFamilyPacketsForDuplicates,
  executeFamilyPacketsBundle,
  exportSinglePageQuickShare,
} from '@core/engines/everyday/familyPacketsAndQuickShareEngine';
import {
  buildMistakeReviewSchedule,
  calculatePrintBudgetComparison,
} from '@core/engines/student/revisionPlannerEngine';
import {
  auditExamFormsBalance,
  executeParentFollowUpSheet,
  sanitizeParentSheetAgainstPeerLeak,
} from '@core/engines/teacher/parentFollowUpEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { asDocumentId } from '@core/types';
import {
  addCategorizedSticker,
  DEFAULT_CATEGORIZED_STICKERS,
  getTopClassErrors,
  recordStickerUsage,
} from '@core/utils/commentBankStore';
import {
  buildEmptyPacketTemplate,
  computePacketRenewalDiff,
  instantiateTemplateAsEmptySlots,
} from '@core/utils/packetTemplateStore';

async function makeSimplePdf(pageTexts: readonly string[]): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const txt of pageTexts) {
    const p = doc.addPage(PageSizes.A4);
    p.drawText(txt, { x: 48, y: 760, size: 14, font });
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.2.0 Stage 2 Everyday, Student & Teacher Features Suite (Suggestions 01–10)', () => {
  it('Suggestion 01: Dual Export ships both portal-cap send copy and high-res archive copy', async () => {
    const buf = await makeSimplePdf(['Official Certificate Page 1']);
    const id = asDocumentId('dual-doc');
    const res = await executeTargetSizeCompress(
      {
        tool: 'compress-target-size',
        documentId: id,
        targetMaxBytes: 2_000_000,
        stripMetadata: true,
        includeArchiveCopy: true,
        outputFileName: 'under-2mb-cert.pdf',
      },
      { [id]: buf },
      () => {},
    );
    expect(res.artifacts).toHaveLength(2);
    expect(res.artifacts[0]?.fileName).toBe('under-2mb-cert.pdf');
    expect(res.artifacts[1]?.fileName).toBe('archive-hq-cert.pdf');
    expect(res.artifacts[1]?.byteLength).toBe(buf.byteLength);
  });

  it('Suggestion 02: Family Packets flags duplicate Civil IDs (Arabic/Western digits) and byte-identical files across members', async () => {
    const pdfA = await makeSimplePdf(['Passport Copy A']);
    const pdfB = new Uint8Array(pdfA).slice().buffer; // identical bytes uploaded separately
    const idA = asDocumentId('doc-a');
    const idB = asDocumentId('doc-b');

    const audit = await auditFamilyPacketsForDuplicates(
      [
        { memberId: 'm1', memberName: 'Ahmed', nationalOrCivilId: '١٢٣٤٥٦٧٨', docIds: [idA] },
        { memberId: 'm2', memberName: 'Sara', nationalOrCivilId: '1234-5678', docIds: [idB] },
      ],
      { [idA]: pdfA, [idB]: pdfB },
    );
    expect(audit.hasDuplicates).toBe(true);
    expect(audit.duplicates.some((d) => d.kind === 'duplicate-civil-id')).toBe(true);
    expect(audit.duplicates.some((d) => d.kind === 'identical-file-hash')).toBe(true);

    const bundle = await executeFamilyPacketsBundle(
      [
        { memberId: 'm1', memberName: 'Ahmed', nationalOrCivilId: '11122233', docIds: [idA] },
        { memberId: 'm2', memberName: 'Sara', nationalOrCivilId: '44455566', docIds: [idB] },
      ],
      { [idA]: pdfA, [idB]: pdfB },
      'family-packets.zip',
      () => {},
    );
    const entries = Object.keys(unzipSync(new Uint8Array(bundle.artifacts[0]?.buffer ?? new ArrayBuffer(0))));
    expect(entries).toContain('00_FAMILY_PACKETS_AUDIT.md');
    expect(entries.some((e) => e.includes('Ahmed_packet.pdf'))).toBe(true);
    expect(entries.some((e) => e.includes('Sara_packet.pdf'))).toBe(true);
  });

  it('Suggestion 03: saves empty transaction packet templates and highlights replaced documents on renewal', () => {
    const docOld = asDocumentId('old-id');
    const docNew = asDocumentId('new-id');
    const docCv = asDocumentId('cv-doc');

    const prevSlots = [
      { id: 's1', label: 'CV', required: true, assignedDocId: docCv },
      { id: 's2', label: 'National ID', required: true, assignedDocId: docOld },
    ];
    const emptyTpl = buildEmptyPacketTemplate('Job Application', prevSlots);
    const instantiated = instantiateTemplateAsEmptySlots(emptyTpl);
    expect(instantiated.every((s) => s.assignedDocId === null)).toBe(true);

    const updatedSlots = [
      { id: 's1', label: 'CV', required: true, assignedDocId: docCv },
      { id: 's2', label: 'National ID', required: true, assignedDocId: docNew },
    ];
    const diff = computePacketRenewalDiff(prevSlots, updatedSlots, {
      [docCv]: { fileName: 'cv.pdf', pageCount: 2, fileSizeBytes: 50_000 },
      [docOld]: { fileName: 'id-2024.pdf', pageCount: 1, fileSizeBytes: 30_000 },
      [docNew]: { fileName: 'id-2026.pdf', pageCount: 2, fileSizeBytes: 42_000 },
    });
    expect(diff.changedCount).toBe(1);
    const replaced = diff.items.find((i) => i.slotId === 's2');
    expect(replaced?.status).toBe('replaced');
    expect(replaced?.previousFileName).toBe('id-2024.pdf');
    expect(replaced?.newFileName).toBe('id-2026.pdf');
    expect(replaced?.pageDelta).toBe(1);
  });

  it('Suggestion 04: quick-shares a single page directly as PDF or PNG with explicit doc name & page number confirmation', async () => {
    const buf = await makeSimplePdf(['Page One', 'Urgent Page Two']);
    const pdfShare = await exportSinglePageQuickShare(buf, 1, 'pdf', 'contract-2026.pdf');
    expect(pdfShare.pageNumber1).toBe(2);
    expect(pdfShare.confirmLabelEn).toContain('Page 2');
    expect(pdfShare.confirmLabelEn).toContain('contract-2026.pdf');
    expect(pdfShare.artifact.mimeType).toBe('application/pdf');

    const pngShare = await exportSinglePageQuickShare(buf, 1, 'png', 'contract-2026.pdf');
    expect(pngShare.artifact.mimeType).toBe('image/png');
    expect(pngShare.artifact.byteLength).toBeGreaterThan(100);
    expect(pngShare.confirmLabelAr).toContain('صفحة 2');
  });

  it('Suggestion 05 & Suggestion 06: builds mistake-only tomorrow/+1-week review plan and compares 2/4/6-up print budgets', () => {
    const sched = buildMistakeReviewSchedule(
      [
        { id: 'q1', label: 'Thermodynamics Q1', sourcePageNumber1: 4, missed: false },
        { id: 'q2', label: 'Entropy Q2', sourcePageNumber1: 9, missed: true, note: 'Check units' },
        { id: 'q3', label: 'Carnot Cycle Q3', sourcePageNumber1: 12, missed: true },
      ],
      '2026-12-19',
    );
    expect(sched.missedCount).toBe(2);
    expect(sched.tomorrowIso).toBe('2026-12-20');
    expect(sched.oneWeekIso).toBe('2026-12-26');
    expect(sched.entries.map((e) => e.sourcePageNumber1)).toEqual([9, 12]);
    expect(sched.markdownReport).not.toContain('Thermodynamics Q1');

    const budgetRows = calculatePrintBudgetComparison({
      totalPages: 48,
      pricePerSheet: 0.05,
      budgetLimit: 0.4,
      doubleSided: true,
      baseFontPt: 14,
    });
    expect(budgetRows).toHaveLength(3);
    // 2-up duplex: 24 faces = 12 sheets * 0.05 = 0.60 (over 0.40)
    expect(budgetRows[0]?.physicalSheets).toBe(12);
    expect(budgetRows[0]?.withinBudget).toBe(false);
    // 4-up duplex: 12 faces = 6 sheets * 0.05 = 0.30 (within 0.40)
    expect(budgetRows[1]?.physicalSheets).toBe(6);
    expect(budgetRows[1]?.withinBudget).toBe(true);
    expect(budgetRows[2]?.readability).toBe('tiny-warning');
  });

  it('Suggestion 07: alerts when References / المراجع existed in Draft A and disappeared in Final Submission', () => {
    const missing = detectMissingReferencesSection(
      ['المقدمة', 'النتائج', 'قائمة المراجع\n1. المرجع الأول'],
      ['المقدمة', 'النتائج'],
    );
    expect(missing.referencesMissingAlert).toBe(true);
    expect(missing.draftARefPages).toEqual([3]);

    const intact = detectMissingReferencesSection(
      ['Intro', 'References\n[1] Smith 2025'],
      ['Intro', 'Discussion', 'References\n[1] Smith 2025'],
    );
    expect(intact.referencesMissingAlert).toBe(false);
  });

  it('Suggestion 08 (Review Teacher Acceptance Test): catches two exam forms with identical total marks but intentionally different difficulty/topic distribution', () => {
    const formA = {
      formName: 'Form A',
      questions: [
        { id: '1', topic: 'Algebra', difficulty: 'easy' as const, points: 10 },
        { id: '2', topic: 'Geometry', difficulty: 'hard' as const, points: 10 },
      ],
    };
    const formB = {
      formName: 'Form B',
      questions: [
        { id: '1', topic: 'Algebra', difficulty: 'easy' as const, points: 20 }, // Same total 20 pts, different distribution!
      ],
    };
    const report = auditExamFormsBalance([formA, formB]);
    expect(report.totalMarksMismatch).toBe(false);
    expect(report.balanced).toBe(false);
    expect(report.difficultyMismatch).toBe(true);
    expect(report.topicMismatch).toBe(true);
    expect(report.discrepancies.length).toBeGreaterThanOrEqual(2);
  });

  it('Suggestion 09: categorizes Arabic feedback stickers by skill and ranks most repeated class errors', () => {
    let bank = addCategorizedSticker(DEFAULT_CATEGORIZED_STICKERS, 'نسيان تحويل السنتيمتر إلى متر', 'accuracy');
    const target = bank.find((s) => s.text.includes('السنتيمتر'));
    expect(target).toBeDefined();
    if (target !== undefined) {
      bank = recordStickerUsage(bank, target.id);
      bank = recordStickerUsage(bank, target.id);
      bank = recordStickerUsage(bank, target.id);
    }
    // Praise sticker used 5 times must NOT pollute the class error tally!
    const praise = bank.find((s) => s.skillCategory === 'praise');
    if (praise !== undefined) {
      for (let i = 0; i < 5; i += 1) bank = recordStickerUsage(bank, praise.id);
    }
    const topErrors = getTopClassErrors(bank, 3);
    expect(topErrors[0]?.text).toContain('السنتيمتر');
    expect(topErrors[0]?.usageCount).toBe(3);
    expect(topErrors.every((e) => e.skillCategory !== 'praise')).toBe(true);
  });

  it('Suggestion 10 (Review Teacher Acceptance Test): ensures Parent Follow-up Sheet contains strictly ONE student and strips peer rankings', async () => {
    // Strips peer-ranking lines automatically
    const sanitized = sanitizeParentSheetAgainstPeerLeak(
      ['Student: Ahmed', 'Score: 18/20', 'Class Rank #3 (Class average: 15/20)', 'Home step: Practice fractions'],
      'Ahmed',
      ['Fatima', 'Khalid'],
    );
    expect(sanitized.strippedPeerRankLines).toBe(1);
    expect(sanitized.cleanLines.join('\n')).not.toContain('Rank');

    // Blocks export if another student's name leaks into the note!
    expect(() =>
      sanitizeParentSheetAgainstPeerLeak(['Student: Ahmed scored higher than Fatima'], 'Ahmed', ['Fatima', 'Khalid']),
    ).toThrow(PdfToolboxDomainError);

    const out = await executeParentFollowUpSheet({
      schoolName: 'Seeb Model School',
      studentName: 'Ahmed Al-Harthi',
      studentId: '1042',
      subject: 'Mathematics',
      scoreLabel: '18 / 20',
      skillExamples: ['Solved linear equations accurately'],
      homePracticeStep: 'Complete 3 word problems together this week',
      teacherNote: 'Great focus in class.',
      language: 'en',
      otherClassStudentNames: ['Fatima Al-Balushi', 'Khalid Al-Siyabi'],
    });
    expect(out.artifacts).toHaveLength(2);
    expect(out.plainTextSummary).toContain('Ahmed Al-Harthi');
    expect(out.plainTextSummary).not.toContain('Fatima');
    expect(out.plainTextSummary).not.toContain('Khalid');
  });
});
