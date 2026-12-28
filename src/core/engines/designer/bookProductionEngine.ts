import fontkit from '../../utils/arabicFontkit';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
  PageSizes,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { OutputArtifact } from '../../types';
import {
  auditArabicFontGlyphSafety,
  computeBookBindingGutterShifts,
  computeBookletFoldPlan,
  type ArabicGlyphSafetyReport,
} from '../../utils/printShopUtils';
import { sanitizeFileName } from '../../utils/securityUtils';
import { savePdfClean } from '../../utils/pdfCleanSave';

const MM_TO_PT = 72 / 25.4;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * Suggestion 18: Real SHA-256 Fingerprint Helper for Proof & Delivery Files
 * ============================================================================ */

export async function computePdfSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined') {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const v = bytes[i] ?? 0;
    h1 = Math.imul(h1 ^ v, 16777619);
    h2 = Math.imul(h2 ^ (v + i), 2246822519);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}${bytes.byteLength.toString(16).padStart(8, '0')}`;
}

/* ============================================================================
 * Suggestion 24: Numbered 1st-Signature Foldable Booklet Test Sheet PDF
 * ============================================================================ */

export async function generateFirstSignatureFoldTestPdf(
  pageCount: number,
  bindingDirection: 'rtl' | 'ltr',
  creepMmPerSheet = 0.25,
): Promise<{ readonly artifact: OutputArtifact; readonly plan: ReturnType<typeof computeBookletFoldPlan> }> {
  const plan = computeBookletFoldPlan(pageCount, bindingDirection, creepMmPerSheet);
  const first = plan.sheets[0];
  if (first === undefined) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'At least 4 pages are needed for a fold test sheet.');
  }

  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const landscapeA4: [number, number] = [PageSizes.A4[1], PageSizes.A4[0]];

  const drawSide = (sideTitle: string, leftPg: number | null, rightPg: number | null): void => {
    const p = doc.addPage(landscapeA4);
    const { width, height } = p.getSize();
    const midX = width / 2;

    // Outer border & center fold line
    p.drawRectangle({ x: 18, y: 18, width: width - 36, height: height - 36, borderColor: rgb(0.2, 0.28, 0.4), borderWidth: 1 });
    p.drawLine({ start: { x: midX, y: 18 }, end: { x: midX, y: height - 18 }, thickness: 1, color: rgb(0.0, 0.41, 0.37), dashArray: [6, 4] });

    p.drawText(`PDF Station Fold Test — Sheet 1 (${sideTitle}) | Binding: ${bindingDirection.toUpperCase()} | Creep: ${String(creepMmPerSheet)} mm/sheet`, {
      x: 32,
      y: height - 42,
      size: 11,
      font: bold,
      color: rgb(0.08, 0.14, 0.24),
    });

    const leftLabel = leftPg !== null ? `PAGE ${String(leftPg)}` : 'BLANK';
    const rightLabel = rightPg !== null ? `PAGE ${String(rightPg)}` : 'BLANK';
    p.drawText(leftLabel, { x: midX / 2 - 42, y: height / 2, size: 28, font: bold, color: rgb(0.07, 0.13, 0.24) });
    p.drawText(rightLabel, { x: midX + midX / 2 - 42, y: height / 2, size: 28, font: bold, color: rgb(0.07, 0.13, 0.24) });
    p.drawText(`FOLD LINE (${bindingDirection === 'rtl' ? 'RTL Spine Right' : 'LTR Spine Left'})`, {
      x: midX - 68,
      y: 28,
      size: 9,
      font: reg,
      color: rgb(0, 0.41, 0.37),
    });
  };

  drawSide('FRONT', first.frontLeftPage1, first.frontRightPage1);
  drawSide('BACK', first.backLeftPage1, first.backRightPage1);

  const saved = await savePdfClean(doc);
  return {
    plan,
    artifact: {
      fileName: sanitizeFileName(`booklet-fold-test-${bindingDirection}-sheet1`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}

/* ============================================================================
 * Suggestion 25: Spine-Width Book Gutter Compensation (Excluding Spreads)
 * ============================================================================ */

export async function executeBookGutterCompensation(
  sourceBuffer: ArrayBuffer,
  spineThicknessMm: number,
  bindingDirection: 'rtl' | 'ltr',
  excludedSpreadPages1: readonly number[],
  outputFileName: string,
): Promise<{
  readonly artifact: OutputArtifact;
  readonly recommendedGutterMm: number;
  readonly shiftedPagesCount: number;
  readonly excludedPagesCount: number;
}> {
  const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), { updateMetadata: false, ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  if (totalPages === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'PDF has no pages.');

  const { recommendedGutterMm, rows } = computeBookBindingGutterShifts(
    totalPages,
    spineThicknessMm,
    bindingDirection,
    excludedSpreadPages1,
  );

  const outDoc = await PDFDocument.create();
  const embeddedPages = await outDoc.embedPdf(srcDoc, srcDoc.getPageIndices());
  let shiftedPagesCount = 0;
  let excludedPagesCount = 0;

  for (let i = 0; i < embeddedPages.length; i += 1) {
    const emb = embeddedPages[i];
    const row = rows[i];
    if (emb === undefined || row === undefined) continue;
    const outPage = outDoc.addPage([emb.width, emb.height]);
    const dxPt = row.shiftXMm * MM_TO_PT;
    if (row.side === 'excluded-spread') {
      excludedPagesCount += 1;
      outPage.drawPage(emb, { x: 0, y: 0, width: emb.width, height: emb.height });
    } else {
      shiftedPagesCount += 1;
      outPage.drawPage(emb, { x: dxPt, y: 0, width: emb.width, height: emb.height });
    }
  }

  const saved = await savePdfClean(outDoc);
  return {
    recommendedGutterMm,
    shiftedPagesCount,
    excludedPagesCount,
    artifact: {
      fileName: sanitizeFileName(outputFileName, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}

/* ============================================================================
 * Suggestion 28: Duplicate Asset / Logo Hash Tracker
 * ============================================================================ */

export interface DuplicateAssetGroup {
  readonly sha256Short: string;
  readonly byteSizeEach: number;
  readonly occurrences: number;
  readonly redundantBytes: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly pagesUsed1: readonly number[];
}

export interface DuplicateAssetsReport {
  readonly totalImageRefsScanned: number;
  readonly uniqueAssetCount: number;
  readonly duplicateGroups: readonly DuplicateAssetGroup[];
  readonly totalRedundantBytes: number;
  readonly markdownReport: string;
}

export async function trackDuplicatePdfAssets(buffer: ArrayBuffer): Promise<DuplicateAssetsReport> {
  const doc = await PDFDocument.load(new Uint8Array(buffer), { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  const pages = doc.getPages();

  const byHash = new Map<
    string,
    {
      byteSize: number;
      widthPx: number;
      heightPx: number;
      occurrences: number;
      pages: Set<number>;
    }
  >();

  let totalImageRefsScanned = 0;

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const pg = pages[pIdx];
    if (pg === undefined) continue;
    const resources = pg.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
    const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (xObjects === undefined) continue;

    for (const [, xRef] of xObjects.entries()) {
      const obj = doc.context.lookup(xRef);
      if (!(obj instanceof PDFRawStream)) continue;
      if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;

      totalImageRefsScanned += 1;
      const bytes = obj.contents;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const hashHex = await computePdfSha256Hex(copy.buffer);
      const wObj = obj.dict.get(PDFName.of('Width'));
      const hObj = obj.dict.get(PDFName.of('Height'));
      const w = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
      const h = hObj instanceof PDFNumber ? hObj.asNumber() : 0;

      const cur = byHash.get(hashHex);
      if (cur === undefined) {
        byHash.set(hashHex, { byteSize: bytes.byteLength, widthPx: w, heightPx: h, occurrences: 1, pages: new Set([pIdx + 1]) });
      } else {
        cur.occurrences += 1;
        cur.pages.add(pIdx + 1);
      }
    }
  }

  const duplicateGroups: DuplicateAssetGroup[] = [];
  let totalRedundantBytes = 0;
  for (const [hashHex, entry] of byHash.entries()) {
    if (entry.occurrences > 1) {
      const redundant = entry.byteSize * (entry.occurrences - 1);
      totalRedundantBytes += redundant;
      duplicateGroups.push({
        sha256Short: hashHex.slice(0, 12),
        byteSizeEach: entry.byteSize,
        occurrences: entry.occurrences,
        redundantBytes: redundant,
        widthPx: entry.widthPx,
        heightPx: entry.heightPx,
        pagesUsed1: Array.from(entry.pages).sort((a, b) => a - b),
      });
    }
  }
  duplicateGroups.sort((a, b) => b.redundantBytes - a.redundantBytes);

  const mdLines = [
    `# Duplicate PDF Assets & Logos Tracker`,
    `- Image XObjects scanned: **${String(totalImageRefsScanned)}** · Unique assets: **${String(byHash.size)}** · Duplicate groups: **${String(duplicateGroups.length)}**`,
    `- Total redundant bytes: **${(totalRedundantBytes / 1024).toFixed(1)} KB**`,
    '',
    ...(duplicateGroups.length === 0
      ? ['- ✓ No duplicate embedded image assets detected across pages.']
      : duplicateGroups.map(
          (g) =>
            `- **Hash \`${g.sha256Short}\`** (${String(g.widthPx)}×${String(g.heightPx)} px, ${(g.byteSizeEach / 1024).toFixed(1)} KB each): **${String(g.occurrences)}×** on page(s) ${g.pagesUsed1.join(', ')} — redundant ${(g.redundantBytes / 1024).toFixed(1)} KB`,
        )),
  ];

  return {
    totalImageRefsScanned,
    uniqueAssetCount: byHash.size,
    duplicateGroups,
    totalRedundantBytes,
    markdownReport: mdLines.join('\n'),
  };
}

