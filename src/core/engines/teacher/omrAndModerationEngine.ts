import fontkit from '../../utils/arabicFontkit';
import { zipSync, type Zippable } from 'fflate';
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import type { DocumentId, OutputArtifact } from '../../types';
import type { AccessibleVariantKind, SavedBankQuestion, Stage6ToolOperation } from '../../types.teacher';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { normalizeLocalizedDigits, parseCsvRows, parseLocalizedNumber } from '../../utils/csvUtils';
import { buildUniqueFeedbackZipName, parseFeedbackMappingCsv } from '../../utils/feedbackMapping';
import { computeInverseHomography, type FourCorners, type NormalizedCorner } from '../../utils/perspectiveWarp';
import {
  containsArabicScript,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { escapeCsvCell } from '../campus/extractionEngine';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import type { ProgressCallback } from '../structural/structuralEngine';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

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

export type OmrBubbleStatus = 'MARKED' | 'BLANK' | 'AMBIGUOUS_MULTI' | 'AMBIGUOUS_LIGHT';

export interface OmrQuestionReading {
  readonly pageNumber: number;
  readonly questionNumber: number;
  readonly detectedChoice: string;
  readonly status: OmrBubbleStatus;
  readonly maxFillRatio: number;
  readonly expectedKey?: string;
  readonly isCorrect?: boolean;
}

/**
 * Pure bubble-row fill classifier distinguishing clean marks from ambiguous light or multiple marks!
 */
export function classifyBubbleRowFill(
  choiceLetters: readonly string[],
  fillRatios: readonly number[],
): { readonly detectedChoice: string; readonly status: OmrBubbleStatus; readonly maxFillRatio: number } {
  const pairs = choiceLetters.map((letter, i) => ({ letter, fill: fillRatios[i] ?? 0 }));
  const sorted = [...pairs].sort((a, b) => b.fill - a.fill);
  const top = sorted[0];
  const second = sorted[1];
  const topFill = top?.fill ?? 0;
  const secondFill = second?.fill ?? 0;

  if (topFill < 0.22) {
    return { detectedChoice: '', status: 'BLANK', maxFillRatio: Number(topFill.toFixed(2)) };
  }
  if (secondFill >= 0.32 && topFill - secondFill < 0.14) {
    const multi = pairs.filter((p) => p.fill >= 0.32).map((p) => p.letter).join('+');
    return { detectedChoice: multi, status: 'AMBIGUOUS_MULTI', maxFillRatio: Number(topFill.toFixed(2)) };
  }
  if (topFill < 0.36) {
    return { detectedChoice: `${top?.letter ?? ''}?`, status: 'AMBIGUOUS_LIGHT', maxFillRatio: Number(topFill.toFixed(2)) };
  }
  return { detectedChoice: top?.letter ?? '', status: 'MARKED', maxFillRatio: Number(topFill.toFixed(2)) };
}

/**
 * Pure OMR result evaluator (F18): ALWAYS resolves ambiguity BEFORE checking the answer key
 * so AMBIGUOUS_LIGHT and AMBIGUOUS_MULTI are never marked WRONG or folded into final scores.
 */
export function evaluateOmrItemOutcome(
  status: OmrBubbleStatus,
  detectedChoice: string,
  expectedKey: string | undefined,
): { readonly resultLabel: 'CORRECT' | 'WRONG' | 'REVIEW' | 'BLANK' | ''; readonly isCorrect: boolean | undefined } {
  if (status === 'AMBIGUOUS_MULTI' || status === 'AMBIGUOUS_LIGHT') {
    return { resultLabel: 'REVIEW', isCorrect: undefined };
  }
  if (expectedKey === undefined) {
    return { resultLabel: status === 'BLANK' ? 'BLANK' : '', isCorrect: undefined };
  }
  if (status === 'BLANK') {
    return { resultLabel: 'WRONG', isCorrect: false };
  }
  const ok = detectedChoice === expectedKey;
  return { resultLabel: ok ? 'CORRECT' : 'WRONG', isCorrect: ok };
}

export function parseAnswerKeyText(raw: string): ReadonlyMap<number, string> {
  const map = new Map<number, string>();
  const normalized = normalizeLocalizedDigits(raw);
  const tokens = normalized.replace(/[\r\n;]+/g, ',').split(',').map((t) => t.trim()).filter((t) => t.length > 0);
  let seq = 1;
  for (const tok of tokens) {
    const numbered = /^(\d+)\s*[:=\s-]\s*([A-Ea-e])$/.exec(tok);
    if (numbered !== null) {
      map.set(Number.parseInt(numbered[1] ?? '0', 10), (numbered[2] ?? '').toUpperCase());
    } else if (/^[A-Ea-e]$/.test(tok)) {
      map.set(seq, tok.toUpperCase());
      seq += 1;
    }
  }
  return map;
}

export interface OmrFiducialAlignment {
  readonly ok: boolean;
  readonly cornersPx?: FourCorners;
  readonly shiftDxPt?: number;
  readonly shiftDyPt?: number;
  readonly reason?: string;
}

function findCornerFiducialSquare(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  xStart: number,
  yStart: number,
  xEnd: number,
  yEnd: number,
  expectedX: number,
  expectedY: number,
  scaleX: number,
  scaleY: number,
): NormalizedCorner | null {
  const winW = Math.max(1, xEnd - xStart);
  const winH = Math.max(1, yEnd - yStart);
  const visited = new Uint8Array(winW * winH);
  const queueX = new Int32Array(winW * winH);
  const queueY = new Int32Array(winW * winH);

  const minSide = Math.max(4, Math.round(5.5 * Math.min(scaleX, scaleY)));
  const maxSide = Math.max(16, Math.round(22 * Math.max(scaleX, scaleY)));
  const expectedSidePx = 12 * Math.min(scaleX, scaleY);

  let bestCenter: NormalizedCorner | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let wy = 0; wy < winH; wy += 1) {
    const gy = yStart + wy;
    for (let wx = 0; wx < winW; wx += 1) {
      const localIdx = wy * winW + wx;
      if (visited[localIdx] === 1) continue;
      const gx = xStart + wx;
      const off = (gy * imgW + gx) * 4;
      const lum = 0.299 * (rgba[off] ?? 255) + 0.587 * (rgba[off + 1] ?? 255) + 0.114 * (rgba[off + 2] ?? 255);
      if (lum >= 115) continue;

      let qHead = 0;
      let qTail = 0;
      visited[localIdx] = 1;
      queueX[qTail] = wx;
      queueY[qTail] = wy;
      qTail += 1;

      let minX = gx;
      let maxX = gx;
      let minY = gy;
      let maxY = gy;
      let sumX = 0;
      let sumY = 0;
      let count = 0;

      while (qHead < qTail) {
        const cx = queueX[qHead] ?? 0;
        const cy = queueY[qHead] ?? 0;
        qHead += 1;
        const agx = xStart + cx;
        const agy = yStart + cy;
        count += 1;
        sumX += agx;
        sumY += agy;
        if (agx < minX) minX = agx;
        if (agx > maxX) maxX = agx;
        if (agy < minY) minY = agy;
        if (agy > maxY) maxY = agy;

        const nbs = [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const;
        for (const [nx, ny] of nbs) {
          if (nx < 0 || ny < 0 || nx >= winW || ny >= winH) continue;
          const nIdx = ny * winW + nx;
          if (visited[nIdx] === 1) continue;
          const ngx = xStart + nx;
          const ngy = yStart + ny;
          const noff = (ngy * imgW + ngx) * 4;
          const nlum = 0.299 * (rgba[noff] ?? 255) + 0.587 * (rgba[noff + 1] ?? 255) + 0.114 * (rgba[noff + 2] ?? 255);
          if (nlum < 115) {
            visited[nIdx] = 1;
            queueX[qTail] = nx;
            queueY[qTail] = ny;
            qTail += 1;
          }
        }
      }

      const compW = maxX - minX + 1;
      const compH = maxY - minY + 1;
      if (compW < minSide || compH < minSide || compW > maxSide || compH > maxSide) continue;
      const fillDensity = count / Math.max(1, compW * compH);
      if (fillDensity < 0.72) continue;

      const touchesLeft = minX <= 1;
      const touchesRight = maxX >= imgW - 2;
      const touchesTop = minY <= 1;
      const touchesBottom = maxY >= imgH - 2;
      const clipped = touchesLeft || touchesRight || touchesTop || touchesBottom;

      const aspect = compW / Math.max(1, compH);
      if (!clipped && (aspect < 0.62 || aspect > 1.6)) continue;

      // Reconstruct unclipped centroid if a shifted marker slightly touches the page edge
      let centerX = sumX / count;
      let centerY = sumY / count;
      if (touchesRight && !touchesLeft) centerX = minX + compH / 2;
      else if (touchesLeft && !touchesRight) centerX = maxX - compH / 2;
      if (touchesBottom && !touchesTop) centerY = minY + compW / 2;
      else if (touchesTop && !touchesBottom) centerY = maxY - compW / 2;

      const sizeErr = Math.abs(Math.max(compW, compH) - expectedSidePx);
      const dist = Math.hypot(centerX - expectedX, centerY - expectedY);
      const score = dist + sizeErr * 1.5;
      if (score < bestScore) {
        bestScore = score;
        bestCenter = { x: centerX, y: centerY };
      }
    }
  }

  return bestCenter;
}

/**
 * Pure 4-corner OMR fiducial detector & geometry validator (F17 & F19).
 * Recovers translations, mild scaling, rotations, and skews, and rejects non-exam pages.
 */
export function detectOmrCornerFiducials(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  pageWidthPt: number,
  pageHeightPt: number,
): OmrFiducialAlignment {
  const scaleX = imgW / Math.max(1, pageWidthPt);
  const scaleY = imgH / Math.max(1, pageHeightPt);
  const searchW = Math.max(32, Math.floor(imgW * 0.22));
  const searchH = Math.max(32, Math.floor(imgH * 0.22));

  const expTL: NormalizedCorner = { x: 26 * scaleX, y: 26 * scaleY };
  const expTR: NormalizedCorner = { x: (pageWidthPt - 26) * scaleX, y: 26 * scaleY };
  const expBR: NormalizedCorner = { x: (pageWidthPt - 26) * scaleX, y: (pageHeightPt - 26) * scaleY };
  const expBL: NormalizedCorner = { x: 26 * scaleX, y: (pageHeightPt - 26) * scaleY };

  const tl = findCornerFiducialSquare(rgba, imgW, imgH, 0, 0, searchW, searchH, expTL.x, expTL.y, scaleX, scaleY);
  const tr = findCornerFiducialSquare(rgba, imgW, imgH, imgW - searchW, 0, imgW, searchH, expTR.x, expTR.y, scaleX, scaleY);
  const br = findCornerFiducialSquare(rgba, imgW, imgH, imgW - searchW, imgH - searchH, imgW, imgH, expBR.x, expBR.y, scaleX, scaleY);
  const bl = findCornerFiducialSquare(rgba, imgW, imgH, 0, imgH - searchH, searchW, imgH, expBL.x, expBL.y, scaleX, scaleY);

  if (tl === null || tr === null || br === null || bl === null) {
    const missing: string[] = [];
    if (tl === null) missing.push('top-left');
    if (tr === null) missing.push('top-right');
    if (br === null) missing.push('bottom-right');
    if (bl === null) missing.push('bottom-left');
    return {
      ok: false,
      reason: `Missing OMR corner alignment marker(s): ${missing.join(', ')}. Verify this PDF is a PDF Station OMR bubble sheet.`,
    };
  }

  const topSpan = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const botSpan = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftSpan = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightSpan = Math.hypot(br.x - tr.x, br.y - tr.y);

  const avgH = (topSpan + botSpan) / 2;
  const avgV = (leftSpan + rightSpan) / 2;
  if (avgH < imgW * 0.45 || avgV < imgH * 0.45) {
    return { ok: false, reason: 'Detected corner markers span too small an area for an A4 OMR sheet.' };
  }
  if (Math.abs(topSpan - botSpan) / avgH > 0.16 || Math.abs(leftSpan - rightSpan) / avgV > 0.16) {
    return { ok: false, reason: 'Severe perspective distortion or misaligned corner markers; rescan sheet flat before grading.' };
  }

  const expectedRatio = Math.max(1, pageWidthPt - 52) / Math.max(1, pageHeightPt - 52);
  const detectedRatio = (avgH / scaleX) / Math.max(1, avgV / scaleY);
  if (Math.abs(detectedRatio - expectedRatio) / expectedRatio > 0.14) {
    return { ok: false, reason: 'Corner marker aspect ratio does not match an A4 PDF Station OMR template.' };
  }

  const shiftDxPt = Number((((tl.x - expTL.x) + (tr.x - expTR.x) + (br.x - expBR.x) + (bl.x - expBL.x)) / (4 * scaleX)).toFixed(1));
  const shiftDyPt = Number((((tl.y - expTL.y) + (tr.y - expTR.y) + (br.y - expBR.y) + (bl.y - expBL.y)) / (4 * scaleY)).toFixed(1));

  return {
    ok: true,
    cornersPx: [tl, tr, br, bl],
    shiftDxPt,
    shiftDyPt,
  };
}

function sampleCircleInkFill(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  cxPx: number,
  cyPx: number,
  radiusPx: number,
): number {
  const r2 = radiusPx * radiusPx;
  const x0 = Math.max(0, Math.floor(cxPx - radiusPx));
  const x1 = Math.min(imgW - 1, Math.ceil(cxPx + radiusPx));
  const y0 = Math.max(0, Math.floor(cyPx - radiusPx));
  const y1 = Math.min(imgH - 1, Math.ceil(cyPx + radiusPx));
  let total = 0;
  let dark = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - cxPx;
      const dy = y - cyPx;
      if (dx * dx + dy * dy > r2) continue;
      const off = (y * imgW + x) * 4;
      const luma = 0.299 * (rgba[off] ?? 255) + 0.587 * (rgba[off + 1] ?? 255) + 0.114 * (rgba[off + 2] ?? 255);
      total += 1;
      if (luma < 145) dark += 1;
    }
  }
  return total === 0 ? 0 : dark / total;
}

