/** Suggestion 4 (v5.9): saved PDFs declare their language for screen readers. */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { addPdfLanguageTag, detectPdfTextLanguage } from '@core/utils/pdfLanguageTag';

const FIXTURES = path.resolve(__dirname, '../fixtures/arabic');
const toBuffer = (u8: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
};
const load = (name: string): ArrayBuffer => {
  const b = fs.readFileSync(path.join(FIXTURES, name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

describe('PDF language tag', () => {
  it('marks an Arabic report as Arabic, and shows its title when it has one', { timeout: 30_000 }, async () => {
    const src = await PDFDocument.load(load('libreoffice-report-3-pages.pdf'));
    src.setTitle('تقرير الأداء الأكاديمي');
    const withTitle = await src.save();
    const tagged = await addPdfLanguageTag(toBuffer(withTitle));
    const doc = await PDFDocument.load(tagged);
    expect(doc.catalog.get(PDFName.of('Lang'))).toEqual(PDFString.of('ar'));
    expect(String(doc.catalog.lookup(PDFName.of('ViewerPreferences')))).toContain('/DisplayDocTitle true');
  });

  it('marks an English PDF as English', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    page.drawText('Quarterly report for the science department, final version.', { x: 40, y: 700, size: 12 });
    const bytes = await doc.save();
    expect(await detectPdfTextLanguage(bytes)).toBe('en');
  });

  it('leaves a scan (no text) and a file that already has a language unchanged', { timeout: 30_000 }, async () => {
    const scan = load('scanned-report-page-1.pdf');
    expect(await addPdfLanguageTag(scan)).toBe(scan);
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Hello world, this is an English line of text.', { x: 40, y: 700, size: 12 });
    doc.catalog.set(PDFName.of('Lang'), PDFString.of('en-GB'));
    const saved = await doc.save({ useObjectStreams: false });
    const buf = toBuffer(saved);
    expect(await addPdfLanguageTag(buf)).toBe(buf);
  });
});
