import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { openLocalPdfJsDocument, type PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { stripControlAndInvisibleChars } from '../arabic/arabicTextCore';
import {
  DEFAULT_ARABIC_REPAIR_OPTIONS,
  isLowConfidenceArabicLine,
  runArabicRepairPipeline,
  scoreLineReversal,
  type ArabicRepairOptions,
} from '../arabic/arabicRepairPipeline';
import { parseRangeExpression } from '../structural/pageRangeParser';
import type { ProgressCallback } from '../structural/structuralEngine';

const ARABIC_SCRIPT_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

interface PositionedFragment {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly fontSize: number;
  readonly str: string;
}

function joinRowFragmentsWithRealGaps(
  ordered: readonly PositionedFragment[],
  isRtlTraversal: boolean,
  doubleSpaceWordGaps: boolean,
): string {
  if (ordered.length === 0) return '';
  let out = '';

  for (let i = 0; i < ordered.length; i += 1) {
    const cur = ordered[i];
    if (cur === undefined) continue;
    const prev = i > 0 ? ordered[i - 1] : undefined;

    if (prev !== undefined) {
      const gap = isRtlTraversal
        ? prev.x - (cur.x + cur.width)
        : cur.x - (prev.x + prev.width);
      const refSize = Math.max(6, Math.min(prev.fontSize, cur.fontSize));
      const alreadySpaced = out.endsWith(' ') || cur.str.startsWith(' ');
      if (!alreadySpaced && gap >= refSize * 0.14) {
        out += doubleSpaceWordGaps ? '  ' : ' ';
      }
    }
    out += cur.str;
  }

  return doubleSpaceWordGaps
    ? out.replace(/ {3,}/g, '  ').trim()
    : out.replace(/ {2,}/g, ' ').trim();
}

function reconstructColumnLines(
  fragments: readonly PositionedFragment[],
  rowTolerancePt: number,
): string {
  if (fragments.length === 0) return '';
  const sorted = [...fragments].sort((a, b) =>
    Math.abs(a.y - b.y) > rowTolerancePt ? b.y - a.y : a.x - b.x,
  );

  const rows: PositionedFragment[][] = [];
  for (const frag of sorted) {
    const lastRow = rows.at(-1);
    const anchor = lastRow?.[0];
    if (lastRow !== undefined && anchor !== undefined && Math.abs(anchor.y - frag.y) <= rowTolerancePt) {
      lastRow.push(frag);
    } else {
      rows.push([frag]);
    }
  }

  return rows
    .map((row) => {
      const ltrSorted = [...row].sort((a, b) => a.x - b.x);
      const allStr = ltrSorted.map((f) => f.str).join('');
      const hasArabic = ARABIC_SCRIPT_RX.test(allStr);

      if (!hasArabic) {
        return joinRowFragmentsWithRealGaps(ltrSorted, false, false);
      }

      const arabicFrags = ltrSorted.filter((f) => ARABIC_SCRIPT_RX.test(f.str));
      const multiCharArabic = arabicFrags.filter((f) => f.str.trim().length >= 2);
      const tokenScoreSum = multiCharArabic.reduce((acc, f) => acc + scoreLineReversal(f.str), 0);
      const looksLogicalRtlPlaced =
        multiCharArabic.length >= 2 &&
        multiCharArabic.length >= arabicFrags.length * 0.5 &&
        tokenScoreSum <= 0;

      if (looksLogicalRtlPlaced) {
        const rtlSorted = [...row].sort((a, b) => b.x - a.x);
        return joinRowFragmentsWithRealGaps(rtlSorted, true, false);
      }

      const singleGlyphCount = arabicFrags.filter((f) => f.str.trim().length === 1).length;
      const useWordSentinels = singleGlyphCount >= 3;
      return joinRowFragmentsWithRealGaps(ltrSorted, false, useWordSentinels);
    })
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * F24: Gap-aware, direction- and column-aware coordinate line reconstruction.
 * - Uses actual item bounding widths and font heights so kerning splits never insert fake spaces
 *   and real word boundaries never collapse (fixing D5 "منظمةالأممالمتحدةللطفولة").
 * - Reads logical right-to-left Arabic headings right-to-left (fixing D2 reversed titles).
 * - Segments clean two-column layouts in reading order (RTL for Arabic pages, LTR for Latin).
 */
export function reconstructLinesByCoordinates(
  items: readonly PdfJsTextItem[],
  rowTolerancePt = 3.5,
): string {
  const fragments: PositionedFragment[] = [];
  for (const item of items) {
    if (typeof item.str !== 'string' || item.str.length === 0) continue;
    const cleanItemStr = stripControlAndInvisibleChars(item.str);
    if (cleanItemStr.length === 0) continue;
    const tr = item.transform;
    const fontSize = tr !== undefined ? Math.max(6, Math.hypot(tr[2] ?? 0, tr[3] ?? 12)) : 12;
    const width =
      typeof item.width === 'number' && item.width > 0
        ? item.width
        : Math.max(2, item.str.length * Math.max(fontSize, 8) * 0.45);
    fragments.push({
      x: tr?.[4] ?? 0,
      y: tr?.[5] ?? 0,
      width,
      fontSize,
      str: cleanItemStr,
    });
  }
  if (fragments.length === 0) return '';

  const minX = Math.min(...fragments.map((f) => f.x));
  const maxX = Math.max(...fragments.map((f) => f.x + f.width));
  const pageSpan = maxX - minX;
  if (fragments.length >= 12 && pageSpan >= 280) {
    const midX = (minX + maxX) / 2;
    const gutterHalf = Math.max(12, pageSpan * 0.03);
    const crossing = fragments.filter((f) => f.x < midX - gutterHalf && f.x + f.width > midX + gutterHalf);
    const leftCol = fragments.filter((f) => f.x + f.width <= midX + gutterHalf);
    const rightCol = fragments.filter((f) => f.x >= midX - gutterHalf);
    if (crossing.length === 0 && leftCol.length >= 4 && rightCol.length >= 4) {
      const arabicCount = fragments.filter((f) => ARABIC_SCRIPT_RX.test(f.str)).length;
      const isArabicPage = arabicCount >= fragments.length * 0.4;
      const firstCol = isArabicPage ? rightCol : leftCol;
      const secondCol = isArabicPage ? leftCol : rightCol;
      return [
        reconstructColumnLines(firstCol, rowTolerancePt),
        reconstructColumnLines(secondCol, rowTolerancePt),
      ]
        .filter((b) => b.length > 0)
        .join('\n\n');
    }
  }

  return reconstructColumnLines(fragments, rowTolerancePt);
}

/**
 * Backward-compatible helper used by existing unit tests and quick-fix callers.
 */
export function normalizeArabicExtractedText(raw: string, reverseVisualRtlRuns: boolean): string {
  const res = runArabicRepairPipeline(raw, {
    ...DEFAULT_ARABIC_REPAIR_OPTIONS,
    directionMode: reverseVisualRtlRuns ? 'force-reverse' : 'keep-order',
  });
  return res.repairedText;
}

export async function extractArabicTextFromPdfBuffer(
  buffer: ArrayBuffer,
  pageRangeExpr?: string,
  repairOptions?: ArabicRepairOptions,
  onProgress?: ProgressCallback,
): Promise<{ readonly rawText: string; readonly repairedText: string; readonly lowConfidencePages: readonly number[] }> {
  onProgress?.(10, 'loading-text-extractor');
  const doc = await openLocalPdfJsDocument(new Uint8Array(buffer));

  let targetIndices: number[];
  if (pageRangeExpr !== undefined && pageRangeExpr.trim().length > 0) {
    const groups = parseRangeExpression(pageRangeExpr, doc.numPages);
    const flat = groups.flat();
    targetIndices = flat.length > 0 ? flat : Array.from({ length: doc.numPages }, (_, i) => i);
  } else {
    targetIndices = Array.from({ length: doc.numPages }, (_, i) => i);
  }

  const rawBlocks: string[] = [];
  const lowConfidencePages: number[] = [];
  try {
    for (let idx = 0; idx < targetIndices.length; idx += 1) {
      const pageIndex0 = targetIndices[idx];
      if (pageIndex0 === undefined) continue;
      const page = await doc.getPage(pageIndex0 + 1);
      try {
        const content = await page.getTextContent();
        const reconstructed = reconstructLinesByCoordinates(content.items);
        if (reconstructed.split('\n').some(isLowConfidenceArabicLine)) {
          lowConfidencePages.push(pageIndex0 + 1);
        }
        rawBlocks.push(reconstructed);
      } finally {
        page.cleanup();
      }
      onProgress?.(15 + Math.round(((idx + 1) / Math.max(1, targetIndices.length)) * 75), 'extracting-lines');
    }
  } finally {
    await doc.destroy();
  }

  const rawText = rawBlocks.join('\n\n');
  const repaired = runArabicRepairPipeline(rawText, repairOptions ?? DEFAULT_ARABIC_REPAIR_OPTIONS);
  onProgress?.(100, 'done');
  return { rawText, repairedText: repaired.repairedText, lowConfidencePages };
}

export async function executeArabicTextFixer(
  op: Extract<CampusToolOperation, { readonly tool: 'arabic-text-fixer' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  }
  onProgress(10, 'loading-text-extractor');
  const doc = await openLocalPdfJsDocument(new Uint8Array(buf));
  const repairedBlocks: string[] = [];
  const originalBlocks: string[] = [];
  const lowConfidenceNotes: string[] = [];

  try {
    for (let i = 0; i < doc.numPages; i += 1) {
      const page = await doc.getPage(i + 1);
      try {
        const content = await page.getTextContent();
        const reconstructed = reconstructLinesByCoordinates(content.items);
        const repaired = runArabicRepairPipeline(reconstructed, {
          ...DEFAULT_ARABIC_REPAIR_OPTIONS,
          directionMode: 'auto',
        });
        const lowLines = repaired.diagnostics.lowConfidenceLines ?? [];
        if (lowLines.length > 0) {
          lowConfidenceNotes.push(`Page ${String(i + 1)} (line(s) ${lowLines.slice(0, 5).join(', ')})`);
        }
        const heading =
          op.outputFormat === 'md'
            ? `## Page ${String(i + 1)}\n\n`
            : `--- Page ${String(i + 1)} ---\n`;
        repairedBlocks.push(`${heading}${repaired.repairedText}`);
        originalBlocks.push(`--- Page ${String(i + 1)} (Original Raw) ---\n${reconstructed}`);
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, doc.numPages)) * 80), 'fixing-arabic-text');
    }
  } finally {
    await doc.destroy();
  }

  const warningHeader =
    lowConfidenceNotes.length > 0
      ? `⚠ Low-confidence / legacy-encoded text detected on: ${lowConfidenceNotes.join('; ')}. Compare with the companion original raw file or run Offline OCR on those pages.\n\n`
      : '';
  const fullRepaired = `${warningHeader}${repairedBlocks.join('\n\n')}`;
  const fullOriginal = originalBlocks.join('\n\n');

  const encRepaired = new TextEncoder().encode(`\uFEFF${fullRepaired}`);
  const copyRepaired = new Uint8Array(encRepaired.byteLength);
  copyRepaired.set(encRepaired);

  const encOriginal = new TextEncoder().encode(`\uFEFF${fullOriginal}`);
  const copyOriginal = new Uint8Array(encOriginal.byteLength);
  copyOriginal.set(encOriginal);

  const rawFileName = op.outputFileName.replace(/\.(?:txt|md)$/i, '') + '_original_raw.txt';
  onProgress(100, 'done');
  return {
    extractedText: fullRepaired,
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: op.outputFormat === 'md' ? 'text/markdown' : 'text/plain',
        byteLength: copyRepaired.byteLength,
        buffer: copyRepaired.buffer,
      },
      {
        fileName: rawFileName,
        mimeType: 'text/plain',
        byteLength: copyOriginal.byteLength,
        buffer: copyOriginal.buffer,
      },
    ],
  };
}
