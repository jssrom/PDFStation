import { createAnyTextWriter } from '../../utils/anyTextWriter';
import { zipSync, type Zippable } from 'fflate';
import { safeUnzlibSync } from '../../utils/safeInflate';
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PageSizes,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import {
  auditDielinePathSegments,
  auditWhiteOverprintContentStream,
  classifyGlyphAuditFinding,
  type BookJacketSpreadPlan,
  type DielineAuditReport,
  type DielineSegmentPt,
  type MissingGlyphAuditFinding,
  type MissingGlyphAuditReport,
  type PhysicalSignOffRecord,
  type PressCorrectionPin,
  type WhiteOverprintFinding,
  type WhiteOverprintReport,
} from '../../utils/pressReadinessUtils';
import { getLocalIsoDate, sanitizeFileName, sanitizeForWinAnsi, sanitizeZipEntryName } from '../../utils/securityUtils';
import { computePdfSha256Hex } from './bookProductionEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

const MM_TO_PT = 72 / 25.4;

function escapeRegexLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function decodeContentStreamLatin1(stream: PDFRawStream): string {
  const filter = stream.dict.get(PDFName.of('Filter'));
  try {
    if (filter === PDFName.of('FlateDecode')) {
      return new TextDecoder('latin1').decode(safeUnzlibSync(stream.contents));
    }
    if (filter instanceof PDFArray && filter.size() === 1 && filter.get(0) === PDFName.of('FlateDecode')) {
      return new TextDecoder('latin1').decode(safeUnzlibSync(stream.contents));
    }
  } catch {
    // Fallback to raw bytes if decompression fails
  }
  return new TextDecoder('latin1').decode(stream.contents);
}

function getPageCombinedContentStream(doc: PDFDocument, pageIndex0: number): string {
  const page = doc.getPages()[pageIndex0];
  if (page === undefined) return '';
  const contents = page.node.get(PDFName.of('Contents'));
  const chunks: string[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const s = doc.context.lookup(contents.get(i));
      if (s instanceof PDFRawStream) chunks.push(decodeContentStreamLatin1(s));
    }
  } else if (contents !== undefined) {
    const s = doc.context.lookup(contents);
    if (s instanceof PDFRawStream) chunks.push(decodeContentStreamLatin1(s));
  }
  return chunks.join('\n');
}

/* ============================================================================
 * Roadmap #17: Inspect Missing Glyphs & Bad /ToUnicode Text Maps
 * ============================================================================ */

