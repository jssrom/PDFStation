import { PDFDocument, PDFName, PDFString, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  computeBookletSpreads,
  executeBookletMaker,
  executeQrStamper,
  executeQuickStamp,
  executeReplacePage,
  executeReversePages,
  executeStripHyperlinks,
  executeTypeAndFill,
} from '@core/engines/everyday/everydayEngine';
import { generateQrMatrix } from '@core/engines/everyday/qrEncoder';
import { asDocumentId } from '@core/types';

async function makePdf(pages: number, withLink = false): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    if (withLink && i === 0) {
      const linkRef = doc.context.register(
        doc.context.obj({
          Type: PDFName.of('Annot'),
          Subtype: PDFName.of('Link'),
          Rect: [10, 10, 120, 40],
          A: { S: PDFName.of('URI'), URI: PDFString.of('https://example.com') },
        }),
      );
      p.node.set(PDFName.of('Annots'), doc.context.obj([linkRef]));
    }
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Everyday User Features (1-20) Unit Suite', () => {
  it('generates valid offline QR code matrix and stamps it onto a PDF (Feature 10)', async () => {
    const qr = generateQrMatrix('https://github.com/jssrom/PDFToolbox-WASM');
    expect(qr.size).toBeGreaterThanOrEqual(21);
    expect(qr.modules[0]?.[0]).toBe(true); // top-left finder corner is always dark

    const id = asDocumentId('doc-qr');
    const out = await executeQrStamper(
      { tool: 'qr-stamper', documentId: id, payload: 'https://example.com', caption: 'Verify', placement: 'bottom-right', sizeMm: 28, pageNumber: 1, outputFileName: 'qr.pdf' },
      { [id]: await makePdf(1) },
      () => {},
    );
    expect(out[0]?.byteLength).toBeGreaterThan(0);
  });

  it('replaces a single page, reverses page order, stamps & fills forms (Features 7, 8, 12, 13)', async () => {
    const baseId = asDocumentId('base');
    const replId = asDocumentId('repl');
    const baseBuf = await makePdf(3);
    const replBuf = await makePdf(1);

    const replaced = await executeReplacePage(
      { tool: 'replace-page', baseDocumentId: baseId, replacementDocumentId: replId, targetPageNumber: 2, replacementSourcePage: 1, outputFileName: 'replaced.pdf' },
      { [baseId]: baseBuf, [replId]: replBuf },
      () => {},
    );
    expect((await PDFDocument.load(new Uint8Array(replaced[0]?.buffer ?? new ArrayBuffer(0)))).getPageCount()).toBe(3);

    const reversed = await executeReversePages(
      { tool: 'reverse-pages', documentId: baseId, outputFileName: 'rev.pdf' },
      { [baseId]: baseBuf },
      () => {},
    );
    expect((await PDFDocument.load(new Uint8Array(reversed[0]?.buffer ?? new ArrayBuffer(0)))).getPageCount()).toBe(3);

    const stamped = await executeQuickStamp(
      { tool: 'quick-stamp', documentId: baseId, stampKind: 'paid', placement: 'top-right', applyToAllPages: true, targetPageNumber: 1, scale: 1, outputFileName: 'paid.pdf' },
      { [baseId]: baseBuf },
      () => {},
    );
    expect(stamped[0]?.byteLength).toBeGreaterThan(0);

    const filled = await executeTypeAndFill(
      { tool: 'type-and-fill', documentId: baseId, items: [{ id: '1', pageNumber: 1, kind: 'checkmark', text: '', xRatio: 0.2, yRatio: 0.3, fontSize: 12 }, { id: '2', pageNumber: 1, kind: 'text', text: 'Approved', xRatio: 0.3, yRatio: 0.3, fontSize: 12 }], outputFileName: 'filled.pdf' },
      { [baseId]: baseBuf },
      () => {},
    );
    expect(filled[0]?.byteLength).toBeGreaterThan(0);
  });

  it('computes saddle-stitch booklet spreads (LTR & RTL) and strips hyperlinks (Features 15 & 16)', async () => {
    // 4 pages LTR => Front: [page 4 (idx 3), page 1 (idx 0)], Back: [page 2 (idx 1), page 3 (idx 2)]
    expect(computeBookletSpreads(4, false)).toEqual([[3, 0], [1, 2]]);
    // 4 pages RTL => Front: [page 1 (idx 0), page 4 (idx 3)], Back: [page 3 (idx 2), page 2 (idx 1)]
    expect(computeBookletSpreads(4, true)).toEqual([[0, 3], [2, 1]]);
    // 5 pages pads to 8 (4 sheets = 4 spreads)
    expect(computeBookletSpreads(5, false)).toHaveLength(4);

    const id = asDocumentId('doc-link');
    const buf = await makePdf(4, true);

    const booklet = await executeBookletMaker(
      { tool: 'booklet-maker', documentId: id, rtlBinding: true, outputFileName: 'booklet.pdf' },
      { [id]: buf },
      () => {},
    );
    expect((await PDFDocument.load(new Uint8Array(booklet[0]?.buffer ?? new ArrayBuffer(0)))).getPageCount()).toBe(2);

    const stripped = await executeStripHyperlinks(
      { tool: 'strip-hyperlinks', documentId: id, outputFileName: 'nolinks.pdf' },
      { [id]: buf },
      () => {},
    );
    expect(stripped.strippedLinksCount).toBe(1);
  });
});
