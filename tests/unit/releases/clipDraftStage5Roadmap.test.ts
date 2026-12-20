import { unzipSync } from 'fflate';
import { PDFBool, PDFDocument, PDFName, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  auditNamedDielineInPdf,
  auditRepeatedArtworkAndContactSheet,
  exportDimensionedJacketOverlayPdf,
  exportPhysicalSignOffFolderZip,
  exportPressCorrectionsPackPdf,
  inspectPdfMissingGlyphs,
  inspectPdfWhiteOverprint,
} from '@core/engines/designer/pressReadinessEngine';
import {
  auditBarcodeGeometryAtScale,
  auditBrailleOverlayIntersections,
  auditDielinePathSegments,
  auditWhiteOverprintContentStream,
  blendHexOverPaperSwatch,
  buildPhysicalSignOffRecord,
  calculateBookJacketSpread,
  classifyGlyphAuditFinding,
  compareAlternateLanguageProofs,
  MEASURED_PAPER_SWATCHES,
  measureFinishingClearances,
  planWideDisplayTileSeams,
  reconcileVariableDataMailingList,
  TRANSPARENCY_BACKDROPS,
} from '@core/utils/pressReadinessUtils';

describe('Clip + Draft Stage 5 Roadmap Suite — Designers & Prepress (#17–#31)', () => {
  it('#17 Map missing glyphs: distinguishes a bad /ToUnicode text map from a missing printed glyph', async () => {
    const badMap = classifyGlyphAuditFinding({
      pageNumber1: 1,
      fontName: 'EmbeddedCustom',
      embedded: true,
      hasToUnicode: false,
      replacementCharCount: 0,
      sampleSnippet: 'ABC',
    });
    expect(badMap?.kind).toBe('bad-text-map');

    const missingPrinted = classifyGlyphAuditFinding({
      pageNumber1: 1,
      fontName: 'UnembeddedArabic',
      embedded: false,
      hasToUnicode: true,
      replacementCharCount: 0,
      sampleSnippet: 'ABC',
    });
    expect(missingPrinted?.kind).toBe('missing-printed-glyph');

    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage(PageSizes.A4);
    p.drawText('Standard font test', { x: 40, y: 760, size: 12, font });
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const rep = await inspectPdfMissingGlyphs(copy.buffer);
    expect(rep.totalFontsChecked).toBeGreaterThanOrEqual(1);
  });

  it('#18 Inspect white overprint: flags white fill/text under /OP true with plate context and printer proof request', async () => {
    const streamHits = auditWhiteOverprintContentStream(
      1,
      '/GS1 gs\n0 0 0 0 k\nBT /F1 12 Tf (White Headline) Tj ET\n',
      new Set(['GS1']),
      ['PANTONE 326 C'],
    );
    expect(streamHits).toHaveLength(1);
    expect(streamHits[0]?.plateContext).toContain('PANTONE 326 C');
    expect(streamHits[0]?.screenSimulationInconclusive).toBe(true);

    const doc = await PDFDocument.create();
    const p = doc.addPage(PageSizes.A4);
    const gsRef = doc.context.register(doc.context.obj({ Type: PDFName.of('ExtGState'), OP: PDFBool.True, op: PDFBool.True }));
    p.node.set(PDFName.of('Resources'), doc.context.obj({ ExtGState: doc.context.obj({ GS1: gsRef }) }));
    const csRef = doc.context.register(doc.context.flateStream('/GS1 gs\n1 1 1 rg\n10 10 80 40 re f\n'));
    p.node.set(PDFName.of('Contents'), csRef);
    const b = await doc.save();
    const c = new Uint8Array(b.byteLength);
    c.set(b);
    const pdfRep = await inspectPdfWhiteOverprint(c.buffer);
    expect(pdfRep.printerProofRecommended).toBe(true);
    expect(pdfRep.findings).toHaveLength(1);
  });

  it('#19 & #20: audits dieline closedness/duplicates/open endpoints and measures finishing clearance to tightest point', async () => {
    const openDie = auditDielinePathSegments('CutContour', [
      { x1: 0, y1: 0, x2: 100, y2: 0 },
      { x1: 100, y1: 0, x2: 100, y2: 50 },
      { x1: 0, y1: 0, x2: 100, y2: 0 }, // duplicate segment
    ]);
    expect(openDie.isClosed).toBe(false);
    expect(openDie.duplicateSegmentCount).toBe(1);
    expect(openDie.openEndpoints.length).toBeGreaterThan(0);

    const doc = await PDFDocument.create();
    const p = doc.addPage(PageSizes.A4);
    const csRef = doc.context.register(doc.context.flateStream('20 20 120 80 re S\n'));
    p.node.set(PDFName.of('Contents'), csRef);
    const b = await doc.save();
    const c = new Uint8Array(b.byteLength);
    c.set(b);
    const closedDie = await auditNamedDielineInPdf(c.buffer, 'Dieline');
    expect(closedDie.passed).toBe(true);

    const clearance = measureFinishingClearances(
      [
        { id: 'f1', label: 'Foil', kind: 'foil', xMm: 10, yMm: 10, widthMm: 40, heightMm: 20 },
        { id: 'e1', label: 'Emboss', kind: 'emboss', xMm: 51.5, yMm: 10, widthMm: 30, heightMm: 20 },
      ],
      210,
      297,
      3,
    );
    expect(clearance.passed).toBe(false);
    expect(clearance.smallestGapMm).toBe(1.5);
    expect(clearance.tightestPair?.itemA).toBe('Foil');
  });

  it('#21, #22, #23, #24: validates barcode geometry, transparency backdrops, wide-display tile seams, and paper tint approximation', () => {
    const barFail = auditBarcodeGeometryAtScale({ symbology: 'ean-13', finalPrintedWidthMm: 20, moduleCount: 95, leftQuietZoneMm: 1, rightQuietZoneMm: 1 });
    expect(barFail.geometryPassed).toBe(false);
    expect(barFail.physicalVerificationNoteEn.toLowerCase()).toContain('printed sample');

    expect(TRANSPARENCY_BACKDROPS.map((b) => b.kind)).toEqual(['black', 'white', 'checkerboard']);

    const conflictPlan = planWideDisplayTileSeams(2400, 850, 30, 0, [{ id: 'face', label: 'Face', kind: 'face', xStartMm: 800, xEndMm: 860 }]);
    expect(conflictPlan.cleanSeams).toBe(false);
    const shiftedPlan = planWideDisplayTileSeams(2400, 850, 30, 80, [{ id: 'face', label: 'Face', kind: 'face', xStartMm: 800, xEndMm: 860 }]);
    expect(shiftedPlan.cleanSeams).toBe(true);

    expect(MEASURED_PAPER_SWATCHES.length).toBeGreaterThanOrEqual(4);
    const warmTint = blendHexOverPaperSwatch('#ffffff', '#f3e7cc');
    expect(warmTint).toBe('#f3e7cc');
  });

  it('#25 & #26: computes book jacket spread + dimensioned PDF overlay and audits repeated artwork placements', async () => {
    const plan = calculateBookJacketSpread({
      trimWidthMm: 155,
      trimHeightMm: 235,
      sheetCount: 120,
      caliperMmPerSheet: 0.11,
      boardThicknessMm: 2,
      hingeWidthMm: 8,
      flapWidthMm: 85,
      bleedMm: 5,
    });
    expect(plan.spineWidthMm).toBe(17.2);
    expect(plan.foldPositionsFromLeftTrimMm).toHaveLength(6);

    const jacketPdf = await exportDimensionedJacketOverlayPdf(plan, 'jacket.pdf');
    const jDoc = await PDFDocument.load(new Uint8Array(jacketPdf.buffer));
    expect(jDoc.getPageCount()).toBe(1);

    const artDoc = await PDFDocument.create();
    artDoc.addPage(PageSizes.A4);
    const ab = await artDoc.save();
    const ac = new Uint8Array(ab.byteLength);
    ac.set(ab);
    const artRep = await auditRepeatedArtworkAndContactSheet(ac.buffer, 'contact.pdf');
    const cDoc = await PDFDocument.load(new Uint8Array(artRep.contactSheetArtifact.buffer));
    expect(cDoc.getPageCount()).toBe(1);
  });

  it('#27, #28, #29, #30, #31: reconciles VDP mailing list, audits Braille folds, syncs alternate languages, exports press pins PDF & physical sign-off ZIP', async () => {
    const vdp = reconcileVariableDataMailingList(
      'ID,Name\nM-01,Salim\nM-01,Duplicate\nM-02,A Very Very Very Long Name Exceeding Thirty Two Characters',
      ['M-01 Salim', 'M-01 Duplicate'],
      32,
    );
    expect(vdp.readyToDispatch).toBe(false);
    expect(vdp.duplicateIds).toEqual(['M-01']);
    expect(vdp.missingIds).toEqual(['M-02']);
    expect(vdp.oversetNames).toHaveLength(1);

    const braille = auditBrailleOverlayIntersections(
      [{ id: 'b1', label: 'Front Braille', xMm: 90, yMm: 20, widthMm: 40, heightMm: 20 }],
      210,
      297,
      [105],
    );
    expect(braille.passedGeometry).toBe(false);
    expect(braille.issues[0]?.kind).toBe('fold-intersection');
    expect(braille.specialistDisclaimerEn.toLowerCase()).toContain('specialist');

    const altLang = compareAlternateLanguageProofs(
      [{ anchorId: 'fig-1', pageNumber1: 1, captionLines: 2, maxAllowedLines: 2, captionText: 'EN' }],
      [{ anchorId: 'fig-1', pageNumber1: 1, captionLines: 3, maxAllowedLines: 2, captionText: 'AR' }],
    );
    expect(altLang.clippedCaptionCount).toBe(1);

    const proofDoc = await PDFDocument.create();
    proofDoc.addPage(PageSizes.A4);
    const pb = await proofDoc.save();
    const pc = new Uint8Array(pb.byteLength);
    pc.set(pb);
    const pinsPdf = await exportPressCorrectionsPackPdf(
      pc.buffer,
      [{ pinNumber: 1, pageNumber1: 1, xRatio: 0.5, yRatio: 0.5, instruction: 'Boost black 3%' }],
      'pins.pdf',
    );
    const loadedPins = await PDFDocument.load(new Uint8Array(pinsPdf.buffer));
    expect(loadedPins.getPageCount()).toBe(1);

    const signRec = buildPhysicalSignOffRecord({
      jobCode: 'MUSCAT-01',
      paperReference: '150 gsm Matte',
      proofDateIso: '2026-12-19',
      approvedBy: 'Jalal',
      pressNotes: 'Approved under D50 booth',
      samplePhotoFileName: 'sample.jpg',
    });
    const zipArt = exportPhysicalSignOffFolderZip(signRec, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    const unzipped = unzipSync(new Uint8Array(zipArt.buffer));
    const names = Object.keys(unzipped);
    expect(names.some((n) => n.endsWith('physical-signoff-record.json'))).toBe(true);
    expect(names.some((n) => n.endsWith('sample.jpg'))).toBe(true);
  });
});
