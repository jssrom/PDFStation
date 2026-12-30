import fontkit from '../../utils/arabicFontkit';
import { deleteBeforeOverwriting } from '../campus/contentRemoval';
import { removeFromDescriptions } from '../campus/invisibleCopies';
import { sameWordsTester } from '../../utils/sameWords';
import { zipSync, type Zippable } from 'fflate';
import { degrees, PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { EverydayToolOperation, TypoFontFamily } from '../../types.everyday';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { drawArabicCanvasFallback } from '../../utils/arabicCanvasFallback';
import { drawBiDiText } from '../../utils/bidiPdfDraw';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { getVisualPageGeometry, visualToPdfCoords } from '../../utils/pageGeometry';
import {
  containsArabicScript,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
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

/**
 * Normal User 2: Split by Size ("Split into parts under N MB"),
 * packing as many consecutive pages as fit under 97% of the decimal MB limit and keeping
 * each part's exact 1-based page range in its filename (e.g. report_pages_1-8.pdf).
 */
export async function executeSplitBySize(
  op: Extract<EverydayToolOperation, { readonly tool: 'split-by-size' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly warning?: string }> {
  onProgress(5, 'loading-source');
  const srcBytes = getBytes(sourceBuffers, op.documentId);
  const maxBytes = Math.max(50 * 1024, Math.round(op.maxPartSizeMb * 1_000_000 * 0.97));
  const srcDoc = await PDFDocument.load(srcBytes, { updateMetadata: false });
  const totalPages = srcDoc.getPageCount();
  if (totalPages === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Document has no pages to split.');
  }

  const buildRangePdf = async (startIdx: number, endIdx: number): Promise<Uint8Array> => {
    const outDoc = await PDFDocument.create();
    const indices = Array.from({ length: endIdx - startIdx + 1 }, (_, k) => startIdx + k);
    const copied = await copyPagesClean(outDoc, srcDoc, indices);
    for (const p of copied) outDoc.addPage(p);
    return await savePdfClean(outDoc);
  };

  if (srcBytes.byteLength <= maxBytes) {
    onProgress(100, 'done');
    return {
      artifacts: [
        {
          fileName: sanitizeFileName(`${op.outputBaseName}_pages_1-${String(totalPages)}`, '.pdf'),
          mimeType: 'application/pdf',
          byteLength: srcBytes.byteLength,
          buffer: toIndependentBuffer(srcBytes),
        },
      ],
    };
  }

  const parts: { readonly startPage1: number; readonly endPage1: number; readonly bytes: Uint8Array }[] = [];
  const oversizedPages: number[] = [];
  let cursor = 0;

  while (cursor < totalPages) {
    // Binary search for the largest end index from `cursor` whose saved PDF <= maxBytes
    let lo = cursor;
    let hi = totalPages - 1;
    let bestEnd = cursor;
    let bestBytes: Uint8Array | null = null;

    // Quick check if the entire remaining range fits (skip redundant full build when cursor === 0 since srcBytes > maxBytes)
    const remainingCount = hi - cursor + 1;
    let fittedAll = false;
    if (cursor > 0) {
      const fullRemaining = await buildRangePdf(cursor, hi);
      if (fullRemaining.byteLength <= maxBytes) {
        bestEnd = hi;
        bestBytes = fullRemaining;
        fittedAll = true;
      }
    }
    if (!fittedAll) {
      // Proportional initial probe cuts binary-search iterations by >50% on 200+ page chart/image PDFs
      const estPages = Math.max(1, Math.min(remainingCount - 1, Math.floor((totalPages * maxBytes) / Math.max(1, srcBytes.byteLength))));
      const probeEnd = Math.min(hi, cursor + estPages - 1);
      if (probeEnd > lo && probeEnd < hi) {
        const probeBytes = await buildRangePdf(cursor, probeEnd);
        if (probeBytes.byteLength <= maxBytes) {
          bestEnd = probeEnd;
          bestBytes = probeBytes;
          lo = probeEnd + 1;
        } else {
          hi = probeEnd - 1;
        }
      }
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const candidate = await buildRangePdf(cursor, mid);
        if (candidate.byteLength <= maxBytes) {
          bestEnd = mid;
          bestBytes = candidate;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      // If even a single page exceeds maxBytes, emit that single page cleanly as its own part
      if (bestBytes === null) {
        bestEnd = cursor;
        bestBytes = await buildRangePdf(cursor, cursor);
        if (bestBytes.byteLength > maxBytes) oversizedPages.push(cursor + 1);
      }
    }

    parts.push({ startPage1: cursor + 1, endPage1: bestEnd + 1, bytes: bestBytes ?? new Uint8Array(0) });
    cursor = bestEnd + 1;
    onProgress(10 + Math.round((cursor / totalPages) * 80), 'splitting-by-size');
  }

  const oversizedWarning =
    oversizedPages.length > 0
      ? `Warning: Page(s) ${oversizedPages.join(', ')} individually exceed the ${String(op.maxPartSizeMb)} MB limit and were kept as single-page parts. Run Compress first if needed.`
      : undefined;

  if (parts.length === 1) {
    const only = parts[0];
    if (only === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'Split failed.');
    onProgress(100, 'done');
    return {
      ...(oversizedWarning !== undefined ? { warning: oversizedWarning } : {}),
      artifacts: [
        {
          fileName: sanitizeFileName(`${op.outputBaseName}_pages_${String(only.startPage1)}-${String(only.endPage1)}`, '.pdf'),
          mimeType: 'application/pdf',
          byteLength: only.bytes.byteLength,
          buffer: toIndependentBuffer(only.bytes),
        },
      ],
    };
  }

  onProgress(94, 'archiving-parts-zip');
  const zipInput: Zippable = {};
  for (const part of parts) {
    const rangeTag =
      part.startPage1 === part.endPage1
        ? `page_${String(part.startPage1)}`
        : `pages_${String(part.startPage1)}-${String(part.endPage1)}`;
    const entryName = sanitizeZipEntryName(`${op.outputBaseName}_${rangeTag}.pdf`);
    zipInput[entryName] = [part.bytes, { level: 0 }];
  }
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return {
    ...(oversizedWarning !== undefined ? { warning: oversizedWarning } : {}),
    artifacts: [
      {
        fileName: sanitizeFileName(`${op.outputBaseName}_under_${String(op.maxPartSizeMb)}mb_parts`, '.zip'),
        mimeType: 'application/zip',
        byteLength: zipBytes.byteLength,
        buffer: toIndependentBuffer(zipBytes),
      },
    ],
  };
}

/**
 * Normal User 3: Repairs a damaged PDF by rebuilding its cross-reference table and
 * cleaning broken indirect object streams via MuPDF WASM.
 */
export async function executeRepairPdf(
  op: Extract<EverydayToolOperation, { readonly tool: 'repair-pdf' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'loading-mupdf-repair');
  const rawBytes = getBytes(sourceBuffers, op.documentId);
  const mupdf = await loadMuPdfWasm();

  onProgress(40, 'rebuilding-xref-table');
  const doc = mupdf.PDFDocument.openDocument(rawBytes, 'application/pdf');
  const saveProfiles = ['compress', 'garbage=1,compress', 'garbage=4,compress'] as const;

  let lastErr: unknown = null;
  try {
    const sourcePages = doc.countPages();
    for (let idx = 0; idx < saveProfiles.length; idx += 1) {
      const profile = saveProfiles[idx] ?? 'compress';
      try {
        onProgress(50 + idx * 12, 'saving-repaired-pdf');
        const repaired = doc.saveToBuffer(profile).asUint8Array();
        const copy = new Uint8Array(repaired.byteLength);
        copy.set(repaired);

        const verifyDoc = mupdf.PDFDocument.openDocument(copy, 'application/pdf');
        const repairedPages = verifyDoc.countPages();
        verifyDoc.destroy();
        if (repairedPages > 0 && (sourcePages === 0 || repairedPages >= Math.min(1, sourcePages))) {
          onProgress(100, 'done');
          return [
            {
              fileName: op.outputFileName,
              mimeType: 'application/pdf',
              byteLength: copy.byteLength,
              buffer: copy.buffer,
            },
          ];
        }
      } catch (err) {
        lastErr = err;
      }
    }
  } finally {
    doc.destroy();
  }

  throw new PdfToolboxDomainError(
    'CORRUPTED_PDF_STRUCTURE',
    'Could not rebuild this damaged PDF automatically.',
    lastErr instanceof Error ? lastErr.message : 'All MuPDF repair profiles failed',
  );
}

/**
 * Computes the clockwise corrective rotation (0, 90, 180, or 270 degrees) needed to make
 * a page's text run horizontally upright, based on PDF.js text transform baseline vectors.
 */
export function detectCorrectiveRotationFromAngles(
  weightedBaselineAnglesDeg: readonly { readonly angleDeg: number; readonly weight: number }[],
): 0 | 90 | 180 | 270 {
  if (weightedBaselineAnglesDeg.length === 0) return 0;

  // Bucket into nearest 90° quadrant: 0 (upright), 90 (text goes UP -> rotate 90° CW),
  // 180 (upside down -> rotate 180°), 270 (text goes DOWN -> rotate 270° CW)
  const buckets: Record<0 | 90 | 180 | 270, number> = { 0: 0, 90: 0, 180: 0, 270: 0 };

  for (const sample of weightedBaselineAnglesDeg) {
    const norm = (((sample.angleDeg % 360) + 360) % 360);
    let snapped: 0 | 90 | 180 | 270 = 0;
    if (norm >= 45 && norm < 135) snapped = 90;
    else if (norm >= 135 && norm < 225) snapped = 180;
    else if (norm >= 225 && norm < 315) snapped = 270;
    buckets[snapped] += Math.max(1, sample.weight);
  }

  let dominant: 0 | 90 | 180 | 270 = 0;
  let bestWeight = -1;
  for (const angle of [0, 90, 180, 270] as const) {
    if (buckets[angle] > bestWeight) {
      bestWeight = buckets[angle];
      dominant = angle;
    }
  }
  return dominant;
}

/**
 * Normal User 4: Auto-Straighten Sideways Pages — detects sideways or upside-down pages
 * from text baseline orientation and rotates ONLY those pages upright in place.
 */
export async function executeAutoStraighten(
  op: Extract<EverydayToolOperation, { readonly tool: 'auto-straighten' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly rotatedPages: readonly number[]; readonly scannedNoTextPages: readonly number[] }> {
  onProgress(10, 'analyzing-text-orientation');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const pdfJsDoc = await openLocalPdfJsDocument(bytes);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const rotatedPages: number[] = [];
  const scannedNoTextPages: number[] = [];

  try {
    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      if (page === undefined || i + 1 > pdfJsDoc.numPages) continue;
      const jsPage = await pdfJsDoc.getPage(i + 1);
      try {
        const tc = await jsPage.getTextContent();
        const currentRot = ((page.getRotation().angle % 360) + 360) % 360;
        const samples: { readonly angleDeg: number; readonly weight: number }[] = [];

        for (const item of tc.items) {
          const str = (item.str ?? '').trim();
          const tr = item.transform;
          if (str.length < 2 || tr === undefined) continue;
          const a = tr[0] ?? 1;
          const b = tr[1] ?? 0;
          if (Math.hypot(a, b) < 0.01) continue;
          // Text baseline angle in unrotated PDF space minus page's existing /Rotate
          const rawAngleDeg = (Math.atan2(b, a) * 180) / Math.PI;
          const visualAngleDeg = rawAngleDeg - currentRot;
          samples.push({ angleDeg: visualAngleDeg, weight: str.length });
        }

        if (samples.length === 0) scannedNoTextPages.push(i + 1);
        const delta = detectCorrectiveRotationFromAngles(samples);
        if (delta !== 0) {
          page.setRotation(degrees((currentRot + delta) % 360));
          rotatedPages.push(i + 1);
        }
      } finally {
        jsPage.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'straightening-pages');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return {
    rotatedPages,
    scannedNoTextPages,
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: 'application/pdf',
        byteLength: saved.byteLength,
        buffer: toIndependentBuffer(saved),
      },
    ],
  };
}

async function resolveTypoFont(
  doc: PDFDocument,
  family: TypoFontFamily,
  arabicFont: PDFFont | null,
  text: string,
): Promise<{ readonly font: PDFFont; readonly hasUnicode: boolean }> {
  if (arabicFont !== null && containsArabicScript(text)) {
    return { font: arabicFont, hasUnicode: true };
  }
  if (family === 'serif') return { font: await doc.embedFont(StandardFonts.TimesRoman), hasUnicode: false };
  if (family === 'mono') return { font: await doc.embedFont(StandardFonts.Courier), hasUnicode: false };
  return { font: await doc.embedFont(StandardFonts.Helvetica), hasUnicode: false };
}

/**
 * Normal User 7: Fix a Typo in Place — masks the selected rectangle with clean white paper
 * and draws replacement text in a closely matching font & size (fully rotation- and BiDi-aware).
 */
export async function executeFixTypo(
  op: Extract<EverydayToolOperation, { readonly tool: 'fix-typo' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.patches.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Draw or add at least one typo patch box first.');
  }

  onProgress(15, 'applying-typo-patches');
  const source = getBytes(sourceBuffers, op.documentId);
  const lastPage = (await PDFDocument.load(source, { updateMetadata: false })).getPageCount() - 1;
  // The old word is deleted from the file, not only painted over.
  const { bytes, removedText } = await deleteBeforeOverwriting(
    source,
    op.patches.map((p) => ({ pageIndex: Math.max(0, Math.min(lastPage, p.pageNumber - 1)), xRatio: p.xRatio, yRatio: p.yRatio, widthRatio: p.widthRatio, heightRatio: p.heightRatio })),
  );
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  removeFromDescriptions(doc, sameWordsTester(removedText));
  const unicodeBytes = await resolveDefaultArabicFontBytes(op.arabicFontBytes);
  let arabicFont: PDFFont | null = null;
  if (unicodeBytes !== null) {
    doc.registerFontkit(fontkit);
    arabicFont = await doc.embedFont(new Uint8Array(unicodeBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
  }

  const hasArabicOrNonLatinPatch = op.patches.some((p) => {
    const t = p.replacementText.trim();
    return t.length > 0 && (containsArabicScript(t) || sanitizeForWinAnsi(t).length === 0);
  });
  if (hasArabicOrNonLatinPatch && arabicFont === null && typeof OffscreenCanvas === 'undefined') {
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      'Arabic replacement text requires an Arabic font (.ttf/.otf). Original file was left untouched — upload an Arabic font and retry.',
    );
  }

  const pages = doc.getPages();
  for (let i = 0; i < op.patches.length; i += 1) {
    const patch = op.patches[i];
    if (patch === undefined) continue;
    const page = pages[Math.max(0, Math.min(pages.length - 1, patch.pageNumber - 1))];
    if (page === undefined) continue;

    const geom = getVisualPageGeometry(page);
    const vx = Math.max(0, patch.xRatio * geom.visualWidth);
    const vw = Math.max(12, patch.widthRatio * geom.visualWidth);
    const vh = Math.max(10, patch.heightRatio * geom.visualHeight);
    const vyBottom = Math.max(0, geom.visualHeight - (patch.yRatio + patch.heightRatio) * geom.visualHeight);
    const trimmed = patch.replacementText.trim();
    const fontSize = Math.max(7, Math.min(36, patch.fontSize));
    const needsArabicFallback = trimmed.length > 0 && containsArabicScript(trimmed) && arabicFont === null;

    const rectPos = visualToPdfCoords(geom, vx, vyBottom);
    page.drawRectangle({
      x: rectPos.x,
      y: rectPos.y,
      width: vw,
      height: vh,
      rotate: rectPos.rotate,
      color: rgb(1, 1, 1),
    });

    if (trimmed.length > 0) {
      if (needsArabicFallback) {
        const baselineVy = vyBottom + Math.max(2, (vh - fontSize) / 2);
        const textPos = visualToPdfCoords(geom, vx + 2, baselineVy);
        const drew = await drawArabicCanvasFallback(doc, page, trimmed, {
          anchorX: textPos.x,
          baselineY: textPos.y,
          align: 'right',
          fontSizePt: fontSize,
          colorHex: '#141924',
          maxWidthPt: Math.max(12, vw - 4),
        });
        if (!drew) {
          throw new PdfToolboxDomainError(
            'UNKNOWN_PROCESSING_ERROR',
            'Could not render Arabic replacement text; original file remains untouched.',
          );
        }
      } else {
        const { font, hasUnicode } = await resolveTypoFont(doc, patch.fontFamily, arabicFont, trimmed);
        const safeText = hasUnicode ? prepareArabicPdfText(trimmed) : sanitizeForWinAnsi(trimmed);
        if (safeText.length === 0) {
          throw new PdfToolboxDomainError(
            'UNKNOWN_PROCESSING_ERROR',
            'Replacement text contains unsupported characters without a Unicode font; original file remains untouched.',
          );
        }
        const baselineVy = vyBottom + Math.max(2, (vh - fontSize) / 2 + fontSize * 0.15);
        const textPos = visualToPdfCoords(geom, vx + 2, baselineVy);
        drawBiDiText(page, safeText, {
          x: textPos.x,
          y: textPos.y,
          rotate: textPos.rotate,
          size: fontSize,
          font,
          color: rgb(0.08, 0.1, 0.14),
        });
      }
    }
    onProgress(20 + Math.round(((i + 1) / op.patches.length) * 70), 'patching-typos');
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}
