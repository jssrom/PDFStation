import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { openLocalPdfJsDocument, type PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { stripControlAndInvisibleChars } from '../arabic/arabicTextCore';
import { createRobustTextSource } from '../arabic/robustPageText';
import { marksOnLetters } from '../arabic/vowelMarks';
import {
  DEFAULT_ARABIC_REPAIR_OPTIONS,
  runArabicRepairPipeline,
  scoreLineReversal,
  type ArabicRepairOptions,
} from '../arabic/arabicRepairPipeline';
import { judgePageText, pageNotice, type PageTextVerdict } from '../arabic/pageTextVerdict';
import { isMostlyArabic, readPlacedLine } from '../arabic/visualLineOrder';
import { parseRangeExpression } from '../structural/pageRangeParser';
import type { ProgressCallback } from '../structural/structuralEngine';
import { splitIntoReadingBlocks } from './columnLayout';

const ARABIC_SCRIPT_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const UNMAPPED_SYMBOL_AFTER_ARABIC_RX = /(?<=[\u0621-\u065F\u0670-\u06D3\uFB50-\uFDFF\uFE70-\uFEFF])[#$&*@^_|~`\\]+/g;

interface PositionedFragment {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  /** False when pdf.js reported no width and `width` is only an estimate (LibreOffice vowelled text). */
  readonly measured: boolean;
  readonly fontSize: number;
  readonly str: string;
  readonly logicalOrder: boolean;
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
  arabicPage: boolean,
  readsLogically: boolean,
): string {
  if (fragments.length === 0) return '';
  // Group by baseline. Shaped Arabic (LibreOffice, vowelled text) moves single glyphs up or down by
  // up to a quarter of the font size, so the tolerance follows the font size and the row's average
  // baseline, not the first glyph's.
  const byY = [...fragments].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PositionedFragment[][] = [];
  const rowMeanY: number[] = [];
  for (const frag of byY) {
    const last = rows.length - 1;
    const lastRow = rows[last];
    const meanY = rowMeanY[last];
    const tol = Math.max(rowTolerancePt, frag.fontSize * 0.42);
    if (lastRow !== undefined && meanY !== undefined && Math.abs(meanY - frag.y) <= tol) {
      lastRow.push(frag);
      rowMeanY[last] = meanY + (frag.y - meanY) / lastRow.length;
    } else {
      rows.push([frag]);
      rowMeanY.push(frag.y);
    }
  }

  return rows
    .map((fullRow) => {
      // pdf.js invents blank items between unmeasured glyphs, at made-up positions: drop them,
      // keeping only where they start as a hint for word boundaries.
      // pdf.js also adds blank items between touching glyphs (LibreOffice text). With measured
      // widths the real gap decides where a space goes, so blank items are never needed.
      const hasUnmeasured = fullRow.some((f) => !f.measured);
      const row = fullRow.filter((f) => f.str.trim().length > 0);
      const ltrSorted = [...row].sort((a, b) => a.x - b.x);
      const allStr = ltrSorted.map((f) => f.str).join('');
      const hasArabic = ARABIC_SCRIPT_RX.test(allStr);
      if (hasUnmeasured && hasArabic) {
        return joinUnmeasuredRtlRow(ltrSorted, wordBoundariesFromBlankItems(fullRow, row));
      }

      if (!hasArabic) {
        return joinRowFragmentsWithRealGaps(ltrSorted, false, false);
      }

      const arabicFrags = ltrSorted.filter((f) => ARABIC_SCRIPT_RX.test(f.str));
      const multiCharArabic = arabicFrags.filter((f) => f.str.trim().length >= 2);
      const tokenScoreSum = multiCharArabic.reduce((acc, f) => acc + scoreLineReversal(f.str), 0);
      const looksLogicalRtlPlaced =
        (multiCharArabic.length >= arabicFrags.length * 0.5 &&
          (multiCharArabic.length >= 2 ? tokenScoreSum <= 0 : multiCharArabic.length === 1 && tokenScoreSum < 0)) ||
        // In loose letters a line does not tell how its pieces were written, but the rest of the page does.
        (readsLogically && tokenScoreSum <= 0);

      if (looksLogicalRtlPlaced || row.every((f) => f.logicalOrder)) {
        return readPlacedLine(row, arabicPage);
      }

      const singleGlyphCount = arabicFrags.filter((f) => f.str.trim().length === 1).length;
      const useWordSentinels = singleGlyphCount >= 3;
      return joinRowFragmentsWithRealGaps(ltrSorted, false, useWordSentinels);
    })
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * Word boundaries for a row whose glyphs have no widths (LibreOffice vowelled text). pdf.js
 * places a blank item where a real space glyph sits; when that blank starts on an unmeasured
 * glyph instead, the space it stands for ends where the blank ends.
 */
function wordBoundariesFromBlankItems(
  fullRow: readonly PositionedFragment[],
  glyphs: readonly PositionedFragment[],
): readonly number[] {
  const out: number[] = [];
  for (const blank of fullRow) {
    if (blank.str.trim().length > 0) continue;
    const startsOnUnmeasuredGlyph = glyphs.some((g) => !g.measured && Math.abs(g.x - blank.x) <= 0.6);
    const at = startsOnUnmeasuredGlyph ? blank.x + blank.width : blank.x;
    if (!out.some((b) => Math.abs(b - at) <= 0.6)) out.push(at);
  }
  return out;
}

function joinUnmeasuredRtlRow(ltrSorted: readonly PositionedFragment[], boundaries: readonly number[]): string {
  // Right-to-left reading order: the rightmost glyph comes first.
  const rtl = [...ltrSorted].reverse();
  let out = '';
  for (let i = 0; i < rtl.length; i += 1) {
    const cur = rtl[i];
    if (cur === undefined) continue;
    const prev = i > 0 ? rtl[i - 1] : undefined;
    if (prev !== undefined && !out.endsWith(' ') && !cur.str.startsWith(' ')) {
      const splits = boundaries.some((b) => b > cur.x + 0.6 && b <= prev.x + 0.6);
      if (splits) out += ' ';
    }
    out += cur.str;
  }
  return out.replace(/ {2,}/g, ' ').trim();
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
  const upright = marksOnLetters(turnUpright(items));
  const arabicPage = isMostlyArabic(upright.map((it) => ({ str: it.str ?? '' })));
  // One program writes the whole page, and always in the same way.
  const words = upright.map((it) => (it.str ?? '').trim()).filter((s) => s.length >= 2 && ARABIC_SCRIPT_RX.test(s));
  const readsLogically = words.length > 0 && words.reduce((sum, s) => sum + scoreLineReversal(s), 0) <= 0;
  const blocks = splitIntoReadingBlocks(upright);
  return blocks
    .map((block) => reconstructBlock(block, rowTolerancePt, arabicPage, readsLogically))
    .filter((text) => text.length > 0)
    .join(blocks.length > 1 ? '\n\n' : '\n');
}

/**
 * Turns text that runs up, down or upside down (a landscape table on a portrait page) so that its
 * lines are level. Only the direction most of the page's text runs in is turned.
 */
function turnUpright(items: readonly PdfJsTextItem[]): readonly PdfJsTextItem[] {
  const lettersByTurn = [0, 0, 0, 0];
  const turnOf = (tr: readonly number[]): number => ((Math.round(Math.atan2(tr[1] ?? 0, tr[0] ?? 1) / (Math.PI / 2)) % 4) + 4) % 4;
  for (const it of items) {
    const letters = (it.str ?? '').trim().length;
    if (letters === 0 || it.transform === undefined) continue;
    const turn = turnOf(it.transform);
    lettersByTurn[turn] = (lettersByTurn[turn] ?? 0) + letters;
  }
  const main = lettersByTurn.indexOf(Math.max(...lettersByTurn));
  if (main === 0) return items;
  const [cos, sin] = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[main] ?? [1, 0];
  const turnBack = (x: number, y: number): readonly [number, number] => [x * cos + y * sin, y * cos - x * sin];
  return items.map((it) => {
    const tr = it.transform;
    if (tr === undefined) return it;
    const along = turnBack(tr[0] ?? 0, tr[1] ?? 0);
    const up = turnBack(tr[2] ?? 0, tr[3] ?? 0);
    const at = turnBack(tr[4] ?? 0, tr[5] ?? 0);
    return { ...it, transform: [...along, ...up, ...at] };
  });
}

function reconstructBlock(
  items: readonly PdfJsTextItem[],
  rowTolerancePt: number,
  arabicPage: boolean,
  readsLogically: boolean,
): string {
  const fragments: PositionedFragment[] = [];
  for (const item of items) {
    if (typeof item.str !== 'string' || item.str.length === 0) continue;
    // A glyph with no Unicode mapping comes out as its raw code: control characters (stripped
    // here) or an ASCII symbol such as "#" stuck to the Arabic letter it decorates (LibreOffice
    // draws vowel marks as separate, unmapped glyphs).
    const cleanItemStr = stripControlAndInvisibleChars(item.str).replace(UNMAPPED_SYMBOL_AFTER_ARABIC_RX, '');
    if (cleanItemStr.length === 0) continue;
    const tr = item.transform;
    const fontSize = tr !== undefined ? Math.max(6, Math.hypot(tr[2] ?? 0, tr[3] ?? 12)) : 12;
    const measured = typeof item.width === 'number' && item.width > 0;
    const width = measured ? (item.width ?? 0) : Math.max(2, item.str.length * Math.max(fontSize, 8) * 0.45);
    fragments.push({
      x: tr?.[4] ?? 0,
      y: tr?.[5] ?? 0,
      width,
      measured,
      fontSize,
      str: cleanItemStr,
      logicalOrder: item.logicalOrder === true,
    });
  }
  if (fragments.length === 0) return '';

  return reconstructColumnLines(fragments, rowTolerancePt, arabicPage, readsLogically);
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
): Promise<{ readonly rawText: string; readonly repairedText: string; readonly pageVerdicts: readonly PageTextVerdict[] }> {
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
  const pageVerdicts: PageTextVerdict[] = [];
  const textSource = createRobustTextSource(buffer);
  try {
    for (let idx = 0; idx < targetIndices.length; idx += 1) {
      const pageIndex0 = targetIndices[idx];
      if (pageIndex0 === undefined) continue;
      const page = await doc.getPage(pageIndex0 + 1);
      try {
        const content = await page.getTextContent();
        const { items, ...counted } = await textSource.pageItems(pageIndex0, content.items);
        const reconstructed = reconstructLinesByCoordinates(items);
        pageVerdicts.push(judgePageText(pageIndex0 + 1, reconstructed, counted));
        rawBlocks.push(reconstructed);
      } finally {
        page.cleanup();
      }
      onProgress?.(15 + Math.round(((idx + 1) / Math.max(1, targetIndices.length)) * 75), 'extracting-lines');
    }
  } finally {
    textSource.close();
    await doc.destroy();
  }

  const rawText = rawBlocks.join('\n\n');
  const repaired = runArabicRepairPipeline(rawText, repairOptions ?? DEFAULT_ARABIC_REPAIR_OPTIONS);
  onProgress?.(100, 'done');
  return { rawText, repairedText: repaired.repairedText, pageVerdicts };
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
  const textSource = createRobustTextSource(buf);

  try {
    for (let i = 0; i < doc.numPages; i += 1) {
      const page = await doc.getPage(i + 1);
      try {
        const content = await page.getTextContent();
        const { items, ...counted } = await textSource.pageItems(i, content.items);
        const reconstructed = reconstructLinesByCoordinates(items);
        const repaired = runArabicRepairPipeline(reconstructed, {
          ...DEFAULT_ARABIC_REPAIR_OPTIONS,
          directionMode: 'auto',
        });
        const notice = pageNotice(judgePageText(i + 1, reconstructed, counted));
        const lowLines = repaired.diagnostics.lowConfidenceLines ?? [];
        if (notice === null && lowLines.length > 0) {
          lowConfidenceNotes.push(`Page ${String(i + 1)} (line(s) ${lowLines.slice(0, 5).join(', ')})`);
        }
        const heading =
          op.outputFormat === 'md'
            ? `## Page ${String(i + 1)}\n\n`
            : `--- Page ${String(i + 1)} ---\n`;
        repairedBlocks.push(`${heading}${notice === null ? '' : `${notice}\n`}${repaired.repairedText}`);
        originalBlocks.push(`--- Page ${String(i + 1)} (Original Raw) ---\n${reconstructed}`);
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, doc.numPages)) * 80), 'fixing-arabic-text');
    }
  } finally {
    textSource.close();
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