function sampleRingInkRatio(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  cxPx: number,
  cyPx: number,
  ringRadiusPx: number,
  halfBandPx: number,
): number {
  const rInner2 = Math.max(0, ringRadiusPx - halfBandPx) ** 2;
  const rOuter2 = (ringRadiusPx + halfBandPx) ** 2;
  const x0 = Math.max(0, Math.floor(cxPx - ringRadiusPx - halfBandPx));
  const x1 = Math.min(imgW - 1, Math.ceil(cxPx + ringRadiusPx + halfBandPx));
  const y0 = Math.max(0, Math.floor(cyPx - ringRadiusPx - halfBandPx));
  const y1 = Math.min(imgH - 1, Math.ceil(cyPx + ringRadiusPx + halfBandPx));
  let total = 0;
  let dark = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const d2 = (x - cxPx) ** 2 + (y - cyPx) ** 2;
      if (d2 < rInner2 || d2 > rOuter2) continue;
      const off = (y * imgW + x) * 4;
      const luma = 0.299 * (rgba[off] ?? 255) + 0.587 * (rgba[off + 1] ?? 255) + 0.114 * (rgba[off + 2] ?? 255);
      total += 1;
      if (luma < 175) dark += 1;
    }
  }
  return total === 0 ? 0 : dark / total;
}

