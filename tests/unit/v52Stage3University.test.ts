import { PDFDocument, PDFName, PDFString, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { evaluateThesisFormatMetrics, executeThesisFormatCheck } from '@core/engines/student/studentRevisionEngine';
import {
  auditAndAnonymizeForPeerReview,
  executeWeeklyReadingPacket,
} from '@core/engines/student/universityCourseworkEngine';
import { extractRootOutlines } from '@core/engines/structural/outlineBuilder';
import { asDocumentId } from '@core/types';
import {
  auditFiguresAndTablesCrossRefs,
  buildItemLevelModerationLog,
  evaluateCloCoverageMatrix,
  exportItemModerationLogCsv,
  parseCloTargetsText,
} from '@core/utils/universityAcademicUtils';

async function makePdfWithText(linesByPage: readonly string[]): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of linesByPage) {
    const p = doc.addPage(PageSizes.A4);
    let y = 760;
    for (const line of text.split('\n')) {
      p.drawText(line, { x: 65, y, size: 12, font });
      y -= 18;
    }
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.2.0 Stage 3 University Research & Lecturer Suite (Suggestions 11–16)', () => {
  it('Suggestion 11: computes CLO Coverage Matrix vs syllabus weights and explicitly flags unmeasured CLOs', () => {
    const targets = parseCloTargetsText('CLO-1:30, CLO-2:40, CLO-3:30');
    expect(targets).toHaveLength(3);

    const matrix = evaluateCloCoverageMatrix(
      [
        { questionId: 'q1', cloCode: 'CLO-1', points: 15 },
        { questionId: 'q2', cloCode: 'CLO-2', points: 35 },
      ],
      targets,
    );
    expect(matrix.totalMeasuredPoints).toBe(50);
    expect(matrix.unmeasuredClos).toEqual(['CLO-3']);
    expect(matrix.rows.find((r) => r.cloCode === 'CLO-1')?.status).toBe('aligned'); // 30% vs 30%
    expect(matrix.rows.find((r) => r.cloCode === 'CLO-2')?.status).toBe('over-represented'); // 70% vs 40%
    expect(matrix.rows.find((r) => r.cloCode === 'CLO-3')?.status).toBe('unmeasured');
  });

  it('Suggestion 12: builds criterion-level Inter-Rater Moderation Log with arbitration reason, approval date, and CSV export', () => {
    const csvA = 'Code,Criterion,Score\nANON-01,Methodology,18\nANON-01,Writing,9\nANON-02,Methodology,15';
    const csvB = 'Code,Criterion,Score\nANON-01,Methodology,13\nANON-01,Writing,9';

    const log = buildItemLevelModerationLog(csvA, csvB, 2, {
      'ANON-01::methodology': {
        agreedScore: 16,
        arbitrationReason: 'Third examiner confirmed experimental controls earned partial credit',
        approvedDateIso: '2026-12-19',
        arbitratorName: 'Dr. Chair',
      },
    });
    expect(log.totalItems).toBe(3);
    expect(log.discrepancyCount).toBe(2); // ANON-01::methodology (diff 5) + ANON-02::methodology (missing-b)
    expect(log.resolvedCount).toBe(1);
    expect(log.unresolvedCount).toBe(1);

    const csv = exportItemModerationLogCsv(log);
    expect(csv).toContain('Third examiner confirmed');
    expect(csv).toContain('2026-12-19');
    expect(csv).toContain('missing-b');
  });

  it('Suggestion 13: builds Weekly Reading Packet sorted by Week with nested week bookmarks, source, orig pages & permission', async () => {
    const bufW2 = await makePdfWithText(['Reading B (Week 2)']);
    const bufW1 = await makePdfWithText(['Reading A (Week 1)']);
    const idW2 = asDocumentId('wk2-doc');
    const idW1 = asDocumentId('wk1-doc');

    const res = await executeWeeklyReadingPacket(
      {
        courseTitle: 'MECH 410 Advanced Thermo',
        term: 'Fall 2026',
        lecturerName: 'Dr. Al-Kindi',
        excerpts: [
          {
            id: 'e2',
            weekNumber: 2,
            weekTitle: 'Entropy & Second Law',
            readingTitle: 'Carnot Efficiency Notes',
            documentId: idW2,
            sourceCitation: 'Cengel (2023), Ch. 6',
            originalPageRange: 'pp. 280–295',
            usagePermission: 'Fair Use — Course Enrolled Only',
          },
          {
            id: 'e1',
            weekNumber: 1,
            weekTitle: 'First Law Foundations',
            readingTitle: 'Energy Conservation Primer',
            documentId: idW1,
            sourceCitation: 'Moran (2022), Ch. 2',
            originalPageRange: 'pp. 40–52',
            usagePermission: 'Open Access CC-BY 4.0',
          },
        ],
        outputFileName: 'weekly-readings.pdf',
      },
      { [idW2]: bufW2, [idW1]: bufW1 },
      () => {},
    );

    expect(res.weekCount).toBe(2);
    expect(res.totalPages).toBe(5); // 1 TOC + 2 Week dividers + 2 reading pages
    const outDoc = await PDFDocument.load(new Uint8Array(res.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    const outlines = extractRootOutlines(outDoc);
    expect(outlines).toHaveLength(2);
    // Sorted by Week 1 first even though Week 2 was passed first!
    expect(outlines[0]?.title).toContain('Week 1');
    expect(outlines[0]?.children?.[0]?.title).toContain('Energy Conservation Primer');
    expect(outlines[1]?.title).toContain('Week 2');
  });

  it('Suggestion 14: audits & scrubs metadata + comment authors for Double-Blind Peer Review and lists unverified items', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage(PageSizes.A4);
    p.drawText('Submitted by Dr. Ahmed Al-Harthi for double-blind review.', { x: 48, y: 760, size: 12, font });
    doc.setAuthor('Dr. Ahmed Al-Harthi');
    // Add a PDF Text annotation with author tag /T
    const annot = doc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Text'),
      Rect: [40, 700, 60, 720],
      T: PDFString.of('Ahmed Al-Harthi'),
      Contents: PDFString.of('Check equation 3 before submission'),
    });
    p.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(annot)]));
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const res = await auditAndAnonymizeForPeerReview(copy.buffer, ['Ahmed Al-Harthi'], 'blind-paper.pdf');
    expect(res.report.findings.some((f) => f.location === 'metadata' && f.autoScrubbed)).toBe(true);
    expect(res.report.findings.some((f) => f.location === 'annotation-author' && f.autoScrubbed)).toBe(true);
    expect(res.report.findings.some((f) => f.location === 'page-text' && !f.autoScrubbed)).toBe(true);
    expect(res.report.unverifiedItems.length).toBeGreaterThan(0);

    // Confirm scrubbed PDF removed /Info author & comment author
    const outDoc = await PDFDocument.load(new Uint8Array(res.artifacts[0]?.buffer ?? new ArrayBuffer(0)), { updateMetadata: false });
    expect(outDoc.getAuthor() ?? '').toBe('');
    const outText = new TextDecoder('latin1').decode(new Uint8Array(res.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(outText).not.toContain('(Ahmed Al-Harthi)');
  });

  it('Suggestion 15: honors dated Faculty Standards JSON (name, version, date, custom tolerances) inside Thesis Format Report', async () => {
    const customRules = {
      minMarginMm: 25,
      minFontSizePt: 12,
      maxFontSizePt: 12,
      minLineSpacingRatio: 1.5,
      regulationName: 'College of Engineering Graduate Regulations',
      regulationVersion: 'v2026.2',
      effectiveDateIso: '2026-09-01',
      marginToleranceMm: 0.5,
      fontTolerancePt: 0.2,
      lineSpacingTolerance: 0.05,
    };
    const metric = evaluateThesisFormatMetrics(24.7, 12, 1.48, customRules);
    expect(metric.status).toBe('compliant-within-tolerance');
    expect(metric.tolerancesApplied.marginMm).toBe(0.5);

    const buf = await makePdfWithText(['Chapter 1 Introduction\nThis is a thesis paragraph line one\nThis is a thesis paragraph line two']);
    const id = asDocumentId('thesis-fac');
    const res = await executeThesisFormatCheck(
      { tool: 'thesis-format-check', documentId: id, rules: customRules, outputBaseName: 'thesis' },
      { [id]: buf },
      () => {},
    );
    expect(res.extractedText).toContain('College of Engineering Graduate Regulations');
    expect(res.extractedText).toContain('v2026.2');
    expect(res.extractedText).toContain('2026-09-01');
  });

  it('Suggestion 16: audits Figures & Tables captions, lists, and Arabic/English in-text refs and suggests probable page numbers', () => {
    const pages = [
      'List of Figures\nFigure 1: System Diagram ....... 4\nList of Tables\nجدول 1: النتائج ....... 3',
      'As shown in Figure 1 and Figure 2, performance rises sharply.\nكما يظهر في جدول 1، ارتفعت الدقة.',
      'Figure 1: System Diagram\nجدول 1: ملخص النتائج التجريبية',
      'Figure 3: Final Comparison',
    ];
    const report = auditFiguresAndTablesCrossRefs(pages);
    expect(report.clean).toBe(false);
    // Figure 1 is listed on p.4 but captioned on p.3 -> list-page-mismatch with suggested p.3
    const mismatch = report.issues.find((i) => i.issueKind === 'list-page-mismatch' && i.numberLabel === '1');
    expect(mismatch?.suggestedPageNumber1).toBe(3);
    // Figure 2 cited on p.2 with no caption -> cited-but-missing-caption suggesting p.2
    const missingCap = report.issues.find((i) => i.issueKind === 'cited-but-missing-caption' && i.numberLabel === '2');
    expect(missingCap?.suggestedPageNumber1).toBe(2);
    // Figure 3 uncited and missing from list + numbering gap at Figure 2
    expect(report.issues.some((i) => i.issueKind === 'numbering-gap' && i.numberLabel === '2')).toBe(true);
    expect(report.issues.some((i) => i.issueKind === 'uncited-caption' && i.numberLabel === '3')).toBe(true);
  });
});
