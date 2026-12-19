import fontkit from '@pdf-lib/fontkit';
import {
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { containsArabicScript, prepareArabicPdfText, sanitizeForWinAnsi } from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { prepareLocalOcrWorkerOptions } from './ocrAssetCache';

interface TesseractLineLike {
  readonly text: string;
  readonly bbox: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
}

interface TesseractWorkerOptions {
  readonly workerPath?: string;
  readonly corePath?: string;
  readonly langPath?: string;
  readonly workerBlobURL?: boolean;
  readonly cacheMethod?: 'write' | 'readOnly' | 'refresh' | 'none';
}

interface TesseractWorkerLike {
  recognize(image: Blob): Promise<{
    readonly data: { readonly text: string; readonly lines?: readonly TesseractLineLike[] };
  }>;
  terminate(): Promise<void>;
}

interface TesseractModuleLike {
  createWorker(
    langs: string,
    oem?: number,
    options?: TesseractWorkerOptions,
  ): Promise<TesseractWorkerLike>;
}

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * F21: Draws an invisible OCR text layer in LOGICAL Unicode order (never visually reversed)
 * wrapped in `/Span << /ActualText <UTF-16BE> >> BDC ... EMC` so both Poppler (`pdftotext`)
 * and PDF.js / Acrobat search & copy Arabic phrases like "التربية" in exact logical order.
 */
/**
 * Splits a logical OCR line into BiDi-safe emission tokens so invisible glyph streams
 * read in exact logical order across PyMuPDF, Poppler, PDF.js, and Acrobat:
 * - Arabic words are emitted as individual grapheme clusters left-to-right so fontkit
 *   does not reverse the Tj glyph sequence in the ToUnicode stream.
 * - Latin words, digits, and punctuation stay intact as LTR tokens.
 */
export function splitLogicalOcrEmissionTokens(logicalText: string): readonly string[] {
  const clean = prepareArabicPdfText(logicalText).trim();
  if (clean.length === 0) return [];
  const tokens: string[] = [];
  const combiningRx = /^[\u064B-\u065F\u0670\u06D6-\u06ED]$/;
  const parts = clean.split(/(\s+)/);

  for (const part of parts) {
    if (part.length === 0) continue;
    if (/^\s+$/.test(part) || !containsArabicScript(part)) {
      tokens.push(part);
      continue;
    }
    const clusters: string[] = [];
    for (const ch of Array.from(part)) {
      if (combiningRx.test(ch) && clusters.length > 0) {
        const lastIdx = clusters.length - 1;
        clusters[lastIdx] = `${clusters[lastIdx] ?? ''}${ch}`;
      } else {
        clusters.push(ch);
      }
    }
    tokens.push(...clusters);
  }
  return tokens;
}

export function drawLogicalInvisibleOcrLine(
  page: PDFPage,
  logicalText: string,
  font: PDFFont,
  x: number,
  y: number,
  size: number,
): void {
  const clean = prepareArabicPdfText(logicalText).trim();
  if (clean.length === 0) return;

  const propsDict = page.doc.context.obj({
    ActualText: PDFHexString.fromText(clean),
  });
  const resDict = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? page.doc.context.obj({});
  page.node.set(PDFName.of('Resources'), resDict);
  const propertiesDict = resDict.lookupMaybe(PDFName.of('Properties'), PDFDict) ?? page.doc.context.obj({});
  resDict.set(PDFName.of('Properties'), propertiesDict);
  const propKey = PDFName.of(`OCR${String(propertiesDict.entries().length)}`);
  propertiesDict.set(propKey, page.doc.context.register(propsDict));

  page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of('Span'), propKey]));
  const tokens = splitLogicalOcrEmissionTokens(clean);
  if (containsArabicScript(clean) && tokens.length > 1) {
    let cursorX = x;
    for (const tok of tokens) {
      page.drawText(tok, {
        x: cursorX,
        y,
        size,
        font,
        color: rgb(0, 0, 0),
        opacity: 0.001,
      });
      try {
        cursorX += Math.max(size * 0.25, font.widthOfTextAtSize(tok, size));
      } catch {
        cursorX += size * 0.45;
      }
    }
  } else {
    page.drawText(clean, {
      x,
      y,
      size,
      font,
      color: rgb(0, 0, 0),
      opacity: 0.001,
    });
  }
  page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent, []));
}

/**
 * Privacy-first Offline OCR (F21 & F22):
 * - F21: Requires an Arabic TTF/OTF font when OCR language includes Arabic (`ara`) so the app
 *   never silently strips Arabic from a PDF labeled "searchable"; embeds invisible text in
 *   strict logical Unicode order with `/ActualText` for Poppler & PDF.js search fidelity.
 * - F22: Loads worker, core JS, core WASM, and language traineddata from a single versioned
 *   local cache (`pdftoolbox-ocr-pack-v1`) so cold offline relaunches succeed with zero network!
 */
