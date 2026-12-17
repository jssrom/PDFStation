import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { openLocalPdfJsDocument, type PdfJsTextItem } from '../../rendering/pdfjsLoader';
import {
  DEFAULT_ARABIC_REPAIR_OPTIONS,
  runArabicRepairPipeline,
  type ArabicRepairOptions,
} from '../arabic/arabicRepairPipeline';
import { parseRangeExpression } from '../structural/pageRangeParser';
import type { ProgressCallback } from '../structural/structuralEngine';

/**
 * Reconstructs visual lines from PDF.js text items using vertical Y-coordinate clustering
 * instead of trusting raw PDF stream chunk order.
 */
export function reconstructLinesByCoordinates(
  items: readonly PdfJsTextItem[],
  rowTolerancePt = 3.5,
): string {
  interface PositionedFragment {
    readonly x: number;
    readonly y: number;
    readonly str: string;
  }

  const fragments: PositionedFragment[] = [];
  for (const item of items) {
    if (typeof item.str !== 'string' || item.str.length === 0) continue;
    const tr = item.transform;
    fragments.push({
      x: tr?.[4] ?? 0,
      y: tr?.[5] ?? 0,
      str: item.str,
    });
  }
  if (fragments.length === 0) return '';

  // Sort top-to-bottom by Y, then left-to-right by X
  fragments.sort((a, b) => (Math.abs(a.y - b.y) > rowTolerancePt ? b.y - a.y : a.x - b.x));

  const rows: PositionedFragment[][] = [];
  for (const frag of fragments) {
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
      row.sort((a, b) => a.x - b.x);
      return row.map((f) => f.str).join(' ').replace(/ {2,}/g, ' ').trim();
    })
    .filter((line) => line.length > 0)
    .join('\n');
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
): Promise<{ readonly rawText: string; readonly repairedText: string }> {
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
  try {
    for (let idx = 0; idx < targetIndices.length; idx += 1) {
      const pageIndex0 = targetIndices[idx];
      if (pageIndex0 === undefined) continue;
      const page = await doc.getPage(pageIndex0 + 1);
      try {
        const content = await page.getTextContent();
        const reconstructed = reconstructLinesByCoordinates(content.items);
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
  return { rawText, repairedText: repaired.repairedText };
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
  const pageBlocks: string[] = [];

  try {
    for (let i = 0; i < doc.numPages; i += 1) {
      const page = await doc.getPage(i + 1);
      try {
        const content = await page.getTextContent();
        const reconstructed = reconstructLinesByCoordinates(content.items);
        const repaired = runArabicRepairPipeline(reconstructed, {
          ...DEFAULT_ARABIC_REPAIR_OPTIONS,
          directionMode: op.reverseVisualRtlRuns ? 'force-reverse' : 'auto',
        });
        const heading =
          op.outputFormat === 'md'
            ? `## Page ${String(i + 1)}\n\n`
            : `--- Page ${String(i + 1)} ---\n`;
        pageBlocks.push(`${heading}${repaired.repairedText}`);
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, doc.numPages)) * 80), 'fixing-arabic-text');
    }
  } finally {
    await doc.destroy();
  }

  const fullText = pageBlocks.join('\n\n');
  const encoded = new TextEncoder().encode(`\uFEFF${fullText}`);
  const copy = new Uint8Array(encoded.byteLength);
  copy.set(encoded);
  onProgress(100, 'done');
  return {
    extractedText: fullText,
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: op.outputFormat === 'md' ? 'text/markdown' : 'text/plain',
        byteLength: copy.byteLength,
        buffer: copy.buffer,
      },
    ],
  };
}
