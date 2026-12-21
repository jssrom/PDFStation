/** Suggestion 2 (v5.9): PDF to Word with right-to-left Arabic paragraphs. */
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { executePdfToWord } from '@core/engines/campus/pdfToWordEngine';
import { asDocumentId } from '@core/types';

const FIXTURES = path.resolve(__dirname, '../fixtures/arabic');
const ID = asDocumentId('w');
const load = (name: string): ArrayBuffer => {
  const b = fs.readFileSync(path.join(FIXTURES, name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

async function convert(name: string): Promise<{ readonly xml: string; readonly files: readonly string[] }> {
  const out = await executePdfToWord({ tool: 'pdf-to-word', documentId: ID, outputFileName: 'out.docx' }, { [ID]: load(name) }, () => undefined);
  const art = out.artifacts[0];
  if (art === undefined) throw new Error('no output');
  expect(art.mimeType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const zip = unzipSync(new Uint8Array(art.buffer));
  return { xml: new TextDecoder().decode(zip['word/document.xml']), files: Object.keys(zip) };
}

describe('PDF to Word', () => {
  it('turns the LibreOffice report into a .docx with RTL paragraphs, headings and page breaks', { timeout: 60_000 }, async () => {
    const { xml, files } = await convert('libreoffice-report-3-pages.pdf');
    expect(files).toEqual(expect.arrayContaining(['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', '_rels/.rels']));
    expect(xml).toContain('<w:bidi/>');
    expect(xml).toContain('تقرير الأداء الأكاديمي');
    expect(xml).toContain('جامعة النخيل');
    expect(xml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2);
    expect(xml).toMatch(/w:val="Heading[12]"/);
  });

  it('reads the Chrome notice (letters lost by pdf.js) correctly', { timeout: 60_000 }, async () => {
    const { xml } = await convert('chrome-exam-notice.pdf');
    expect(xml).toContain('يسر عمادة القبول والتسجيل');
  });

  it('explains that a scan needs OCR first', { timeout: 60_000 }, async () => {
    await expect(convert('scanned-report-page-1.pdf')).rejects.toThrow(/OCR/);
  });
});