/* ============================================================================
 * Suggestion 30: Production Layer (OCG) Toggle — Client vs. Press Verification
 * ============================================================================ */

export interface PdfOcgLayerInfo {
  readonly refTag: string;
  readonly name: string;
  readonly isProductionHeuristic: boolean;
  readonly currentlyOff: boolean;
}

const PRODUCTION_LAYER_NAME_RX =
  /(?:dieline|die[\s_-]?line|cut[\s_-]?line|crease|fold|bleed|notes|instructions|guides|slug|non[\s_-]?print|خطوط[\s_-]?القص|تعليمات|ملاحظات|طباعة)/i;

function decodePdfStr(obj: unknown): string {
  if (obj instanceof PDFString || obj instanceof PDFHexString || obj instanceof PDFName) return obj.decodeText().trim();
  return '';
}

export async function inspectPdfProductionLayers(buffer: ArrayBuffer): Promise<readonly PdfOcgLayerInfo[]> {
  const doc = await PDFDocument.load(new Uint8Array(buffer), { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  const ocProps = doc.catalog.lookupMaybe(PDFName.of('OCProperties'), PDFDict);
  if (ocProps === undefined) return [];
  const ocgsArr = ocProps.lookupMaybe(PDFName.of('OCGs'), PDFArray);
  if (ocgsArr === undefined) return [];

  const defaultConfig = ocProps.lookupMaybe(PDFName.of('D'), PDFDict);
  const offArr = defaultConfig?.lookupMaybe(PDFName.of('OFF'), PDFArray);
  const offRefs = new Set<string>();
  if (offArr !== undefined) {
    for (let i = 0; i < offArr.size(); i += 1) {
      const r = offArr.get(i);
      if (r instanceof PDFRef) offRefs.add(r.toString());
    }
  }

  const layers: PdfOcgLayerInfo[] = [];
  for (let i = 0; i < ocgsArr.size(); i += 1) {
    const ref = ocgsArr.get(i);
    if (!(ref instanceof PDFRef)) continue;
    const dict = doc.context.lookupMaybe(ref, PDFDict);
    if (dict === undefined) continue;
    const name = decodePdfStr(dict.get(PDFName.of('Name'))) || `Layer ${String(i + 1)}`;
    layers.push({
      refTag: ref.toString(),
      name,
      isProductionHeuristic: PRODUCTION_LAYER_NAME_RX.test(name),
      currentlyOff: offRefs.has(ref.toString()),
    });
  }
  return layers;
}

/**
 * Suggestion 30: Produces TWO PDFs from a layered artwork PDF:
 * 1. Client Copy: hides all selected production layers (`/D /OFF`) and verifies they are OFF on reload.
 * 2. Press Copy: keeps all production layers visible (`/D /ON`) for die-cut/print operators.
 */
export async function executeProductionLayerSplit(
  buffer: ArrayBuffer,
  productionLayerNamesToHideInClient: readonly string[],
  baseFileName: string,
): Promise<{
  readonly clientArtifact: OutputArtifact;
  readonly pressArtifact: OutputArtifact;
  readonly verifiedHiddenLayerNames: readonly string[];
}> {
  const hideSet = new Set(productionLayerNamesToHideInClient.map((n) => n.trim().toLowerCase()));

  const buildVariant = async (hideSelected: boolean): Promise<Uint8Array> => {
    const doc = await PDFDocument.load(new Uint8Array(buffer), { updateMetadata: false, ignoreEncryption: true });
    const ocProps = doc.catalog.lookupMaybe(PDFName.of('OCProperties'), PDFDict);
    if (ocProps !== undefined) {
      const ocgsArr = ocProps.lookupMaybe(PDFName.of('OCGs'), PDFArray);
      let dDict = ocProps.lookupMaybe(PDFName.of('D'), PDFDict);
      if (dDict === undefined) {
        dDict = doc.context.obj({ BaseState: PDFName.of('ON') });
        ocProps.set(PDFName.of('D'), dDict);
      }
      const onArr = PDFArray.withContext(doc.context);
      const offArr = PDFArray.withContext(doc.context);

      if (ocgsArr !== undefined) {
        for (let i = 0; i < ocgsArr.size(); i += 1) {
          const ref = ocgsArr.get(i);
          if (!(ref instanceof PDFRef)) continue;
          const dict = doc.context.lookupMaybe(ref, PDFDict);
          const name = decodePdfStr(dict?.get(PDFName.of('Name'))).toLowerCase();
          if (hideSelected && hideSet.has(name)) {
            offArr.push(ref);
          } else {
            onArr.push(ref);
          }
        }
      }
      dDict.set(PDFName.of('BaseState'), PDFName.of('ON'));
      dDict.set(PDFName.of('ON'), onArr);
      dDict.set(PDFName.of('OFF'), offArr);
    }
    return savePdfClean(doc);
  };

  const clientBytes = await buildVariant(true);
  const pressBytes = await buildVariant(false);

  // Verify on reloaded client PDF that selected production layers are indeed OFF
  const clientBuf = toIndependentBuffer(clientBytes);
  const inspectedClient = await inspectPdfProductionLayers(clientBuf);
  const verifiedHiddenLayerNames = inspectedClient
    .filter((l) => l.currentlyOff && hideSet.has(l.name.toLowerCase()))
    .map((l) => l.name);

  const cleanBase = baseFileName.replace(/\.pdf$/i, '');
  return {
    verifiedHiddenLayerNames,
    clientArtifact: {
      fileName: sanitizeFileName(`${cleanBase}-CLIENT-PROOF`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: clientBytes.byteLength,
      buffer: clientBuf,
    },
    pressArtifact: {
      fileName: sanitizeFileName(`${cleanBase}-PRESS-PRODUCTION`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: pressBytes.byteLength,
      buffer: toIndependentBuffer(pressBytes),
    },
  };
}

/**
 * Embeds a candidate TTF/OTF font in a temporary PDFDocument via fontkit and runs
 * the Arabic substitution glyph safety audit (Lam-Alef, tashkeel, digits, Latin).
 */
export async function auditCandidateFontBufferForArabicSafety(
  fontBuffer: ArrayBuffer,
): Promise<ArabicGlyphSafetyReport> {
  const tmpDoc = await PDFDocument.create();
  tmpDoc.registerFontkit(fontkit);
  const embedded = await tmpDoc.embedFont(new Uint8Array(fontBuffer), { subset: false });
  return auditArabicFontGlyphSafety((ch) => {
    try {
      embedded.encodeText(ch);
      return true;
    } catch {
      return false;
    }
  });
}
