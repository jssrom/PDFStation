import { unzipSync, zlibSync } from 'fflate';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFString, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeExtractImages } from '@core/engines/campus/extractionEngine';
import { executeLowResMap, executeTransparencyReport } from '@core/engines/designer/designerPrepressEngine';
import { executeSplitByBookmarks } from '@core/engines/everyday/packetsFormsAndSignaturesEngine';
import { attachRootOutlines } from '@core/engines/structural/outlineBuilder';
import { unfilterPngPredictorBytes } from '@core/engines/wasm/imageDownsampler';
import { asDocumentId } from '@core/types';

describe('v5.8.2 Rich Multimedia 224-Page Bilingual PDF Bug Fixes', () => {
  it('Fix #1: unfilters PNG Predictor 15 rows cleanly for FlateDecode chart/image compression', () => {
    // 2x2 RGB image with Sub (filter 1) on row 0 and Up (filter 2) on row 1
    const encoded = new Uint8Array([
      1, 10, 20, 30, 5, 5, 5, // row 0 -> [10,20,30, 15,25,35]
      2, 2, 3, 4, 1, 1, 1,    // row 1 -> [12,23,34, 16,26,36]
    ]);
    const out = unfilterPngPredictorBytes(encoded, 2, 2, 3);
    expect(out).not.toBeNull();
    expect(Array.from(out ?? [])).toEqual([10, 20, 30, 15, 25, 35, 12, 23, 34, 16, 26, 36]);
  });

  it('Fix #2: executeExtractImages skips standalone /SMask ghost masks and handles array /Filter & /DecodeParms without crashing', async () => {
    const doc = await PDFDocument.create();
    const pg = doc.addPage(PageSizes.A4);

    // 1x1 JPEG image with 1-element array /Filter [/DCTDecode] + an /SMask Image stream
    const smaskStream = PDFRawStream.of(
      doc.context.obj({
        Type: PDFName.of('XObject'),
        Subtype: PDFName.of('Image'),
        Width: PDFNumber.of(2),
        Height: PDFNumber.of(2),
        ColorSpace: PDFName.of('DeviceGray'),
        BitsPerComponent: PDFNumber.of(8),
        Filter: PDFName.of('FlateDecode'),
      }),
      zlibSync(new Uint8Array([255, 128, 64, 0])),
    );
    const smaskRef = doc.context.register(smaskStream);

    const jpgStream = PDFRawStream.of(
      doc.context.obj({
        Type: PDFName.of('XObject'),
        Subtype: PDFName.of('Image'),
        Width: PDFNumber.of(2),
        Height: PDFNumber.of(2),
        ColorSpace: PDFName.of('DeviceRGB'),
        BitsPerComponent: PDFNumber.of(8),
        Filter: [PDFName.of('DCTDecode')],
        SMask: smaskRef,
      }),
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    );
    const jpgRef = doc.context.register(jpgStream);
    pg.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: jpgRef } }));

    const saved = await doc.save();
    const copy = new Uint8Array(saved.byteLength);
    copy.set(saved);

    const out = await executeExtractImages(
      { tool: 'extract-images', documentId: asDocumentId('smask-doc'), outputBaseName: 'charts' },
      { [asDocumentId('smask-doc')]: copy.buffer },
      () => {},
    );
    // Should extract ONLY 1 image (Im1.jpg), NEVER the standalone SMask ghost!
    // The tool always returns one ZIP, so check the files inside it.
    expect(out).toHaveLength(1);
    expect(out[0]?.fileName).toContain('.zip');
    const entries = Object.keys(unzipSync(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0))));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatch(/\.jpg$/);
  });

  it('Fix #3 & #4: executeLowResMap aligns negative-Y flipped WeasyPrint/Chrome CTM boxes accurately & executeTransparencyReport finds Form XObject SMasks', async () => {
    const doc = await PDFDocument.create();
    const pg = doc.addPage(PageSizes.A4);

    const smaskRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({ Type: PDFName.of('XObject'), Subtype: PDFName.of('Image'), Width: PDFNumber.of(100), Height: PDFNumber.of(50), ColorSpace: PDFName.of('DeviceGray'), BitsPerComponent: PDFNumber.of(8) }),
        new Uint8Array(16),
      ),
    );
    const imgRef = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({ Type: PDFName.of('XObject'), Subtype: PDFName.of('Image'), Width: PDFNumber.of(100), Height: PDFNumber.of(50), ColorSpace: PDFName.of('DeviceRGB'), BitsPerComponent: PDFNumber.of(8), SMask: smaskRef }),
        new Uint8Array(32),
      ),
    );
    // Place image inside a Form XObject with negative-Y flip (top-down coordinate transform)
    const formStream = PDFRawStream.of(
      doc.context.obj({
        Type: PDFName.of('XObject'),
        Subtype: PDFName.of('Form'),
        BBox: [0, 0, 595, 842],
        Resources: { XObject: { ImChart: imgRef } },
      }),
      new TextEncoder().encode('q 200 0 0 -100 50 500 cm /ImChart Do Q'),
    );
    const formRef = doc.context.register(formStream);
    pg.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Fm1: formRef } }));
    const contentRef = doc.context.register(PDFRawStream.of(doc.context.obj({}), new TextEncoder().encode('q /Fm1 Do Q')));
    pg.node.set(PDFName.of('Contents'), contentRef);

    const saved = await doc.save();
    const copy = new Uint8Array(saved.byteLength);
    copy.set(saved);

    const lowRes = await executeLowResMap(
      { tool: 'low-res-map', documentId: asDocumentId('flip-doc'), minPpi: 150, outputBaseName: 'map' },
      { [asDocumentId('flip-doc')]: copy.buffer },
      () => {},
    );
    expect(lowRes.images).toHaveLength(1);
    // Negative Y scale (-100) from y=500 means actual bbox is y=400..500 (yPt=400, NOT 500!)
    expect(lowRes.images[0]?.yPt).toBe(400);
    expect(lowRes.images[0]?.heightPt).toBe(100);

    const trans = await executeTransparencyReport(
      { tool: 'transparency-report', documentId: asDocumentId('flip-doc'), outputBaseName: 'trans' },
      { [asDocumentId('flip-doc')]: copy.buffer },
      () => {},
    );
    expect(trans.pages[0]?.softMaskCount).toBe(1);
  });

  it('Fix #5: executeSplitByBookmarks descends into single-root wrapper bookmarks & deduplicates same-page entries', async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 6; i += 1) doc.addPage(PageSizes.A4);
    attachRootOutlines(doc, [
      {
        title: 'Full Thesis Root',
        targetPageIndex: 0,
        children: [
          { title: 'Chapter 1', targetPageIndex: 0 },
          { title: 'Chapter 1 Duplicate', targetPageIndex: 0 },
          { title: 'Chapter 2', targetPageIndex: 3 },
        ],
      },
    ]);
    const saved = await doc.save();
    const copy = new Uint8Array(saved.byteLength);
    copy.set(saved);

    const res = await executeSplitByBookmarks(
      { tool: 'split-by-bookmarks', documentId: asDocumentId('bm-wrap'), includeFrontMatter: false, outputZipName: 'chapters.zip' },
      { [asDocumentId('bm-wrap')]: copy.buffer },
      () => {},
    );
    expect(res.extractedText).toContain('2 chapter files');
    expect(res.extractedText).toContain('pages 1–3');
    expect(res.extractedText).toContain('pages 4–6');
    expect(PDFString.of('ok').decodeText()).toBe('ok');
  });
});
