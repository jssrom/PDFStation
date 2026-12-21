import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PDFNumber, PDFString, PageSizes } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  auditBrochureFoldLayout,
  auditDielineSafeZoneProximity,
  auditQrBarcodePrintQuality,
  computeBookSpineDimensionsMm,
  computeColourVsGrayscalePrintQuote,
  exportClientMockupPreviewPdf,
  exportSocialMediaPresetPdf,
  generateBookSpineCoverTemplatePdf,
  inventoryAndMergeSpotColours,
  lintArabicTypographyAndDigits,
  simulateColourBlindnessRgba,
} from '@core/engines/designer/designerChecksAndExportsEngine';
import { analyzeArabicPassageReadability, buildArabicLetterFourForms, generateArabicHandwritingSheetPdf } from '@core/engines/teacher/arabicLiteracyEngine';
import { buildExamTimetableIcsArtifact, exportTickedRubricChecklistReceipt, extractRubricChecklistFromText, parseExamTimetableRows } from '@core/engines/student/examTimetableAndRubricEngine';
import { computeOmrItemAnalysis, prepareDoubleBlindManuscriptPdf } from '@core/engines/teacher/lecturerReviewEngine';
import { inspectPdfSafetyTrafficLight, searchNormalizedPagesInMemory } from '@core/engines/everyday/pdfSafetyAndSearchEngine';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';
import { NESTED_DRAWER_DIRECTORY } from '@core/utils/uxPolishBatch1Utils';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const BUNDLED_FONT_PATH = path.join(REPO_ROOT, 'public/fonts/DejaVuSans-ArabicLatin.ttf');

afterEach(() => {
  setBundledArabicFontBytesForTesting(null);
});

