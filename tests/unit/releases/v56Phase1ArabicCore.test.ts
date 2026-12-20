import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PDFString, PageSizes } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { runArabicRepairPipeline } from '@core/engines/arabic/arabicRepairPipeline';
import {
  assessTextLayerHealth,
  cleanArabicExtractedText,
  countNormalizedWords,
  detectChapterHeadingsFromPageItems,
  repairAppleLigatureTranspositions,
} from '@core/engines/arabic/arabicTextCore';
import { executeMixedNumbering } from '@core/engines/campus/academicEngine';
import { clusterTextItemsToCsvRows } from '@core/engines/campus/extractionEngine';
import { executeQuickStamp } from '@core/engines/everyday/everydayEngine';
import { executeFixTypo } from '@core/engines/everyday/normalUserToolsEngine';
import {
  computeCenteredDiagonalOrigin,
  executeWatermarkAndNumbering,
} from '@core/engines/structural/arabicWatermarkEngine';
import { executeHighlightsToNotes } from '@core/engines/student/studentAndBatchEngine';
import type { PdfJsTextItem, PdfJsViewport } from '@core/rendering/pdfjsLoader';
import { asDocumentId } from '@core/types';
import { findNormalizedRedactionMatches } from '@core/utils/arabicSearchIndex';
import {
  setBundledArabicFontBytesForTesting,
  setSessionArabicVectorFont,
} from '@core/utils/localArabicFontLoader';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const BUNDLED_FONT_PATH = path.join(REPO_ROOT, 'public/fonts/DejaVuSans-ArabicLatin.ttf');

function loadBundledFontBuffer(): ArrayBuffer {
  const buf = fs.readFileSync(BUNDLED_FONT_PATH);
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return copy.buffer;
}

const MOCK_VP: PdfJsViewport = {
  width: 595,
  height: 842,
  convertToViewportRectangle: ([x0, y0, x1, y1]) => [x0, 842 - y1, x1, 842 - y0],
};

afterEach(() => {
  setBundledArabicFontBytesForTesting(null);
  setSessionArabicVectorFont(null, null);
});