function mapThroughHomography(
  H: readonly [number, number, number, number, number, number, number, number, number],
  u: number,
  v: number,
): { readonly x: number; readonly y: number } {
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  const denom = h6 * u + h7 * v + h8;
  if (Math.abs(denom) < 1e-8) return { x: -1, y: -1 };
  return { x: (h0 * u + h1 * v + h2) / denom, y: (h3 * u + h4 * v + h5) / denom };
}

/**
 * Teacher 15: OMR Bubble Sheet Reader — validates template & metadata (F19), registers
 * to all 4 corner fiducial squares via homography (F17), refuses non-exam/misaligned pages,
 * and evaluates ambiguous marks strictly as REVIEW before checking the answer key (F18)!
 */
export async function executeOmrBubbleReader(
  op: Extract<Stage6ToolOperation, { readonly tool: 'omr-bubble-reader' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly readings: readonly OmrQuestionReading[] }> {
  onProgress(10, 'validating-omr-template');
  const rawBytes = getBytes(sourceBuffers, op.documentId);
  const qCount = Math.max(10, Math.min(100, Math.floor(op.questionCount)));
  const choices = op.choicesPerQuestion === 5 ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B', 'C', 'D'];
  const keyMap = parseAnswerKeyText(op.answerKeyText);

  // F19: Validate embedded template metadata when present
  const metaDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const subject = metaDoc.getSubject() ?? '';
  const metaMatch = /OMR-TEMPLATE:v1;Q=(\d+);C=(\d+);PAGE=([A-Z0-9]+)/i.exec(subject);
  if (metaMatch !== null) {
    const metaQ = Number.parseInt(metaMatch[1] ?? '0', 10);
    const metaC = Number.parseInt(metaMatch[2] ?? '0', 10);
    if (metaQ !== qCount || metaC !== choices.length) {
      throw new PdfToolboxDomainError(
        'UNKNOWN_PROCESSING_ERROR',
        `OMR template mismatch: this sheet was generated for ${String(metaQ)} questions × ${String(metaC)} choices, but reader settings are ${String(qCount)} × ${String(choices.length)}. Adjust reader settings to match.`,
      );
    }
  }

  const session = await openMuPdfRasterSession(rawBytes);
  const readings: OmrQuestionReading[] = [];
  const alignmentNotes: string[] = [];

  const cols = qCount <= 25 ? 1 : qCount <= 50 ? 2 : qCount <= 75 ? 3 : 4;
  const rowsPerCol = Math.ceil(qCount / cols);

  try {
    for (let p = 0; p < session.numPages; p += 1) {
      const rendered = session.renderPageRgba(p, 2.0);
      const pw = rendered.pageWidthPt;
      const ph = rendered.pageHeightPt;
      const pageAspect = pw / Math.max(1, ph);
      if (pageAspect < 0.63 || pageAspect > 0.79) {
        throw new PdfToolboxDomainError(
          'UNKNOWN_PROCESSING_ERROR',
          `OMR template mismatch on page ${String(p + 1)}: expected A4 portrait sheet (ratio ~0.71), got ${pageAspect.toFixed(2)}.`,
        );
      }

      const alignment = detectOmrCornerFiducials(rendered.rgba, rendered.width, rendered.height, pw, ph);
      if (!alignment.ok || alignment.cornersPx === undefined) {
        throw new PdfToolboxDomainError(
          'UNKNOWN_PROCESSING_ERROR',
          `OMR alignment failed on page ${String(p + 1)}: ${alignment.reason ?? 'Corner fiducial markers not found.'}`,
        );
      }

      const spanW = pw - 52;
      const spanH = ph - 52;
      const H = computeInverseHomography(alignment.cornersPx, spanW, spanH);
      if (H === null) {
        throw new PdfToolboxDomainError(
          'UNKNOWN_PROCESSING_ERROR',
          `OMR alignment homography failed on page ${String(p + 1)}. Rescan the sheet flat and upright.`,
        );
      }

      const scaleX = rendered.width / Math.max(1, pw);
      const colW = (pw - 96) / cols;
      const startY = ph - 134;
      const rowStep = Math.min(24, Math.max(16, (startY - 48) / Math.max(1, rowsPerCol)));

      // F19: Confirm actual bubble perimeter rings exist at mapped grid locations
      const sampleCount = Math.min(8, qCount);
      let ringSum = 0;
      let ringProbes = 0;
      for (let q = 0; q < sampleCount; q += 1) {
        const c = Math.floor(q / rowsPerCol);
        const r = q % rowsPerCol;
        const baseX = 48 + c * colW;
        const imgYPt = ph - (startY - r * rowStep);
        for (let cIdx = 0; cIdx < choices.length; cIdx += 1) {
          const bxPt = baseX + 26 + cIdx * 20;
          const pt = mapThroughHomography(H, bxPt - 26, imgYPt - 26);
          ringSum += sampleRingInkRatio(rendered.rgba, rendered.width, rendered.height, pt.x, pt.y, 6.5 * scaleX, 1.5 * scaleX);
          ringProbes += 1;
        }
      }
      const meanRing = ringProbes === 0 ? 0 : ringSum / ringProbes;
      if (meanRing < 0.14) {
        throw new PdfToolboxDomainError(
          'UNKNOWN_PROCESSING_ERROR',
          `OMR template mismatch on page ${String(p + 1)}: expected bubble rings were not detected at the aligned grid positions (ring ink ${(meanRing * 100).toFixed(1)}%).`,
        );
      }

      alignmentNotes.push(
        `Page ${String(p + 1)}: aligned via 4 fiducial markers (dx=${String(alignment.shiftDxPt ?? 0)} pt, dy=${String(alignment.shiftDyPt ?? 0)} pt)`,
      );

      for (let q = 0; q < qCount; q += 1) {
        const c = Math.floor(q / rowsPerCol);
        const r = q % rowsPerCol;
        const baseX = 48 + c * colW;
        const imgYPt = ph - (startY - r * rowStep);

        const fills = choices.map((_, cIdx) => {
          const bxPt = baseX + 26 + cIdx * 20;
          const pt = mapThroughHomography(H, bxPt - 26, imgYPt - 26);
          return sampleCircleInkFill(rendered.rgba, rendered.width, rendered.height, pt.x, pt.y, 4.8 * scaleX);
        });

        const classified = classifyBubbleRowFill(choices, fills);
        const expected = keyMap.get(q + 1);
        const outcome = evaluateOmrItemOutcome(classified.status, classified.detectedChoice, expected);
        readings.push({
          pageNumber: p + 1,
          questionNumber: q + 1,
          detectedChoice: classified.detectedChoice,
          status: classified.status,
          maxFillRatio: classified.maxFillRatio,
          ...(expected !== undefined ? { expectedKey: expected } : {}),
          ...(outcome.isCorrect !== undefined ? { isCorrect: outcome.isCorrect } : {}),
        });
      }
      onProgress(15 + Math.round(((p + 1) / Math.max(1, session.numPages)) * 80), 'grading-bubbles');
    }
  } finally {
    session.destroy();
  }

  const ambiguous = readings.filter((r) => r.status === 'AMBIGUOUS_MULTI' || r.status === 'AMBIGUOUS_LIGHT');
  const gradedReadings = readings.filter((r) => r.expectedKey !== undefined && r.status !== 'AMBIGUOUS_MULTI' && r.status !== 'AMBIGUOUS_LIGHT');
  const correctCount = gradedReadings.filter((r) => r.isCorrect === true).length;

  const csvRows = ['Sheet Page,Question #,Detected,Status,Fill %,Answer Key,Result'];
  for (const r of readings) {
    const outcome = evaluateOmrItemOutcome(r.status, r.detectedChoice, r.expectedKey);
    csvRows.push(
      [
        String(r.pageNumber),
        String(r.questionNumber),
        escapeCsvCell(r.detectedChoice || 'BLANK'),
        r.status,
        `${String(Math.round(r.maxFillRatio * 100))}%`,
        r.expectedKey ?? '',
        outcome.resultLabel,
      ].join(','),
    );
  }

  const heldKeyedCount = ambiguous.filter((a) => a.expectedKey !== undefined).length;
  const mdLines = [
    `# OMR Bubble Sheet Results (${String(session.numPages)} sheet(s) × ${String(qCount)} questions)`,
    ...alignmentNotes.map((n) => `- ✓ ${n}`),
    ...(keyMap.size > 0
      ? [
          `- Score across clear keyed items: **${String(correctCount)} / ${String(gradedReadings.length)}**${heldKeyedCount > 0 ? ` *(${String(heldKeyedCount)} keyed item(s) held in REVIEW)*` : ''}`,
        ]
      : []),
    `- Ambiguous bubbles routed for teacher review: **${String(ambiguous.length)}**`,
    '',
    '## Teacher Review Queue (Ambiguous / Double / Light Marks)',
    ...(ambiguous.length > 0
      ? ambiguous.slice(0, 40).map((a) => `- ⚠ **Sheet ${String(a.pageNumber)} · Q${String(a.questionNumber)}:** ${a.status} (detected "${a.detectedChoice}", fill ${String(Math.round(a.maxFillRatio * 100))}%)`)
      : ['- ✓ No ambiguous bubbles detected — all responses are clear or blank.']),
  ];

  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return {
    readings,
    extractedText: mdLines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-omr-grades`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) }],
  };
}

export type ModerationPairStatus = 'PAIRED' | 'MISSING_A' | 'MISSING_B';

export interface ModerationRowResult {
  readonly code: string;
  readonly criterion: string;
  readonly status: ModerationPairStatus;
  readonly scoreA: number | null;
  readonly scoreB: number | null;
  readonly diff: number | null;
  readonly flagged: boolean;
  readonly agreedScore: number | null;
}

function parseRubricModerationCsv(csv: string): ReadonlyMap<string, { readonly code: string; readonly criterion: string; readonly score: number }> {
  const map = new Map<string, { readonly code: string; readonly criterion: string; readonly score: number }>();
  const rows = parseCsvRows(csv);
  for (let i = 0; i < rows.length; i += 1) {
    const parts = rows[i] ?? [];
    const code = (parts[0] ?? '').trim();
    if (i === 0 && /^(?:code|anon|id|الرمز)$/i.test(code)) continue;
    const criterion = parts.length >= 3 ? (parts[1] ?? 'Total').trim() || 'Total' : 'Total';
    const rawScore = parts.length >= 3 ? (parts[2] ?? '') : (parts[1] ?? '');
    const score = parseLocalizedNumber(rawScore);
    if (code.length > 0 && score !== null) {
      map.set(`${code.toUpperCase()}::${criterion.toLowerCase()}`, { code: code.toUpperCase(), criterion, score });
    }
  }
  return map;
}

/**
 * Pure cross-teacher rubric moderation comparator (F16): outputs the FULL UNION of Marker A & Marker B
 * keys with explicit MISSING_A / MISSING_B statuses so unpaired assessments never vanish silently.
 */
export function compareTeacherRubrics(
  markerACsv: string,
  markerBCsv: string,
  tolerancePoints: number,
  strategy: 'average' | 'higher' | 'flag-only',
): readonly ModerationRowResult[] {
  const mapA = parseRubricModerationCsv(markerACsv);
  const mapB = parseRubricModerationCsv(markerBCsv);
  const keys = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();
  const tol = Math.max(0, tolerancePoints);
  const rows: ModerationRowResult[] = [];

  for (const key of keys) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    if (a === undefined) {
      if (b !== undefined) {
        rows.push({
          code: b.code,
          criterion: b.criterion,
          status: 'MISSING_A',
          scoreA: null,
          scoreB: b.score,
          diff: null,
          flagged: true,
          agreedScore: null,
        });
      }
      continue;
    }
    if (b === undefined) {
      rows.push({
        code: a.code,
        criterion: a.criterion,
        status: 'MISSING_B',
        scoreA: a.score,
        scoreB: null,
        diff: null,
        flagged: true,
        agreedScore: null,
      });
      continue;
    }
    const diff = Number(Math.abs(a.score - b.score).toFixed(2));
    const flagged = diff > tol;
    const agreedScore =
      strategy === 'flag-only' && flagged
        ? null
        : strategy === 'higher'
          ? Math.max(a.score, b.score)
          : Number(((a.score + b.score) / 2).toFixed(2));
    rows.push({
      code: a.code,
      criterion: a.criterion,
      status: 'PAIRED',
      scoreA: a.score,
      scoreB: b.score,
      diff,
      flagged,
      agreedScore,
    });
  }
  return rows;
}

/**
 * Teacher 17: Moderate Grading Across Teachers — compares Marker A & Marker B rubric sheets
 * by anonymous code, preserves unpaired rows as MISSING_A / MISSING_B (F16), and exports CSV!
 */
export function executeModerateRubricGrading(
  op: Extract<Stage6ToolOperation, { readonly tool: 'moderate-rubric-grading' }>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly rows: readonly ModerationRowResult[] }> {
  onProgress(20, 'comparing-marker-rubrics');
  const rows = compareTeacherRubrics(op.markerACsv, op.markerBCsv, op.tolerancePoints, op.resolutionStrategy);
  if (rows.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No rubric entries were found in Marker A or Marker B CSVs.');
  }

  const unpaired = rows.filter((r) => r.status !== 'PAIRED');
  const varianceFlagged = rows.filter((r) => r.status === 'PAIRED' && r.flagged);
  const csvRows = ['Anonymous Code,Criterion,Marker A,Marker B,Difference,Status,Agreed Mark'];
  for (const r of rows) {
    const statusLabel =
      r.status === 'MISSING_A'
        ? 'MISSING_A (unpaired)'
        : r.status === 'MISSING_B'
          ? 'MISSING_B (unpaired)'
          : r.flagged
            ? 'FLAGGED (> tolerance)'
            : 'WITHIN TOLERANCE';
    csvRows.push(
      [
        escapeCsvCell(r.code),
        escapeCsvCell(r.criterion),
        r.scoreA !== null ? String(r.scoreA) : 'MISSING',
        r.scoreB !== null ? String(r.scoreB) : 'MISSING',
        r.diff !== null ? String(r.diff) : '—',
        statusLabel,
        r.agreedScore !== null ? String(r.agreedScore) : 'NEEDS RECONCILIATION',
      ].join(','),
    );
  }

  const mdLines = [
    `# Cross-Teacher Moderation Audit (${String(rows.length)} total entries · Tolerance: ±${String(op.tolerancePoints)})`,
    `- Unpaired entries missing a second mark: **${String(unpaired.length)}**`,
    `- Paired differences exceeding ±${String(op.tolerancePoints)}: **${String(varianceFlagged.length)}**`,
    '',
    ...(unpaired.length > 0
      ? [
          '## Unpaired Entries (Missing Second Marker)',
          ...unpaired.map((u) => `- ⚠ **${u.code} · ${u.criterion}:** ${u.status} (A=${u.scoreA !== null ? String(u.scoreA) : 'MISSING'}, B=${u.scoreB !== null ? String(u.scoreB) : 'MISSING'}) → Needs reconciliation`),
          '',
        ]
      : []),
    ...(varianceFlagged.length > 0
      ? [
          '## Variance Flags',
          ...varianceFlagged.map((f) => `- ⚠ **${f.code} · ${f.criterion}:** Marker A = ${String(f.scoreA ?? '')}, Marker B = ${String(f.scoreB ?? '')} (Δ ${String(f.diff ?? '')}) → ${f.agreedScore !== null ? `Agreed: ${String(f.agreedScore)}` : 'Needs review'}`),
        ]
      : unpaired.length === 0
        ? ['- ✓ All paired criteria fall within moderation tolerance.']
        : []),
  ];

  const csvBytes = new TextEncoder().encode(`\uFEFF${csvRows.join('\n')}`);
  onProgress(100, 'done');
  return Promise.resolve({
    rows,
    extractedText: mdLines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-moderation`, '.csv'), mimeType: 'text/csv', byteLength: csvBytes.byteLength, buffer: toIndependentBuffer(csvBytes) }],
  });
}

/**
 * Teacher 18: Return Feedback Privately — enforces quoting-aware CSV parsing (F05),
 * blocks duplicate codes & unmatched recipients unless explicitly excluded (F06),
 * keys ZIP entries uniquely by recipient + blind code (F03), and reconciles counts!
 */
export async function executePrivateFeedbackReturn(
  op: Extract<Stage6ToolOperation, { readonly tool: 'private-feedback-return' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  if (op.documentIds.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Load at least one graded anonymous PDF to map back to students.');
  }

  const parsedMap = parseFeedbackMappingCsv(op.mappingCsvText);
  if (parsedMap.duplicateCodes.length > 0) {
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      `Duplicate blind code(s) found in mapping CSV: ${parsedMap.duplicateCodes.join(', ')}. Fix duplicates before exporting feedback.`,
    );
  }
  const codeToRecipient = parsedMap.codeToRecipient;
  const excludedSet = new Set((op.excludedCodes ?? []).map((c) => c.trim().toUpperCase()).filter((c) => c.length > 0));

  const unmatchedCodes: string[] = [];
  const plan: { readonly docId: DocumentId; readonly codeKey: string; readonly recipient: string }[] = [];
  const skippedAudit: string[] = [];

  for (let i = 0; i < op.documentIds.length; i += 1) {
    const docId = op.documentIds[i];
    if (docId === undefined) continue;
    const origFileName = op.fileNamesById[docId] ?? `ANON-${String(i + 1).padStart(3, '0')}.pdf`;
    const codeKey = origFileName.replace(/\.pdf$/i, '').trim().toUpperCase();
    const matched = codeToRecipient.get(codeKey);
    if (matched !== undefined) {
      plan.push({ docId, codeKey, recipient: matched });
    } else if (excludedSet.has(codeKey)) {
      skippedAudit.push(codeKey);
    } else {
      unmatchedCodes.push(codeKey);
    }
  }

  if (unmatchedCodes.length > 0) {
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      `Unmatched blind code(s) blocked from export: ${unmatchedCodes.join(', ')}. Add them to the mapping CSV or explicitly exclude them before exporting.`,
    );
  }
  if (plan.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'All loaded papers are excluded — no feedback PDFs remain to export.');
  }

  const needsAr =
    containsArabicScript(op.feedbackNote) ||
    plan.some((item) => containsArabicScript(item.recipient));
  const hasFont = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0;
  if (needsAr && !hasFont) {
    throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'Arabic student names or feedback notes require an Arabic TTF/OTF font.');
  }

  const zipInput: Zippable = {};
  const reservedNames = new Set<string>();
  const manifestLines = ['# Private Student Feedback Return Manifest', ''];

  for (let i = 0; i < plan.length; i += 1) {
    const item = plan[i];
    if (item === undefined) continue;
    const { docId, codeKey, recipient } = item;

    const outDoc = await PDFDocument.create();
    let regular: PDFFont;
    let bold: PDFFont;
    if (op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0) {
      outDoc.registerFontkit(fontkit);
      regular = await outDoc.embedFont(new Uint8Array(op.arabicFontBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
      bold = regular;
    } else {
      regular = await outDoc.embedFont(StandardFonts.Helvetica);
      bold = await outDoc.embedFont(StandardFonts.HelveticaBold);
    }
    const fmt = (t: string): string => (hasFont ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
    const isRtl = hasFont && (containsArabicScript(recipient) || containsArabicScript(op.feedbackNote));
    const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';

    // Personalized private feedback slip on page 1
    const cover = outDoc.addPage(PageSizes.A4);
    const { width, height } = cover.getSize();
    cover.drawRectangle({ x: 0, y: height - 66, width, height: 66, color: rgb(0.02, 0.36, 0.56) });
    const hdr = fmt(isRtl ? 'تقرير التغذية الراجعة الخاص بالطالب' : 'Private Graded Feedback Return');
    const hw = measureBiDiTextWidth(hdr, bold, 16, dir);
    drawBiDiText(cover, hdr, { x: isRtl ? Math.max(48, width - 48 - hw) : 48, y: height - 42, size: 16, font: bold, color: rgb(1, 1, 1), baseDir: dir });

    const recLine = fmt(`${isRtl ? 'الطالب المستلم:' : 'Recipient:'} ${recipient}  (${codeKey})`);
    const rw = measureBiDiTextWidth(recLine, bold, 13, dir);
    drawBiDiText(cover, recLine, { x: isRtl ? Math.max(48, width - 48 - rw) : 48, y: height - 108, size: 13, font: bold, color: rgb(0.06, 0.18, 0.36), baseDir: dir });

    const noteLine = fmt(op.feedbackNote.trim() || (isRtl ? 'مرفق ورقتك المصححة مع الدرجات والملاحظات.' : 'Attached is your graded paper with instructor feedback.'));
    const nw = measureBiDiTextWidth(noteLine, regular, 11.5, dir);
    drawBiDiText(cover, noteLine, { x: isRtl ? Math.max(48, width - 48 - nw) : 48, y: height - 138, size: 11.5, font: regular, color: rgb(0.16, 0.22, 0.3), baseDir: dir });

    const srcDoc = await PDFDocument.load(getBytes(sourceBuffers, docId), { updateMetadata: false });
    const copied = await copyPagesClean(outDoc, srcDoc, srcDoc.getPageIndices());
    for (const cp of copied) outDoc.addPage(cp);

    const pdfBytes = await savePdfClean(outDoc);
    const safeOutName = buildUniqueFeedbackZipName(recipient, codeKey, reservedNames);
    zipInput[safeOutName] = [pdfBytes, { level: 0 }];
    manifestLines.push(`- **${codeKey}** → **${recipient}** (${safeOutName})`);
    onProgress(15 + Math.round(((i + 1) / plan.length) * 80), 'building-feedback-pdfs');
  }

  // Reconcile input count === exported count + explicitly excluded count === ZIP entry count (F03/F06)
  const zipEntryCount = Object.keys(zipInput).length;
  if (zipEntryCount !== plan.length || plan.length + skippedAudit.length !== op.documentIds.length) {
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      `Feedback reconciliation failed (inputs=${String(op.documentIds.length)}, exported=${String(zipEntryCount)}, excluded=${String(skippedAudit.length)}). Aborted to prevent lost submissions.`,
    );
  }

  if (skippedAudit.length > 0) {
    manifestLines.push('', '## Explicitly Excluded Unmatched Codes', ...skippedAudit.map((c) => `- ⏭ Skipped: **${c}**`));
  }

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return {
    extractedText: manifestLines.join('\n'),
    artifacts: [{ fileName: sanitizeFileName(op.outputZipName, '.zip'), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) }],
  };
}

export interface SplitVerificationAudit {
  readonly detectedSubmissions: number;
  readonly expectedSubmissions: number;
  readonly warnings: readonly string[];
  readonly readyToCommit: boolean;
}

/**
 * Pure pre-split auditor comparing detected submission groups against attendance count,
 * expected page length, unexpected blank backs, and missing cover codes.
 */
export function auditScannedSplitGroups(
  groups: readonly { readonly pageIndices: readonly number[]; readonly coverText: string; readonly blankBackCount: number }[],
  expectedSubmissionsCount: number,
  expectedPagesPerPaper: number,
  codePrefix: string,
): SplitVerificationAudit {
  const warnings: string[] = [];
  if (expectedSubmissionsCount > 0 && groups.length !== expectedSubmissionsCount) {
    warnings.push(`Submission count mismatch: detected ${String(groups.length)} paper(s), expected ${String(expectedSubmissionsCount)} from attendance.`);
  }
  const prefixRx = codePrefix.trim().length > 0 ? new RegExp(codePrefix.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;

  groups.forEach((g, idx) => {
    const num = idx + 1;
    if (expectedPagesPerPaper > 0 && g.pageIndices.length < expectedPagesPerPaper) {
      warnings.push(`Submission #${String(num)} is shorter than expected (${String(g.pageIndices.length)} page(s) vs expected ${String(expectedPagesPerPaper)}).`);
    }
    if (g.blankBackCount > 0) {
      warnings.push(`Submission #${String(num)} contains ${String(g.blankBackCount)} unexpected blank back/internal page(s).`);
    }
    if (prefixRx !== null && g.coverText.length > 0 && !prefixRx.test(g.coverText)) {
      warnings.push(`Submission #${String(num)} cover page is missing expected code prefix "${codePrefix.trim()}".`);
    }
  });

  return {
    detectedSubmissions: groups.length,
    expectedSubmissions: expectedSubmissionsCount,
    warnings,
    readyToCommit: warnings.length === 0,
  };
}

