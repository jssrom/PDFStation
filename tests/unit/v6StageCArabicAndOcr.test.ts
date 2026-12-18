import { unzlibSync } from 'fflate';
import { PDFArray, PDFDocument, PDFName, PDFRawStream, PDFRef, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ARABIC_REPAIR_OPTIONS,
  isLowConfidenceArabicLine,
  runArabicRepairPipeline,
  stripInvisibleControlChars,
} from '@core/engines/arabic/arabicRepairPipeline';
import { reconstructLinesByCoordinates } from '@core/engines/campus/arabicTextFixer';
import {
  getPinnedTrainedDataUrl,
  parseOcrLanguageCodes,
  PINNED_OCR_ASSETS,
  prepareLocalOcrWorkerOptions,
} from '@core/engines/campus/ocrAssetCache';
import { drawLogicalInvisibleOcrLine, executeOfflineOcr } from '@core/engines/campus/ocrEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { asDocumentId } from '@core/types';
import {
  findNormalizedRedactionMatches,
  normalizeArabicForSearch,
  pageMatchesAnyNormalizedPattern,
} from '@core/utils/arabicSearchIndex';

const MOCK_VP = {
  width: 595,
  height: 842,
  convertToViewportRectangle: (rect: readonly [number, number, number, number]): readonly [number, number, number, number] => [
    rect[0],
    842 - rect[3],
    rect[2],
    842 - rect[1],
  ],
};