describe('v5.6.0 Phase 1 — Shared Arabic Text Core, Default Embedded Font & Honest Verification', () => {
  it('Critical #1: matches split Chrome/LibreOffice presentation-form glyphs, diacritics, and Apple ligatures with per-term counts', () => {
    const items: PdfJsTextItem[] = [
      { str: '\uFE8D', width: 5, transform: [12, 0, 0, 12, 460, 740] },
      { str: '\uFEDF', width: 5, transform: [12, 0, 0, 12, 452, 740] },
      { str: '\uFE92', width: 5, transform: [12, 0, 0, 12, 444, 740] },
      { str: '\uFEE0', width: 5, transform: [12, 0, 0, 12, 436, 740] },
      { str: '\uFEEE', width: 5, transform: [12, 0, 0, 12, 428, 740] },
      { str: '\uFEB7', width: 6, transform: [12, 0, 0, 12, 419, 740] },
      { str: '\uFEF2', width: 6, transform: [12, 0, 0, 12, 410, 740] },
      { str: '\u0000سَـرِيّ', width: 28, transform: [12, 0, 0, 12, 340, 740] },
      { str: 'اخلطوط العربية', width: 70, transform: [12, 0, 0, 12, 220, 740] },
    ];

    const res = findNormalizedRedactionMatches(
      items,
      MOCK_VP,
      0,
      ['البلوشي', 'سري', 'الخطوط', 'كلمة_غير_موجودة'],
      false,
    );
    expect(res.termHitsOnPage['البلوشي']).toBeGreaterThanOrEqual(1);
    expect(res.termHitsOnPage['سري']).toBeGreaterThanOrEqual(1);
    expect(res.termHitsOnPage['الخطوط']).toBeGreaterThanOrEqual(1);
    expect(res.termHitsOnPage['كلمة_غير_موجودة']).toBe(0);
    expect(res.boxes.length).toBeGreaterThanOrEqual(3);

    const health = assessTextLayerHealth(items);
    expect(health.isDamagedArabicLayer).toBe(true);
    expect(health.controlCharCount).toBeGreaterThanOrEqual(1);
  });

  it('Critical #6 & Bug #2 & #3: strips NUL/control chars in CSV & Highlights, fixes Apple ligatures, and counts words & headings accurately', async () => {
    const rows = clusterTextItemsToCsvRows([
      { x: 50, y: 700, text: '\u0000٩\u0008٥', width: 20 },
      { x: 250, y: 700, text: '\uFE8D \uFEDF \uFE92 \uFEE0 \uFEEE \uFEB7 \uFEF2\u0000', width: 60 },
    ]);
    expect(rows).toHaveLength(1);
    const joined = rows[0]?.join(',') ?? '';
    expect(joined).not.toContain('\u0000');
    expect(joined).not.toContain('\u0008');
    expect(joined).toContain('البلوشي');

    const hDoc = await PDFDocument.create();
    const hPage = hDoc.addPage(PageSizes.A4);
    const annotRef = hDoc.context.register(
      hDoc.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Highlight'),
        Rect: [20, 20, 200, 40],
        Contents: PDFString.of('Note \u0000 clean text\u0008 ok'),
      }),
    );
    hPage.node.set(PDFName.of('Annots'), hDoc.context.obj([annotRef]));
    const hBytes = await hDoc.save();
    const hCopy = new Uint8Array(hBytes.byteLength);
    hCopy.set(hBytes);
    const hId = asDocumentId('hl-clean');
    const hlOut = await executeHighlightsToNotes(
      { tool: 'highlights-to-notes', documentId: hId, outputBaseName: 'notes' },
      { [hId]: hCopy.buffer },
      () => {},
    );
    expect(hlOut.extractedText).not.toContain('\u0000');
    expect(hlOut.extractedText).not.toContain('\u0008');

    expect(repairAppleLigatureTranspositions('اخلطوط العربية في اجلامعة')).toBe('الخطوط العربية في الجامعة');
    const logicalOut = runArabicRepairPipeline('تقرير الجامعة في الفصل الأول', {
      directionMode: 'auto',
      rejoinSpacedLetters: true,
      stripTatweel: true,
      cleanPunctuationSpacing: true,
      numeralMode: 'keep',
      mergeBrokenParagraphs: false,
    });
    expect(logicalOut.repairedText).toBe('تقرير الجامعة في الفصل الأول');

    const fragmented = 'ت ق ر ي ر  ا ل ج ا م ع ة  ا ل أ و ل';
    expect(countNormalizedWords(fragmented)).toBe(3);

    const pagesItems: PdfJsTextItem[][] = [
      [{ str: 'الفصل 1: المقدمة', width: 120, transform: [18, 0, 0, 18, 300, 760], fontName: 'Cairo-Bold' }],
      [{ str: 'نص عادي طويل في الصفحة الثانية يشرح المنهجية.', width: 200, transform: [11, 0, 0, 11, 200, 700] }],
      [{ str: 'الفصل 2: النتائج والتوصيات', width: 140, transform: [18, 0, 0, 18, 300, 760], fontName: 'Cairo-Bold' }],
    ];
    const headings = detectChapterHeadingsFromPageItems(pagesItems);
    expect(headings.map((h) => h.pageIndex0)).toEqual([0, 2]);
    expect(headings[0]?.title).toContain('الفصل 1');
    expect(cleanArabicExtractedText('\u0000ت ق ر ي ر\u0008')).toBe('تقرير');
  });

  it('Critical #2, Bug #5, Bug #6, Logical #1 & #4: bundled Arabic+Latin font renders Fix-a-Typo, Stamps, Mixed Numbering /PageLabels & centered diagonal watermark', async () => {
    expect(fs.existsSync(BUNDLED_FONT_PATH)).toBe(true);
    const fontBuf = loadBundledFontBuffer();

    const baseDoc = await PDFDocument.create();
    baseDoc.addPage(PageSizes.A4);
    baseDoc.addPage(PageSizes.A4);
    baseDoc.addPage(PageSizes.A4);
    const raw = await baseDoc.save();
    const pdfCopy = new Uint8Array(raw.byteLength);
    pdfCopy.set(raw);
    const docId = asDocumentId('p1-arabic');

    setBundledArabicFontBytesForTesting(null);
    await expect(
      executeFixTypo(
        {
          tool: 'fix-typo',
          documentId: docId,
          patches: [
            {
              id: 'p1',
              pageNumber: 1,
              xRatio: 0.1,
              yRatio: 0.1,
              widthRatio: 0.4,
              heightRatio: 0.05,
              replacementText: 'إشعار محدث 2026',
              fontSize: 12,
              fontFamily: 'sans',
            },
          ],
          outputFileName: 'typo-ar.pdf',
        },
        { [docId]: pdfCopy.buffer },
        () => {},
      ),
    ).rejects.toThrow(/Arabic font/i);

    setBundledArabicFontBytesForTesting(fontBuf);

    const typoOut = await executeFixTypo(
      {
        tool: 'fix-typo',
        documentId: docId,
        patches: [
          {
            id: 'p1',
            pageNumber: 1,
            xRatio: 0.1,
            yRatio: 0.1,
            widthRatio: 0.4,
            heightRatio: 0.05,
            replacementText: 'إشعار محدث 2026',
            fontSize: 12,
            fontFamily: 'sans',
          },
        ],
        outputFileName: 'typo-ar.pdf',
      },
      { [docId]: pdfCopy.buffer },
      () => {},
    );
    expect(typoOut[0]?.byteLength).toBeGreaterThan(pdfCopy.byteLength);

    const stampOut = await executeQuickStamp(
      {
        tool: 'quick-stamp',
        documentId: docId,
        stampKind: 'true-copy',
        placement: 'top-right',
        scale: 1,
        applyToAllPages: false,
        targetPageNumber: 1,
        outputFileName: 'stamped-ar.pdf',
      },
      { [docId]: pdfCopy.buffer },
      () => {},
    );
    expect(stampOut[0]?.byteLength).toBeGreaterThan(pdfCopy.byteLength);

    const numOut = await executeMixedNumbering(
      {
        tool: 'mixed-numbering',
        documentId: docId,
        skipFirstPages: 1,
        frontMatterEndPage: 2,
        frontMatterStyle: 'arabic-abjad',
        mainDigitStyle: 'arabic-indic',
        outputFileName: 'numbered-ar.pdf',
      },
      { [docId]: pdfCopy.buffer },
      () => {},
    );
    const numDoc = await PDFDocument.load(new Uint8Array(numOut[0]?.buffer ?? new ArrayBuffer(0)));
    expect(numDoc.catalog.has(PDFName.of('PageLabels'))).toBe(true);

    const origin = computeCenteredDiagonalOrigin(595, 842, 240, 28, 45);
    const rad = (45 * Math.PI) / 180;
    const midX = origin.vx + (240 / 2) * Math.cos(rad) - (28 / 2) * Math.sin(rad);
    const midY = origin.vy + (240 / 2) * Math.sin(rad) + (28 / 2) * Math.cos(rad);
    expect(midX).toBeCloseTo(595 / 2, 2);
    expect(midY).toBeCloseTo(842 / 2, 2);

    const wmOut = await executeWatermarkAndNumbering(
      {
        tool: 'watermark-and-number',
        documentId: docId,
        arabicFontBytes: new ArrayBuffer(0),
        watermark: { text: 'نسخة للمراجعة 2026', fontSize: 42, opacity: 0.25, position: 'diagonal', colorRgb: [0.3, 0.3, 0.4] },
        pageNumbers: { startAt: 1, format: 'arabic-indic', template: 'صفحة {n} من {total}', fontSize: 11, marginBottomPt: 22 },
        outputFileName: 'wm-ar.pdf',
      },
      { [docId]: pdfCopy.buffer },
    );
    expect(wmOut[0]?.byteLength).toBeGreaterThan(pdfCopy.byteLength);
  });
});
