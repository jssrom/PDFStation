import { createAnyTextWriter } from '../../utils/anyTextWriter';
import { zipSync, type Zippable } from 'fflate';
import { safeUnzlibSync } from '../../utils/safeInflate';
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFImage,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { DesignerToolOperation, SoftProofProfile } from '../../types.designer';
import { classifyRichBlackStream } from '../../utils/printShopUtils';
import {
  getLocalIsoDate,
  sanitizeFileName,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { encodeRgbaBuffer, openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import type { ProgressCallback } from '../structural/structuralEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

const MM_TO_PT = 72 / 25.4;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getBytes(sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, docId: DocumentId): Uint8Array {
  const buf = sourceBuffers[docId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${docId}`);
  return new Uint8Array(buf);
}

function decodeContentStream(stream: PDFRawStream): string {
  try {
    const filter = stream.dict.get(PDFName.of('Filter'));
    const raw = filter === PDFName.of('FlateDecode') ? safeUnzlibSync(stream.contents) : stream.contents;
    return new TextDecoder('latin1').decode(raw);
  } catch {
    return '';
  }
}

function getPageStreamText(doc: PDFDocument, page: ReturnType<PDFDocument['getPage']>): string {
  const contentsObj = page.node.get(PDFName.of('Contents'));
  if (contentsObj instanceof PDFRef) {
    const s = doc.context.lookup(contentsObj);
    return s instanceof PDFRawStream ? decodeContentStream(s) : '';
  }
  if (contentsObj instanceof PDFArray) {
    const chunks: string[] = [];
    for (let i = 0; i < contentsObj.size(); i += 1) {
      const s = doc.context.lookup(contentsObj.get(i));
      if (s instanceof PDFRawStream) chunks.push(decodeContentStream(s));
    }
    return chunks.join(' ');
  }
  return '';
}

/**
 * Estimates press Total Area Coverage (TAC % = C+M+Y+K) for an sRGB pixel using GCR black generation.
 * Deep saturated darks and 4-colour blacks exceed 300% TAC.
 */
export function estimatePixelInkCoveragePercent(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const c0 = 1 - rn;
  const m0 = 1 - gn;
  const y0 = 1 - bn;
  const kRaw = Math.min(c0, m0, y0);
  // Light GCR (0.65) typical of offset separations — allows rich darks to exceed 300% when C+M+Y+K stack
  const k = kRaw * 0.85;
  const c = Math.max(0, c0 - kRaw * 0.25);
  const m = Math.max(0, m0 - kRaw * 0.25);
  const y = Math.max(0, y0 - kRaw * 0.25);
  return Math.min(400, (c + m + y + k) * 100);
}

export function renderInkCoverageHeatmapRgba(
  rgba: Uint8ClampedArray,
  maxTacPercent: number,
): { readonly out: Uint8ClampedArray; readonly overLimitPercent: number; readonly peakTacPercent: number } {
  const out = new Uint8ClampedArray(rgba.length);
  const totalPixels = Math.max(1, rgba.length / 4);
  let overCount = 0;
  let peak = 0;

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i] ?? 255;
    const g = rgba[i + 1] ?? 255;
    const b = rgba[i + 2] ?? 255;
    const tac = estimatePixelInkCoveragePercent(r, g, b);
    if (tac > peak) peak = tac;

    if (tac > maxTacPercent) {
      overCount += 1;
      // Bright magenta-red alert highlight
      out[i] = 225; out[i + 1] = 20; out[i + 2] = 65; out[i + 3] = 255;
    } else if (tac > maxTacPercent * 0.85) {
      // Amber caution highlight
      out[i] = 245; out[i + 1] = 158; out[i + 2] = 11; out[i + 3] = 255;
    } else {
      const gray = Math.min(255, Math.round((0.299 * r + 0.587 * g + 0.114 * b) * 0.5 + 125));
      out[i] = gray; out[i + 1] = gray; out[i + 2] = gray; out[i + 3] = 255;
    }
  }
  return {
    out,
    overLimitPercent: Number(((overCount / totalPixels) * 100).toFixed(2)),
    peakTacPercent: Math.round(peak),
  };
}

/**
 * Designer 1: Ink Coverage Check — generates a per-page TAC heat-map PDF flagging spots > 300% ink.
 */
export async function executeInkCoverageCheck(
  op: Extract<DesignerToolOperation, { readonly tool: 'ink-coverage-check' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(10, 'analyzing-ink-coverage');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const outDoc = await PDFDocument.create();
  const font = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const limit = Math.max(200, Math.min(360, op.maxTacPercent));
  const reportLines = [`# Ink Coverage Report (TAC Limit: ${String(limit)}%)`, ''];

  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const rendered = session.renderPageRgba(i, 1.25);
      const heat = renderInkCoverageHeatmapRgba(rendered.rgba, limit);
      const jpg = await encodeRgbaBuffer(heat.out, rendered.width, rendered.height, 'image/jpeg', 0.86);
      const emb = await outDoc.embedJpg(jpg);
      const page = outDoc.addPage([rendered.pageWidthPt, rendered.pageHeightPt]);
      page.drawImage(emb, { x: 0, y: 0, width: rendered.pageWidthPt, height: rendered.pageHeightPt });

      // Legend badge at bottom
      page.drawRectangle({ x: 10, y: 8, width: Math.min(rendered.pageWidthPt - 20, 340), height: 18, color: rgb(0.98, 0.99, 1), borderColor: rgb(0.7, 0.75, 0.82), borderWidth: 0.6 });
      page.drawText(
        `ESTIMATE p.${String(i + 1)}: ~${String(heat.peakTacPercent)}% peak | >${String(limit)}%: ${String(heat.overLimitPercent)}% (sRGB approx., not RIP)`,
        { x: 16, y: 13, size: 8, font, color: heat.overLimitPercent > 0 ? rgb(0.75, 0.08, 0.16) : rgb(0.04, 0.45, 0.28) },
      );

      reportLines.push(
        `- **Page ${String(i + 1)}:** Peak ~${String(heat.peakTacPercent)}% · Area > ${String(limit)}%: **${String(heat.overLimitPercent)}%** ${heat.overLimitPercent > 0 ? '⚠ OVER LIMIT' : '✓ OK'}`,
      );
      onProgress(15 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 80), 'checking-ink');
    }
  } finally {
    session.destroy();
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return {
    extractedText: reportLines.join('\n'),
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}

/**
 * Pure RGB -> CMYK print gamut soft-proof pixel transform simulating coated (FOGRA39 / SWOP)
 * or uncoated (FOGRA29) press gamut compression, ink dot gain, and paper white point.
 */
export function softProofRgbaForProfile(
  rgba: Uint8ClampedArray,
  profile: SoftProofProfile,
  simulatePaperWhite: boolean,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const satKeep = profile === 'uncoated-fogra29' ? 0.76 : profile === 'swop-v2' ? 0.84 : 0.88;
  const blackLift = profile === 'uncoated-fogra29' ? 30 : profile === 'swop-v2' ? 20 : 16;
  const paperR = simulatePaperWhite ? (profile === 'uncoated-fogra29' ? 243 : 249) : 255;
  const paperG = simulatePaperWhite ? (profile === 'uncoated-fogra29' ? 240 : 248) : 255;
  const paperB = simulatePaperWhite ? (profile === 'uncoated-fogra29' ? 231 : 242) : 255;

  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i] ?? 255;
    const g = rgba[i + 1] ?? 255;
    const b = rgba[i + 2] ?? 255;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;

    // Desaturate out-of-gamut neon RGB tones (especially electric blues & bright greens)
    const sr = luma + (r - luma) * satKeep;
    let sg = luma + (g - luma) * satKeep;
    let sb = luma + (b - luma) * satKeep;

    // Electric RGB blue & vivid green clip hardest in CMYK offset
    if (b > r + 45 && b > g + 25) sb = sb * 0.86 + luma * 0.14;
    if (g > r + 50 && g > b + 40) sg = sg * 0.88 + luma * 0.12;

    // Lift deep blacks to press Dmax + tint highlights to paper white point
    const mapChan = (v: number, paperMax: number): number => {
      const clamped = Math.max(0, Math.min(255, v));
      return Math.round(blackLift + (clamped / 255) * (paperMax - blackLift));
    };

    out[i] = mapChan(sr, paperR);
    out[i + 1] = mapChan(sg, paperG);
    out[i + 2] = mapChan(sb, paperB);
    out[i + 3] = 255;
  }
  return out;
}

