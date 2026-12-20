import { PDFDocument, PageSizes, StandardFonts, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  computeFacingSpreads,
  estimatePixelInkCoveragePercent,
  executeClientProofSheet,
  executeExportSpreads,
  executeGridGuidesOverlay,
  executeLowResMap,
  executePdfXPreflight,
  executePortfolioBuilder,
  executeRichBlackOverprintCheck,
  executeTransparencyReport,
  renderInkCoverageHeatmapRgba,
  softProofRgbaForProfile,
} from '@core/engines/designer/designerPrepressEngine';
import { executeBookletMaker } from '@core/engines/everyday/everydayEngine';
import { asDocumentId } from '@core/types';

// Minimal valid 2x2 PNG image
const TINY_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83,
  222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 96, 96, 248, 15, 0, 1, 4, 1, 3, 210, 112, 198, 232, 0, 0, 0, 0, 73, 69,
  78, 68, 174, 66, 96, 130,
]);

async function makeArtworkPdf(pages = 4, includeTransparentAndLowRes = false): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const img = includeTransparentAndLowRes ? await doc.embedPng(TINY_PNG) : null;
  for (let i = 0; i < pages; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    p.drawText(`Artwork Page ${String(i + 1)}`, { x: 48, y: 760, size: 16, font, color: rgb(0.1, 0.2, 0.5) });
    if (includeTransparentAndLowRes && i === 0 && img !== null) {
      // 1px image stretched to 144pt (2 inches) -> 0.5 PPI (definitely flagged < 300 PPI!)
      p.drawImage(img, { x: 50, y: 400, width: 144, height: 144 });
      p.drawRectangle({ x: 50, y: 300, width: 120, height: 60, color: rgb(0.2, 0.4, 0.8), opacity: 0.4 });
    }
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v4.0 Stage 7 Designer Prepress & Pro Print Studio Suite (11 Features)', () => {
  it('Designer 1 & 2: estimates CMYK ink TAC > 300% on deep blacks and simulates FOGRA39 / uncoated CMYK soft proof', () => {
    expect(estimatePixelInkCoveragePercent(255, 255, 255)).toBe(0);
    expect(estimatePixelInkCoveragePercent(0, 0, 0)).toBeGreaterThan(300);

    const sampleRgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
    const heat = renderInkCoverageHeatmapRgba(sampleRgba, 300);
    expect(heat.overLimitPercent).toBe(50);
    expect(heat.peakTacPercent).toBeGreaterThan(300);

    const proofed = softProofRgbaForProfile(new Uint8ClampedArray([0, 0, 255, 255, 255, 255, 255, 255]), 'uncoated-fogra29', true);
    // Uncoated paper white is warm (< 255 blue channel) and pure RGB blue is compressed toward CMYK gamut
    expect(proofed[2]).toBeLessThan(255);
    expect(proofed[6]).toBeLessThan(240);
  });

  it('Designer 3, 4, 5, 6: maps low-res < 300 PPI images, audits Rich Black/Overprint, Transparency, and PDF/X-1a', async () => {
    const id = asDocumentId('prepress-doc');
    const buf = await makeArtworkPdf(2, true);

    const ppiRes = await executeLowResMap({ tool: 'low-res-map', documentId: id, minPpi: 300, outputBaseName: 'art' }, { [id]: buf }, () => {});
    expect(ppiRes.images.length).toBeGreaterThanOrEqual(1);
    expect(ppiRes.images[0]?.isLowRes).toBe(true);
    expect(ppiRes.artifacts).toHaveLength(2); // annotated PDF + CSV

    const transRes = await executeTransparencyReport({ tool: 'transparency-report', documentId: id, outputBaseName: 'art' }, { [id]: buf }, () => {});
    expect(transRes.pages[0]?.reducedOpacityStates).toBeGreaterThanOrEqual(1);

    const pdfxRes = await executePdfXPreflight({ tool: 'pdfx-preflight', documentId: id, targetStandard: 'PDF/X-1a', outputBaseName: 'art' }, { [id]: buf }, () => {});
    expect(pdfxRes.compliance.compliant).toBe(false);
    expect(pdfxRes.compliance.failedRules.some((r) => r.includes('OutputIntents'))).toBe(true);

    const rbRes = await executeRichBlackOverprintCheck({ tool: 'rich-black-overprint', documentId: id, outputBaseName: 'art' }, { [id]: buf }, () => {});
    expect(rbRes.artifacts[0]?.mimeType).toBe('text/markdown');
  });

  it('Designer 7, 8, 9, 10, 11: overlays layout guides, builds Portfolio & Client Proof Sheets, applies Booklet Creep, and exports Facing Spreads', async () => {
    const id = asDocumentId('spread-doc');
    const buf = await makeArtworkPdf(6, false);

    const guidesOut = await executeGridGuidesOverlay(
      { tool: 'grid-guides-overlay', documentId: id, marginMm: 15, columns: 3, gutterMm: 5, baselinePt: 12, outputFileName: 'guides.pdf' },
      { [id]: buf },
      () => {},
    );
    expect(guidesOut[0]?.byteLength).toBeGreaterThan(buf.byteLength);

    const portfolioOut = await executePortfolioBuilder(
      { tool: 'portfolio-builder', documentId: id, title: 'My Works', subtitle: '2026', columns: 3, orientation: 'landscape', outputFileName: 'portfolio.pdf' },
      { [id]: buf },
      () => {},
    );
    const loadedPort = await PDFDocument.load(new Uint8Array(portfolioOut[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loadedPort.getPageCount()).toBe(1); // 6 plates on a 3x2 grid = 1 landscape sheet

    const creepBooklet = await executeBookletMaker(
      { tool: 'booklet-maker', documentId: id, rtlBinding: true, creepMmPerSheet: 0.5, outputFileName: 'booklet-creep.pdf' },
      { [id]: buf },
      () => {},
    );
    expect(creepBooklet[0]?.byteLength).toBeGreaterThan(500);

    const proofOut = await executeClientProofSheet(
      { tool: 'client-proof-sheet', documentId: id, clientName: 'Oman Press', projectTitle: 'Catalog', jobCode: 'CAT-09', outputFileName: 'proof.pdf' },
      { [id]: buf },
      () => {},
    );
    const loadedProof = await PDFDocument.load(new Uint8Array(proofOut[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loadedProof.getPageCount()).toBe(2); // 6 pages at 4 thumbnails/sheet = 2 proof sheets

    expect(computeFacingSpreads(4, true, false)).toEqual([[null, 0], [1, 2], [3, null]]);
    expect(computeFacingSpreads(4, true, true)).toEqual([[0, null], [2, 1], [null, 3]]);

    const spreadsPdf = await executeExportSpreads(
      { tool: 'export-spreads', documentId: id, rtlReadingOrder: true, firstPageSoloCover: true, outputMode: 'spreads-pdf', dpi: 150, outputBaseName: 'catalog' },
      { [id]: buf },
      () => {},
    );
    const loadedSpreads = await PDFDocument.load(new Uint8Array(spreadsPdf[0]?.buffer ?? new ArrayBuffer(0)));
    expect(loadedSpreads.getPageCount()).toBe(4); // Solo cover + [2,1] + [4,3] + [null,5]
  });
});