export async function inspectPdfMissingGlyphs(
  pdfBuffer: ArrayBuffer,
): Promise<MissingGlyphAuditReport> {
  const doc = await PDFDocument.load(new Uint8Array(pdfBuffer), { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  const pages = doc.getPages();
  const findings: MissingGlyphAuditFinding[] = [];
  let totalFontsChecked = 0;

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const page = pages[pIdx];
    if (page === undefined) continue;
    const res = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
    const fonts = res?.lookupMaybe(PDFName.of('Font'), PDFDict);
    if (fonts === undefined) continue;

    const stream = getPageCombinedContentStream(doc, pIdx);
    const tofuHits = (stream.match(/\uFFFD|\u25A1/g) ?? []).length;

    for (const [, fRef] of fonts.entries()) {
      const fDict = doc.context.lookupMaybe(fRef, PDFDict);
      if (fDict === undefined) continue;
      totalFontsChecked += 1;

      const baseObj = fDict.get(PDFName.of('BaseFont'));
      const fontName = baseObj instanceof PDFName ? baseObj.decodeText() : 'UnnamedFont';
      const hasToUnicode = fDict.has(PDFName.of('ToUnicode'));
      const desc = fDict.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
      let embedded =
        desc !== undefined &&
        (desc.has(PDFName.of('FontFile')) || desc.has(PDFName.of('FontFile2')) || desc.has(PDFName.of('FontFile3')));

      // DescendantFonts check for Type0 CID fonts
      if (!embedded) {
        const descArr = fDict.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
        if (descArr !== undefined && descArr.size() > 0) {
          const cidDict = descArr.lookupMaybe(0, PDFDict);
          const cidDesc = cidDict?.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
          if (
            cidDesc !== undefined &&
            (cidDesc.has(PDFName.of('FontFile')) || cidDesc.has(PDFName.of('FontFile2')) || cidDesc.has(PDFName.of('FontFile3')))
          ) {
            embedded = true;
          }
        }
      }

      const finding = classifyGlyphAuditFinding({
        pageNumber1: pIdx + 1,
        fontName,
        embedded,
        hasToUnicode,
        replacementCharCount: tofuHits,
        sampleSnippet: fontName,
      });
      if (finding !== null) findings.push(finding);
    }
  }

  return {
    totalFontsChecked,
    badTextMapCount: findings.filter((f) => f.kind === 'bad-text-map').length,
    missingPrintedGlyphCount: findings.filter((f) => f.kind === 'missing-printed-glyph').length,
    findings,
  };
}

/* ============================================================================
 * Roadmap #18: Inspect White Overprint Objects & Plate Context
 * ============================================================================ */

export async function inspectPdfWhiteOverprint(
  pdfBuffer: ArrayBuffer,
): Promise<WhiteOverprintReport> {
  const doc = await PDFDocument.load(new Uint8Array(pdfBuffer), { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  const pages = doc.getPages();
  const findings: WhiteOverprintFinding[] = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const page = pages[pIdx];
    if (page === undefined) continue;
    const res = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
    const extGState = res?.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
    const overprintGsNames = new Set<string>();

    if (extGState !== undefined) {
      for (const [keyName, ref] of extGState.entries()) {
        const gs = doc.context.lookupMaybe(ref, PDFDict);
        if (gs === undefined) continue;
        const opUpper = gs.get(PDFName.of('OP'));
        const opLower = gs.get(PDFName.of('op'));
        if (opUpper === PDFBool.True || opLower === PDFBool.True) {
          overprintGsNames.add(keyName.decodeText());
        }
      }
    }

    const spotPlates: string[] = [];
    const csDict = res?.lookupMaybe(PDFName.of('ColorSpace'), PDFDict);
    if (csDict !== undefined) {
      for (const [, csRef] of csDict.entries()) {
        const csArr = doc.context.lookupMaybe(csRef, PDFArray);
        if (csArr !== undefined && csArr.size() >= 2 && csArr.get(0) === PDFName.of('Separation')) {
          const nm = csArr.get(1);
          if (nm instanceof PDFName) spotPlates.push(nm.decodeText());
        }
      }
    }

    if (overprintGsNames.size > 0) {
      const stream = getPageCombinedContentStream(doc, pIdx);
      findings.push(...auditWhiteOverprintContentStream(pIdx + 1, stream, overprintGsNames, spotPlates));
    }
  }

  return {
    pagesScanned: pages.length,
    findings,
    printerProofRecommended: findings.length > 0,
    advisoryEn:
      findings.length > 0
        ? 'White overprint detected — screen simulation is inconclusive; request a hard RIP proof from your printer.'
        : 'No white-overprint fill/stroke/text hazards detected across scanned pages.',
    advisoryAr:
      findings.length > 0
        ? 'تم رصد عناصر بيضاء مضبوطة على الطباعة الفوقية — محاكاة الشاشة غير حاسمة؛ اطلب بروفة مطبعة فعلية.'
        : 'لم يتم رصد مخاطر طباعة فوقية بيضاء في الصفحات المفحوصة.',
  };
}

/* ============================================================================
 * Roadmap #19: Extract & Audit Named Dieline Cutting Path
 * ============================================================================ */

export function parsePdfVectorPathSegments(streamText: string): readonly DielineSegmentPt[] {
  const segments: DielineSegmentPt[] = [];
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let hasStart = false;

  const lines = streamText.replace(/\r\n/g, '\n').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    const mMove = /^(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+m\b/.exec(line);
    if (mMove !== null) {
      curX = Number.parseFloat(mMove[1] ?? '0');
      curY = Number.parseFloat(mMove[2] ?? '0');
      startX = curX;
      startY = curY;
      hasStart = true;
      continue;
    }
    const mLine = /^(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+l\b/.exec(line);
    if (mLine !== null && hasStart) {
      const nx = Number.parseFloat(mLine[1] ?? '0');
      const ny = Number.parseFloat(mLine[2] ?? '0');
      segments.push({ x1: curX, y1: curY, x2: nx, y2: ny });
      curX = nx;
      curY = ny;
      continue;
    }
    const mRect = /^(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+re\b/.exec(line);
    if (mRect !== null) {
      const rx = Number.parseFloat(mRect[1] ?? '0');
      const ry = Number.parseFloat(mRect[2] ?? '0');
      const rw = Number.parseFloat(mRect[3] ?? '0');
      const rh = Number.parseFloat(mRect[4] ?? '0');
      segments.push(
        { x1: rx, y1: ry, x2: rx + rw, y2: ry },
        { x1: rx + rw, y1: ry, x2: rx + rw, y2: ry + rh },
        { x1: rx + rw, y1: ry + rh, x2: rx, y2: ry + rh },
        { x1: rx, y1: ry + rh, x2: rx, y2: ry },
      );
      continue;
    }
    if (/^h\b/.test(line) && hasStart) {
      if (Math.hypot(curX - startX, curY - startY) > 0.05) {
        segments.push({ x1: curX, y1: curY, x2: startX, y2: startY });
      }
      curX = startX;
      curY = startY;
    }
  }
  return segments;
}

export async function auditNamedDielineInPdf(
  pdfBuffer: ArrayBuffer,
  pathName = 'Dieline',
): Promise<DielineAuditReport> {
  const doc = await PDFDocument.load(new Uint8Array(pdfBuffer), { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  const stream = getPageCombinedContentStream(doc, 0);
  const segs = parsePdfVectorPathSegments(stream);
  return auditDielinePathSegments(pathName, segs);
}

/* ============================================================================
 * Roadmap #25: Export Dimensioned Book Jacket Spread Overlay PDF
 * ============================================================================ */

export async function exportDimensionedJacketOverlayPdf(
  plan: BookJacketSpreadPlan,
  outputFileName: string,
): Promise<OutputArtifact> {
  const doc = await PDFDocument.create();
  const wPt = plan.totalWithBleedWidthMm * MM_TO_PT;
  const hPt = plan.totalWithBleedHeightMm * MM_TO_PT;
  const bleedPt = plan.bleedMm * MM_TO_PT;
  const page = doc.addPage([wPt, hPt]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const reg = await doc.embedFont(StandardFonts.Helvetica);

  // Outer bleed box
  page.drawRectangle({ x: 0, y: 0, width: wPt, height: hPt, borderColor: rgb(0.95, 0.4, 0.11), borderWidth: 1.2 });
  // Inner trim box
  page.drawRectangle({
    x: bleedPt,
    y: bleedPt,
    width: plan.totalTrimWidthMm * MM_TO_PT,
    height: plan.totalTrimHeightMm * MM_TO_PT,
    borderColor: rgb(0.15, 0.29, 0.87),
    borderWidth: 1.4,
  });

  // Draw vertical fold/hinge/spine lines with millimeter callouts
  for (const fold of plan.foldPositionsFromLeftTrimMm) {
    const fx = bleedPt + fold.xMm * MM_TO_PT;
    page.drawLine({
      start: { x: fx, y: 0 },
      end: { x: fx, y: hPt },
      thickness: 0.9,
      color: rgb(0.41, 0.21, 0.87),
      dashArray: [5, 4],
    });
    page.drawText(sanitizeForWinAnsi(`${fold.label} (${String(fold.xMm)}mm)`), {
      x: Math.min(wPt - 110, fx + 4),
      y: hPt - bleedPt - 16,
      size: 7.5,
      font: reg,
      color: rgb(0.1, 0.11, 0.22),
    });
  }

  page.drawText(
    sanitizeForWinAnsi(
      `Book Jacket Spread Overlay | Trim: ${String(plan.totalTrimWidthMm)} x ${String(plan.totalTrimHeightMm)} mm | Spine: ${String(plan.spineWidthMm)} mm | Hinge: ${String(plan.hingeWidthMm)} mm | Bleed: ${String(plan.bleedMm)} mm`,
    ),
    {
      x: bleedPt + 12,
      y: bleedPt + 12,
      size: 9,
      font: bold,
      color: rgb(0.06, 0.08, 0.17),
    },
  );

  const saved = await savePdfClean(doc);
  return {
    fileName: sanitizeFileName(outputFileName, '.pdf'),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}

/* ============================================================================
 * Roadmap #26: Audit Repeated Artwork Placements (Scale & Rotation) + Contact Sheet PDF
 * ============================================================================ */

export interface ArtworkPlacementEntry {
  readonly sha256Prefix: string;
  readonly pageNumber1: number;
  readonly xObjectName: string;
  readonly scaleXPt: number;
  readonly scaleYPt: number;
  readonly rotationDeg: number;
}

export interface RepeatedArtworkGroup {
  readonly sha256Prefix: string;
  readonly byteLength: number;
  readonly placements: readonly ArtworkPlacementEntry[];
  readonly hasScaleOrRotationVariance: boolean;
}

export async function auditRepeatedArtworkAndContactSheet(
  pdfBuffer: ArrayBuffer,
  outputFileName: string,
): Promise<{
  readonly groups: readonly RepeatedArtworkGroup[];
  readonly contactSheetArtifact: OutputArtifact;
}> {
  const doc = await PDFDocument.load(new Uint8Array(pdfBuffer), { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  const pages = doc.getPages();
  const byHash = new Map<string, { byteLength: number; placements: ArtworkPlacementEntry[] }>();

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const page = pages[pIdx];
    if (page === undefined) continue;
    const res = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
    const xObjs = res?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (xObjs === undefined) continue;
    const stream = getPageCombinedContentStream(doc, pIdx);

    for (const [kName, xRef] of xObjs.entries()) {
      const obj = doc.context.lookup(xRef);
      if (!(obj instanceof PDFRawStream)) continue;
      if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;

      const copy = new Uint8Array(obj.contents.byteLength);
      copy.set(obj.contents);
      const hashHex = (await computePdfSha256Hex(copy.buffer)).slice(0, 12);
      const nameStr = kName.decodeText();

      // Match preceding `a b c d e f cm` right before `/Name Do`
      const rx = new RegExp(`(-?\\d+(?:\\.\\d+)?)\\s+(-?\\d+(?:\\.\\d+)?)\\s+(-?\\d+(?:\\.\\d+)?)\\s+(-?\\d+(?:\\.\\d+)?)\\s+-?\\d+(?:\\.\\d+)?\\s+-?\\d+(?:\\.\\d+)?\\s+cm[\\s\\S]{0,60}?\\/${escapeRegexLiteral(nameStr)}\\s+Do`, 'g');
      let m = rx.exec(stream);
      let foundTransform = false;
      const bucket = byHash.get(hashHex) ?? { byteLength: obj.contents.byteLength, placements: [] };

      while (m !== null) {
        foundTransform = true;
        const a = Number.parseFloat(m[1] ?? '0');
        const b = Number.parseFloat(m[2] ?? '0');
        const c = Number.parseFloat(m[3] ?? '0');
        const d = Number.parseFloat(m[4] ?? '0');
        const scaleXPt = Number(Math.hypot(a, b).toFixed(1));
        const scaleYPt = Number(Math.hypot(c, d).toFixed(1));
        const rotationDeg = Math.round((Math.atan2(b, a) * 180) / Math.PI);
        bucket.placements.push({ sha256Prefix: hashHex, pageNumber1: pIdx + 1, xObjectName: nameStr, scaleXPt, scaleYPt, rotationDeg });
        m = rx.exec(stream);
      }
      if (!foundTransform) {
        bucket.placements.push({ sha256Prefix: hashHex, pageNumber1: pIdx + 1, xObjectName: nameStr, scaleXPt: 0, scaleYPt: 0, rotationDeg: 0 });
      }
      byHash.set(hashHex, bucket);
    }
  }

  const groups: RepeatedArtworkGroup[] = [];
  for (const [sha256Prefix, data] of byHash.entries()) {
    if (data.placements.length < 2) continue;
    const first = data.placements[0];
    const hasVar =
      first !== undefined &&
      data.placements.some(
        (pl) => Math.abs(pl.scaleXPt - first.scaleXPt) > 1 || Math.abs(pl.scaleYPt - first.scaleYPt) > 1 || pl.rotationDeg !== first.rotationDeg,
      );
    groups.push({ sha256Prefix, byteLength: data.byteLength, placements: data.placements, hasScaleOrRotationVariance: hasVar });
  }

  // Generate Contact Sheet PDF listing every placement before replacement
  const sheetDoc = await PDFDocument.create();
  const sheetPage = sheetDoc.addPage(PageSizes.A4);
  const { width, height } = sheetPage.getSize();
  const bold = await sheetDoc.embedFont(StandardFonts.HelveticaBold);
  const reg = await sheetDoc.embedFont(StandardFonts.Helvetica);

  sheetPage.drawRectangle({ x: 0, y: height - 72, width, height: 72, color: rgb(0.06, 0.08, 0.17) });
  sheetPage.drawText('Repeated Artwork Placements Contact Sheet', { x: 40, y: height - 38, size: 15, font: bold, color: rgb(1, 1, 1) });
  sheetPage.drawText(`Repeated assets: ${String(groups.length)} | Generated ${getLocalIsoDate()}`, { x: 40, y: height - 56, size: 9.5, font: reg, color: rgb(0.75, 0.8, 0.95) });

  let y = height - 98;
  if (groups.length === 0) {
    sheetPage.drawText('No repeated embedded artwork assets detected across pages.', { x: 40, y, size: 11, font: reg, color: rgb(0.2, 0.25, 0.35) });
  } else {
    for (const grp of groups) {
      if (y < 70) break;
      sheetPage.drawText(
        `Asset #${grp.sha256Prefix} (${String(grp.placements.length)} placements, ${String(grp.byteLength)} B)${grp.hasScaleOrRotationVariance ? ' [SCALE/ROTATION VARIES]' : ''}`,
        { x: 40, y, size: 10.5, font: bold, color: rgb(0.41, 0.21, 0.87) },
      );
      y -= 18;
      for (const pl of grp.placements.slice(0, 8)) {
        sheetPage.drawText(
          `  - p.${String(pl.pageNumber1)} (/${pl.xObjectName}): ${String(pl.scaleXPt)} x ${String(pl.scaleYPt)} pt | rot ${String(pl.rotationDeg)} deg`,
          { x: 48, y, size: 9.5, font: reg, color: rgb(0.12, 0.15, 0.24) },
        );
        y -= 15;
        if (y < 60) break;
      }
      y -= 8;
    }
  }

  const saved = await savePdfClean(sheetDoc);
  return {
    groups,
    contactSheetArtifact: {
      fileName: sanitizeFileName(outputFileName, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}

/* ============================================================================
 * Roadmap #30: Export Press Corrections Pack PDF (Cropped Evidence + Numbered Pins)
 * ============================================================================ */

export async function exportPressCorrectionsPackPdf(
  sourceBuffer: ArrayBuffer,
  pins: readonly PressCorrectionPin[],
  outputFileName: string,
): Promise<OutputArtifact> {
  if (pins.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add at least one press correction pin first.');
  }
  const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), { updateMetadata: false, ignoreEncryption: true });
  const srcPages = srcDoc.getPages();
  const outDoc = await PDFDocument.create();
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const reg = await outDoc.embedFont(StandardFonts.Helvetica);
  const typed = await createAnyTextWriter(outDoc, pins.map((p) => p.instruction));

  let page = outDoc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 36;
  page.drawRectangle({ x: 0, y: height - 66, width, height: 66, color: rgb(0.06, 0.08, 0.17) });
  page.drawText('Press Corrections Sheet — Numbered Pins & Cropped Evidence', { x: margin, y: height - 38, size: 14, font: bold, color: rgb(1, 1, 1) });
  page.drawText(`${String(pins.length)} numbered pin(s) | ${getLocalIsoDate()}`, { x: margin, y: height - 54, size: 9, font: reg, color: rgb(0.75, 0.8, 0.95) });

  let y = height - 86;
  for (const pin of pins) {
    const cardH = 110;
    if (y - cardH < 40) {
      page = outDoc.addPage(PageSizes.A4);
      y = height - 44;
    }

    page.drawRectangle({ x: margin, y: y - cardH, width: width - margin * 2, height: cardH, color: rgb(0.97, 0.98, 1), borderColor: rgb(0.84, 0.87, 0.95), borderWidth: 0.75 });

    // Crop region around pin on source page
    const sp = srcPages[Math.max(0, Math.min(srcPages.length - 1, pin.pageNumber1 - 1))];
    if (sp !== undefined) {
      if (!sp.node.has(PDFName.of('Contents'))) {
        sp.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
      }
      const { width: sw, height: sh } = sp.getSize();
      const cx = pin.xRatio * sw;
      const cy = (1 - pin.yRatio) * sh;
      const halfW = sw * 0.18;
      const halfH = sh * 0.14;
      const left = Math.max(0, cx - halfW);
      const bottom = Math.max(0, cy - halfH);
      const right = Math.min(sw, cx + halfW);
      const top = Math.min(sh, cy + halfH);
      const cropped = await outDoc.embedPage(sp, { left, bottom, right: Math.max(left + 20, right), top: Math.max(bottom + 20, top) });
      const boxW = 160;
      const boxH = 86;
      const sc = Math.min(boxW / Math.max(1, cropped.width), boxH / Math.max(1, cropped.height));
      const dw = cropped.width * sc;
      const dh = cropped.height * sc;
      page.drawRectangle({ x: margin + 10, y: y - cardH + 12, width: boxW, height: boxH, color: rgb(1, 1, 1), borderColor: rgb(0.85, 0.88, 0.95), borderWidth: 0.5 });
      page.drawPage(cropped, { x: margin + 10 + (boxW - dw) / 2, y: y - cardH + 12 + (boxH - dh) / 2, width: dw, height: dh });
      // Draw numbered orange pin marker at center of crop
      page.drawCircle({ x: margin + 10 + boxW / 2, y: y - cardH + 12 + boxH / 2, size: 9, color: rgb(1, 0.39, 0.11) });
      page.drawText(String(pin.pinNumber), { x: margin + 10 + boxW / 2 - 3, y: y - cardH + 12 + boxH / 2 - 3, size: 8, font: bold, color: rgb(1, 1, 1) });
    }

    const tx = margin + 184;
    page.drawText(`Pin #${String(pin.pinNumber)}  |  Page ${String(pin.pageNumber1)}  (${String(Math.round(pin.xRatio * 100))}%, ${String(Math.round(pin.yRatio * 100))}%)`, {
      x: tx,
      y: y - 24,
      size: 10.5,
      font: bold,
      color: rgb(0.41, 0.21, 0.87),
    });
    typed.write(page, `Instruction: ${pin.instruction}`, {
      x: tx,
      maxWidth: page.getWidth() - margin - 10 - tx,
      y: y - 46,
      size: 9.5,
      font: reg,
      color: rgb(0.1, 0.11, 0.22),
    });
    page.drawText('Printer Response (#): __________________________________________', {
      x: tx,
      y: y - 82,
      size: 9,
      font: reg,
      color: rgb(0.35, 0.4, 0.52),
    });
    y -= cardH + 12;
  }

  const saved = await savePdfClean(outDoc);
  return {
    fileName: sanitizeFileName(outputFileName, '.pdf'),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}

/* ============================================================================
 * Roadmap #31: Record Physical Sign-Off (Separate Local Job Folder ZIP)
 * ============================================================================ */

export function exportPhysicalSignOffFolderZip(
  record: PhysicalSignOffRecord,
  samplePhotoBytes: Uint8Array | null,
): OutputArtifact {
  const folder = sanitizeZipEntryName(`${record.jobCode}-physical-signoff`);
  const summaryMd = [
    `# Physical Print Sign-Off Record — ${record.jobCode}`,
    `- Paper Reference: **${record.paperReference}**`,
    `- Proof Date: **${record.proofDateIso}**`,
    `- Approved By: **${record.approvedBy}**`,
    `- Sample Photo: **${record.samplePhotoFileName}**`,
    `- Stored Separately from Client PDF: **Yes**`,
    '',
    '## Press Notes',
    record.pressNotes || 'None recorded.',
  ].join('\n');

  const files: Zippable = {
    [`${folder}/physical-signoff-record.json`]: new TextEncoder().encode(JSON.stringify(record, null, 2)),
    [`${folder}/signoff-summary.md`]: new TextEncoder().encode(`\uFEFF${summaryMd}`),
  };
  if (samplePhotoBytes !== null && samplePhotoBytes.byteLength > 0) {
    files[`${folder}/${sanitizeZipEntryName(record.samplePhotoFileName)}`] = samplePhotoBytes;
  }

  const zipped = zipSync(files, { level: 6 });
  return {
    fileName: sanitizeFileName(`${record.jobCode}-physical-signoff-folder`, '.zip'),
    mimeType: 'application/zip',
    byteLength: zipped.byteLength,
    buffer: toIndependentBuffer(zipped),
  };
}