export async function executeOfflineOcr(
  op: Extract<CampusToolOperation, { readonly tool: 'offline-ocr' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  }

  const unicodeBytes =
    op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0
      ? op.arabicFontBytes
      : null;
  const requestsArabic = op.language.toLowerCase().includes('ara');

  // F21: Never produce a "searchable" Arabic PDF with zero embedded Arabic characters!
  if (requestsArabic && unicodeBytes === null) {
    throw new PdfToolboxDomainError(
      'ARABIC_FONT_REQUIRED',
      'Arabic searchable PDF requires attaching an Arabic TTF/OTF font so recognized Arabic text is searchable in PDF readers (or use Photo-to-Text for TXT-only extraction).',
    );
  }

  onProgress(5, 'loading-ocr-engine');
  const prepared = await prepareLocalOcrWorkerOptions(op.language, op.allowRemoteModelDownload === true);
  let tesseractWorker: TesseractWorkerLike;

  try {
    const tesseract = (await import('tesseract.js')) as unknown as TesseractModuleLike;
    tesseractWorker = await tesseract.createWorker(op.language, 1, prepared.workerOptions);
  } catch (err) {
    prepared.revokeBlobUrls();
    throw new PdfToolboxDomainError(
      'OCR_MODELS_NOT_INSTALLED',
      'Local OCR language pack could not be initialized offline.',
      err instanceof Error ? err.message : 'OCR assets unavailable',
    );
  }

  const session = await openMuPdfRasterSession(new Uint8Array(buf));
  const outDoc = await PDFDocument.create();
  let hiddenFont: PDFFont;
  if (unicodeBytes !== null) {
    outDoc.registerFontkit(fontkit);
    hiddenFont = await outDoc.embedFont(new Uint8Array(unicodeBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
  } else {
    hiddenFont = await outDoc.embedFont(StandardFonts.Helvetica);
  }

  const transcripts: string[] = [];
  let embeddedArabicChars = 0;
  let embeddedTotalChars = 0;
  const scale = op.dpi / 72;

  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const pngRendered = session.renderPageEncoded(i, scale, 'image/png', 0.9, false);
      const jpgRendered = session.renderPageEncoded(i, scale, 'image/jpeg', 0.85, false);

      const pngCopy = new Uint8Array(pngRendered.bytes.byteLength);
      pngCopy.set(pngRendered.bytes);
      const recognized = await tesseractWorker.recognize(new Blob([pngCopy.buffer], { type: 'image/png' }));
      const pageText = recognized.data.text.trim();
      transcripts.push(`--- Page ${String(i + 1)} ---\n${pageText}`);

      const embedded = await outDoc.embedJpg(jpgRendered.bytes);
      const outPage = outDoc.addPage([pngRendered.pageWidthPt, pngRendered.pageHeightPt]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pngRendered.pageWidthPt,
        height: pngRendered.pageHeightPt,
      });

      const lines = recognized.data.lines;
      if (lines !== undefined && lines.length > 0) {
        for (const line of lines) {
          const safeLine =
            unicodeBytes !== null
              ? prepareArabicPdfText(line.text.trim())
              : sanitizeForWinAnsi(line.text);
          if (safeLine.length === 0) continue;
          embeddedTotalChars += safeLine.length;
          if (containsArabicScript(safeLine)) {
            embeddedArabicChars += (safeLine.match(/[\u0600-\u06FF]/g) ?? []).length;
          }
          const lx = Math.max(4, line.bbox.x0 / scale);
          const ly = Math.max(4, pngRendered.pageHeightPt - line.bbox.y1 / scale);
          const lh = Math.max(6, Math.min(28, (line.bbox.y1 - line.bbox.y0) / scale));
          drawLogicalInvisibleOcrLine(outPage, safeLine, hiddenFont, lx, ly, lh * 0.78);
        }
      } else {
        const safeFallback =
          unicodeBytes !== null
            ? prepareArabicPdfText(pageText)
            : sanitizeForWinAnsi(pageText);
        if (safeFallback.length > 0) {
          embeddedTotalChars += safeFallback.length;
          if (containsArabicScript(safeFallback)) {
            embeddedArabicChars += (safeFallback.match(/[\u0600-\u06FF]/g) ?? []).length;
          }
          drawLogicalInvisibleOcrLine(outPage, safeFallback.slice(0, 1200), hiddenFont, 12, pngRendered.pageHeightPt - 24, 6);
        }
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 80), 'recognizing-text');
    }
  } finally {
    session.destroy();
    await tesseractWorker.terminate();
    prepared.revokeBlobUrls();
  }

  const savedPdf = await outDoc.save({ useObjectStreams: true });
  const cacheSummary = prepared.servedFromLocalCache
    ? 'OCR runtime & models served 100% from local offline cache (0 network requests).'
    : `Downloaded & cached locally for offline use: ${prepared.downloadedAssets.join(', ')}${prepared.downloadedBytes > 0 ? ` (${(prepared.downloadedBytes / 1_000_000).toFixed(2)} MB)` : ''}.`;
  const layerSummary = `Searchable PDF layer embedded: ${String(embeddedTotalChars)} chars (${String(embeddedArabicChars)} Arabic chars) in logical Unicode order.`;
  const fullTranscript = `[OCR Audit] ${cacheSummary}\n[OCR Audit] ${layerSummary}\n\n${transcripts.join('\n\n')}`;
  const txtBytes = new TextEncoder().encode(`\uFEFF${fullTranscript}`);
  onProgress(100, 'done');

  return {
    extractedText: fullTranscript,
    artifacts: [
      { fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: savedPdf.byteLength, buffer: toIndependentBuffer(savedPdf) },
      { fileName: `${op.outputFileName.replace(/\.pdf$/i, '')}_ocr.txt`, mimeType: 'text/plain', byteLength: txtBytes.byteLength, buffer: toIndependentBuffer(txtBytes) },
    ],
  };
}