describe('v5.0.4 Stage C Arabic Text, Search Redaction & Offline OCR Suite (F21–F24)', () => {
  it('F21: blocks searchable Arabic OCR PDF without an Arabic font and embeds logical /ActualText OCR layers cleanly', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const id = asDocumentId('ocr-ar-nofont');

    await expect(
      executeOfflineOcr(
        {
          tool: 'offline-ocr',
          documentId: id,
          language: 'ara',
          dpi: 150,
          allowRemoteModelDownload: false,
          outputFileName: 'searchable.pdf',
        },
        { [id]: copy.buffer },
        () => {},
      ),
    ).rejects.toThrow(PdfToolboxDomainError);

    const outDoc = await PDFDocument.create();
    const font = await outDoc.embedFont(StandardFonts.Helvetica);
    const page = outDoc.addPage(PageSizes.A4);
    drawLogicalInvisibleOcrLine(page, 'Searchable OCR Phrase 2026', font, 20, 700, 12);
    const saved = await outDoc.save({ useObjectStreams: false });
    const rawPdf = new TextDecoder('latin1').decode(saved);
    expect(rawPdf).toContain('/ActualText');
    const reloaded = await PDFDocument.load(saved);
    const contentsObj = reloaded.getPage(0).node.get(PDFName.of('Contents'));
    const streamRef = contentsObj instanceof PDFArray ? contentsObj.get(0) : contentsObj;
    const rawStream = streamRef instanceof PDFRef ? reloaded.context.lookup(streamRef) : streamRef;
    expect(rawStream instanceof PDFRawStream).toBe(true);
    if (rawStream instanceof PDFRawStream) {
      const decodedStream = new TextDecoder('latin1').decode(unzlibSync(rawStream.contents));
      expect(decodedStream).toContain('/Span');
      expect(decodedStream).toContain('BDC');
      expect(decodedStream).toContain('EMC');
    }
  });

  it('F22: pins all OCR assets under one versioned jsDelivr origin and rejects uncached offline runs without remote download', async () => {
    expect(parseOcrLanguageCodes('ara+eng')).toEqual(['ara', 'eng']);
    expect(PINNED_OCR_ASSETS.workerUrl).toContain('cdn.jsdelivr.net');
    expect(PINNED_OCR_ASSETS.coreJsUrl).toContain('cdn.jsdelivr.net');
    expect(PINNED_OCR_ASSETS.coreWasmUrl).toContain('cdn.jsdelivr.net');
    expect(getPinnedTrainedDataUrl('ara')).toBe('https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0/ara.traineddata.gz');

    await expect(prepareLocalOcrWorkerOptions('ara', false)).rejects.toThrow(PdfToolboxDomainError);
  });

  it('F23: matches Arabic words across split PDF runs, Presentation Forms, diacritics, and reversed visual runs', () => {
    expect(normalizeArabicForSearch('\uFE8D\uFEDF\uFE98\uFEAE\uFE91\uFEF4\uFE94')).toBe('التربية');
    expect(normalizeArabicForSearch('التَّرْبِيَة الإِيجَابِيَّة')).toBe('التربية الايجابية');
    expect(normalizeArabicForSearch('الیونیسف')).toBe('اليونيسف');

    const items = [
      { str: 'ال', width: 10, transform: [12, 0, 0, 12, 420, 760] },
      { str: 'تر', width: 11, transform: [12, 0, 0, 12, 408, 760] },
      { str: 'بية', width: 16, transform: [12, 0, 0, 12, 391, 760] },
      { str: 'فسينويلا', width: 46, transform: [12, 0, 0, 12, 350, 720] },
    ];

    const hitTarbiya = findNormalizedRedactionMatches(items, MOCK_VP, 0, ['التربية'], false);
    expect(hitTarbiya.boxes.length).toBeGreaterThanOrEqual(1);
    expect(hitTarbiya.previews[0]?.pageNumber).toBe(1);

    const hitUnicef = findNormalizedRedactionMatches(items, MOCK_VP, 0, ['اليونيسف'], false);
    expect(hitUnicef.boxes.length).toBeGreaterThanOrEqual(1);

    expect(pageMatchesAnyNormalizedPattern(items, ['التربية'], false)).toBe(true);
    expect(pageMatchesAnyNormalizedPattern(items, ['اليونيسف'], false)).toBe(true);
    expect(pageMatchesAnyNormalizedPattern(items, ['كلمةغيرموجودة'], false)).toBe(false);
  });

  it('F24: preserves Arabic word boundaries (D5), logical RTL title order (D2), strips control codes & flags garbled lines (D8)', () => {
    const d5Items = [
      { str: 'منظمة', width: 32, transform: [12, 0, 0, 12, 480, 760] },
      { str: 'الأمم', width: 26, transform: [12, 0, 0, 12, 448, 760] },
      { str: 'المتحدة', width: 38, transform: [12, 0, 0, 12, 404, 760] },
      { str: 'للطفولة', width: 36, transform: [12, 0, 0, 12, 362, 760] },
    ];
    const d5Reconstructed = reconstructLinesByCoordinates(d5Items);
    expect(d5Reconstructed).toBe('منظمة الأمم المتحدة للطفولة');
    const d5Repaired = runArabicRepairPipeline(d5Reconstructed, DEFAULT_ARABIC_REPAIR_OPTIONS);
    expect(d5Repaired.repairedText).toBe('منظمة الأمم المتحدة للطفولة');

    const d2Items = [
      { str: 'الإعلان', width: 36, transform: [14, 0, 0, 14, 460, 780] },
      { str: 'العالمي', width: 38, transform: [14, 0, 0, 14, 414, 780] },
      { str: 'لحقوق', width: 32, transform: [14, 0, 0, 14, 374, 780] },
      { str: 'الإنسان', width: 40, transform: [14, 0, 0, 14, 326, 780] },
    ];
    expect(reconstructLinesByCoordinates(d2Items)).toBe('الإعلان العالمي لحقوق الإنسان');

    expect(stripInvisibleControlChars('العنوان\u0007\u001F\u0081 الصحيح')).toBe('العنوان الصحيح');
    expect(isLowConfidenceArabicLine('ÃÂ¤§\uFFFD garbled header')).toBe(true);
    expect(isLowConfidenceArabicLine('منظمة الأمم المتحدة للطفولة')).toBe(false);

    const d8Res = runArabicRepairPipeline('منظمة الأمم المتحدة\n\uE001\uFFFDÃÂ¤§', DEFAULT_ARABIC_REPAIR_OPTIONS);
    expect(d8Res.diagnostics.lowConfidenceLines).toEqual([2]);
  });
});
