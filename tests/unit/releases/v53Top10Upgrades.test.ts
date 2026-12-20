import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PDFRawStream, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeGrayscalePdf } from '@core/engines/everyday/everydayEngine';
import { generateRemedialWorksheetPdf } from '@core/engines/teacher/remedialWorksheetEngine';
import { asDocumentId } from '@core/types';
import {
  calculateBookSpineWidthMm,
  computeReceiptExpenseVatSummary,
  detectIncrementalRevealSlides,
  exportReceiptsVatSummaryCsv,
  getPreflightFixBridge,
  rankLowestScoringOmrQuestions,
} from '@core/utils/top10UpgradesUtils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.3.0 Top 10 High-Impact Upgrades Suite', () => {
  it('Top 10 #1, #8, #9: ships collapsible upload strip, multi-file order strip, and folded sub-tool breadcrumbs in App.tsx', () => {
    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    expect(appSrc).toContain('compact-upload-strip');
    expect(appSrc).toContain('multi-file-order-strip');
    expect(appSrc).toContain('subtool-breadcrumb-bar');
  });

  it('Top 10 #2: maps preflight warnings directly to fixing tools', () => {
    expect(getPreflightFixBridge('MIXED_PAGE_SIZES')?.targetTool).toBe('normalize-pages');
    expect(getPreflightFixBridge('FILE_TOO_LARGE')?.targetTool).toBe('compress-target-size');
    expect(getPreflightFixBridge('LOW_DPI_IMAGES')?.targetTool).toBe('low-res-map');
    expect(getPreflightFixBridge('UNEMBEDDED_FONTS')?.targetTool).toBe('font-inspector');
    expect(getPreflightFixBridge('PAGE_SIZES_UNIFORM')).toBeNull();
  });

  it('Top 10 #3: exposes auto-split fallback on target-size compression when cap cannot be met', () => {
    const acadSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/core/engines/campus/academicEngine.ts'), 'utf8');
    expect(acadSrc).toContain('autoSplitOnCapMiss');
    const rcSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ResultCard.tsx'), 'utf8');
    expect(rcSrc).toContain("onJumpToFixTool('split-by-size')");
  });

  it('Top 10 #4: collapses incremental PowerPoint reveal slides down to the final completed slide', () => {
    const slides = [
      'Chapter 3 Thermodynamics First Law',
      'Chapter 3 Thermodynamics First Law Conservation of Energy',
      'Chapter 3 Thermodynamics First Law Conservation of Energy Work and Heat Transfer',
      'Chapter 4 Entropy and Carnot Cycle Efficiency',
    ];
    const plan = detectIncrementalRevealSlides(slides);
    expect(plan.droppedIndices0).toEqual([0, 1]);
    expect(plan.keptIndices0).toEqual([2, 3]);
    expect(plan.savingsPercent).toBe(50);
  });

  it('Top 10 #5: calculates multi-receipt VAT totals (3-decimal OMR & 2-decimal USD) and exports Excel-ready CSV', () => {
    const receipts = [
      { storeName: 'Muscat Books', fileName: 'r1.jpg', purchaseDate: '2026-12-18', amountText: '10.500 OMR' },
      { storeName: 'Seeb Stationery', fileName: 'r2.jpg', purchaseDate: '2026-12-19', amountText: '21.000 OMR' },
    ];
    const inc = computeReceiptExpenseVatSummary(receipts, 5, 'inclusive');
    expect(inc.rows[0]?.currency).toBe('OMR');
    expect(inc.rows[0]?.grandTotal).toBe(31.5);
    expect(inc.rows[0]?.subtotal).toBe(30);
    expect(inc.rows[0]?.vatAmount).toBe(1.5);

    const exc = computeReceiptExpenseVatSummary(receipts, 5, 'exclusive');
    expect(exc.rows[0]?.subtotal).toBe(31.5);
    expect(exc.rows[0]?.vatAmount).toBe(1.575);
    expect(exc.rows[0]?.grandTotal).toBe(33.075);

    const csv = exportReceiptsVatSummaryCsv(receipts, 5, 'inclusive');
    expect(csv).toContain('Subtotal,VAT,Grand_Total');
    expect(csv).toContain('30.000,1.500,31.500');
  });

  it('Top 10 #6: ranks 3 lowest-scoring OMR questions and generates a printable Remedial Revision Worksheet PDF', async () => {
    const omrCsv = [
      'Student,Q1,Q2,Q3,Q4,Q5',
      'Ali,1,0,0,1,0',
      'Sara,1,0,1,1,0',
      'Omar,1,0,0,0,0',
    ].join('\n');
    const lowest = rankLowestScoringOmrQuestions(omrCsv, 3);
    expect(lowest).toHaveLength(3);
    // Q2 (100% miss), Q5 (100% miss), Q3 (67% miss)
    expect(lowest.map((q) => q.questionNumber1)).toEqual([2, 5, 3]);

    const worksheet = await generateRemedialWorksheetPdf({
      title: 'Thermodynamics Remedial Sheet',
      courseCode: 'MECH310',
      lowestQuestions: lowest,
      questionBank: [
        { id: 'q1', topic: 'Basics', difficulty: 'easy', points: 5, promptText: 'Define enthalpy.', answerKey: 'H = U + PV' },
        { id: 'q2', topic: 'Second Law', difficulty: 'hard', points: 10, promptText: 'Derive Carnot efficiency.', answerKey: '1 - Tc/Th' },
      ],
      direction: 'ltr',
      includeAnswerKeyPage: true,
    });
    expect(worksheet.matchedCount).toBe(1);
    expect(worksheet.selectedQuestionNumbers).toEqual([2, 5, 3]);
    const pdf = await PDFDocument.load(new Uint8Array(worksheet.artifact.buffer));
    expect(pdf.getPageCount()).toBe(2); // Worksheet + Teacher Model Key
  });

  it('Top 10 #7: produces true single-channel DeviceGray (K-only) Image XObjects in Grayscale PDF', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage(PageSizes.A4);
    p.drawText('True K-Channel Press Text', { x: 48, y: 760, size: 16, font });
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const id = asDocumentId('gray-k');

    const out = await executeGrayscalePdf(
      { tool: 'grayscale-pdf', documentId: id, dpi: 110, trueKBlackOnly: true, outputFileName: 'k-only.pdf' },
      { [id]: copy.buffer },
      () => {},
    );
    const outDoc = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    const imgColorSpaces: string[] = [];
    for (const [, obj] of outDoc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
        const cs = obj.dict.get(PDFName.of('ColorSpace'));
        if (cs instanceof PDFName) imgColorSpaces.push(cs.decodeText());
      }
    }
    expect(imgColorSpaces.length).toBeGreaterThan(0);
    expect(imgColorSpaces.every((cs) => cs === 'DeviceGray')).toBe(true);
  });

  it('Top 10 #10: calculates book spine width in mm from page count and paper GSM caliper', () => {
    // 200 pages = 100 leaves * 0.105 mm (80 gsm uncoated) + 0.8 mm cover board = 11.3 mm
    const spine80 = calculateBookSpineWidthMm(200, 'uncoated-80', 0.4);
    expect(spine80.leafCount).toBe(100);
    expect(spine80.textBlockMm).toBe(10.5);
    expect(spine80.totalSpineMm).toBe(11.3);

    const spineCream = calculateBookSpineWidthMm(200, 'cream-90', 0.4);
    expect(spineCream.totalSpineMm).toBeGreaterThan(spine80.totalSpineMm);
  });
});