/**
 * Designer 2: Soft Proof with ICC Profile (FOGRA39 / US Web Coated SWOP / Uncoated FOGRA29).
 */
export async function executeCmykSoftProof(
  op: Extract<DesignerToolOperation, { readonly tool: 'cmyk-soft-proof' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'simulating-cmyk-soft-proof');
  const session = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentId));
  const outDoc = await PDFDocument.create();
  const scale = op.dpi / 72;

  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const rendered = session.renderPageRgba(i, scale);
      const proofed = softProofRgbaForProfile(rendered.rgba, op.profile, op.simulatePaperWhite);
      const jpg = await encodeRgbaBuffer(proofed, rendered.width, rendered.height, 'image/jpeg', 0.9);
      const emb = await outDoc.embedJpg(jpg);
      const page = outDoc.addPage([rendered.pageWidthPt, rendered.pageHeightPt]);
      page.drawImage(emb, { x: 0, y: 0, width: rendered.pageWidthPt, height: rendered.pageHeightPt });
      onProgress(15 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 80), 'soft-proofing-pages');
    }
  } finally {
    session.destroy();
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export interface PlacedImagePpiEntry {
  readonly pageNumber: number;
  readonly name: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly xPt: number;
  readonly yPt: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly effectivePpi: number;
  readonly isLowRes: boolean;
}

/**
 * Designer 3: Low-Resolution PPI Overlay Map — parses content stream CTM placements,
 * computes effective PPI for every placed image, draws red callouts on any image < minPpi (300),
 * and exports both the annotated visual map PDF and a CSV table!
 */
export async function executeLowResMap(
  op: Extract<DesignerToolOperation, { readonly tool: 'low-res-map' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly images: readonly PlacedImagePpiEntry[] }> {
  onProgress(15, 'mapping-placed-image-ppi');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  const minPpi = Math.max(72, Math.min(600, op.minPpi));
  const entries: PlacedImagePpiEntry[] = [];

  type Mat = readonly [number, number, number, number, number, number];
  const mul = (m1: Mat, m2: Mat): Mat => [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const page = pages[pIdx];
    if (page === undefined) continue;
    const resources = page.node.normalizedEntries().Resources;
    const scanImageStream = (streamStr: string, resDict: PDFDict, initialCtm: Mat, depth: number): void => {
      if (depth > 4) return;
      const xObjects = resDict.lookupMaybe(PDFName.of('XObject'), PDFDict);
      if (xObjects === undefined) return;
      const tokens = streamStr.match(/\/[^\s/<>[\]()]+|[-+]?(?:\d+\.?\d*|\.\d+)|\b(?:q|Q|cm|Do)\b/g);
      if (tokens === null) return;

      const stack: Mat[] = [];
      let ctm: Mat = initialCtm;
      const numBuf: number[] = [];
      let lastName: string | null = null;

      for (const tok of tokens) {
        if (tok === 'q') { stack.push(ctm); numBuf.length = 0; }
        else if (tok === 'Q') { ctm = stack.pop() ?? initialCtm; numBuf.length = 0; }
        else if (tok === 'cm' && numBuf.length >= 6) {
          const v = numBuf.slice(-6);
          ctm = mul(ctm, [v[0] ?? 1, v[1] ?? 0, v[2] ?? 0, v[3] ?? 1, v[4] ?? 0, v[5] ?? 0]);
          numBuf.length = 0;
        } else if (tok === 'Do' && lastName !== null) {
          const keyName = lastName.slice(1);
          const refObj = xObjects.get(PDFName.of(keyName));
          const xObj = refObj !== undefined ? doc.context.lookup(refObj) : undefined;
          if (xObj instanceof PDFRawStream && xObj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
            const wObj = xObj.dict.get(PDFName.of('Width'));
            const hObj = xObj.dict.get(PDFName.of('Height'));
            const wPx = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
            const hPx = hObj instanceof PDFNumber ? hObj.asNumber() : 0;
            const placedW = Math.hypot(ctm[0], ctm[1]);
            const placedH = Math.hypot(ctm[2], ctm[3]);
            if (wPx > 0 && hPx > 0 && placedW > 4 && placedH > 4) {
              // Transform all 4 corners of unit square [0,1]x[0,1] so negative Y-scale (WeasyPrint/Chrome) & rotations align accurately!
              const corners: readonly (readonly [number, number])[] = [
                [ctm[4], ctm[5]],
                [ctm[0] + ctm[4], ctm[1] + ctm[5]],
                [ctm[2] + ctm[4], ctm[3] + ctm[5]],
                [ctm[0] + ctm[2] + ctm[4], ctm[1] + ctm[3] + ctm[5]],
              ];
              const xs = corners.map((c) => c[0]);
              const ys = corners.map((c) => c[1]);
              const xPt = Math.min(...xs);
              const yPt = Math.min(...ys);
              const boxW = Math.max(4, Math.max(...xs) - xPt);
              const boxH = Math.max(4, Math.max(...ys) - yPt);

              const ppi = Math.round(Math.min(wPx / (placedW / 72), hPx / (placedH / 72)));
              const isLowRes = ppi < minPpi;
              entries.push({ pageNumber: pIdx + 1, name: keyName, widthPx: wPx, heightPx: hPx, xPt, yPt, widthPt: boxW, heightPt: boxH, effectivePpi: ppi, isLowRes });

              const col = isLowRes ? rgb(0.85, 0.08, 0.14) : rgb(0.04, 0.55, 0.36);
              page.drawRectangle({
                x: xPt,
                y: yPt,
                width: boxW,
                height: boxH,
                borderColor: col,
                borderWidth: isLowRes ? 2.2 : 1.0,
                ...(isLowRes ? { color: rgb(0.95, 0.12, 0.18), opacity: 0.14 } : {}),
              });
              const tag = `${String(ppi)} PPI${isLowRes ? ' (LOW)' : ' OK'}`;
              const tagW = font.widthOfTextAtSize(tag, 9) + 10;
              page.drawRectangle({ x: xPt + 2, y: yPt + Math.max(2, boxH - 16), width: tagW, height: 14, color: col });
              page.drawText(tag, { x: xPt + 6, y: yPt + Math.max(5, boxH - 13), size: 9, font, color: rgb(1, 1, 1) });
            }
          } else if (xObj instanceof PDFRawStream && xObj.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) {
            const subResRaw = xObj.dict.get(PDFName.of('Resources'));
            const subResObj = subResRaw !== undefined ? doc.context.lookup(subResRaw) : undefined;
            const subRes = subResObj instanceof PDFDict ? subResObj : resDict;
            const matArr = xObj.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
            let formCtm: Mat = ctm;
            if (matArr !== undefined && matArr.size() >= 6) {
              const mv = [0, 1, 2, 3, 4, 5].map((mi) => {
                const it = matArr.get(mi);
                return it instanceof PDFNumber ? it.asNumber() : mi === 0 || mi === 3 ? 1 : 0;
              });
              formCtm = mul(ctm, [mv[0] ?? 1, mv[1] ?? 0, mv[2] ?? 0, mv[3] ?? 1, mv[4] ?? 0, mv[5] ?? 0]);
            }
            const flt = xObj.dict.get(PDFName.of('Filter'));
            try {
              const rawSub = flt === PDFName.of('FlateDecode') ? safeUnzlibSync(xObj.contents) : xObj.contents;
              scanImageStream(new TextDecoder('latin1').decode(rawSub), subRes, formCtm, depth + 1);
            } catch {
              // Ignore malformed form stream
            }
          }
          lastName = null;
          numBuf.length = 0;
        } else if (tok.startsWith('/')) { lastName = tok; }
        else {
          const n = Number.parseFloat(tok);
          if (Number.isFinite(n)) { numBuf.push(n); if (numBuf.length > 12) numBuf.shift(); }
        }
      }
    };

    scanImageStream(getPageStreamText(doc, page), resources, [1, 0, 0, 1, 0, 0], 0);
    onProgress(20 + Math.round(((pIdx + 1) / Math.max(1, pages.length)) * 70), 'annotating-ppi');
  }

  const lowCount = entries.filter((e) => e.isLowRes).length;
  const mdLines = [
    `# Low-Resolution Image Map (Threshold: ${String(minPpi)} PPI)`,
    `Placed raster images audited: **${String(entries.length)}** | Below ${String(minPpi)} PPI: **${String(lowCount)}**`,
    '',
    ...entries.map((e) => `- **Page ${String(e.pageNumber)} (${e.name}):** ${String(e.widthPx)}×${String(e.heightPx)} px -> **${String(e.effectivePpi)} PPI** ${e.isLowRes ? '⚠ LOW RES' : '✓ OK'}`),
  ];
  const csvLines = [
    'Page,Image,Pixels,Effective PPI,Status',
    ...entries.map((e) => [String(e.pageNumber), escapeCsvCell(e.name), `${String(e.widthPx)}x${String(e.heightPx)}`, String(e.effectivePpi), e.isLowRes ? 'LOW RES' : 'OK'].join(',')),
  ];

  const savedPdf = await savePdfClean(doc);
  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}`);
  onProgress(100, 'done');
  return {
    images: entries,
    extractedText: mdLines.join('\n'),
    artifacts: [
      { fileName: sanitizeFileName(`${op.outputBaseName}-ppi-map`, '.pdf'), mimeType: 'application/pdf', byteLength: savedPdf.byteLength, buffer: toIndependentBuffer(savedPdf) },
      { fileName: sanitizeFileName(`${op.outputBaseName}-ppi-report`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) },
    ],
  };
}

export interface RichBlackOverprintAudit {
  readonly richBlackTextPages: readonly number[];
  readonly intentionalBackgroundPages?: readonly number[];
  readonly maxSmallTextPtThreshold?: number;
  readonly whiteOverprintPages: readonly number[];
  readonly overprintExtGStates: number;
}

/**
 * Designer 4: Rich Black & Overprint Check — flags small text set in 4-colour rich black
 * and white objects drawn with active overprint (/OP true or /op true), which vanish on press!
 */
export async function executeRichBlackOverprintCheck(
  op: Extract<DesignerToolOperation, { readonly tool: 'rich-black-overprint' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly audit: RichBlackOverprintAudit }> {
  onProgress(15, 'checking-rich-black-and-overprint');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const pages = doc.getPages();
  const richBlackPages: number[] = [];
  const intentionalBgPages: number[] = [];
  const whiteOverprintPages: number[] = [];
  let overprintGsCount = 0;
  const maxSmallTextPt = Math.max(6, op.maxSmallTextPt ?? 14);

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const resources = page.node.normalizedEntries().Resources;
    const extGState = resources.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
    const overprintStateNames = new Set<string>();

    if (extGState !== undefined) {
      for (const [gsKey, gsRef] of extGState.entries()) {
        const gs = doc.context.lookup(gsRef);
        if (!(gs instanceof PDFDict)) continue;
        const opStroke = gs.get(PDFName.of('OP'));
        const opFill = gs.get(PDFName.of('op'));
        if (opStroke === PDFBool.True || opFill === PDFBool.True) {
          overprintGsCount += 1;
          overprintStateNames.add(gsKey.decodeText());
        }
      }
    }

    const stream = getPageStreamText(doc, page);
    const classified = classifyRichBlackStream(stream, maxSmallTextPt);
    if (classified.smallTextRichBlackHits > 0) {
      richBlackPages.push(i + 1);
    } else if (classified.intentionalBackgroundRichBlackHits > 0) {
      intentionalBgPages.push(i + 1);
    } else {
      // Fallback check if rich-black color precedes BT without inline Tf
      const fallbackRb = /(\d*\.\d+|1)\s+(\d*\.\d+|1)\s+(\d*\.\d+|1)\s+(0\.[5-9]\d*|1(?:\.0+)?)\s+k\b/.test(stream) && /\bBT\b/.test(stream);
      if (fallbackRb) richBlackPages.push(i + 1);
    }

    // Check for white fill (0 0 0 0 k OR 1 1 1 rg OR 1 g) on a page with active overprint state
    const hasWhiteDraw = /\b(?:0\s+0\s+0\s+0\s+[kK]|1(?:\.0+)?\s+1(?:\.0+)?\s+1(?:\.0+)?\s+(?:rg|RG)|1(?:\.0+)?\s+[gG])\b/.test(stream);
    if (overprintStateNames.size > 0 && hasWhiteDraw) {
      whiteOverprintPages.push(i + 1);
    }
    onProgress(20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'auditing-overprint');
  }

  const audit: RichBlackOverprintAudit = {
    richBlackTextPages: richBlackPages,
    intentionalBackgroundPages: intentionalBgPages,
    maxSmallTextPtThreshold: maxSmallTextPt,
    whiteOverprintPages,
    overprintExtGStates: overprintGsCount,
  };
  const mdLines = [
    `# Rich Black & Overprint Prepress Audit (Small-Text Threshold <= ${String(maxSmallTextPt)} pt)`,
    richBlackPages.length > 0
      ? `- ⚠ **4-Colour Rich Black Small Text (<= ${String(maxSmallTextPt)} pt):** Detected on page(s) ${richBlackPages.join(', ')}. Use pure 100% K (0/0/0/100) to prevent misregistration.`
      : `- ✓ **Rich Black Small Text (<= ${String(maxSmallTextPt)} pt):** No small-text rich-black hazards detected.`,
    ...(intentionalBgPages.length > 0
      ? [`- ℹ **Intentional Rich-Black Backgrounds / Large Headlines (> ${String(maxSmallTextPt)} pt):** Separated safely on page(s) ${intentionalBgPages.join(', ')}.`]
      : []),
    whiteOverprintPages.length > 0
      ? `- ❌ **White Overprint Hazard:** Active /OP or /op overprint state paired with white objects on page(s) ${whiteOverprintPages.join(', ')} — white overprint disappears when printed!`
      : `- ✓ **White Overprint:** No white-set-to-overprint hazards found (Overprint ExtGStates detected: ${String(overprintGsCount)}).`,
  ];
  const reportText = mdLines.join('\n');
  const bytes = new TextEncoder().encode(`\uFEFF${reportText}`);
  onProgress(100, 'done');
  return {
    audit,
    extractedText: reportText,
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-rich-black-overprint`, '.md'), mimeType: 'text/markdown', byteLength: bytes.byteLength, buffer: toIndependentBuffer(bytes) }],
  };
}

export interface TransparencyPageEntry {
  readonly pageNumber: number;
  readonly hasTransparencyGroup: boolean;
  readonly softMaskCount: number;
  readonly nonNormalBlendModes: readonly string[];
  readonly reducedOpacityStates: number;
}

/**
 * Designer 6: Transparency & Blend-Mode Report — lists pages using /CA < 1, /ca < 1,
 * /SMask, /Group /S /Transparency, or non-Normal /BM blend modes.
 */
export async function executeTransparencyReport(
  op: Extract<DesignerToolOperation, { readonly tool: 'transparency-report' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly pages: readonly TransparencyPageEntry[] }> {
  onProgress(15, 'scanning-transparency');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const pages = doc.getPages();
  const results: TransparencyPageEntry[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const grp = page.node.lookupMaybe(PDFName.of('Group'), PDFDict);
    const hasTransparencyGroup = grp?.get(PDFName.of('S')) === PDFName.of('Transparency');

    let softMaskCount = 0;
    let reducedOpacityStates = 0;
    const blendModes = new Set<string>();

    const resources = page.node.normalizedEntries().Resources;
    const extGs = resources.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
    if (extGs !== undefined) {
      for (const [, ref] of extGs.entries()) {
        const gs = doc.context.lookup(ref);
        if (!(gs instanceof PDFDict)) continue;
        const caStroke = gs.get(PDFName.of('CA'));
        const caFill = gs.get(PDFName.of('ca'));
        if ((caStroke instanceof PDFNumber && caStroke.asNumber() < 0.999) || (caFill instanceof PDFNumber && caFill.asNumber() < 0.999)) {
          reducedOpacityStates += 1;
        }
        const bm = gs.get(PDFName.of('BM'));
        if (bm instanceof PDFName && bm !== PDFName.of('Normal') && bm !== PDFName.of('Compatible')) {
          blendModes.add(bm.decodeText());
        }
        const smask = gs.get(PDFName.of('SMask'));
        if (smask !== undefined && smask !== PDFName.of('None')) {
          softMaskCount += 1;
        }
      }
    }

    const xObjs = resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (xObjs !== undefined) {
      for (const [, ref] of xObjs.entries()) {
        const xo = doc.context.lookup(ref);
        if (xo instanceof PDFRawStream) {
          if (xo.dict.has(PDFName.of('SMask'))) {
            softMaskCount += 1;
          } else if (xo.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) {
            const subResRaw = xo.dict.get(PDFName.of('Resources'));
            const subRes = subResRaw !== undefined ? doc.context.lookup(subResRaw) : undefined;
            const subX = subRes instanceof PDFDict ? subRes.lookupMaybe(PDFName.of('XObject'), PDFDict) : undefined;
            if (subX !== undefined) {
              for (const [, subRef] of subX.entries()) {
                const subXo = doc.context.lookup(subRef);
                if (subXo instanceof PDFRawStream && subXo.dict.has(PDFName.of('SMask'))) softMaskCount += 1;
              }
            }
          }
        }
      }
    }

    results.push({
      pageNumber: i + 1,
      hasTransparencyGroup,
      softMaskCount,
      nonNormalBlendModes: Array.from(blendModes),
      reducedOpacityStates,
    });
    onProgress(20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'inspecting-blend-modes');
  }

  const flagged = results.filter((r) => r.hasTransparencyGroup || r.softMaskCount > 0 || r.nonNormalBlendModes.length > 0 || r.reducedOpacityStates > 0);
  const mdLines = [
    `# Transparency & Blend-Mode Report (${String(flagged.length)} of ${String(results.length)} page(s) use live transparency)`,
    '',
    ...results.map((r) => {
      const usesTrans = r.hasTransparencyGroup || r.softMaskCount > 0 || r.nonNormalBlendModes.length > 0 || r.reducedOpacityStates > 0;
      return `- **Page ${String(r.pageNumber)}:** ${usesTrans ? '⚠ Live Transparency' : '✓ Opaque'} | Opacity<1: ${String(r.reducedOpacityStates)} | SMasks: ${String(r.softMaskCount)} | Blend Modes: ${r.nonNormalBlendModes.join(', ') || 'Normal'}`;
    }),
  ];
  const csvLines = [
    'Page,Transparency Group,Opacity<1 States,Soft Masks,Blend Modes',
    ...results.map((r) => [String(r.pageNumber), r.hasTransparencyGroup ? 'Yes' : 'No', String(r.reducedOpacityStates), String(r.softMaskCount), escapeCsvCell(r.nonNormalBlendModes.join('; ') || 'Normal')].join(',')),
  ];

  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}`);
  onProgress(100, 'done');
  return {
    pages: results,
    extractedText: mdLines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-transparency`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) }],
  };
}

