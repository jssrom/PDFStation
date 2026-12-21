/**
 * v5.9: the nine problems found by testing real Arabic files through the app's own page.
 * Redact, Text Fixer, CSV and word-count fixes are covered in arabicRealFiles.test.ts; the OCR
 * layer in releases/v56Phase2Hardening.test.ts. This file covers the rest.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRobustTextSource, isLossyPdfJsTextLayer } from '@core/engines/arabic/robustPageText';
import { reconstructLinesByCoordinates } from '@core/engines/campus/arabicTextFixer';
import { searchAcrossMultiplePdfsArabicAware } from '@core/engines/everyday/pdfSafetyAndSearchEngine';
import { parseOfficeOoxmlBuffer } from '@core/engines/everyday/officeToPdfEngine';
import { containsPdfNameToken, inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { openLocalPdfJsDocument } from '@core/rendering/pdfjsLoader';
import { asDocumentId } from '@core/types';
import { detectTextSizeUnderBox } from '@core/utils/typoFontSize';

const FIXTURES = path.resolve(__dirname, '../fixtures/arabic');
const SLOW = { timeout: 60_000 };

function load(name: string): ArrayBuffer {
  const bytes = fs.readFileSync(path.join(FIXTURES, name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

describe('Search inside many PDFs', () => {
  const files = ['chrome-exam-notice.pdf', 'libreoffice-report-3-pages.pdf', 'apple-pstopdf-cid-truetype.pdf'].map((fileName) => ({
    fileName,
    buffer: load(fileName),
  }));

  it('finds Arabic words in Chrome and LibreOffice files, which lose letters in pdf.js', SLOW, async () => {
    const chrome = await searchAcrossMultiplePdfsArabicAware(files, 'الاختبارات');
    expect(chrome.map((h) => h.fileName)).toContain('chrome-exam-notice.pdf');

    const lo = await searchAcrossMultiplePdfsArabicAware(files, 'جامعة النخيل');
    expect(lo.filter((h) => h.fileName === 'libreoffice-report-3-pages.pdf').map((h) => h.pageNumber)).toEqual([1, 2, 3]);

    const apple = await searchAcrossMultiplePdfsArabicAware(files, 'الخطوط العربية');
    expect(apple.map((h) => h.fileName)).toEqual(['apple-pstopdf-cid-truetype.pdf']);
  });

  it('returns nothing (not an error) for a word that is in no file', SLOW, async () => {
    expect(await searchAcrossMultiplePdfsArabicAware(files, 'كلمةغيرموجودة')).toHaveLength(0);
  });
});

describe('Reading pages whose pdf.js text lost letters', () => {
  it('spots the Chrome notice as lossy and rebuilds it from MuPDF', SLOW, async () => {
    const buf = load('chrome-exam-notice.pdf');
    const doc = await openLocalPdfJsDocument(new Uint8Array(buf));
    const source = createRobustTextSource(buf);
    try {
      const page = await doc.getPage(1);
      const items = (await page.getTextContent()).items;
      expect(isLossyPdfJsTextLayer(items)).toBe(true);
      const { items: fixed, source: used } = await source.pageItems(0, items);
      expect(used).toBe('mupdf');
      const text = reconstructLinesByCoordinates(fixed);
      expect(text).toContain('يسر عمادة القبول والتسجيل');
      expect(text).toContain('هياكل البيانات');
    } finally {
      source.close();
      await doc.destroy();
    }
  });

  it('keeps pdf.js for files it already reads well', SLOW, async () => {
    const buf = load('apple-pstopdf-cid-truetype.pdf');
    const doc = await openLocalPdfJsDocument(new Uint8Array(buf));
    const source = createRobustTextSource(buf);
    try {
      const items = (await (await doc.getPage(1)).getTextContent()).items;
      expect((await source.pageItems(0, items)).source).toBe('pdfjs');
    } finally {
      source.close();
      await doc.destroy();
    }
  });
});

describe('Safety notice', () => {
  it('does not report "/AA" for the "/AAAAAA+Cairo-Bold" font name in Chrome PDFs', async () => {
    const report = await inspectPdfBuffer(asDocumentId('chrome'), 'chrome.pdf', load('chrome-exam-notice.pdf'));
    expect(report.unverifiedScriptByteTokens ?? []).not.toContain('/AA');
    expect(report.detectedScriptTokens).not.toContain('/AA');
  });

  it('still matches a real /AA key', () => {
    const enc = new TextEncoder();
    expect(containsPdfNameToken(enc.encode('<< /AA << /O 5 0 R >> >>'), '/AA')).toBe(true);
    expect(containsPdfNameToken(enc.encode('<</AA<</O 5 0 R>>>>'), '/AA')).toBe(true);
    expect(containsPdfNameToken(enc.encode('/BaseFont /AAAAAA+Cairo-Bold'), '/AA')).toBe(false);
    expect(containsPdfNameToken(enc.encode('/JSONData 1'), '/JS')).toBe(false);
  });
});

describe('Word to PDF', () => {
  it('keeps the two hard page breaks of the LibreOffice report', () => {
    const sections = parseOfficeOoxmlBuffer('libreoffice-report.docx', load('libreoffice-report.docx'));
    const blocks = sections[0]?.blocks ?? [];
    const breaks = blocks.filter((b) => b.kind === 'pageBreak').length;
    expect(breaks).toBe(2);
    // Each chapter heading comes right after a break.
    const afterBreaks: string[] = [];
    blocks.forEach((b, i) => {
      const next = blocks[i + 1];
      if (b.kind === 'pageBreak' && next?.kind === 'paragraph') afterBreaks.push(next.text);
    });
    expect(afterBreaks).toEqual(['الفصل 2: تحليل النتائج', 'الفصل 3: تحليل النتائج']);
  });
});

describe('Fix a Typo', () => {
  it('measures the title under a box instead of using 12 pt', SLOW, async () => {
    // The Chrome notice title is 20 pt, across the top of the page.
    const size = await detectTextSizeUnderBox(load('chrome-exam-notice.pdf'), {
      pageIndex: 0,
      xRatio: 0.55,
      yRatio: 0.1,
      widthRatio: 0.3,
      heightRatio: 0.04,
    });
    expect(size).toBe(20);
  });

  it('returns null over a scan, so the default size stays', SLOW, async () => {
    const size = await detectTextSizeUnderBox(load('scanned-report-page-1.pdf'), {
      pageIndex: 0,
      xRatio: 0.2,
      yRatio: 0.2,
      widthRatio: 0.3,
      heightRatio: 0.05,
    });
    expect(size).toBeNull();
  });
});
