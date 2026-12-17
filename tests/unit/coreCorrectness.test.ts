import { PDFDocument, PDFName, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeInsertNotePages } from '@core/engines/campus/studyEngine';
import { executeReplacePage } from '@core/engines/everyday/everydayEngine';
import { generateQrMatrix } from '@core/engines/everyday/qrEncoder';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { encodePermissionsBitmask } from '@core/engines/wasm/securityEngine';
import { PdfToolboxDomainError } from '@core/errors';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { asDocumentId, type PageReference } from '@core/types';
import { prepareArabicPdfText } from '@core/utils/securityUtils';

async function build20PageSharedFontPdf(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 20; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    p.drawText(`Page ${String(i + 1)} — Shared font payload test line for size ratio check.`, {
      x: 50,
      y: 750,
      size: 12,
      font,
    });
  }
  const bytes = await doc.save({ useObjectStreams: true });
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Stage 1 Regression Suite (C1, C3, C10, B12, B16)', () => {
  it('C1: preserves logical Arabic order without double-reversing for fontkit', () => {
    expect(prepareArabicPdfText('مرحبا بالعالم')).toBe('مرحبا بالعالم');
    expect(prepareArabicPdfText('نسخة طبق الأصل')).toBe('نسخة طبق الأصل');
  });

  it('C3: Merge, Replace Page, and Insert Note Pages do not bloat 20-page PDFs', async () => {
    const srcBuf = await build20PageSharedFontPdf();
    const id = asDocumentId('doc-20p');
    const pages: PageReference[] = Array.from({ length: 20 }, (_, idx) => ({
      documentId: id,
      sourcePageIndex: idx,
      rotation: 0,
    }));

    const merged = await executeStructuralOperation(
      { tool: 'merge', pages, preserveOutline: false, outputFileName: 'merged.pdf' },
      { [id]: srcBuf },
      () => {},
    );
    const mergedLen = merged[0]?.byteLength ?? 0;
    expect(mergedLen).toBeGreaterThan(0);
    expect(mergedLen).toBeLessThan(srcBuf.byteLength * 2.2);

    const replId = asDocumentId('doc-repl');
    const replDoc = await PDFDocument.create();
    replDoc.addPage(PageSizes.A4);
    const replBytes = await replDoc.save();
    const replCopy = new Uint8Array(replBytes.byteLength);
    replCopy.set(replBytes);

    const replaced = await executeReplacePage(
      {
        tool: 'replace-page',
        baseDocumentId: id,
        replacementDocumentId: replId,
        targetPageNumber: 5,
        replacementSourcePage: 1,
        outputFileName: 'replaced.pdf',
      },
      { [id]: srcBuf, [replId]: replCopy.buffer },
      () => {},
    );
    expect(replaced[0]?.byteLength ?? 0).toBeLessThan(srcBuf.byteLength * 2.2);

    const withNotes = await executeInsertNotePages(
      {
        tool: 'insert-note-pages',
        documentId: id,
        pattern: 'blank',
        mode: 'at-end',
        interval: 1,
        outputFileName: 'notes.pdf',
      },
      { [id]: srcBuf },
      () => {},
    );
    expect(withNotes[0]?.byteLength ?? 0).toBeLessThan(srcBuf.byteLength * 2.2);
  });

  it('C10: rejects empty QR payload instead of emitting a default demo URL', () => {
    expect(() => generateQrMatrix('')).toThrow(PdfToolboxDomainError);
    expect(() => generateQrMatrix('   ')).toThrow(PdfToolboxDomainError);
  });

  it('B12: Encrypt permissions preserve accessibility, high-res print, and form fill bits', () => {
    const mask = encodePermissionsBitmask({
      allowPrinting: true,
      allowCopying: false,
      allowModifying: false,
      allowAnnotations: true,
    });
    expect(mask & (1 << 9)).not.toBe(0); // accessibility
    expect(mask & (1 << 11)).not.toBe(0); // high-res print
    expect(mask & (1 << 8)).not.toBe(0); // form filling
    expect(mask & (1 << 4)).toBe(0); // copying disabled
  });

  it('B16: does not flag a benign /OpenAction page-navigation array as an embedded script', async () => {
    const doc = await PDFDocument.create();
    const p1 = doc.addPage(PageSizes.A4);
    doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj([p1.ref, PDFName.of('Fit')]));
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const report = await inspectPdfBuffer(asDocumentId('benign-oa'), 'benign.pdf', copy.buffer);
    expect(report.hasEmbeddedScripts).toBe(false);
    expect(report.warnings).not.toContain('EMBEDDED_SCRIPTS_DETECTED');
  });
});
