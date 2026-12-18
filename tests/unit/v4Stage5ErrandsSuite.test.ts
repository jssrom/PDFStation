import { unzipSync, zipSync } from 'fflate';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  executeErrandPreset,
  executeLetterTemplate,
  executePassportPhotoSheet,
  executePdfAttachments,
} from '@core/engines/everyday/everydayErrandsEngine';
import { executeOfficeToPdf, parseOfficeOoxmlBuffer } from '@core/engines/everyday/officeToPdfEngine';
import { asDocumentId } from '@core/types';
import {
  computePolygonArea,
  computePolylineLength,
  computeUnitsPerPixel,
} from '@core/utils/drawingMeasureMath';

// Minimal valid 1x1 PNG (blue pixel)
const TINY_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83,
  222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 96, 96, 248, 15, 0, 1, 4, 1, 3, 210, 112, 198, 232, 0, 0, 0, 0, 73, 69,
  78, 68, 174, 66, 96, 130,
]);

function makeZipBuf(entries: Record<string, string>): ArrayBuffer {
  const raw: Record<string, Uint8Array> = {};
  const enc = new TextEncoder();
  for (const [k, v] of Object.entries(entries)) raw[k] = enc.encode(v);
  const zipped = zipSync(raw);
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return copy.buffer;
}

describe('v4.0 Stage 5 Normal User Errands & Everyday Suite (8 Features)', () => {
  it('Normal User 1: parses .docx, .xlsx, and .pptx archives offline and converts to PDF', async () => {
    const docxBuf = makeZipBuf({
      'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Hello Word PDF</w:t></w:r></w:p></w:body></w:document>',
    });
    const docxSections = parseOfficeOoxmlBuffer('report.docx', docxBuf);
    expect(docxSections[0]?.lines).toEqual(['Hello Word PDF']);

    const xlsxBuf = makeZipBuf({
      'xl/sharedStrings.xml': '<sst><si><t>Item</t></si><si><t>Price</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row><row><c><v>10</v></c><c><v>25.5</v></c></row></sheetData></worksheet>',
    });
    const xlsxSections = parseOfficeOoxmlBuffer('budget.xlsx', xlsxBuf);
    expect(xlsxSections[0]?.lines).toEqual(['Item  |  Price', '10  |  25.5']);

    const pptxBuf = makeZipBuf({
      'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Quarter 4 Pitch</a:t></a:r></a:p></p:sld>',
    });
    const pptxSections = parseOfficeOoxmlBuffer('deck.pptx', pptxBuf);
    expect(pptxSections[0]?.lines).toEqual(['Quarter 4 Pitch']);

    const pdfOut = await executeOfficeToPdf(
      { tool: 'office-to-pdf', fileName: 'report.docx', fileBuffer: docxBuf, outputFileName: 'report.pdf' },
      () => {},
    );
    expect(pdfOut[0]?.byteLength).toBeGreaterThan(300);
  });

  it('Normal User 2, 3, 4: runs Errand Presets, tiles Passport Photo Sheets on A4, and generates Official Letters', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.Letter);
    doc.setAuthor('Secret Author');
    const srcBytes = await doc.save();
    const srcCopy = new Uint8Array(srcBytes.byteLength);
    srcCopy.set(srcBytes);
    const id = asDocumentId('visa-doc');

    const visaRes = await executeErrandPreset(
      { tool: 'errand-presets', documentId: id, preset: 'visa-application', outputFileName: 'visa.pdf' },
      { [id]: srcCopy.buffer },
      () => {},
    );
    const visaLoaded = await PDFDocument.load(new Uint8Array(visaRes.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(Math.round(visaLoaded.getPage(0).getWidth())).toBe(Math.round(PageSizes.A4[0]));

    const pngCopy = new Uint8Array(TINY_PNG.byteLength);
    pngCopy.set(TINY_PNG);
    const sheetRes = await executePassportPhotoSheet(
      {
        tool: 'passport-photo-sheet',
        photoMimeType: 'image/png',
        photoBuffer: pngCopy.buffer,
        photoSize: '40x60mm',
        copiesCount: 8,
        drawCutGuides: true,
        outputFileName: 'passport.pdf',
      },
      () => {},
    );
    expect(sheetRes.extractedText).toContain('8 photos');
    expect(sheetRes.artifacts[0]?.byteLength).toBeGreaterThan(400);

    const letterOut = await executeLetterTemplate(
      {
        tool: 'letter-templates',
        templateKind: 'no-objection',
        language: 'en',
        recipientName: 'HR Director',
        organizationName: 'Acme Corp',
        senderName: 'Jalal',
        senderIdNumber: '104201',
        senderJobTitle: 'Engineer',
        detailsText: 'Required for embassy visa submission.',
        dateText: '2026-12-18',
        includeOfficialStamp: true,
        outputFileName: 'noc.pdf',
      },
      () => {},
    );
    expect(letterOut[0]?.byteLength).toBeGreaterThan(400);
  });

  it('Normal User 6: embeds file attachments inside a PDF and extracts them back cleanly into a ZIP', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const baseBytes = await doc.save();
    const baseCopy = new Uint8Array(baseBytes.byteLength);
    baseCopy.set(baseBytes);
    const id = asDocumentId('att-doc');

    const csvPayload = new TextEncoder().encode('ColA,ColB\n1,2');
    const csvCopy = new Uint8Array(csvPayload.byteLength);
    csvCopy.set(csvPayload);

    const embedded = await executePdfAttachments(
      {
        tool: 'pdf-attachments',
        documentId: id,
        mode: 'attach',
        attachmentsToAdd: [{ fileName: 'data.csv', mimeType: 'text/csv', buffer: csvCopy.buffer }],
        outputFileName: 'with-att.pdf',
      },
      { [id]: baseCopy.buffer },
      () => {},
    );
    const withAttBuf = embedded.artifacts[0]?.buffer ?? new ArrayBuffer(0);

    const extracted = await executePdfAttachments(
      {
        tool: 'pdf-attachments',
        documentId: id,
        mode: 'extract',
        outputFileName: 'extracted.zip',
      },
      { [id]: withAttBuf },
      () => {},
    );
    const zipEntries = unzipSync(new Uint8Array(extracted.artifacts[0]?.buffer ?? new ArrayBuffer(0)));
    expect(Object.keys(zipEntries)).toContain('data.csv');
    expect(new TextDecoder().decode(zipEntries['data.csv'])).toBe('ColA,ColB\n1,2');
  });

  it('Normal User 7: calibrates drawing scale and measures exact polyline length and polygon area', () => {
    // 100 px = 5 m -> 0.05 m/px on a 1000x1000 canvas
    const upp = computeUnitsPerPixel({ x: 0, y: 0 }, { x: 0.1, y: 0 }, 5, 1000, 1000);
    expect(upp).toBeCloseTo(0.05, 6);

    // 200 px x 100 px rectangle -> 10 m x 5 m -> perimeter segment 15 m, area 50 m²
    const poly = [
      { x: 0, y: 0 },
      { x: 0.2, y: 0 },
      { x: 0.2, y: 0.1 },
      { x: 0, y: 0.1 },
    ];
    expect(computePolylineLength(poly.slice(0, 3), upp, 1000, 1000)).toBeCloseTo(15, 4);
    expect(computePolygonArea(poly, upp, 1000, 1000)).toBeCloseTo(50, 4);
  });
});
