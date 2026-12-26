import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  executeHairlineFinder,
  executePageBoxInspector,
  executePrintHandoffPackage,
  executeTranslatedLayoutCheck,
  executeTypographyAudit,
  extractCmykPlateRgba,
  sampleBleedEdgeCoverage,
  scanContentStreamForHairlines,
} from '@core/engines/designer/prepressAuditsEngine';
import { executeBookletMaker } from '@core/engines/everyday/everydayEngine';
import { asDocumentId } from '@core/types';

const REPO_ROOT = path.resolve(__dirname, '../../..');

async function makePrepressPdf(pages = 2): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 0; i < pages; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    p.setTrimBox(10, 10, PageSizes.A4[0] - 20, PageSizes.A4[1] - 20);
    p.setBleedBox(2, 2, PageSizes.A4[0] - 4, PageSizes.A4[1] - 4);
    p.drawText(`Edition Headline Page ${String(i + 1)}`, { x: 48, y: 760, size: 16, font, color: rgb(0.1, 0.2, 0.5) });
    // Draw a thin 0.15 pt hairline to verify hairline detection
    p.drawLine({ start: { x: 48, y: 740 }, end: { x: 300, y: 740 }, thickness: 0.15, color: rgb(0, 0, 0) });
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.0 Stage 6 Designers Pro Suite (Items 21–31) & Mobile Store Release', () => {
  it('Designer 21 & 22: inspects MediaBox/TrimBox/BleedBox visually and samples outer bleed edge coverage', async () => {
    const id = asDocumentId('box-doc');
    const buf = await makePrepressPdf(2);
    const res = await executePageBoxInspector({ tool: 'page-box-inspector', documentId: id, outputBaseName: 'job' }, { [id]: buf }, () => {});
    expect(res.consistent).toBe(true);
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]?.hasTrimBox).toBe(true);
    expect(res.artifacts).toHaveLength(2); // annotated PDF + CSV

    // Solid white 10x10 canvas -> all 4 bleed edges empty; solid blue -> 0 empty edges
    const white = new Uint8ClampedArray(10 * 10 * 4).fill(255);
    expect(sampleBleedEdgeCoverage(white, 10, 10, 2).emptyEdges).toHaveLength(4);
    const blue = new Uint8ClampedArray(10 * 10 * 4);
    for (let i = 0; i < blue.length; i += 4) { blue[i] = 10; blue[i + 1] = 80; blue[i + 2] = 200; blue[i + 3] = 255; }
    expect(sampleBleedEdgeCoverage(blue, 10, 10, 2).emptyEdges).toHaveLength(0);
  });

  it('Designer 24 & 26: separates CMYK plates accurately and detects hairline strokes below 0.25 pt', async () => {
    // Pure cyan-like pixel (R=0, G=255, B=255) -> Cyan plate darkens R to 0, Magenta/Yellow stay 255
    const cyanRgba = new Uint8ClampedArray([0, 255, 255, 255]);
    const cPlate = extractCmykPlateRgba(cyanRgba, 'C');
    const mPlate = extractCmykPlateRgba(cyanRgba, 'M');
    expect(cPlate[0]).toBe(0);
    expect(mPlate[1]).toBe(255);

    expect(scanContentStreamForHairlines('0.12 w 10 10 m 100 10 l S 0.5 w', 0.25)).toEqual([0.12]);

    const id = asDocumentId('hair-doc');
    const buf = await makePrepressPdf(1);
    const hair = await executeHairlineFinder({ tool: 'hairline-finder', documentId: id, minStrokePt: 0.25, outputBaseName: 'art' }, { [id]: buf }, () => {});
    expect(hair.hits.length).toBeGreaterThanOrEqual(1);
    expect(hair.artifacts).toHaveLength(2); // proof PDF + CSV
  });

  it('Designer 27, 29, 30, 31: checks translated layouts, generates low-ink imposition proof, audits typography, and bundles Print Handoff ZIP', async () => {
    const idA = asDocumentId('en-ed');
    const idB = asDocumentId('ar-ed');
    const bufA = await makePrepressPdf(2);
    const bufB = await makePrepressPdf(3);

    const tr = await executeTranslatedLayoutCheck(
      { tool: 'translated-layout-check', documentAId: idA, documentBId: idB, outputBaseName: 'editions' },
      { [idA]: bufA, [idB]: bufB },
      () => {},
    );
    expect(tr.extractedText).toContain('Page Count Drift');

    const proofBooklet = await executeBookletMaker(
      { tool: 'booklet-maker', documentId: idA, rtlBinding: true, creepMmPerSheet: 0.3, lowInkProof: true, outputFileName: 'imposition-proof.pdf' },
      { [idA]: bufA },
      () => {},
    );
    expect(proofBooklet[0]?.byteLength).toBeGreaterThan(400);

    const typo = await executeTypographyAudit({ tool: 'typography-audit', documentId: idA, outputBaseName: 'type' }, { [idA]: bufA }, () => {});
    expect(typo.artifacts[0]?.mimeType).toBe('text/csv');

    const handoff = await executePrintHandoffPackage(
      { tool: 'print-handoff-package', documentId: idA, fileName: 'brochure.pdf', jobName: 'Brochure 2026', clientName: 'Seeb Press', pressStock: 'Coated 150gsm', outputZipName: 'handoff.zip' },
      { [idA]: bufA },
      () => {},
    );
    const entries = Object.keys(unzipSync(new Uint8Array(handoff.artifacts[0]?.buffer ?? new ArrayBuffer(0))));
    expect(entries).toContain('01_APPROVED_brochure.pdf');
    expect(entries).toContain('02_JOB_TICKET.pdf');
    expect(entries).toContain('03_job-ticket.json');
  });

  it('Mobile 52–67: ships valid iOS Shortcuts App Intents manifest and Android 16 KB page-size verifier', () => {
    const intents = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/ios-shortcuts-intents.json'), 'utf8'),
    ) as { version: string; shortcutsActions: readonly { identifier: string }[] };
    expect(intents.version).toBe('5.10.0');
    expect(intents.shortcutsActions.map((a) => a.identifier)).toContain('CompressToTargetSizeIntent');

    const script = fs.readFileSync(path.join(REPO_ROOT, 'scripts/verify-android-16kb.sh'), 'utf8');
    expect(script).toContain('16384');
  });
});
