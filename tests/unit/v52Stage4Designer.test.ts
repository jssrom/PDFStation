import { PDFDocument, PDFName, PDFString, PageSizes, StandardFonts, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  computePdfSha256Hex,
  executeBookGutterCompensation,
  executeProductionLayerSplit,
  generateFirstSignatureFoldTestPdf,
  inspectPdfProductionLayers,
  trackDuplicatePdfAssets,
} from '@core/engines/designer/designerStage4Engine';
import {
  auditArabicFontGlyphSafety,
  buildApprovedProofRecord,
  buildClientReviewLog,
  buildCustomIccSoftProofNote,
  calculateScaledPrintPpi,
  classifyRichBlackStream,
  compareVectorLogoPaths,
  computeBookBindingGutterShifts,
  computeBookletFoldPlan,
  computePlatformCropPlan,
  consolidateSpotInkAliases,
  DEFAULT_PRINT_SHOP_SPEC,
  evaluatePrintShopSpec,
  exportClientReviewLogCsv,
  mergeFontsWithLicenseRegistry,
  parseIccProfileHeader,
  parsePrintShopSpecJson,
  setFontLicenseEntry,
  verifyDeliveryAgainstApprovedProof,
} from '@core/utils/designerStage4Utils';

async function makeFourPagePdf(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 4; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    p.drawText(`Page ${String(i + 1)}`, { x: 48, y: 760, size: 14, font });
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('v5.2.0 Stage 4 Designer Prepress & Print Handoff Suite (Suggestions 17–31)', () => {
  it('Suggestion 17 & 20: evaluates imported Print-Shop Specs per page and consolidates Spot Ink Aliases to reduce plate count', () => {
    const spec = parsePrintShopSpecJson(JSON.stringify({ ...DEFAULT_PRINT_SHOP_SPEC, shopName: 'Muscat Offset Press', minBleedMm: 3, minImagePpi: 300, maxTacPercent: 300, allowRgb: false }));
    const rep = evaluatePrintShopSpec(spec, [
      { pageNumber1: 1, bleedMm: 3.0, minImagePpi: 320, maxTacPercent: 280, hasRgb: false, unembeddedFontCount: 0 },
      { pageNumber1: 2, bleedMm: 1.5, minImagePpi: 180, maxTacPercent: 330, hasRgb: true, unembeddedFontCount: 1 },
    ]);
    expect(rep.accepted).toBe(false);
    expect(rep.violations).toHaveLength(5);
    expect(rep.violations.every((v) => v.pageNumber1 === 2)).toBe(true);

    const spots = consolidateSpotInkAliases(
      ['PANTONE 326 C', 'PMS 326C', 'Brand Teal', 'Metallic Gold'],
      [{ canonicalName: 'PANTONE 326 C', aliases: ['PMS 326C', 'Brand Teal'] }],
    );
    expect(spots.platesBefore).toBe(8); // 4 CMYK + 4 raw
    expect(spots.platesAfter).toBe(6);  // 4 CMYK + 2 canonical
    expect(spots.platesSaved).toBe(2);
  });

  it('Suggestion 18: locks Approved Proof SHA-256 fingerprint and warns when Delivery PDF differs', async () => {
    const proofBuf = await makeFourPagePdf();
    const deliveryModified = new Uint8Array(proofBuf).slice();
    deliveryModified[deliveryModified.length - 1] = (deliveryModified[deliveryModified.length - 1] ?? 0) ^ 0x01;

    const proofHash = await computePdfSha256Hex(proofBuf);
    const delHash = await computePdfSha256Hex(deliveryModified.buffer);
    const rec = buildApprovedProofRecord('v2.1-Client', 'brochure.pdf', proofHash, 'Seeb Press', '2026-12-19');

    expect(verifyDeliveryAgainstApprovedProof(rec, proofHash).matched).toBe(true);
    const mismatch = verifyDeliveryAgainstApprovedProof(rec, delHash);
    expect(mismatch.matched).toBe(false);
    expect(mismatch.warningEn).toContain('MISMATCH');
  });

  it('Suggestion 19 & 21: compares vector logo paths with SVG overlay and recalculates effective PPI at final scale & viewing distance', () => {
    const cmp = compareVectorLogoPaths(
      { xPt: 20, yPt: 30, widthPt: 100, heightPt: 50 },
      { xPt: 22, yPt: 30, widthPt: 101, heightPt: 50 },
      0.5,
    );
    expect(cmp.withinTolerance).toBe(false);
    expect(cmp.dxPt).toBe(2);
    expect(cmp.dWidthPt).toBe(1);
    expect(cmp.overlaySvg).toContain('<svg');

    // 2400px image printed at 600mm (~23.62 in) -> ~101.6 PPI; at 1.5m viewing distance recommended ~70 PPI -> sharp!
    const ppiBanner = calculateScaledPrintPpi({
      imagePixelWidth: 2400,
      imagePixelHeight: 1600,
      finalPrintWidthMm: 600,
      finalPrintHeightMm: 400,
      viewingDistanceMeters: 1.5,
    });
    expect(ppiBanner.effectiveMinPpi).toBeGreaterThan(100);
    expect(ppiBanner.status).toBe('sharp');
  });

  it('Suggestion 22 & 23: audits Arabic substitution safety specimen and separates small-text Rich Black from intentional dark backgrounds', () => {
    const safe = auditArabicFontGlyphSafety(() => true);
    expect(safe.safeForSubstitution).toBe(true);

    const brokenLatin = auditArabicFontGlyphSafety((ch) => !/[A-Za-z]/.test(ch));
    expect(brokenLatin.safeForSubstitution).toBe(false);
    expect(brokenLatin.hasLatin).toBe(false);

    // Stream with intentional dark rectangle background + 24pt headline vs 10pt small body text
    const bgOnlyStream = '0.6 0.5 0.5 0.9 k\n0 0 595 842 re f\nBT\n/F1 24 Tf\n(Headline) Tj\nET';
    const bgRes = classifyRichBlackStream(bgOnlyStream, 14);
    expect(bgRes.smallTextRichBlackHits).toBe(0);
    expect(bgRes.intentionalBackgroundRichBlackHits).toBeGreaterThan(0);

    const smallTextStream = 'BT\n0.6 0.5 0.5 0.9 k\n/F1 10 Tf\n(Tiny body text) Tj\nET';
    const smallRes = classifyRichBlackStream(smallTextStream, 14);
    expect(smallRes.smallTextRichBlackHits).toBe(1);
    expect(smallRes.minRichBlackFontPt).toBe(10);
  });

  it('Suggestion 24 & 25: plans RTL/LTR booklet fold + 1st-signature test PDF and compensates book spine gutter excluding spreads', async () => {
    const rtlPlan = computeBookletFoldPlan(8, 'rtl', 0.3);
    expect(rtlPlan.sheetCount).toBe(2);
    expect(rtlPlan.sheets[0]?.frontLeftPage1).toBe(1);  // RTL cover page 1 sits on left of front sheet!
    expect(rtlPlan.sheets[0]?.frontRightPage1).toBe(8);

    const foldTest = await generateFirstSignatureFoldTestPdf(8, 'rtl', 0.3);
    const foldDoc = await PDFDocument.load(new Uint8Array(foldTest.artifact.buffer));
    expect(foldDoc.getPageCount()).toBe(2); // Front + Back

    const shifts = computeBookBindingGutterShifts(6, 20, 'rtl', [4, 5]);
    expect(shifts.recommendedGutterMm).toBe(7); // 2 + 20*0.25 = 7 mm
    expect(shifts.rows[0]?.shiftXMm).toBe(-7); // RTL odd page shifts left away from right spine
    expect(shifts.rows[3]?.side).toBe('excluded-spread');
    expect(shifts.rows[3]?.shiftXMm).toBe(0);

    const srcBuf = await makeFourPagePdf();
    const gutterOut = await executeBookGutterCompensation(srcBuf, 16, 'rtl', [2, 3], 'book-gutter.pdf');
    expect(gutterOut.shiftedPagesCount).toBe(2);
    expect(gutterOut.excludedPagesCount).toBe(2);
  });

  it('Suggestion 26 & 27: computes focal-locked multi-platform crops and parses custom ICC profile headers with screen disclaimer', () => {
    const crops = computePlatformCropPlan(1600, 1200, 0.5, 0.5);
    expect(crops.length).toBeGreaterThanOrEqual(4);
    expect(crops.every((c) => c.focalPointInsideSafeZone)).toBe(true);

    // Construct a minimal valid 128-byte ICC v4 CMYK->XYZ header with 'acsp' signature at offset 36
    const icc = new Uint8Array(128);
    const dv = new DataView(icc.buffer);
    dv.setUint32(0, 128, false);
    icc[8] = 4; icc[9] = 0x30; // v4.3
    icc.set(new TextEncoder().encode('CMYK'), 16);
    icc.set(new TextEncoder().encode('XYZ '), 20);
    icc.set(new TextEncoder().encode('acsp'), 36);
    dv.setUint32(64, 1, false); // Relative Colorimetric

    const header = parseIccProfileHeader(icc, 'ClientPress-ISOcoated.icc');
    expect(header.valid).toBe(true);
    expect(header.colorSpace).toBe('CMYK');
    expect(header.renderingIntent).toBe('Relative Colorimetric');
    const note = buildCustomIccSoftProofNote(header, true);
    expect(note.noteEn).toContain('ClientPress-ISOcoated');
    expect(note.noteEn).toContain('Disclaimer');
  });

  it('Suggestion 28: detects duplicate embedded image assets across pages by SHA-256 hash and computes redundant bytes', async () => {
    // Minimal 1x1 PNG bytes embedded twice as distinct image objects on two pages
    const png1x1 = Uint8Array.from([
      137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,
      0,0,0,12,73,68,65,84,8,215,99,248,207,192,0,0,3,1,1,0,24,221,141,176,0,0,0,0,73,69,78,68,174,66,96,130,
    ]);
    const doc = await PDFDocument.create();
    const img1 = await doc.embedPng(png1x1);
    const img2 = await doc.embedPng(png1x1);
    const p1 = doc.addPage(PageSizes.A4);
    const p2 = doc.addPage(PageSizes.A4);
    p1.drawImage(img1, { x: 40, y: 700, width: 60, height: 60 });
    p2.drawImage(img2, { x: 40, y: 700, width: 60, height: 60 });
    const saved = await doc.save();
    const copy = new Uint8Array(saved.byteLength);
    copy.set(saved);

    const report = await trackDuplicatePdfAssets(copy.buffer);
    expect(report.totalImageRefsScanned).toBe(2);
    expect(report.duplicateGroups).toHaveLength(1);
    expect(report.duplicateGroups[0]?.pagesUsed1).toEqual([1, 2]);
    expect(report.totalRedundantBytes).toBeGreaterThan(0);
  });

  it('Suggestion 29, 30 & 31: defaults font rights to unknown, hides OCG production layers in Client Proof, and tracks multi-draft review comments', async () => {
    // Suggestion 29: Unregistered fonts stay strictly 'unknown'
    const reg = setFontLicenseEntry({}, 'IBM Plex Sans Arabic', 'open-source-ofl', 'Google Fonts', '2026-12-19');
    const merged = mergeFontsWithLicenseRegistry(
      [
        { name: 'IBM Plex Sans Arabic', embedded: true },
        { name: 'MysteryCommercialFont', embedded: true },
      ],
      reg,
    );
    expect(merged[0]?.rightsStatus).toBe('open-source-ofl');
    expect(merged[1]?.rightsStatus).toBe('unknown');

    // Suggestion 30: Create a PDF with 2 OCG layers ("Artwork" + "Dieline") and split into Client vs Press
    const doc = await PDFDocument.create();
    const p = doc.addPage(PageSizes.A4);
    p.drawRectangle({ x: 40, y: 40, width: 200, height: 100, color: rgb(0.1, 0.2, 0.3) });
    const artOcg = doc.context.register(doc.context.obj({ Type: PDFName.of('OCG'), Name: PDFString.of('Artwork') }));
    const dieOcg = doc.context.register(doc.context.obj({ Type: PDFName.of('OCG'), Name: PDFString.of('Dieline') }));
    doc.catalog.set(
      PDFName.of('OCProperties'),
      doc.context.obj({
        OCGs: [artOcg, dieOcg],
        D: { BaseState: PDFName.of('ON'), ON: [artOcg, dieOcg], OFF: [] },
      }),
    );
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const layersBefore = await inspectPdfProductionLayers(copy.buffer);
    expect(layersBefore.find((l) => l.name === 'Dieline')?.isProductionHeuristic).toBe(true);

    const split = await executeProductionLayerSplit(copy.buffer, ['Dieline'], 'packaging.pdf');
    expect(split.verifiedHiddenLayerNames).toEqual(['Dieline']);
    const pressLayers = await inspectPdfProductionLayers(split.pressArtifact.buffer);
    expect(pressLayers.find((l) => l.name === 'Dieline')?.currentlyOff).toBe(false);

    // Suggestion 31: Multi-draft client review log & final approval gate
    const openLog = buildClientReviewLog([
      { id: 'c1', draftVersion: 'v1', pageNumber1: 2, author: 'Client', text: 'Enlarge logo 10%', status: 'done' },
      { id: 'c2', draftVersion: 'v2', pageNumber1: 5, author: 'Client', text: 'Fix Arabic caption', status: 'open' },
    ]);
    expect(openLog.readyForFinalApproval).toBe(false);

    const doneLog = buildClientReviewLog(
      openLog.comments.map((c) => ({ ...c, status: 'done' as const })),
      { approvedBy: 'Client Director', approvedAtIso: '2026-12-19' },
    );
    expect(doneLog.readyForFinalApproval).toBe(true);
    expect(exportClientReviewLogCsv(doneLog)).toContain('Client Director');
  });
});
