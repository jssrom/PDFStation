import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFString,
  PageSizes,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { executeMixedNumbering } from '@core/engines/campus/academicEngine';
import { alignDraftPagesWithText } from '@core/engines/campus/reviewPrivacyEngine';
import { executeWatermarkAndNumbering } from '@core/engines/structural/arabicWatermarkEngine';
import { attachRootOutlines, extractRootOutlines, remapOutlinePageRef } from '@core/engines/structural/outlineBuilder';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { asDocumentId } from '@core/types';
import { drawBiDiText } from '@core/utils/bidiPdfDraw';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const BUNDLED_FONT_PATH = path.join(REPO_ROOT, 'public/fonts/DejaVuSans-ArabicLatin.ttf');

afterEach(() => {
  setBundledArabicFontBytesForTesting(null);
});

describe('v5.8.1 Big Arabic PDF Stress & Edge-Case Suite (220+ Pages)', () => {
  it('handles a 220-page Arabic PDF with LibreOffice /OpenAction array, Named Destinations, Watermark progress & Mixed Numbering', async () => {
    const fontBytes = fs.readFileSync(BUNDLED_FONT_PATH);
    const fCopy = new Uint8Array(fontBytes.byteLength);
    fCopy.set(fontBytes);
    setBundledArabicFontBytesForTesting(fCopy.buffer);

    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    const totalPages = 220;
    for (let i = 0; i < totalPages; i += 1) {
      const p = doc.addPage(PageSizes.A4);
      if (i % 50 === 0) {
        p.drawText(`Chapter page ${String(i + 1)}`, { x: 48, y: 780, size: 12, font: helv });
      }
    }

    const p0 = doc.getPage(0);
    const p140 = doc.getPage(140);
    doc.catalog.set(
      PDFName.of('OpenAction'),
      doc.context.obj([p0.ref, PDFName.of('XYZ'), null, null, PDFNumber.of(0)]),
    );
    const destTree = doc.context.obj({
      Names: [
        PDFString.of('ch_1'),
        [p0.ref, PDFName.of('Fit')],
        PDFString.of('ch_5'),
        [p140.ref, PDFName.of('Fit')],
      ],
    });
    doc.catalog.set(PDFName.of('Names'), doc.context.obj({ Dests: destTree }));

    const item2 = doc.context.obj({ Title: PDFString.of('Chapter 5 Named Dest'), Dest: PDFString.of('ch_5') });
    const item2Ref = doc.context.register(item2);
    const item1 = doc.context.obj({ Title: PDFString.of('Chapter 1 Named Dest'), Dest: PDFString.of('ch_1'), Next: item2Ref });
    const item1Ref = doc.context.register(item1);
    const outlines = doc.context.obj({ Type: PDFName.of('Outlines'), First: item1Ref, Last: item2Ref, Count: PDFNumber.of(2) });
    doc.catalog.set(PDFName.of('Outlines'), doc.context.register(outlines));

    const saved = await doc.save({ useObjectStreams: true });
    const copy = new Uint8Array(saved.byteLength);
    copy.set(saved);

    const report = await inspectPdfBuffer(asDocumentId('big-220'), 'thesis-220p-ar.pdf', copy.buffer);
    expect(report.isCorrupted).toBe(false);
    expect(report.pageCount).toBe(220);
    expect(report.existingBookmarks?.length).toBe(2);
    expect(report.existingBookmarks?.[1]?.pageNumber).toBe(141);

    const reloaded = await PDFDocument.load(saved);
    expect(() => { remapOutlinePageRef(reloaded, p0.ref, p140.ref); }).not.toThrow();

    const progressMarks: number[] = [];
    const wmOut = await executeWatermarkAndNumbering(
      {
        tool: 'watermark-and-number',
        documentId: asDocumentId('big-220'),
        arabicFontBytes: new ArrayBuffer(0),
        watermark: { text: 'مسودة رسالة 2026', fontSize: 38, opacity: 0.2, position: 'diagonal', colorRgb: [0.3, 0.3, 0.4] },
        pageNumbers: { startAt: 1, format: 'arabic-indic', template: 'صفحة {n} من {total}', fontSize: 10, marginBottomPt: 20 },
        outputFileName: 'wm-220.pdf',
      },
      { [asDocumentId('big-220')]: copy.buffer },
      (pct) => { progressMarks.push(pct); },
    );
    expect(progressMarks.length).toBeGreaterThan(20);
    expect(progressMarks.at(-1)).toBe(100);
    const wmLoaded = await PDFDocument.load(new Uint8Array(wmOut[0]?.buffer ?? new ArrayBuffer(0)));
    expect(wmLoaded.getPageCount()).toBe(220);

    const numOut = await executeMixedNumbering(
      {
        tool: 'mixed-numbering',
        documentId: asDocumentId('big-220'),
        skipFirstPages: 1,
        frontMatterEndPage: 5,
        frontMatterStyle: 'arabic-abjad',
        mainDigitStyle: 'arabic-indic',
        outputFileName: 'num-220.pdf',
      },
      { [asDocumentId('big-220')]: copy.buffer },
      () => {},
    );
    const numLoaded = await PDFDocument.load(new Uint8Array(numOut[0]?.buffer ?? new ArrayBuffer(0)));
    expect(numLoaded.getPageCount()).toBe(220);
    expect(numLoaded.catalog.has(PDFName.of('PageLabels'))).toBe(true);
  });

  it('preserves inherited /Pages /Resources when drawing Arabic BiDi text (never wipes original fonts)', async () => {
    const fontBytes = fs.readFileSync(BUNDLED_FONT_PATH);
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const arFont = await doc.embedFont(new Uint8Array(fontBytes), { subset: false });
    const page = doc.addPage(PageSizes.A4);

    const inheritedFontMarker = doc.context.obj({ BaseFont: PDFName.of('Helvetica') });
    const pagesTree = doc.catalog.Pages();
    pagesTree.set(PDFName.of('Resources'), doc.context.obj({ Font: { F_INHERITED: inheritedFontMarker } }));
    page.node.delete(PDFName.of('Resources'));

    drawBiDiText(page, 'عنوان عربي على صفحة ترث الموارد', {
      x: 40,
      y: 700,
      size: 14,
      font: arFont,
      color: rgb(0.1, 0.1, 0.1),
    });

    const pageRes = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
    expect(pageRes).toBeDefined();
    const fonts = page.node.normalizedEntries().Resources.get(PDFName.of('Font'));
    const fontDict = fonts !== undefined ? doc.context.lookup(fonts) : undefined;
    expect(fontDict?.toString()).toContain('F_INHERITED');
  });

  it('aligns two 220-page Arabic drafts via pre-tokenized LCS quickly without O(N^2) tokenization stalls', async () => {
    const textsA = Array.from({ length: 220 }, (_, i) => `الفصل ${String(i + 1)} تحليل بيانات الأزمات الهندسية في جامعة السلطان قابوس صفحة رقم ${String(i + 1)}`);
    const textsB = [...textsA.slice(0, 110), 'صفحة إضافية جديدة في منتصف التقرير الأكاديمي 2026', ...textsA.slice(110)];
    const fpsA = textsA.map(() => new Uint8Array(16));
    const fpsB = textsB.map(() => new Uint8Array(16));

    const t0 = Date.now();
    const plan = alignDraftPagesWithText(textsA, textsB, fpsA, fpsB);
    const elapsedMs = Date.now() - t0;

    expect(plan.filter((p) => p.kind === 'added')).toHaveLength(1);
    expect(plan.filter((p) => p.kind === 'pair')).toHaveLength(220);
    expect(elapsedMs).toBeLessThan(1500);

    const bigBmDoc = await PDFDocument.create();
    bigBmDoc.addPage(PageSizes.A4);
    attachRootOutlines(
      bigBmDoc,
      Array.from({ length: 600 }, (_, i) => ({ title: `القسم ${String(i + 1)}`, targetPageIndex: 0 })),
    );
    expect(extractRootOutlines(bigBmDoc)).toHaveLength(600);
  });
});