export interface PdfXComplianceCheck {
  readonly standard: 'PDF/X-1a' | 'PDF/X-4';
  readonly compliant: boolean;
  readonly passedRules: readonly string[];
  readonly failedRules: readonly string[];
}

/**
 * Designer 5: PDF/X-1a & PDF/X-4 Standards Preflight — checks embedded fonts, /OutputIntents,
 * /TrimBox or /ArtBox on every page, no encryption, and (for PDF/X-1a) no RGB or live transparency.
 */
export async function executePdfXPreflight(
  op: Extract<DesignerToolOperation, { readonly tool: 'pdfx-preflight' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly compliance: PdfXComplianceCheck }> {
  onProgress(15, 'auditing-pdfx-standard');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const pages = doc.getPages();

  const passedRules: string[] = [];
  const failedRules: string[] = [];

  // 1. Encryption prohibited in all PDF/X standards
  if (doc.isEncrypted) failedRules.push('Document is encrypted (prohibited by PDF/X).');
  else passedRules.push('Unencrypted PDF (required).');

  // 2. OutputIntent required (F30: verify /S /GTS_PDFX and ICC /DestOutputProfile or /OutputConditionIdentifier)
  const outputIntents = doc.catalog.lookupMaybe(PDFName.of('OutputIntents'), PDFArray);
  let hasValidPdfXIntent = false;
  let hasOutputProfile = false;
  if (outputIntents !== undefined) {
    for (let oiIdx = 0; oiIdx < outputIntents.size(); oiIdx += 1) {
      const oiDict = outputIntents.lookupMaybe(oiIdx, PDFDict);
      if (oiDict === undefined) continue;
      if (oiDict.get(PDFName.of('S')) === PDFName.of('GTS_PDFX')) {
        if (oiDict.has(PDFName.of('DestOutputProfile'))) hasOutputProfile = true;
        if (oiDict.has(PDFName.of('OutputConditionIdentifier')) || oiDict.has(PDFName.of('DestOutputProfile'))) {
          hasValidPdfXIntent = true;
        }
      }
    }
  }
  if (hasValidPdfXIntent) {
    passedRules.push(
      hasOutputProfile
        ? 'Valid /GTS_PDFX OutputIntent with embedded /DestOutputProfile found.'
        : 'Valid /GTS_PDFX OutputIntent identifier found (ICC profile embedding unverified).',
    );
  } else {
    failedRules.push('Missing valid /GTS_PDFX /OutputIntents entry with ICC output condition in catalog.');
  }

  // 3. TrimBox or ArtBox required on every page
  const missingTrimCount = pages.filter((p) => !p.node.has(PDFName.of('TrimBox')) && !p.node.has(PDFName.of('ArtBox'))).length;
  if (missingTrimCount === 0) passedRules.push('Every page defines a /TrimBox or /ArtBox.');
  else failedRules.push(`${String(missingTrimCount)} page(s) missing /TrimBox or /ArtBox (run Bleed & Crop Marks).`);

  // 4. All fonts must be embedded
  let unembeddedFonts = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || obj.get(PDFName.of('Type')) !== PDFName.of('Font')) continue;
    const sub = obj.get(PDFName.of('Subtype'));
    if (sub === PDFName.of('CIDFontType0') || sub === PDFName.of('CIDFontType2')) continue;
    let desc = obj.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
    if (desc === undefined) {
      const arr = obj.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
      desc = arr?.lookupMaybe(0, PDFDict)?.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
    }
    const isEmbedded = desc !== undefined && (desc.has(PDFName.of('FontFile')) || desc.has(PDFName.of('FontFile2')) || desc.has(PDFName.of('FontFile3')));
    if (!isEmbedded) unembeddedFonts += 1;
  }
  if (unembeddedFonts === 0) passedRules.push('All font programs are embedded.');
  else failedRules.push(`${String(unembeddedFonts)} unembedded font(s) found.`);

  // 5. PDF/X-1a strict rules: No DeviceRGB & No Live Transparency
  if (op.targetStandard === 'PDF/X-1a') {
    const transRes = await executeTransparencyReport({ tool: 'transparency-report', documentId: op.documentId, outputBaseName: op.outputBaseName }, sourceBuffers, () => {});
    const liveTransPages = transRes.pages.filter((p) => p.hasTransparencyGroup || p.reducedOpacityStates > 0 || p.softMaskCount > 0 || p.nonNormalBlendModes.length > 0).length;
    if (liveTransPages === 0) passedRules.push('No live transparency detected (PDF/X-1a compliant).');
    else failedRules.push(`Live transparency found on ${String(liveTransPages)} page(s) (prohibited in PDF/X-1a; use PDF/X-4 or flatten).`);

    let rgbVectorPages = 0;
    for (const p of pages) {
      const stream = getPageStreamText(doc, p);
      if (/\b(?:rg|RG)\b/.test(stream)) rgbVectorPages += 1;
    }
    let rgbImageCount = 0;
    let rgbFormCount = 0;
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream)) continue;
      const sub = obj.dict.get(PDFName.of('Subtype'));
      if (sub === PDFName.of('Image')) {
        const cs = obj.dict.get(PDFName.of('ColorSpace'));
        if (cs === PDFName.of('DeviceRGB')) rgbImageCount += 1;
        else if (cs instanceof PDFArray && cs.size() > 0 && cs.get(0) === PDFName.of('ICCBased')) {
          const prof = doc.context.lookup(cs.get(1));
          if (prof instanceof PDFRawStream) {
            const nObj = prof.dict.get(PDFName.of('N'));
            if (nObj instanceof PDFNumber && nObj.asNumber() === 3) rgbImageCount += 1;
          }
        }
      } else if (sub === PDFName.of('Form')) {
        if (/\b(?:rg|RG)\b/.test(decodeContentStream(obj))) rgbFormCount += 1;
      }
    }
    if (rgbVectorPages === 0 && rgbImageCount === 0 && rgbFormCount === 0) {
      passedRules.push('No DeviceRGB page vectors, nested Form RGB operators, or RGB images detected.');
    } else {
      failedRules.push(
        `RGB color content detected (${String(rgbVectorPages)} page stream(s), ${String(rgbFormCount)} Form XObject(s), ${String(rgbImageCount)} RGB image(s)) — PDF/X-1a requires CMYK/Spot/Gray only.`,
      );
    }
  }

  const compliance: PdfXComplianceCheck = {
    standard: op.targetStandard,
    compliant: failedRules.length === 0,
    passedRules,
    failedRules,
  };
  const mdLines = [
    `# ${op.targetStandard} Structural Check (Prepress Estimate) — ${compliance.compliant ? '✓ STRUCTURAL CHECKS PASSED' : '❌ NON-COMPLIANT'}`,
    '> ℹ Note: Browser preflight checks structural PDF/X rules (encryption, /GTS_PDFX OutputIntent, TrimBox, font embedding, RGB images/streams, transparency). Final press certification requires a dedicated ICC/RIP preflight tool.',
    '',
    '## Failed Requirements',
    ...(failedRules.length > 0 ? failedRules.map((f) => `- ❌ ${f}`) : ['- None']),
    '',
    '## Passed Checks',
    ...passedRules.map((p) => `- ✅ ${p}`),
  ];
  const txt = mdLines.join('\n');
  const outBytes = new TextEncoder().encode(`\uFEFF${txt}`);
  onProgress(100, 'done');
  return {
    compliance,
    extractedText: txt,
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-${op.targetStandard.toLowerCase().replace('/', '')}`, '.md'), mimeType: 'text/markdown', byteLength: outBytes.byteLength, buffer: toIndependentBuffer(outBytes) }],
  };
}

/**
 * Designer 7: Grid & Guides Overlay — draws non-destructive cyan margin box, column/gutter guides,
 * and light magenta baseline grid over every page to inspect typography & layout alignment!
 */
export async function executeGridGuidesOverlay(
  op: Extract<DesignerToolOperation, { readonly tool: 'grid-guides-overlay' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'drawing-layout-guides');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const pages = doc.getPages();
  const marginPt = Math.max(0, Math.min(50, op.marginMm)) * MM_TO_PT;
  const cols = Math.max(1, Math.min(12, Math.floor(op.columns)));
  const gutterPt = Math.max(0, Math.min(20, op.gutterMm)) * MM_TO_PT;
  const baselinePt = Math.max(0, Math.min(48, op.baselinePt));

  const cyan = rgb(0.0, 0.68, 0.92);
  const magenta = rgb(0.88, 0.2, 0.58);

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const { width, height } = page.getSize();
    const innerW = Math.max(10, width - marginPt * 2);
    const innerH = Math.max(10, height - marginPt * 2);

    // Outer margin guide box (magenta)
    page.drawRectangle({ x: marginPt, y: marginPt, width: innerW, height: innerH, borderColor: magenta, borderWidth: 0.6, opacity: 0.7 });

    // Column & gutter guides (cyan)
    if (cols > 1) {
      const colW = (innerW - gutterPt * (cols - 1)) / cols;
      for (let c = 0; c < cols; c += 1) {
        const xL = marginPt + c * (colW + gutterPt);
        const xR = xL + colW;
        if (c > 0) page.drawLine({ start: { x: xL, y: marginPt }, end: { x: xL, y: marginPt + innerH }, thickness: 0.45, color: cyan, opacity: 0.65 });
        if (c < cols - 1) page.drawLine({ start: { x: xR, y: marginPt }, end: { x: xR, y: marginPt + innerH }, thickness: 0.45, color: cyan, opacity: 0.65 });
      }
    }

    // Horizontal baseline grid (subtle cyan)
    if (baselinePt >= 6) {
      for (let y = height - marginPt - baselinePt; y > marginPt; y -= baselinePt) {
        page.drawLine({ start: { x: marginPt, y }, end: { x: width - marginPt, y }, thickness: 0.25, color: cyan, opacity: 0.35 });
      }
    }
    onProgress(20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'overlaying-guides');
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

async function embedPortfolioImage(
  doc: PDFDocument,
  buffer: ArrayBuffer,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
): Promise<PDFImage> {
  if (mimeType === 'image/jpeg') return await doc.embedJpg(new Uint8Array(buffer));
  if (mimeType === 'image/png') return await doc.embedPng(new Uint8Array(buffer));
  if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(new Blob([buffer], { type: mimeType }));
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    canvas.getContext('2d')?.drawImage(bmp, 0, 0);
    bmp.close();
    const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
    return await doc.embedPng(new Uint8Array(await pngBlob.arrayBuffer()));
  }
  throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'WebP images require a browser canvas; use JPG or PNG.');
}

/**
 * Designer 8: Portfolio Builder — arranges uploaded images OR pages from a loaded PDF
 * into a clean captioned grid portfolio PDF with cover title & page numbering.
 */
export async function executePortfolioBuilder(
  op: Extract<DesignerToolOperation, { readonly tool: 'portfolio-builder' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'building-portfolio-grid');
  const outDoc = await PDFDocument.create();
  const font = await outDoc.embedFont(StandardFonts.Helvetica);
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);

  const pageDims: [number, number] = op.orientation === 'landscape' ? [PageSizes.A4[1], PageSizes.A4[0]] : [PageSizes.A4[0], PageSizes.A4[1]];
  const cols = op.columns;
  const rows = 2;
  const perPage = cols * rows;
  const margin = 36;
  const gap = 16;

  type TileItem = { readonly draw: (page: ReturnType<PDFDocument['addPage']>, x: number, y: number, w: number, h: number) => void; readonly caption: string };
  const tiles: TileItem[] = [];

  if (op.images !== undefined && op.images.length > 0) {
    for (const item of op.images) {
      const emb = await embedPortfolioImage(outDoc, item.buffer, item.mimeType);
      tiles.push({
        caption: item.caption.trim() || item.fileName.replace(/\.[^.]+$/, ''),
        draw: (page, x, y, w, h) => {
          const sc = Math.min(w / Math.max(1, emb.width), h / Math.max(1, emb.height));
          const dw = emb.width * sc; const dh = emb.height * sc;
          page.drawImage(emb, { x: x + (w - dw) / 2, y: y + (h - dh) / 2, width: dw, height: dh });
        },
      });
    }
  } else if (op.documentId !== undefined) {
    const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
    const srcPages = srcDoc.getPages();
    for (const p of srcPages) {
      if (!p.node.has(PDFName.of('Contents'))) p.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
    }
    const embedded = await outDoc.embedPages(srcPages);
    embedded.forEach((emb, idx) => {
      tiles.push({
        caption: `Plate ${String(idx + 1)}`,
        draw: (page, x, y, w, h) => {
          const sc = Math.min(w / Math.max(1, emb.width), h / Math.max(1, emb.height));
          const dw = emb.width * sc; const dh = emb.height * sc;
          page.drawPage(emb, { x: x + (w - dw) / 2, y: y + (h - dh) / 2, width: dw, height: dh });
        },
      });
    });
  }

  if (tiles.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Add images or a PDF document to build a portfolio.');
  }

  const totalSheets = Math.ceil(tiles.length / perPage);
  const typed = await createAnyTextWriter(outDoc, [op.title, op.subtitle, ...tiles.map((t) => t.caption)]);
  for (let s = 0; s < totalSheets; s += 1) {
    const page = outDoc.addPage(pageDims);
    const { width, height } = page.getSize();
    const headerH = 44;

    typed.write(page, op.title.trim() || 'Design Portfolio', { x: margin, right: width - margin - 40, y: height - 34, size: 15, font: bold, color: rgb(0.08, 0.14, 0.24) });
    if (op.subtitle.trim().length > 0) {
      typed.write(page, op.subtitle.trim(), { x: margin, right: width - margin - 40, y: height - 48, size: 9.5, font, color: rgb(0.38, 0.44, 0.54) });
    }
    page.drawText(`${String(s + 1)} / ${String(totalSheets)}`, { x: width - margin - 28, y: height - 34, size: 9.5, font, color: rgb(0.4, 0.46, 0.56) });

    const gridW = width - margin * 2;
    const gridH = height - margin * 2 - headerH;
    const cellW = (gridW - gap * (cols - 1)) / cols;
    const cellH = (gridH - gap * (rows - 1)) / rows;
    const captionH = 20;

    const slice = tiles.slice(s * perPage, (s + 1) * perPage);
    slice.forEach((tile, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const x = margin + c * (cellW + gap);
      const y = height - margin - headerH - (r + 1) * cellH - r * gap;
      page.drawRectangle({ x, y: y + captionH, width: cellW, height: cellH - captionH, color: rgb(0.97, 0.98, 0.99), borderColor: rgb(0.82, 0.86, 0.9), borderWidth: 0.6 });
      tile.draw(page, x + 6, y + captionH + 6, cellW - 12, cellH - captionH - 12);
      typed.write(page, tile.caption, { x, right: x + cellW, y: y + 5, size: 9, font, color: rgb(0.2, 0.25, 0.34) });
    });
    onProgress(20 + Math.round(((s + 1) / totalSheets) * 75), 'laying-out-portfolio');
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Designer 10: Client Proof Sheet — thumbnails with corner crop marks, CMYK/Grey colour calibration bar,
 * job code header, and an "Approved for Print" client signature & date sign-off box!
 */
export async function executeClientProofSheet(
  op: Extract<DesignerToolOperation, { readonly tool: 'client-proof-sheet' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'generating-client-proof');
  const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const srcPages = srcDoc.getPages();
  if (srcPages.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages.');

  for (const p of srcPages) {
    if (!p.node.has(PDFName.of('Contents'))) p.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
  }

  const outDoc = await PDFDocument.create();
  const font = await outDoc.embedFont(StandardFonts.Helvetica);
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const embedded = await outDoc.embedPages(srcPages);

  const cols = 2;
  const rows = 2;
  const perPage = 4;
  const totalSheets = Math.ceil(embedded.length / perPage);
  const typed = await createAnyTextWriter(outDoc, [op.projectTitle, op.clientName, op.jobCode]);

  for (let s = 0; s < totalSheets; s += 1) {
    const page = outDoc.addPage([PageSizes.A4[1], PageSizes.A4[0]]); // Landscape A4 proof sheet
    const { width, height } = page.getSize();
    const margin = 32;

    // Header bar
    page.drawRectangle({ x: margin, y: height - 66, width: width - margin * 2, height: 38, color: rgb(0.95, 0.97, 0.99), borderColor: rgb(0.7, 0.76, 0.84), borderWidth: 0.7 });
    typed.write(page, `PRINT PROOF SHEET — ${op.projectTitle || 'Artwork Proof'}`, { x: margin + 12, y: height - 45, size: 13, font: bold, color: rgb(0.06, 0.16, 0.34) });
    typed.write(
      page,
      `Client: ${op.clientName || '—'}   |   Job: ${op.jobCode || 'PROOF-01'}   |   Date: ${getLocalIsoDate()}   |   Sheet ${String(s + 1)}/${String(totalSheets)}`,
      { x: margin + 12, y: height - 59, size: 8.5, font, color: rgb(0.32, 0.38, 0.48) },
    );

    // CMYK + Grayscale press calibration colour bar along top right
    const barColors = [
      rgb(0, 0.68, 0.94), // Cyan
      rgb(0.93, 0, 0.55), // Magenta
      rgb(1, 0.95, 0),    // Yellow
      rgb(0.05, 0.05, 0.05), // Key Black
      rgb(0.25, 0.25, 0.25),
      rgb(0.5, 0.5, 0.5),
      rgb(0.75, 0.75, 0.75),
    ];
    barColors.forEach((col, cIdx) => {
      page.drawRectangle({ x: width - margin - (barColors.length - cIdx) * 18 - 8, y: height - 56, width: 16, height: 16, color: col, borderColor: rgb(0.4, 0.4, 0.4), borderWidth: 0.3 });
    });

    // 2x2 thumbnails with crop marks
    const footerH = 74;
    const gridTop = height - 80;
    const gridH = gridTop - (margin + footerH);
    const gridW = width - margin * 2;
    const gap = 22;
    const cellW = (gridW - gap) / cols;
    const cellH = (gridH - gap) / rows;
    const slice = embedded.slice(s * perPage, (s + 1) * perPage);

    slice.forEach((emb, idx) => {
      const globalP = s * perPage + idx + 1;
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const cx = margin + c * (cellW + gap);
      const cy = gridTop - (r + 1) * cellH - r * gap;
      const sc = Math.min((cellW - 24) / Math.max(1, emb.width), (cellH - 26) / Math.max(1, emb.height));
      const dw = emb.width * sc;
      const dh = emb.height * sc;
      const dx = cx + (cellW - dw) / 2;
      const dy = cy + (cellH - dh) / 2 + 4;

      page.drawPage(emb, { x: dx, y: dy, width: dw, height: dh });
      // Corner crop marks around thumbnail
      const ml = 6;
      const mk = rgb(0.15, 0.15, 0.15);
      page.drawLine({ start: { x: dx - ml, y: dy }, end: { x: dx - 1, y: dy }, thickness: 0.4, color: mk });
      page.drawLine({ start: { x: dx, y: dy - ml }, end: { x: dx, y: dy - 1 }, thickness: 0.4, color: mk });
      page.drawLine({ start: { x: dx + dw + 1, y: dy }, end: { x: dx + dw + ml, y: dy }, thickness: 0.4, color: mk });
      page.drawLine({ start: { x: dx + dw, y: dy - ml }, end: { x: dx + dw, y: dy - 1 }, thickness: 0.4, color: mk });
      page.drawLine({ start: { x: dx - ml, y: dy + dh }, end: { x: dx - 1, y: dy + dh }, thickness: 0.4, color: mk });
      page.drawLine({ start: { x: dx, y: dy + dh + 1 }, end: { x: dx, y: dy + dh + ml }, thickness: 0.4, color: mk });
      page.drawLine({ start: { x: dx + dw + 1, y: dy + dh }, end: { x: dx + dw + ml, y: dy + dh }, thickness: 0.4, color: mk });
      page.drawLine({ start: { x: dx + dw, y: dy + dh + 1 }, end: { x: dx + dw, y: dy + dh + ml }, thickness: 0.4, color: mk });

      page.drawText(`Page ${String(globalP)}`, { x: dx, y: dy - 11, size: 8, font, color: rgb(0.35, 0.42, 0.52) });
    });

    // Bottom "Approved for Print" sign-off box
    page.drawRectangle({ x: margin, y: margin, width: width - margin * 2, height: 56, borderColor: rgb(0.1, 0.32, 0.54), borderWidth: 1, color: rgb(0.98, 0.99, 1) });
    page.drawText('[  ] APPROVED FOR PRINT AS SHOWN     [  ] APPROVED WITH MINOR EDITS     [  ] REVISE & RESUBMIT', {
      x: margin + 12,
      y: margin + 38,
      size: 9,
      font: bold,
      color: rgb(0.06, 0.18, 0.36),
    });
    page.drawText('Client Signature: ____________________________________     Name & Date: ______________________________', {
      x: margin + 12,
      y: margin + 14,
      size: 9.5,
      font,
      color: rgb(0.22, 0.28, 0.38),
    });
    onProgress(20 + Math.round(((s + 1) / totalSheets) * 75), 'building-proof-sheets');
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Pure facing-page spread pairing helper supporting solo cover and RTL Arabic reading order!
 */
export function computeFacingSpreads(
  totalPages: number,
  firstPageSoloCover: boolean,
  rtlReadingOrder: boolean,
): readonly (readonly [number | null, number | null])[] {
  if (totalPages <= 0) return [];
  const spreads: (readonly [number | null, number | null])[] = [];
  let idx = 0;

  if (firstPageSoloCover) {
    // Cover sits on right in LTR, or left in RTL
    spreads.push(rtlReadingOrder ? [0, null] : [null, 0]);
    idx = 1;
  }

  while (idx < totalPages) {
    const first = idx;
    const second = idx + 1 < totalPages ? idx + 1 : null;
    spreads.push(rtlReadingOrder ? [second, first] : [first, second]);
    idx += 2;
  }
  return spreads;
}

/**
 * Designer 11: Export Facing Spreads — combines facing pages side-by-side into either
 * a Spreads PDF or crisp PNG spread images inside a ZIP for portfolios & social posts!
 */
export async function executeExportSpreads(
  op: Extract<DesignerToolOperation, { readonly tool: 'export-spreads' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'building-facing-spreads');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const srcPages = srcDoc.getPages();
  if (srcPages.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages.');

  const spreads = computeFacingSpreads(srcPages.length, op.firstPageSoloCover, op.rtlReadingOrder);

  if (op.outputMode === 'spreads-pdf') {
    for (const p of srcPages) {
      if (!p.node.has(PDFName.of('Contents'))) p.drawRectangle({ x: 0, y: 0, width: 0, height: 0, opacity: 0 });
    }
    const outDoc = await PDFDocument.create();
    const embedded = await outDoc.embedPages(srcPages);

    for (let i = 0; i < spreads.length; i += 1) {
      const pair = spreads[i];
      if (pair === undefined) continue;
      const leftEmb = pair[0] !== null ? embedded[pair[0]] : undefined;
      const rightEmb = pair[1] !== null ? embedded[pair[1]] : undefined;
      const wL = leftEmb?.width ?? rightEmb?.width ?? PageSizes.A4[0];
      const wR = rightEmb?.width ?? leftEmb?.width ?? PageSizes.A4[0];
      const h = Math.max(leftEmb?.height ?? 0, rightEmb?.height ?? 0, PageSizes.A4[1]);
      const page = outDoc.addPage([wL + wR, h]);
      if (leftEmb !== undefined) page.drawPage(leftEmb, { x: 0, y: (h - leftEmb.height) / 2, width: leftEmb.width, height: leftEmb.height });
      if (rightEmb !== undefined) page.drawPage(rightEmb, { x: wL, y: (h - rightEmb.height) / 2, width: rightEmb.width, height: rightEmb.height });
      onProgress(15 + Math.round(((i + 1) / spreads.length) * 80), 'assembling-spreads');
    }

    const saved = await savePdfClean(outDoc);
    onProgress(100, 'done');
    return [{ fileName: sanitizeFileName(`${op.outputBaseName}-spreads`, '.pdf'), mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
  }

  // Export side-by-side spread images (PNG in ZIP) via MuPDF
  const session = await openMuPdfRasterSession(bytes);
  const scale = op.dpi / 72;
  const zipInput: Zippable = {};

  try {
    for (let i = 0; i < spreads.length; i += 1) {
      const pair = spreads[i];
      if (pair === undefined) continue;
      const leftImg = pair[0] !== null ? session.renderPageRgba(pair[0], scale) : null;
      const rightImg = pair[1] !== null ? session.renderPageRgba(pair[1], scale) : null;
      const wL = leftImg?.width ?? rightImg?.width ?? 1;
      const wR = rightImg?.width ?? leftImg?.width ?? 1;
      const totalW = wL + wR;
      const totalH = Math.max(leftImg?.height ?? 1, rightImg?.height ?? 1);
      const canvas = new Uint8ClampedArray(totalW * totalH * 4);
      canvas.fill(255);

      if (leftImg !== null) {
        for (let y = 0; y < leftImg.height; y += 1) {
          canvas.set(leftImg.rgba.subarray(y * leftImg.width * 4, (y + 1) * leftImg.width * 4), y * totalW * 4);
        }
      }
      if (rightImg !== null) {
        for (let y = 0; y < rightImg.height; y += 1) {
          canvas.set(rightImg.rgba.subarray(y * rightImg.width * 4, (y + 1) * rightImg.width * 4), (y * totalW + wL) * 4);
        }
      }

      const pngBytes = await encodeRgbaBuffer(canvas, totalW, totalH, 'image/png', 0.92);
      zipInput[sanitizeZipEntryName(`${op.outputBaseName}_spread_${String(i + 1).padStart(2, '0')}.png`)] = [pngBytes, { level: 0 }];
      onProgress(15 + Math.round(((i + 1) / spreads.length) * 80), 'exporting-spread-images');
    }
  } finally {
    session.destroy();
  }

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [{ fileName: sanitizeFileName(`${op.outputBaseName}-spreads-png`, '.zip'), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) }];
}