/**
 * Teacher 19: Check Scanned Split Before Grading — audits a scanned exam stack against
 * attendance count, expected paper length, and cover codes BEFORE committing the split!
 */
export async function executeVerifyScannedSplit(
  op: Extract<Stage6ToolOperation, { readonly tool: 'verify-scanned-split' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string; readonly audit: SplitVerificationAudit }> {
  onProgress(15, 'auditing-scanned-stack');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const session = await openMuPdfRasterSession(bytes);
  const pageTexts: string[] = [];

  try {
    const jsDoc = await openLocalPdfJsDocument(bytes);
    try {
      for (let i = 0; i < jsDoc.numPages; i += 1) {
        const p = await jsDoc.getPage(i + 1);
        try {
          const tc = await p.getTextContent();
          pageTexts.push(tc.items.map((it) => it.str ?? '').join(' ').trim());
        } finally {
          p.cleanup();
        }
      }
    } finally {
      await jsDoc.destroy();
    }
  } catch {
    // Scanned images without OCR text layer
  }

  const rawGroups: number[][] = [];
  let cur: number[] = [];
  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const r = session.renderPageRgba(i, 0.35);
      let dark = 0;
      for (let p = 0; p < r.rgba.length; p += 4) {
        const lum = 0.299 * (r.rgba[p] ?? 255) + 0.587 * (r.rgba[p + 1] ?? 255) + 0.114 * (r.rgba[p + 2] ?? 255);
        if (lum < 210) dark += 1;
      }
      if (dark < 25) {
        if (cur.length > 0) { rawGroups.push(cur); cur = []; }
      } else {
        cur.push(i);
      }
      onProgress(20 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 70), 'checking-separators');
    }
    if (cur.length > 0) rawGroups.push(cur);
  } finally {
    session.destroy();
  }

  const audit = auditScannedSplitGroups(
    rawGroups.map((idxs) => ({ pageIndices: idxs, coverText: pageTexts[idxs[0] ?? 0] ?? '', blankBackCount: 0 })),
    op.expectedSubmissionsCount,
    op.expectedPagesPerPaper,
    op.codePrefix,
  );

  const mdLines = [
    `# Pre-Split Scanned Stack Verification — ${audit.readyToCommit ? '✓ READY TO SPLIT' : '⚠ REVIEW BEFORE SPLITTING'}`,
    `- Detected submissions: **${String(audit.detectedSubmissions)}** (Attendance expected: **${String(audit.expectedSubmissions)}**)`,
    '',
    ...(audit.warnings.length > 0 ? audit.warnings.map((w) => `- ⚠ ${w}`) : ['- ✓ Every submission matches attendance count and expected page length.']),
  ];
  const txt = mdLines.join('\n');
  const outBytes = new TextEncoder().encode(`\uFEFF${txt}`);
  onProgress(100, 'done');
  return {
    audit,
    extractedText: txt,
    artifacts: [{ fileName: sanitizeFileName(`${op.outputBaseName}-split-check`, '.md'), mimeType: 'text/markdown', byteLength: outBytes.byteLength, buffer: toIndependentBuffer(outBytes) }],
  };
}

