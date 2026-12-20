import { PDFDocument, PDFName, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeFormulaIndexPdf } from '@core/engines/student/formulaIndexEngine';
import { executeSafeFormRenewal, executeWalletCardCopy, scanPdfDraftsForSignedCopy } from '@core/engines/everyday/formRenewalAndCopiesEngine';
import { exportMarkingChangeCorrectionSheetPdf } from '@core/engines/teacher/markingCorrectionSheetEngine';
import {
  analyzeAndSortReceiptDates,
  analyzeMisleadingDistractors,
  buildSolutionReplaySteps,
  compareFormEditionsForSafeRenewal,
  markFirstMissedSolutionStep,
  matchAnnotatedSlidesToRevisedDeck,
  moveSolutionDivider,
  reconcileReturnedScriptsBatch,
  simulateMarkingChange,
} from '@core/utils/everydayAndClassroomUtils';

async function makeFormPdf(fields: readonly { readonly name: string; readonly value: string }[]): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(PageSizes.A4);
  const form = doc.getForm();
  fields.forEach((f, idx) => {
    const tf = form.createTextField(f.name);
    if (f.value.length > 0) tf.setText(f.value);
    tf.addToPage(page, { x: 40, y: 740 - idx * 36, width: 200, height: 22 });
  });
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Clip + Draft Stage 3 Roadmap Suite (Items #01–#10)', () => {
  it('#01 Renew a form safely: copies unchanged fields and leaves signatures empty for fresh consent', async () => {
    const comp = compareFormEditionsForSafeRenewal(
      [
        { name: 'FullName', label: 'Full Name', kind: 'text', value: 'Jalal Al-Balushi' },
        { name: 'ApplicantSignature', label: 'Applicant Signature', kind: 'text', value: 'Signed Old' },
      ],
      [
        { name: 'FullName', label: 'Full Name', kind: 'text', value: '' },
        { name: 'ApplicantSignature', label: 'Applicant Signature', kind: 'text', value: '' },
        { name: 'EmergencyPhone', label: 'Emergency Phone', kind: 'text', value: '' },
      ],
    );
    expect(comp.copyableCount).toBe(1);
    expect(comp.signatureClearedCount).toBe(1);
    expect(comp.changedOrNewCount).toBe(1);

    const oldBuf = await makeFormPdf([
      { name: 'FullName', value: 'Jalal Al-Balushi' },
      { name: 'ApplicantSignature', value: 'Old Consent' },
    ]);
    const newBuf = await makeFormPdf([
      { name: 'FullName', value: '' },
      { name: 'ApplicantSignature', value: '' },
    ]);
    const renewed = await executeSafeFormRenewal(oldBuf, newBuf, 'renewed.pdf');
    expect(renewed.copiedFieldsCount).toBe(1);
    const outDoc = await PDFDocument.load(new Uint8Array(renewed.artifact.buffer));
    expect(outDoc.getForm().getTextField('FullName').getText()).toBe('Jalal Al-Balushi');
    expect(outDoc.getForm().getTextField('ApplicantSignature').getText() ?? '').toBe('');
  });

  it('#02 Make a wallet copy: creates a phone-sized card PDF with quiet zone and original reference', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage(PageSizes.A4);
    p.drawText('Flight WY-101 Boarding Pass', { x: 60, y: 740, size: 16, font });
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const out = await executeWalletCardCopy(copy.buffer, {
      pageNumber1: 1,
      quietZoneMm: 8,
      cardTitle: 'Oman Air Pass',
      originalFileName: 'boarding-pass.pdf',
    });
    expect(out.cardWidthMm).toBe(90);
    expect(out.cardHeightMm).toBe(150);
    const cardDoc = await PDFDocument.load(new Uint8Array(out.artifact.buffer));
    expect(cardDoc.getPageCount()).toBe(1);
  });

  it('#03 Sort receipt dates: flags ambiguous 04/05 dates before sorting and accepts explicit resolution', () => {
    const flagged = analyzeAndSortReceiptDates(
      [
        { id: 'r1', label: 'Shop A', rawDate: '04/05/2026' },
        { id: 'r2', label: 'Shop B', rawDate: '2026-03-19' },
        { id: 'r3', label: 'Shop C', rawDate: '28/04/2026' },
      ],
      'dmy',
    );
    expect(flagged.ambiguousCount).toBe(1);
    expect(flagged.readyToSortCleanly).toBe(false);
    expect(flagged.items[0]?.id).toBe('r2');

    const resolved = analyzeAndSortReceiptDates(
      [{ id: 'r1', label: 'Shop A', rawDate: '04/05/2026' }],
      'dmy',
      { r1: '2026-04-05' },
    );
    expect(resolved.ambiguousCount).toBe(0);
    expect(resolved.readyToSortCleanly).toBe(true);
    expect(resolved.items[0]?.proposedIsoDate).toBe('2026-04-05');
  });

  it('#04 Find the signed copy: groups near-identical drafts, flags ink/form diff pages, and includes non-authenticity disclaimer', async () => {
    const buildDraft = async (withInkAnnot: boolean): Promise<ArrayBuffer> => {
      const d = await PDFDocument.create();
      const p1 = d.addPage(PageSizes.A4);
      const p2 = d.addPage(PageSizes.A4);
      const font = await d.embedFont(StandardFonts.Helvetica);
      p1.drawText('Contract Page 1', { x: 40, y: 760, size: 12, font });
      p2.drawText('Contract Page 2 — Signature Line', { x: 40, y: 760, size: 12, font });
      if (withInkAnnot) {
        const inkRef = d.context.register(d.context.obj({ Type: PDFName.of('Annot'), Subtype: PDFName.of('Ink'), Rect: [40, 100, 180, 150] }));
        p2.node.set(PDFName.of('Annots'), d.context.obj([inkRef]));
      }
      const b = await d.save();
      const c = new Uint8Array(b.byteLength);
      c.set(b);
      return c.buffer;
    };

    const groups = await scanPdfDraftsForSignedCopy([
      { id: 'd1', fileName: 'contract-blank.pdf', buffer: await buildDraft(false) },
      { id: 'd2', fileName: 'contract-signed.pdf', buffer: await buildDraft(true) },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.candidateWithMostMarks).toBe('contract-signed.pdf');
    expect(groups[0]?.differingPages1).toEqual([2]);
    expect(groups[0]?.authenticityDisclaimerEn.toLowerCase()).toContain('never prove');
  });

  it('#05, #06, #07 Students: replays solution steps with divider, builds Formula Index PDF with crop, and refreshes lecture notes', async () => {
    // #05 Replay a solution
    let replay = buildSolutionReplaySteps('Step 1\nStep 2\nStep 3');
    expect(replay.revealedCount).toBe(1);
    replay = moveSolutionDivider(replay, 2);
    expect(replay.revealedCount).toBe(2);
    replay = markFirstMissedSolutionStep(replay, 1);
    expect(replay.firstMissedStepIndex0).toBe(1);

    // #06 Build a formula index with preserved equation crop
    const srcDoc = await PDFDocument.create();
    const font = await srcDoc.embedFont(StandardFonts.Helvetica);
    const p = srcDoc.addPage(PageSizes.A4);
    p.drawText('E = m c^2', { x: 80, y: 700, size: 18, font });
    const bytes = await srcDoc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const idxOut = await executeFormulaIndexPdf(
      copy.buffer,
      [{ id: 'f1', box: { pageIndex: 0, xRatio: 0.1, yRatio: 0.1, widthRatio: 0.4, heightRatio: 0.1 }, title: 'Mass-Energy', variablesAndUnits: 'E (J), m (kg), c (m/s)', workedExamplePage1: 1 }],
      'Physics Formulas',
      'formulas.pdf',
    );
    expect(idxOut.entryCount).toBe(1);
    const idxPdf = await PDFDocument.load(new Uint8Array(idxOut.artifact.buffer));
    expect(idxPdf.getPageCount()).toBe(1);

    // #07 Refresh lecture notes
    const transfer = matchAnnotatedSlidesToRevisedDeck(
      ['Introduction to Thermodynamics Laws', 'Carnot Cycle Proof and Steps'],
      [
        { oldSlideNumber1: 1, noteText: 'Exam favorite' },
        { oldSlideNumber1: 2, noteText: 'Check derivation' },
      ],
      ['Cover Slide', 'Introduction to Thermodynamics Laws', 'Updated Carnot Cycle Proof with Examples'],
    );
    expect(transfer.transferred).toHaveLength(1);
    expect(transfer.transferred[0]?.newSlideNumber1).toBe(2);
    expect(transfer.reviewQueue).toHaveLength(1);
    expect(transfer.reviewQueue[0]?.bestCandidateNewSlide1).toBe(3);
  });

  it('#08, #09, #10 Teachers: reconciles returned scripts, flags misleading distractors, simulates second answer & exports dated correction PDF', async () => {
    // #08 Reconcile returned scripts
    const recon = reconcileReturnedScriptsBatch('ANON-001\nANON-002\nANON-003', 'ANON-001\nANON-001\nANON-004');
    expect(recon.readyToMark).toBe(false);
    expect(recon.duplicateCodes).toEqual([{ code: 'ANON-001', count: 2 }]);
    expect(recon.missingCodes).toEqual(['ANON-002', 'ANON-003']);
    expect(recon.unexpectedCodes).toEqual(['ANON-004']);

    // #09 Review misleading questions + #10 Preview marking change
    const csv = [
      'Code,Q1,Q2,Q3',
      'S01,A,C,B',
      'S02,A,C,B',
      'S03,A,B,B',
      'S04,B,D,A',
    ].join('\n');
    const key = '1:A 2:B 3:B';

    const misleading = analyzeMisleadingDistractors(csv, key);
    expect(misleading.some((m) => m.questionNumber1 === 2 && m.misleadingDistractor === 'C')).toBe(true);

    const sim = simulateMarkingChange(csv, key, 2, 'C');
    expect(sim.affectedStudents.map((s) => s.code)).toEqual(['S01', 'S02']);
    expect(sim.meanAfter).toBeGreaterThan(sim.meanBefore);

    const sheet = await exportMarkingChangeCorrectionSheetPdf(sim, 'Both B and C valid', 'PHYS101', 'ltr');
    const sheetDoc = await PDFDocument.load(new Uint8Array(sheet.buffer));
    expect(sheetDoc.getPageCount()).toBe(1);
  });
});