describe('v5.7.0 Phase 5 — 18 Role-Based Everyday, Student, Teacher, Lecturer & Designer Features', () => {
  it('Normal User #1 & #2: traffic-light PDF safety audit (spoofed link -> RED) & multi-PDF Arabic-aware search', async () => {
    const doc = await PDFDocument.create();
    const pg = doc.addPage(PageSizes.A4);
    const spoofLink = doc.context.register(
      doc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: [20, 700, 200, 720],
        Contents: PDFString.of('https://bankmuscat.com/login'),
        A: { S: PDFName.of('URI'), URI: PDFString.of('https://evil-phish.example/steal') },
      }),
    );
    pg.node.set(PDFName.of('Annots'), doc.context.obj([spoofLink]));
    const raw = await doc.save();
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);

    const report = await inspectPdfSafetyTrafficLight(copy.buffer, 'whatsapp-invoice.pdf');
    expect(report.verdict).toBe('red');
    expect(report.spoofedLinkCount).toBe(1);
    expect(report.links[0]?.isSpoofedMismatch).toBe(true);

    const hits = searchNormalizedPagesInMemory(
      [
        { fileName: 'notice1.pdf', pageTexts: ['إِعْلَانُ المَدْرَسَةِ — الطَّالِبُ أَحْمَدُ البَـلُوشِيّ'] },
        { fileName: 'notice2.pdf', pageTexts: ['جدول المحاضرات الأسبوعي'] },
      ],
      'المدرسه البلوشي',
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.fileName).toBe('notice1.pdf');
  });

  it('Student #1 & #2: Exam timetable -> .ics with 24h alarm & Rubric -> ticked submission checklist', () => {
    const events = parseExamTimetableRows('COMP2101 | 2026/12/28 | 09:00 | Hall B-204\nMATH1040 | 30/12/2026 | 11:30 | Room A-102');
    expect(events).toHaveLength(2);
    expect(events[0]?.dateIso).toBe('2026-12-28');
    expect(events[1]?.dateIso).toBe('2026-12-30');

    const ics = buildExamTimetableIcsArtifact(events, 'finals');
    const icsText = new TextDecoder('utf-8').decode(new Uint8Array(ics.buffer));
    expect(icsText).toContain('BEGIN:VCALENDAR');
    expect(icsText).toContain('TRIGGER:-P1D');
    expect(icsText).toContain('DTSTART:20261228T090000');

    const rubric = extractRubricChecklistFromText('1. Clear methodology (40%)\n2. APA 7 references (60%)');
    expect(rubric).toHaveLength(2);
    const ticked = rubric.map((r, i) => (i === 0 ? { ...r, checked: true } : r));
    const receipt = exportTickedRubricChecklistReceipt(ticked, 'Thesis Draft', 'abc12345');
    const receiptText = new TextDecoder('utf-8').decode(new Uint8Array(receipt.buffer));
    expect(receiptText).toContain('Completed: **1 / 2**');
    expect(receiptText).toContain('abc12345');
  });

  it('Teacher #1 & #2 & Lecturer #1 & #2: Arabic handwriting sheets, readability meter, double-blind prep & OMR item analysis', async () => {
    const forms = buildArabicLetterFourForms('س');
    expect(forms).toEqual({ base: 'س', isolated: 'س', initial: 'سـ', medial: 'ـسـ', final: 'ـس' });

    const fontBuf = fs.readFileSync(BUNDLED_FONT_PATH);
    const fCopy = new Uint8Array(fontBuf.byteLength);
    fCopy.set(fontBuf);
    setBundledArabicFontBytesForTesting(fCopy.buffer);

    const sheet = await generateArabicHandwritingSheetPdf({ wordsOrLetters: ['ب', 'س', 'مدرسة'], scriptStyle: 'naskh' });
    const sheetDoc = await PDFDocument.load(new Uint8Array(sheet.buffer));
    expect(sheetDoc.getPageCount()).toBe(1);

    const easy = analyzeArabicPassageReadability('ذهب الولد إلى البيت. أكل الطعام ونام.');
    const hard = analyzeArabicPassageReadability(
      'تستوجب الاستراتيجيات المؤسسية المعاصرة إعادة هيكلة المنظومات التكنولوجية والبيروقراطية المتشابكة استناداً إلى المنهجيات الإحصائية الاستنتاجية متعددة المتغيرات لتحقيق الاستدامة الاقتصادية والاجتماعية الشاملة.',
    );
    expect(easy.level).toBe('easy');
    expect(hard.level).toBe('hard');

    const msDoc = await PDFDocument.create();
    msDoc.setAuthor('Dr. Jalal Al-Harthi');
    const msPage = msDoc.addPage(PageSizes.A4);
    const cmt = msDoc.context.register(msDoc.context.obj({ Type: PDFName.of('Annot'), Subtype: PDFName.of('Text'), Rect: [10, 10, 30, 30], Contents: PDFString.of('Internal author note') }));
    msPage.node.set(PDFName.of('Annots'), msDoc.context.obj([cmt]));
    const msBytes = await msDoc.save();
    const msCopy = new Uint8Array(msBytes.byteLength);
    msCopy.set(msBytes);

    const blind = await prepareDoubleBlindManuscriptPdf(msCopy.buffer, {
      authorNames: ['Jalal Al-Harthi'],
      affiliations: ['Sultan Qaboos University'],
      outputBaseName: 'paper.pdf',
      extractedPageTexts: ['By Jalal Al-Harthi, Sultan Qaboos University\nAs we previously showed in our previous work...'],
    });
    expect(blind.removedCommentsCount).toBe(1);
    expect(blind.flaggedIdentityMatches.length).toBeGreaterThanOrEqual(2);
    expect(blind.flaggedSelfCitations.length).toBe(1);
    const cleanMs = await PDFDocument.load(new Uint8Array(blind.sanitizedPdf.buffer));
    expect(cleanMs.getAuthor() ?? '').toBe('');

    const omr = computeOmrItemAnalysis(['A', 'B'], [
      ['A', 'B'],
      ['A', 'B'],
      ['A', 'C'],
      ['D', 'C'],
    ]);
    expect(omr.items[0]?.difficultyIndexP).toBe(0.75);
    expect(omr.items[1]?.discriminationIndexD).toBeGreaterThan(0.5);
  });

  it('Designer #1–#10: lints Arabic punctuation, merges duplicate Pantone spots, checks dieline/QR/folds/spine, simulates CVD, counts colour quotes & exports mockups/social presets', async () => {
    const lint = lintArabicTypographyAndDigits('مرحبا, كيف الحال? السنة 2026 و ٢٠٢٦ مع تطويــــل )معكوس(');
    expect(lint.passed).toBe(false);
    expect(lint.issues.map((i) => i.kind)).toEqual(
      expect.arrayContaining(['latin-punctuation-in-arabic', 'mixed-digit-systems', 'excessive-tatweel', 'reversed-brackets']),
    );

    const sDoc = await PDFDocument.create();
    const sp1 = sDoc.addPage(PageSizes.A4);
    const fnDict = sDoc.context.obj({ FunctionType: PDFNumber.of(2), Domain: [0, 1], C0: [0, 0, 0, 0], C1: [1, 0.5, 0, 0], N: PDFNumber.of(1) });
    const cs1 = sDoc.context.obj([PDFName.of('Separation'), PDFName.of('PANTONE 2945 C'), PDFName.of('DeviceCMYK'), fnDict]);
    const cs2 = sDoc.context.obj([PDFName.of('Separation'), PDFName.of('PANTONE 2945 CV'), PDFName.of('DeviceCMYK'), fnDict]);
    sp1.node.set(PDFName.of('Resources'), sDoc.context.obj({ ColorSpace: { CS1: cs1, CS2: cs2 } }));
    const sBytes = await sDoc.save();
    const sCopy = new Uint8Array(sBytes.byteLength);
    sCopy.set(sBytes);

    const spotRes = await inventoryAndMergeSpotColours(sCopy.buffer, true, 'brochure.pdf');
    expect(spotRes.spots).toHaveLength(2);
    expect(spotRes.duplicatePairs).toHaveLength(1);
    expect(spotRes.mergedCount).toBe(1);
    expect(spotRes.cleanedArtifact).toBeDefined();

    const safeRes = auditDielineSafeZoneProximity(
      { label: 'CutContour', xMm: 0, yMm: 0, widthMm: 90, heightMm: 50 },
      [{ label: 'Logo', xMm: 1.5, yMm: 10, widthMm: 20, heightMm: 10 }],
      3,
    );
    expect(safeRes.passed).toBe(false);
    expect(safeRes.violations[0]?.edge).toBe('left');

    const badQr = auditQrBarcodePrintQuality({ kind: 'qr', printedWidthMm: 5, moduleCount: 25, quietZoneMm: 0.2, foregroundHex: '#aaaaaa', backgroundHex: '#ffffff' });
    expect(badQr.passed).toBe(false);
    expect(badQr.issues.length).toBe(3);

    const redPx = new Uint8ClampedArray([255, 0, 0, 255]);
    const sim = simulateColourBlindnessRgba(redPx, 'protanopia');
    expect(sim[0]).toBeLessThan(200);
    expect(sim[1]).toBeGreaterThan(100);

    const mockupArt = await exportClientMockupPreviewPdf(sCopy.buffer, 'book-cover', 'cover');
    expect(mockupArt.byteLength).toBeGreaterThan(500);
    const socialArt = await exportSocialMediaPresetPdf(sCopy.buffer, 'instagram-carousel', true, 'post');
    const socDoc = await PDFDocument.load(new Uint8Array(socialArt.buffer));
    expect(Math.round(socDoc.getPage(0).getWidth())).toBe(540);
    expect(Math.round(socDoc.getPage(0).getHeight())).toBe(675);

    expect(auditBrochureFoldLayout({ foldType: 'tri-fold', sheetWidthMm: 297, panelWidthsMm: [99, 99, 99], isRtlArabic: false }).passed).toBe(false);
    expect(auditBrochureFoldLayout({ foldType: 'tri-fold', sheetWidthMm: 297, panelWidthsMm: [97, 100, 100], isRtlArabic: false }).passed).toBe(true);

    const bwFrame = new Uint8ClampedArray(100 * 4).fill(180);
    const colFrame = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < colFrame.length; i += 4) { colFrame[i] = 220; colFrame[i + 1] = 40; colFrame[i + 2] = 30; colFrame[i + 3] = 255; }
    const quote = computeColourVsGrayscalePrintQuote([bwFrame, colFrame, bwFrame], 0.1, 0.02, 'OMR');
    expect(quote.colourPages).toEqual([2]);
    expect(quote.grayscalePages).toEqual([1, 3]);
    expect(quote.estimatedTotalCost).toBe(0.14);

    const dims = computeBookSpineDimensionsMm({ pageCount: 200, paperCaliperMm: 0.1, trimWidthMm: 148, trimHeightMm: 210, bleedMm: 3, binding: 'paperback', isRtlArabic: true });
    expect(dims.spineWidthMm).toBe(10.6);
    const tmpl = await generateBookSpineCoverTemplatePdf({ pageCount: 200, paperCaliperMm: 0.1, trimWidthMm: 148, trimHeightMm: 210, bleedMm: 3, binding: 'paperback', isRtlArabic: true });
    expect(tmpl.templatePdf.byteLength).toBeGreaterThan(500);

    expect(NESTED_DRAWER_DIRECTORY.length).toBe(47);
  });
});
