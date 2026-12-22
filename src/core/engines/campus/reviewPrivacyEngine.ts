import fontkit from '@pdf-lib/fontkit';
import { safeUnzlibSync } from '../../utils/safeInflate';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, StandardFonts, degrees, rgb } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation, PreflightIssue, PreflightReport, VisualDiffPageSummary, VisualDiffReport } from '../../types.campus';
import { cleanArabicExtractedText } from '../arabic/arabicTextCore';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { encodeRgbaBuffer, openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { getVisualPageGeometry } from '../../utils/pageGeometry';
import { generateSecureRandomPassword, prepareArabicPdfText, sanitizeForWinAnsi } from '../../utils/securityUtils';
import { purgeAllMetadataObjectsFromDoc, type ProgressCallback } from '../structural/structuralEngine';
import { removeActiveContent, removeComments } from '../wasm/activeContent';
import { assertHasPages, loadMuPdfWasm } from '../wasm/wasmLoader';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';
import { removeAnnotations, removeFileAttachmentAnnotations } from '../../utils/pdfAnnotationText';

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


function computePageFingerprint(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const grid = 16;
  const fp = new Uint8Array(grid * grid);
  for (let gy = 0; gy < grid; gy += 1) {
    const sy = Math.min(h - 1, Math.floor(((gy + 0.5) * h) / grid));
    for (let gx = 0; gx < grid; gx += 1) {
      const sx = Math.min(w - 1, Math.floor(((gx + 0.5) * w) / grid));
      const idx = (sy * w + sx) * 4;
      fp[gy * grid + gx] = Math.round(
        0.299 * (rgba[idx] ?? 255) + 0.587 * (rgba[idx + 1] ?? 255) + 0.114 * (rgba[idx + 2] ?? 255),
      );
    }
  }
  return fp;
}

function tokenizePageText(raw: string): ReadonlySet<string> {
  const words = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  return new Set(words);
}

/**
 * Critical #3: Detects localized clusters of changed pixels (e.g. a 2-digit exam date
 * or course-code change like 2026/12/21 -> 28 or COMP2101 -> COMP2102) even when total
 * page diff is 0.02%, using 8-connected 12x12 tiles so glyph strokes merge cleanly while
 * isolated 1-2 px anti-aliasing noise is ignored.
 */
export function analyzeLocalizedPixelDiffClusters(
  changedMask: Uint8Array,
  width: number,
  height: number,
): { readonly largestClusterPixels: number; readonly hasMeaningfulChange: boolean } {
  if (width <= 0 || height <= 0) return { largestClusterPixels: 0, hasMeaningfulChange: false };
  const tileSize = 12;
  const cols = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  const tileCounts = new Uint16Array(cols * rows);

  for (let y = 0; y < height; y += 1) {
    const tr = Math.floor(y / tileSize);
    const rowOff = y * width;
    for (let x = 0; x < width; x += 1) {
      if ((changedMask[rowOff + x] ?? 0) !== 0) {
        const tc = Math.floor(x / tileSize);
        const idx = tr * cols + tc;
        tileCounts[idx] = (tileCounts[idx] ?? 0) + 1;
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
  let largestClusterPixels = 0;
  const queue: number[] = [];

  for (let idx = 0; idx < tileCounts.length; idx += 1) {
    if ((tileCounts[idx] ?? 0) < 3 || visited[idx] === 1) continue;
    visited[idx] = 1;
    queue.length = 0;
    queue.push(idx);
    let clusterSum = 0;
    let head = 0;

    while (head < queue.length) {
      const cur = queue[head] ?? 0;
      head += 1;
      clusterSum += tileCounts[cur] ?? 0;
      const cr = Math.floor(cur / cols);
      const cc = cur % cols;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const nr = cr + dr;
          const nc = cc + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const nIdx = nr * cols + nc;
          if (visited[nIdx] === 0 && (tileCounts[nIdx] ?? 0) >= 2) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }
    }
    if (clusterSum > largestClusterPixels) largestClusterPixels = clusterSum;
  }

  return {
    largestClusterPixels,
    hasMeaningfulChange: largestClusterPixels >= 18,
  };
}

/**
 * Critical #3: Compares normalized Arabic/Latin text tokens across two paired pages so
 * small textual changes (changed exam dates, grades, course codes) are always detected
 * and listed explicitly alongside pixel diff overlays.
 */
export function computeNormalizedPageTextDiff(
  rawTextA: string,
  rawTextB: string,
): { readonly hasTextChanges: boolean; readonly changedSnippets: readonly string[] } {
  const cleanA = cleanArabicExtractedText(rawTextA, { autoFixOrder: true, preserveLineBreaks: false });
  const cleanB = cleanArabicExtractedText(rawTextB, { autoFixOrder: true, preserveLineBreaks: false });
  if (cleanA.length === 0 && cleanB.length === 0) {
    return { hasTextChanges: false, changedSnippets: [] };
  }
  const tokensA = cleanA.split(/\s+/).filter((t) => t.length > 0);
  const tokensB = cleanB.split(/\s+/).filter((t) => t.length > 0);
  const countsA = new Map<string, number>();
  const countsB = new Map<string, number>();
  for (const t of tokensA) countsA.set(t, (countsA.get(t) ?? 0) + 1);
  for (const t of tokensB) countsB.set(t, (countsB.get(t) ?? 0) + 1);

  const removed: string[] = [];
  const added: string[] = [];
  for (const [tok, cnt] of countsA.entries()) {
    if (cnt > (countsB.get(tok) ?? 0)) removed.push(tok);
  }
  for (const [tok, cnt] of countsB.entries()) {
    if (cnt > (countsA.get(tok) ?? 0)) added.push(tok);
  }

  const changedSnippets: string[] = [];
  const pairCount = Math.min(removed.length, added.length, 6);
  for (let i = 0; i < pairCount; i += 1) {
    const r = removed[i];
    const a = added[i];
    if (r !== undefined && a !== undefined) changedSnippets.push(`${r} → ${a}`);
  }
  if (removed.length > pairCount) {
    changedSnippets.push(`Removed: ${removed.slice(pairCount, pairCount + 4).join(', ')}`);
  }
  if (added.length > pairCount) {
    changedSnippets.push(`Added: ${added.slice(pairCount, pairCount + 4).join(', ')}`);
  }

  return {
    hasTextChanges: removed.length > 0 || added.length > 0,
    changedSnippets,
  };
}

export function computeTextJaccardSimilarity(textA: string, textB: string): number {
  const a = tokenizePageText(textA);
  const b = tokenizePageText(textB);
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const tok of a) {
    if (b.has(tok)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * Critical 6: Aligns pages across two drafts using extracted text similarity first
 * (threshold >= 0.65) so inserting or deleting a page cleanly aligns all shifted unchanged pages,
 * falling back to pixel fingerprints for scanned/image-only pages.
 */
export function alignDraftPagesWithText(
  textsA: readonly string[],
  textsB: readonly string[],
  fpsA: readonly Uint8Array[],
  fpsB: readonly Uint8Array[],
): readonly (
  | { readonly kind: 'pair'; readonly idxA: number; readonly idxB: number }
  | { readonly kind: 'removed'; readonly idxA: number }
  | { readonly kind: 'added'; readonly idxB: number }
)[] {
  const m = fpsA.length;
  const n = fpsB.length;

  const trimA = textsA.map((t) => t.trim());
  const trimB = textsB.map((t) => t.trim());
  const tokSetsA = trimA.map((t) => (t.length >= 12 ? tokenizePageText(t) : null));
  const tokSetsB = trimB.map((t) => (t.length >= 12 ? tokenizePageText(t) : null));

  const pagesMatch = (i: number, j: number): boolean => {
    const sA = tokSetsA[i] ?? null;
    const sB = tokSetsB[j] ?? null;
    if (sA !== null || sB !== null) {
      if (sA === null || sB === null || sA.size === 0 || sB.size === 0) return false;
      const small = sA.size <= sB.size ? sA : sB;
      const large = sA.size <= sB.size ? sB : sA;
      let inter = 0;
      for (const tok of small) {
        if (large.has(tok)) inter += 1;
      }
      const union = sA.size + sB.size - inter;
      return union > 0 && inter / union >= 0.65;
    }
    const fA = fpsA[i];
    const fB = fpsB[j];
    if (fA === undefined || fB === undefined || fA.length !== fB.length) return false;
    let diff = 0;
    for (let k = 0; k < fA.length; k += 1) diff += Math.abs((fA[k] ?? 0) - (fB[k] ?? 0));
    return diff / Math.max(1, fA.length) < 10;
  };

  // Classic LCS DP table
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      const row = dp[i];
      const nextRow = dp[i + 1];
      if (row === undefined || nextRow === undefined) continue;
      if (pagesMatch(i, j)) {
        row[j] = 1 + (nextRow[j + 1] ?? 0);
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const out: (
    | { readonly kind: 'pair'; readonly idxA: number; readonly idxB: number }
    | { readonly kind: 'removed'; readonly idxA: number }
    | { readonly kind: 'added'; readonly idxB: number }
  )[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (pagesMatch(i, j)) {
      out.push({ kind: 'pair', idxA: i, idxB: j });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      out.push({ kind: 'removed', idxA: i });
      i += 1;
    } else {
      out.push({ kind: 'added', idxB: j });
      j += 1;
    }
  }
  while (i < m) { out.push({ kind: 'removed', idxA: i }); i += 1; }
  while (j < n) { out.push({ kind: 'added', idxB: j }); j += 1; }
  return out;
}

async function extractDraftPageTexts(bytes: Uint8Array, pageCount: number): Promise<readonly string[]> {
  try {
    const doc = await openLocalPdfJsDocument(bytes);
    const out: string[] = [];
    try {
      for (let i = 0; i < pageCount; i += 1) {
        if (i + 1 > doc.numPages) { out.push(''); continue; }
        const p = await doc.getPage(i + 1);
        try {
          const tc = await p.getTextContent();
          out.push(tc.items.map((it) => it.str ?? '').join(' '));
        } finally {
          p.cleanup();
        }
      }
    } finally {
      await doc.destroy();
    }
    return out;
  } catch {
    return Array.from({ length: pageCount }, () => '');
  }
}


const REFERENCES_HEADING_RX =
  /(?:^|\n)\s*(?:\d+\.?\s*)?(?:references|bibliography|works\s+cited|قائمة\s+المراجع|المصادر\s+والمراجع|المراجع|المصادر)(?=$|\s|[:—–\-.)])/im;
const ARABIC_REF_VISUAL_END_RX =
  /(?:قائمة\s+المراجع|المصادر\s+والمراجع|المراجع|المصادر)\s*$/i;

function pageHasReferencesHeading(rawPageText: string): boolean {
  const normalized = rawPageText.normalize('NFKC').replace(/\u3000/g, ' ');
  if (REFERENCES_HEADING_RX.test(normalized)) return true;
  const lines = normalized.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of lines) {
    const clean = rawLine.replace(/\s+/g, ' ').trim();
    if (clean.length > 0 && clean.length <= 64 && ARABIC_REF_VISUAL_END_RX.test(clean)) {
      return true;
    }
  }
  return false;
}

export function detectMissingReferencesSection(
  draftAPageTexts: readonly string[],
  draftBPageTexts: readonly string[],
): {
  readonly draftARefPages: readonly number[];
  readonly draftBRefPages: readonly number[];
  readonly referencesMissingAlert: boolean;
  readonly alertNote?: string;
} {
  const draftARefPages: number[] = [];
  const draftBRefPages: number[] = [];
  draftAPageTexts.forEach((txt, idx) => {
    if (pageHasReferencesHeading(txt)) draftARefPages.push(idx + 1);
  });
  draftBPageTexts.forEach((txt, idx) => {
    if (pageHasReferencesHeading(txt)) draftBRefPages.push(idx + 1);
  });
  const referencesMissingAlert = draftARefPages.length > 0 && draftBRefPages.length === 0;
  return {
    draftARefPages,
    draftBRefPages,
    referencesMissingAlert,
    ...(referencesMissingAlert
      ? {
          alertNote: `References section found on Draft A page(s) ${draftARefPages.join(', ')} is missing in the final submission (Draft B).`,
        }
      : {}),
  };
}


export async function executeVisualDiff(
  op: Extract<CampusToolOperation, { readonly tool: 'visual-diff' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly diffReport: VisualDiffReport }> {
  onProgress(5, 'opening-drafts');
  const sessionA = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentAId));
  const sessionB = await openMuPdfRasterSession(getBytes(sourceBuffers, op.documentBId));
  const outDoc = await PDFDocument.create();
  const legendFont = await outDoc.embedFont(StandardFonts.Helvetica);
  const pageSummaries: VisualDiffPageSummary[] = [];
  let textsA: readonly string[] = [];
  let textsB: readonly string[] = [];

  try {
    const fpsA: Uint8Array[] = [];
    for (let i = 0; i < sessionA.numPages; i += 1) {
      const p = sessionA.renderPageRgba(i, 0.25);
      fpsA.push(computePageFingerprint(p.rgba, p.width, p.height));
    }
    const fpsB: Uint8Array[] = [];
    for (let i = 0; i < sessionB.numPages; i += 1) {
      const p = sessionB.renderPageRgba(i, 0.25);
      fpsB.push(computePageFingerprint(p.rgba, p.width, p.height));
    }

    [textsA, textsB] = await Promise.all([
      extractDraftPageTexts(getBytes(sourceBuffers, op.documentAId), sessionA.numPages),
      extractDraftPageTexts(getBytes(sourceBuffers, op.documentBId), sessionB.numPages),
    ]);
    const plan = alignDraftPagesWithText(textsA, textsB, fpsA, fpsB);

    for (let stepIdx = 0; stepIdx < plan.length; stepIdx += 1) {
      const item = plan[stepIdx];
      if (item === undefined) continue;
      const displayNum = stepIdx + 1;

      if (item.kind === 'added' || item.kind === 'removed') {
        const isAdded = item.kind === 'added';
        pageSummaries.push({ pageNumber: displayNum, diffPercent: 100, status: item.kind });

        const solo = isAdded ? sessionB.renderPageRgba(item.idxB, 1) : sessionA.renderPageRgba(item.idxA, 1);
        const tinted = new Uint8ClampedArray(solo.rgba);
        for (let p = 0; p < tinted.length; p += 4) {
          if (isAdded) {
            // Colour-blind-safe Blue tint for added pages
            tinted[p] = Math.round((tinted[p] ?? 255) * 0.78);
            tinted[p + 1] = Math.round((tinted[p + 1] ?? 255) * 0.88);
            tinted[p + 2] = Math.min(255, Math.round((tinted[p + 2] ?? 255) * 0.88 + 38));
          } else {
            // Colour-blind-safe Orange tint for removed pages
            tinted[p] = Math.min(255, Math.round((tinted[p] ?? 255) * 0.88 + 36));
            tinted[p + 1] = Math.round((tinted[p + 1] ?? 255) * 0.84 + 14);
            tinted[p + 2] = Math.round((tinted[p + 2] ?? 255) * 0.68);
          }
        }
        const jpgBytes = await encodeRgbaBuffer(tinted, solo.width, solo.height, 'image/jpeg', 0.84);
        const emb = await outDoc.embedJpg(jpgBytes);
        const outPage = outDoc.addPage([solo.pageWidthPt, solo.pageHeightPt]);
        outPage.drawImage(emb, { x: 0, y: 0, width: solo.pageWidthPt, height: solo.pageHeightPt });
        onProgress(15 + Math.round(((stepIdx + 1) / Math.max(1, plan.length)) * 80), 'comparing-pages');
        continue;
      }

      const rA = sessionA.renderPageRgba(item.idxA, 1);
      const rB = sessionB.renderPageRgba(item.idxB, 1);
      const w = Math.max(rA.width, rB.width);
      const h = Math.max(rA.height, rB.height);
      const out = new Uint8ClampedArray(w * h * 4);

      let changedPixels = 0;
      const changedMask = new Uint8Array(w * h);
      for (let y = 0; y < h; y += 1) {
        const maskRowOff = y * w;
        for (let x = 0; x < w; x += 1) {
          const dstIdx = (maskRowOff + x) * 4;
          const hasA = x < rA.width && y < rA.height;
          const hasB = x < rB.width && y < rB.height;
          const idxA = (y * rA.width + x) * 4;
          const idxB = (y * rB.width + x) * 4;

          const rAv = hasA ? (rA.rgba[idxA] ?? 255) : 255;
          const gAv = hasA ? (rA.rgba[idxA + 1] ?? 255) : 255;
          const bAv = hasA ? (rA.rgba[idxA + 2] ?? 255) : 255;
          const rBv = hasB ? (rB.rgba[idxB] ?? 255) : 255;
          const gBv = hasB ? (rB.rgba[idxB + 1] ?? 255) : 255;
          const bBv = hasB ? (rB.rgba[idxB + 2] ?? 255) : 255;

          const delta = Math.abs(rAv - rBv) + Math.abs(gAv - gBv) + Math.abs(bAv - bBv);
          if (delta > 36) {
            changedPixels += 1;
            changedMask[maskRowOff + x] = 1;
            const lumA = 0.299 * rAv + 0.587 * gAv + 0.114 * bAv;
            const lumB = 0.299 * rBv + 0.587 * gBv + 0.114 * bBv;
            if (lumB < lumA) {
              out[dstIdx] = 0; out[dstIdx + 1] = 114; out[dstIdx + 2] = 178; out[dstIdx + 3] = 255;
            } else {
              out[dstIdx] = 213; out[dstIdx + 1] = 94; out[dstIdx + 2] = 0; out[dstIdx + 3] = 255;
            }
          } else {
            const faded = Math.min(255, Math.round((0.299 * rBv + 0.587 * gBv + 0.114 * bBv) * 0.55 + 115));
            out[dstIdx] = faded; out[dstIdx + 1] = faded; out[dstIdx + 2] = faded; out[dstIdx + 3] = 255;
          }
        }
      }

      const jpgBytes = await encodeRgbaBuffer(out, w, h, 'image/jpeg', 0.84);
      const diffPercent = Number(((changedPixels / Math.max(1, w * h)) * 100).toFixed(2));
      const clusterInfo = analyzeLocalizedPixelDiffClusters(changedMask, w, h);
      const textDiff = computeNormalizedPageTextDiff(textsA[item.idxA] ?? '', textsB[item.idxB] ?? '');
      const isChanged = diffPercent >= 0.05 || clusterInfo.hasMeaningfulChange || textDiff.hasTextChanges;
      pageSummaries.push({
        pageNumber: displayNum,
        diffPercent,
        status: isChanged ? 'changed' : 'identical',
        largestClusterPixels: clusterInfo.largestClusterPixels,
        ...(textDiff.changedSnippets.length > 0 ? { changedTextSnippets: textDiff.changedSnippets } : {}),
      });

      const outW = Math.max(rA.pageWidthPt, rB.pageWidthPt);
      const outH = Math.max(rA.pageHeightPt, rB.pageHeightPt);
      const emb = await outDoc.embedJpg(jpgBytes);
      const outPage = outDoc.addPage([outW, outH]);
      outPage.drawImage(emb, { x: 0, y: 0, width: outW, height: outH });
      // Colour 20: On-page colour-blind-safe legend
      outPage.drawRectangle({ x: 10, y: 8, width: Math.min(outW - 20, 320), height: 18, color: rgb(0.98, 0.99, 1), borderColor: rgb(0.75, 0.8, 0.86), borderWidth: 0.6, opacity: 0.92 });
      outPage.drawRectangle({ x: 16, y: 13, width: 8, height: 8, color: rgb(0, 114 / 255, 178 / 255) });
      outPage.drawText('Added (Blue)', { x: 28, y: 13, size: 8, font: legendFont, color: rgb(0.1, 0.15, 0.24) });
      outPage.drawRectangle({ x: 96, y: 13, width: 8, height: 8, color: rgb(213 / 255, 94 / 255, 0) });
      outPage.drawText('Removed (Orange)', { x: 108, y: 13, size: 8, font: legendFont, color: rgb(0.1, 0.15, 0.24) });
      outPage.drawRectangle({ x: 196, y: 13, width: 8, height: 8, color: rgb(0.65, 0.65, 0.65) });
      outPage.drawText('Unchanged (Grey)', { x: 208, y: 13, size: 8, font: legendFont, color: rgb(0.1, 0.15, 0.24) });
      onProgress(15 + Math.round(((stepIdx + 1) / Math.max(1, plan.length)) * 80), 'comparing-pages');
    }
  } finally {
    sessionA.destroy();
    sessionB.destroy();
  }

  const refAudit = detectMissingReferencesSection(textsA, textsB);
  const changedPages = pageSummaries.filter((p) => p.status !== 'identical').map((p) => p.pageNumber);

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return {
    diffReport: {
      docAPages: sessionA.numPages,
      docBPages: sessionB.numPages,
      changedPageCount: changedPages.length,
      changedPages,
      pages: pageSummaries,
      referencesMissingAlert: refAudit.referencesMissingAlert,
      ...(refAudit.alertNote !== undefined ? { referencesAlertNote: refAudit.alertNote } : {}),
    },
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}

export async function executeTrueRedaction(
  op: Extract<CampusToolOperation, { readonly tool: 'true-redaction' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
  /** Comments and links to take off pages that are not turned into a flat picture (page → positions). */
  annotationsToRemove: ReadonlyMap<number, ReadonlySet<number>> = new Map(),
  /** Pages to turn into a picture of what is seen, with or without boxes. An empty set still writes the file afresh. */
  picturePages: ReadonlySet<number> | null = null,
): Promise<readonly OutputArtifact[]> {
  if (op.boxes.length === 0 && annotationsToRemove.size === 0 && picturePages === null) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No redaction areas specified.');
  }

  const bytes = getBytes(sourceBuffers, op.documentId);
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const total = srcDoc.getPageCount();
  removeAnnotations(srcDoc, annotationsToRemove);
  // Files attached to the document are already left out; the ones pinned to a page go too.
  removeFileAttachmentAnnotations(srcDoc);

  for (const box of op.boxes) {
    if (box.pageIndex < 0 || box.pageIndex >= total) {
      throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Redaction page ${String(box.pageIndex + 1)} is out of bounds (1-${String(total)}).`);
    }
    if (box.widthRatio <= 0 || box.heightRatio <= 0) {
      throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Every redaction region must have non-zero width and height.');
    }
  }

  const session = await openMuPdfRasterSession(bytes);
  const outDoc = await PDFDocument.create();
  const baseScale = op.dpi / 72;

  const boxesByPage = new Map<number, typeof op.boxes>();
  for (const box of op.boxes) boxesByPage.set(box.pageIndex, [...(boxesByPage.get(box.pageIndex) ?? []), box]);

  const unredactedIndices = Array.from({ length: total }, (_, idx) => idx).filter(
    (idx) => (boxesByPage.get(idx)?.length ?? 0) === 0 && picturePages?.has(idx) !== true,
  );
  const copiedPages = new Set(unredactedIndices);
  const copiedUnredacted =
    unredactedIndices.length > 0 ? await copyPagesClean(outDoc, srcDoc, unredactedIndices) : [];
  let unredactedCursor = 0;

  try {
    for (let i = 0; i < total; i += 1) {
      const pageBoxes = boxesByPage.get(i) ?? [];
      if (copiedPages.has(i)) {
        const copied = copiedUnredacted[unredactedCursor];
        unredactedCursor += 1;
        if (copied !== undefined) outDoc.addPage(copied);
      } else {
        const rendered = session.renderPageRgba(i, baseScale);
        const { width, height, rgba } = rendered;
        for (const box of pageBoxes) {
          const x0 = Math.max(0, Math.floor(box.xRatio * width));
          const y0 = Math.max(0, Math.floor(box.yRatio * height));
          const x1 = Math.min(width, Math.ceil((box.xRatio + box.widthRatio) * width));
          const y1 = Math.min(height, Math.ceil((box.yRatio + box.heightRatio) * height));
          for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
              const p = (y * width + x) * 4;
              rgba[p] = 0; rgba[p + 1] = 0; rgba[p + 2] = 0; rgba[p + 3] = 255;
            }
          }
        }
        const pngBytes = await encodeRgbaBuffer(rgba, width, height, 'image/png');
        const emb = await outDoc.embedPng(pngBytes);
        const outPage = outDoc.addPage([rendered.pageWidthPt, rendered.pageHeightPt]);
        outPage.drawImage(emb, { x: 0, y: 0, width: rendered.pageWidthPt, height: rendered.pageHeightPt });
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, total)) * 85), 'redacting-pages');
    }
  } finally {
    session.destroy();
  }

  // Pages can carry their own hidden copies of the text (XMP data, a design program's private data).
  purgeAllMetadataObjectsFromDoc(outDoc);

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

function decodeContentStreamText(stream: PDFRawStream): string {
  const filter = stream.dict.get(PDFName.of('Filter'));
  try {
    const raw = filter === PDFName.of('FlateDecode') ? safeUnzlibSync(stream.contents) : stream.contents;
    return new TextDecoder('latin1').decode(raw);
  } catch {
    return '';
  }
}

function extractPlacedImageSizesPt(
  doc: PDFDocument,
): ReadonlyMap<string, { readonly maxPlacedW: number; readonly maxPlacedH: number }> {
  const result = new Map<string, { maxPlacedW: number; maxPlacedH: number }>();
  for (const page of doc.getPages()) {
    const resources = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
    const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (xObjects === undefined) continue;

    const contentsObj = page.node.get(PDFName.of('Contents'));
    const streams: PDFRawStream[] = [];
    if (contentsObj instanceof PDFRef) {
      const resolved = doc.context.lookup(contentsObj);
      if (resolved instanceof PDFRawStream) streams.push(resolved);
      else if (resolved instanceof PDFArray) {
        for (let i = 0; i < resolved.size(); i += 1) {
          const item = doc.context.lookup(resolved.get(i));
          if (item instanceof PDFRawStream) streams.push(item);
        }
      }
    } else if (contentsObj instanceof PDFArray) {
      for (let i = 0; i < contentsObj.size(); i += 1) {
        const item = doc.context.lookup(contentsObj.get(i));
        if (item instanceof PDFRawStream) streams.push(item);
      }
    }
    const contentStr = streams.map(decodeContentStreamText).join(' ');
    if (contentStr.length === 0) continue;

    type Mat = readonly [number, number, number, number, number, number];
    const mul = (m1: Mat, m2: Mat): Mat => [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
    const stack: Mat[] = [];
    let ctm: Mat = [1, 0, 0, 1, 0, 0];
    const tokens = contentStr.match(/\/[^\s/<>[\]()]+|[-+]?(?:\d+\.?\d*|\.\d+)|\b(?:q|Q|cm|Do)\b/g);
    if (tokens === null) continue;
    const numBuf: number[] = [];
    let lastName: string | null = null;
    for (const tok of tokens) {
      if (tok === 'q') { stack.push(ctm); numBuf.length = 0; }
      else if (tok === 'Q') { ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0]; numBuf.length = 0; }
      else if (tok === 'cm' && numBuf.length >= 6) {
        const vals = numBuf.slice(-6);
        ctm = mul(ctm, [vals[0] ?? 1, vals[1] ?? 0, vals[2] ?? 0, vals[3] ?? 1, vals[4] ?? 0, vals[5] ?? 0]);
        numBuf.length = 0;
      } else if (tok === 'Do' && lastName !== null) {
        const refObj = xObjects.get(PDFName.of(lastName.slice(1)));
        if (refObj instanceof PDFRef) {
          const placedW = Math.hypot(ctm[0], ctm[1]);
          const placedH = Math.hypot(ctm[2], ctm[3]);
          const tag = refObj.toString();
          const prev = result.get(tag);
          if (prev === undefined) result.set(tag, { maxPlacedW: placedW, maxPlacedH: placedH });
          else { prev.maxPlacedW = Math.max(prev.maxPlacedW, placedW); prev.maxPlacedH = Math.max(prev.maxPlacedH, placedH); }
        }
        lastName = null;
        numBuf.length = 0;
      } else if (tok.startsWith('/')) { lastName = tok; }
      else {
        const n = Number.parseFloat(tok);
        if (Number.isFinite(n)) { numBuf.push(n); if (numBuf.length > 12) numBuf.shift(); }
      }
    }
  }
  return result;
}

export async function executePrintPreflight(
  op: Extract<CampusToolOperation, { readonly tool: 'print-preflight' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<PreflightReport> {
  onProgress(15, 'auditing-print-readiness');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const pages = doc.getPages();
  const sizeSet = new Set<string>();
  for (const p of pages) {
    const vg = getVisualPageGeometry(p);
    sizeSet.add(`${String(Math.round((vg.visualWidth / 72) * 25.4))}×${String(Math.round((vg.visualHeight / 72) * 25.4))} mm`);
  }
  const uniquePageSizes = Array.from(sizeSet);
  const placedSizes = extractPlacedImageSizesPt(doc);
  let lowDpiImageCount = 0;
  let unembeddedFontCount = 0;

  const allObjects = doc.context.enumerateIndirectObjects();
  const maskRefs = new Set<string>();
  for (const [, obj] of allObjects) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      const sm = obj.dict.get(PDFName.of('SMask'));
      if (sm instanceof PDFRef) maskRefs.add(sm.toString());
      const mk = obj.dict.get(PDFName.of('Mask'));
      if (mk instanceof PDFRef) maskRefs.add(mk.toString());
    }
  }

  for (const [ref, obj] of allObjects) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
      if (maskRefs.has(ref.toString())) continue;
      const wObj = obj.dict.get(PDFName.of('Width'));
      const hObj = obj.dict.get(PDFName.of('Height'));
      const wPx = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
      const hPx = hObj instanceof PDFNumber ? hObj.asNumber() : 0;
      if (wPx <= 0 || hPx <= 0) continue;
      const placed = placedSizes.get(ref.toString());
      if (placed !== undefined && placed.maxPlacedW > 4 && placed.maxPlacedH > 4) {
        if (Math.min(wPx / (placed.maxPlacedW / 72), hPx / (placed.maxPlacedH / 72)) < 140) lowDpiImageCount += 1;
      } else {
        const avgPageIn = pages.length > 0 ? Math.max(...pages.map((p) => p.getWidth())) / 72 : 8.27;
        if (wPx > 160 && hPx > 160 && Math.max(wPx, hPx) / Math.max(1, avgPageIn) < 140) lowDpiImageCount += 1;
      }
    } else if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('Font')) {
      const subtype = obj.get(PDFName.of('Subtype'));
      if (subtype !== PDFName.of('CIDFontType0') && subtype !== PDFName.of('CIDFontType2')) {
        let desc = obj.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
        if (desc === undefined) {
          const descArr = obj.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
          desc = descArr?.lookupMaybe(0, PDFDict)?.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
        }
        const isEmbedded =
          desc !== undefined &&
          (desc.has(PDFName.of('FontFile')) || desc.has(PDFName.of('FontFile2')) || desc.has(PDFName.of('FontFile3')));
        if (!isEmbedded) unembeddedFontCount += 1;
      }
    }
  }

  const issues: PreflightIssue[] = [
    uniquePageSizes.length <= 1
      ? { severity: 'pass', code: 'PAGE_SIZES_UNIFORM', message: `All ${String(pages.length)} pages share uniform dimensions (${uniquePageSizes[0] ?? 'N/A'}).` }
      : { severity: 'warn', code: 'MIXED_PAGE_SIZES', message: `Detected ${String(uniquePageSizes.length)} mixed page sizes: ${uniquePageSizes.join(', ')}.` },
    lowDpiImageCount === 0
      ? { severity: 'pass', code: 'IMAGES_PRINT_READY', message: 'All placed raster images meet print resolution (>= 140 DPI).' }
      : { severity: 'warn', code: 'LOW_DPI_IMAGES', message: `Found ${String(lowDpiImageCount)} low-resolution placed image(s) (< 140 DPI at print size).` },
    unembeddedFontCount === 0
      ? { severity: 'pass', code: 'FONTS_OK', message: 'All detected font descriptors include embedded font programs.' }
      : { severity: 'warn', code: 'UNEMBEDDED_FONTS', message: `Found ${String(unembeddedFontCount)} unembedded font descriptor(s).` },
  ];
  if (doc.isEncrypted) issues.push({ severity: 'fail', code: 'ENCRYPTED_OR_SIGNED', message: 'Document is encrypted; unlock it before sending to a print shop.' });

  onProgress(100, 'done');
  return { pageCount: pages.length, uniquePageSizes, lowDpiImageCount, unembeddedFontCount, issues, readyForPrint: issues.every((i) => i.severity !== 'fail') };
}

export async function executeStripHeaderFooter(
  op: Extract<CampusToolOperation, { readonly tool: 'strip-header-footer' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(10, 'loading-source');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  const topPt = Math.max(0, op.topMm * MM_TO_PT);
  const bottomPt = Math.max(0, op.bottomMm * MM_TO_PT);
  const leftPt = Math.max(0, op.leftMm * MM_TO_PT);
  const rightPt = Math.max(0, op.rightMm * MM_TO_PT);
  const pages = doc.getPages();

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    const box = page.getMediaBox();
    if (op.whiteoutInsteadOfCrop) {
      if (topPt > 0) page.drawRectangle({ x: box.x, y: box.y + box.height - topPt, width: box.width, height: topPt, color: rgb(1, 1, 1) });
      if (bottomPt > 0) page.drawRectangle({ x: box.x, y: box.y, width: box.width, height: bottomPt, color: rgb(1, 1, 1) });
      if (leftPt > 0) page.drawRectangle({ x: box.x, y: box.y, width: leftPt, height: box.height, color: rgb(1, 1, 1) });
      if (rightPt > 0) page.drawRectangle({ x: box.x + box.width - rightPt, y: box.y, width: rightPt, height: box.height, color: rgb(1, 1, 1) });
    } else {
      const nextW = Math.max(72, box.width - leftPt - rightPt);
      const nextH = Math.max(72, box.height - topPt - bottomPt);
      page.setCropBox(box.x + leftPt, box.y + bottomPt, nextW, nextH);
      page.setMediaBox(box.x + leftPt, box.y + bottomPt, nextW, nextH);
    }
    onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 80), 'stripping-margins');
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeShareSafePreset(
  op: Extract<CampusToolOperation, { readonly tool: 'share-safe-preset' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (/[,=\r\n\0]/.test(op.ownerPassword)) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', "Owner password cannot contain ',', '=', newlines, or null characters.");
  }

  onProgress(10, 'wiping-metadata');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });
  purgeAllMetadataObjectsFromDoc(doc);

  if (op.stripAttachments !== false) {
    const namesDict = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
    if (namesDict !== undefined) {
      const efRef = namesDict.get(PDFName.of('EmbeddedFiles'));
      namesDict.delete(PDFName.of('EmbeddedFiles'));
      if (efRef instanceof PDFRef) doc.context.delete(efRef);
    }
    doc.catalog.delete(PDFName.of('AF'));
    for (const pg of doc.getPages()) {
      const annots = pg.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (annots === undefined) continue;
      for (let ai = annots.size() - 1; ai >= 0; ai -= 1) {
        const aDict = annots.lookupMaybe(ai, PDFDict);
        if (aDict?.get(PDFName.of('Subtype')) === PDFName.of('FileAttachment')) {
          const ref = annots.get(ai);
          annots.remove(ai);
          if (ref instanceof PDFRef) doc.context.delete(ref);
        }
      }
    }
    const orphanRefs: PDFRef[] = [];
    for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('Filespec')) {
        orphanRefs.push(ref);
      } else if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Type')) === PDFName.of('EmbeddedFile')) {
        orphanRefs.push(ref);
      }
    }
    for (const ref of orphanRefs) doc.context.delete(ref);
  }

  const wmText = op.watermarkText.trim();
  if (wmText.length > 0) {
    onProgress(35, 'stamping-watermark');
    const unicodeFontBytes = await resolveDefaultArabicFontBytes(op.arabicFontBytes);
    const hasUnicodeFont = unicodeFontBytes !== null;
    let font;
    if (unicodeFontBytes !== null) {
      doc.registerFontkit(fontkit);
      font = await doc.embedFont(new Uint8Array(unicodeFontBytes), {
        subset: false,
        features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
      });
    } else {
      font = await doc.embedFont(StandardFonts.Helvetica);
    }
    const safeText = hasUnicodeFont ? prepareArabicPdfText(wmText) : sanitizeForWinAnsi(wmText);
    if (safeText.length > 0) {
      for (const page of doc.getPages()) {
        const { width, height } = page.getSize();
        const wmW = measureBiDiTextWidth(safeText, font, 32);
      const wmH = font.heightAtSize(32, { descender: false });
      const rad = (45 * Math.PI) / 180;
      const cx = width / 2 - (wmW / 2) * Math.cos(rad) + (wmH / 2) * Math.sin(rad);
      const cy = height / 2 - (wmW / 2) * Math.sin(rad) - (wmH / 2) * Math.cos(rad);
      drawBiDiText(page, safeText, { x: cx, y: cy, size: 32, font, color: rgb(0.45, 0.5, 0.6), opacity: 0.18, rotate: degrees(45) });
      }
    }
  }

  const intermediate = await savePdfClean(doc);
  onProgress(70, 'locking-with-aes256');
  const mupdf = await loadMuPdfWasm();
  const muDoc = mupdf.PDFDocument.openDocument(intermediate, 'application/pdf');
  try {
    assertHasPages(muDoc);
    const safeOwnerPw = op.ownerPassword.trim().length > 0 ? op.ownerPassword.trim() : generateSecureRandomPassword(24);
    muDoc.getTrailer().delete('Info');
    const muRoot = muDoc.getTrailer().get('Root');
    if (muRoot !== null && muRoot.isDictionary()) muRoot.delete('Metadata');
    onProgress(75, 'removing-comments-and-scripts');
    removeActiveContent(muDoc);
    removeComments(muDoc, op.stripAttachments !== false);
    const lockedBytes = muDoc.saveToBuffer(`encrypt=aes-256,owner-password=${safeOwnerPw},permissions=4,garbage=4,clean,compress`).asUint8Array();
    onProgress(100, 'done');
    return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: lockedBytes.byteLength, buffer: toIndependentBuffer(lockedBytes) }];
  } finally {
    muDoc.destroy();
  }
}