async function renderAccessibleVariantPdf(
  questions: readonly SavedBankQuestion[],
  variant: AccessibleVariantKind,
  examTitle: string,
  courseCode: string,
  direction: 'rtl' | 'ltr',
  arabicFontBytes: ArrayBuffer | undefined,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  let regular: PDFFont;
  let bold: PDFFont;
  let hasUnicode = false;
  if (arabicFontBytes !== undefined && arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    regular = await doc.embedFont(new Uint8Array(arabicFontBytes), { subset: false, features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true } });
    bold = regular;
    hasUnicode = true;
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const fmt = (t: string): string => (hasUnicode ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));
  const isRtl = direction === 'rtl' && hasUnicode;
  const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';

  const bodySize = variant === 'large-type' ? 17 : variant === 'high-contrast' ? 15 : 13.5;
  const lineStep = variant === 'extra-spacing' ? bodySize * 2.15 : bodySize * 1.65;
  const isHighContrast = variant === 'high-contrast';
  const bgColor = isHighContrast ? rgb(0.99, 0.98, 0.88) : rgb(1, 1, 1);
  const inkColor = rgb(0, 0, 0);

  const addStyledPage = () => {
    const p = doc.addPage(PageSizes.A4);
    const { width, height } = p.getSize();
    p.drawRectangle({ x: 0, y: 0, width, height, color: bgColor });
    return p;
  };

  let page = addStyledPage();
  const { width, height } = page.getSize();
  const margin = 44;
  const maxW = width - margin * 2;
  let y = height - 56;

  const badgeLabel = variant === 'large-type' ? 'LARGE PRINT (17pt)' : variant === 'extra-spacing' ? 'EXTRA SPACING (2.15×)' : 'HIGH CONTRAST';
  const hdr = fmt(`${examTitle || 'Exam'}${courseCode ? ` (${courseCode})` : ''} — ${badgeLabel}`);
  const hw = measureBiDiTextWidth(hdr, bold, 16, dir);
  drawBiDiText(page, hdr, { x: isRtl ? Math.max(margin, width - margin - hw) : margin, y, size: 16, font: bold, color: inkColor, baseDir: dir });
  y -= 36;

  questions.forEach((q, idx) => {
    const qHeader = fmt(`[Q${String(idx + 1)} · ${String(q.points)} pts] ${q.topic}`);
    if (y < 120) { page = addStyledPage(); y = height - 56; }
    const qhw = measureBiDiTextWidth(qHeader, bold, bodySize, dir);
    drawBiDiText(page, qHeader, { x: isRtl ? Math.max(margin, width - margin - qhw) : margin, y, size: bodySize, font: bold, color: inkColor, baseDir: dir });
    y -= lineStep;

    const words = fmt(q.promptText).split(/\s+/).filter((w) => w.length > 0);
    let cur = '';
    const emit = (ln: string): void => {
      if (ln.length === 0) return;
      if (y < 76) { page = addStyledPage(); y = height - 56; }
      const lw = measureBiDiTextWidth(ln, regular, bodySize, dir);
      drawBiDiText(page, ln, { x: isRtl ? Math.max(margin, width - margin - lw) : margin, y, size: bodySize, font: regular, color: inkColor, baseDir: dir });
      y -= lineStep;
    };
    for (const w of words) {
      const cand = cur.length === 0 ? w : `${cur} ${w}`;
      if (measureBiDiTextWidth(cand, regular, bodySize, dir) <= maxW) cur = cand;
      else { emit(cur); cur = w; }
    }
    emit(cur);

    for (let l = 0; l < 2; l += 1) {
      if (y < 64) { page = addStyledPage(); y = height - 56; }
      y -= lineStep * 0.7;
      page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: isHighContrast ? 1.1 : 0.6, color: inkColor });
    }
    y -= lineStep * 0.8;
  });

  return await savePdfClean(doc);
}

