import { PDFDocument, PDFName, PageSizes, StandardFonts, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  computeStepRepeatGrid,
  executeBleedCropMarks,
  executeColorPreflight,
  executeFontInspector,
  executeStepAndRepeat,
  extractDominantPaletteFromRgba,
} from '@core/engines/designer/designerPrintEngine';
import { asDocumentId } from '@core/types';

async function makeCardPdf(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  // Standard business card: 85 mm x 55 mm (~241 x 156 pt)
  const p = doc.addPage([241, 156]);
  p.drawRectangle({ x: 0, y: 0, width: 241, height: 156, color: rgb(0.05, 0.35, 0.65) });
  p.drawText('PDF Station Card', { x: 24, y: 74, size: 16, font, color: rgb(1, 1, 1) });
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Stage 7 Designer Print Studio Suite (v3.0.0)', () => {
  it('Designer 1: Bleed & Crop Marks expands media box and sets real PDF /TrimBox and /BleedBox', async () => {
    const id = asDocumentId('bleed-card');
    const buf = await makeCardPdf();
    const out = await executeBleedCropMarks(
      {
        tool: 'bleed-crop-marks',
        documentId: id,
        bleedMm: 3,
        markLengthMm: 5,
        includeRegistrationMarks: true,
        outputFileName: 'bleed.pdf',
      },
      { [id]: buf },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    const page = loaded.getPage(0);
    expect(page.getWidth()).toBeGreaterThan(241);
    expect(page.node.has(PDFName.of('TrimBox'))).toBe(true);
    expect(page.node.has(PDFName.of('BleedBox'))).toBe(true);
  });

  it('Designer 2 & 3: Colour Preflight flags RGB vectors and Font Inspector detects Standard-14 unembedded fonts', async () => {
    const id = asDocumentId('audit-card');
    const buf = await makeCardPdf();

    const colorRes = await executeColorPreflight(
      { tool: 'color-preflight', documentId: id, outputBaseName: 'card' },
      { [id]: buf },
      () => {},
    );
    expect(colorRes.pages[0]?.hasRgbVectors).toBe(true);
    expect(colorRes.extractedText).toContain('Print Warning');
    expect(colorRes.artifacts[0]?.mimeType).toBe('text/csv');

    const fontRes = await executeFontInspector(
      { tool: 'font-inspector', documentId: id, outputBaseName: 'card' },
      { [id]: buf },
      () => {},
    );
    expect(fontRes.fonts.some((f) => f.cleanName === 'Helvetica-Bold' && !f.embedded)).toBe(true);
    expect(fontRes.artifacts[0]?.mimeType).toBe('text/csv');
  });

  it('Designer 5: Step-and-Repeat tiles business cards onto A4 and SRA3 optimally', async () => {
    const gridA4 = computeStepRepeatGrid(PageSizes.A4[0], PageSizes.A4[1], 241, 156, 28, 10);
    expect(gridA4.totalPerSheet).toBeGreaterThanOrEqual(8);

    const id = asDocumentId('step-card');
    const buf = await makeCardPdf();
    const out = await executeStepAndRepeat(
      {
        tool: 'step-and-repeat',
        documentId: id,
        sourcePageNumber: 1,
        sheetSize: 'SRA3',
        gapMm: 4,
        drawCropMarks: true,
        outputFileName: 'sra3-cards.pdf',
      },
      { [id]: buf },
      () => {},
    );
    expect(out.extractedText).toContain('SRA3');
    expect(out.artifacts[0]?.byteLength).toBeGreaterThan(buf.byteLength);
  });

  it('Designer 6: extracts distinct dominant Hex swatches while skipping white paper pixels', () => {
    // 4 white paper pixels + 6 navy pixels (#0369a1) + 4 emerald pixels (#10b981)
    const pixels = new Uint8ClampedArray([
      255, 255, 255, 255,  255, 255, 255, 255,  255, 255, 255, 255,  255, 255, 255, 255,
      3, 105, 161, 255,    3, 105, 161, 255,    3, 105, 161, 255,    3, 105, 161, 255,
      3, 105, 161, 255,    3, 105, 161, 255,
      16, 185, 129, 255,   16, 185, 129, 255,   16, 185, 129, 255,   16, 185, 129, 255,
    ]);
    const palette = extractDominantPaletteFromRgba(pixels, 6);
    expect(palette).toHaveLength(2);
    expect(palette[0]?.hex).toBe('#0369a1');
    expect(palette[0]?.percent).toBe(60);
    expect(palette[1]?.hex).toBe('#10b981');
    expect(palette[1]?.percent).toBe(40);
  });
});