/**
 * Teacher 20: Accessible Exam Variants — generates large-type, extra-spacing, and high-contrast
 * exam PDFs from the structured Question Bank with identical question IDs (Q1, Q2, ...) across all versions!
 */
export async function executeAccessibleExamVariants(
  op: Extract<Stage6ToolOperation, { readonly tool: 'accessible-exam-variants' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.questions.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Select at least one question from the Question Bank.');
  }
  const variants = op.variants.length > 0 ? op.variants : (['large-type', 'extra-spacing', 'high-contrast'] as const);
  const hasArabic = op.questions.some((q) => containsArabicScript(q.promptText) || containsArabicScript(q.topic));
  if (hasArabic && (op.arabicFontBytes === undefined || op.arabicFontBytes.byteLength === 0)) {
    throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'Arabic questions require attaching an Arabic TTF/OTF font.');
  }

  const zipInput: Zippable = {};
  const renderedList: { readonly fileName: string; readonly bytes: Uint8Array }[] = [];
  for (let i = 0; i < variants.length; i += 1) {
    const v = variants[i];
    if (v === undefined) continue;
    const bytes = await renderAccessibleVariantPdf(op.questions, v, op.examTitle, op.courseCode, op.direction, op.arabicFontBytes);
    const entryName = sanitizeZipEntryName(`${op.outputBaseName}-${v}.pdf`);
    zipInput[entryName] = [bytes, { level: 0 }];
    renderedList.push({ fileName: entryName, bytes });
    onProgress(15 + Math.round(((i + 1) / variants.length) * 80), 'rendering-accessible-variants');
  }

  if (renderedList.length === 1) {
    const only = renderedList[0];
    if (only !== undefined) {
      onProgress(100, 'done');
      return [{ fileName: only.fileName, mimeType: 'application/pdf', byteLength: only.bytes.byteLength, buffer: toIndependentBuffer(only.bytes) }];
    }
  }

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [{ fileName: sanitizeFileName(`${op.outputBaseName}-accessible-variants`, '.zip'), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) }];
}
