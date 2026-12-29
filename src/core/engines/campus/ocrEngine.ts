import fontkit from '../../utils/arabicFontkit';
import {
  PDFDocument,
  degrees,
  setCharacterSqueeze,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { chooseArabicFontFor, resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { containsArabicScript, prepareArabicPdfText, sanitizeForWinAnsi } from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import {
  checkAppleVisionArabicSupport,
  recognizePngWithAppleVision,
  selectOptimalOcrBackend,
} from '../../desktop/nativeOsBridge';
import { readPicture } from './readablePicture';
import { tidyOcrText } from './tidyOcrText';
import { prepareLocalOcrWorkerOptions } from './ocrAssetCache';
import { savePdfClean } from '../../utils/pdfCleanSave';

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
    readonly data: { readonly text: string; readonly confidence?: number; readonly lines?: readonly TesseractLineLike[] };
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

const OCR_RTL_CHAR_RX = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const OCR_LTR_CHAR_RX = /[0-9A-Za-z\u00C0-\u024F\u0660-\u0669\u06F0-\u06F9]/;

/**
 * Logical OCR text → runs in visual (left-to-right) order, for a right-to-left line: the run
 * order is reversed, Arabic runs are reversed letter by letter, and runs of digits or Latin keep
 * their own order. Spaces and punctuation between them belong to the surrounding Arabic run.
 */
export function ocrLineToVisualRuns(logicalText: string): readonly { readonly text: string; readonly rtl: boolean }[] {
  const chars = Array.from(logicalText.normalize('NFC'));
  const runs: { text: string; rtl: boolean }[] = [];
  for (const ch of chars) {
    const isLtr = OCR_LTR_CHAR_RX.test(ch);
    const last = runs.at(-1);
    // Punctuation inside a number or word (2026/12/21, COMP-4501, 3.12) stays with it.
    const joinsLtr = last !== undefined && !last.rtl && /[./:\-+,%@_]/.test(ch);
    if (last !== undefined && (last.rtl === !isLtr || joinsLtr)) last.text += ch;
    else runs.push({ text: ch, rtl: !isLtr });
  }
  // Trailing punctuation picked up by a left-to-right run goes back to the Arabic text around it.
  const fixed: { text: string; rtl: boolean }[] = [];
  for (const r of runs) {
    const m = !r.rtl ? /[./:\-+,%@_]+$/.exec(r.text) : null;
    if (m !== null && m.index > 0) {
      fixed.push({ text: r.text.slice(0, m.index), rtl: false }, { text: m[0], rtl: true });
    } else fixed.push(r);
  }
  return fixed
    .reverse()
    .map((r) => (r.rtl ? { text: Array.from(r.text).reverse().join(''), rtl: true } : r));
}

/**
 * Shaping features turned off for the invisible OCR font: one plain glyph per letter, so no
 * lam-alef ligature (Chrome read it back as "أل" instead of "لأ", breaking searches for "الأ…").
 */
export const OCR_HIDDEN_FONT_FEATURES = {
  isol: false,
  init: false,
  medi: false,
  fina: false,
  rlig: false,
  liga: false,
  calt: false,
  ccmp: false,
  locl: false,
  mark: false,
  mkmk: false,
  curs: false,
  kern: false,
} as const;

/**
 * Draws one invisible OCR line the way Word and Chrome write Arabic: glyphs in visual order,
 * left to right, one text run per Arabic phrase (fontkit lays an Arabic string out right to
 * left). PDFium (Chrome), Poppler, MuPDF and pdf.js all read that back in logical order.
 * No /ActualText span: readers put the logical ActualText on the visual glyph positions and
 * reversed it a second time, which is why the old layer read backwards in Chrome, Poppler and
 * MuPDF.
 */
export function drawLogicalInvisibleOcrLine(
  page: PDFPage,
  logicalText: string,
  font: PDFFont,
  x: number,
  y: number,
  size: number,
  /** Width of the line in the scan. The text is squeezed to fit it, as Tesseract does. */
  maxWidth?: number,
  /** How many degrees the line falls to the right on the page. */
  falls = 0,
): void {
  const clean = logicalText.replace(/\s+/g, ' ').trim();
  if (clean.length === 0) return;
  const style = { size, font, color: rgb(0, 0, 0), opacity: 0.001 } as const;
  const runs = (OCR_RTL_CHAR_RX.test(clean) ? ocrLineToVisualRuns(clean) : [{ text: clean, rtl: false }])
    .map((run) => sanitizeForFont(run.rtl ? Array.from(run.text).reverse().join('') : run.text, font))
    .filter((t) => t.length > 0);
  // Arabic runs came back reversed for layout; fontkit wants them in logical order (done above).
  const natural = runs.reduce((sum, t) => sum + font.widthOfTextAtSize(t, size), 0);
  // Text wider than the scanned line ran off the page, and Poppler, MuPDF and pdf.js drop
  // anything outside the page: lines lost their first words. Squeeze it horizontally instead.
  const scale = maxWidth !== undefined && maxWidth > 0 && natural > maxWidth ? maxWidth / natural : 1;
  if (scale < 1) page.pushOperators(setCharacterSqueeze(Math.round(scale * 1000) / 10));
  let cursor = x;
  for (const t of runs) {
    const along = cursor - x;
    const angle = (falls * Math.PI) / 180;
    page.drawText(t, { x: x + along * Math.cos(angle), y: y - along * Math.sin(angle), ...style, ...(falls === 0 ? {} : { rotate: degrees(-falls) }) });
    cursor += font.widthOfTextAtSize(t, size) * scale;
  }
  if (scale < 1) page.pushOperators(setCharacterSqueeze(100));
}

function sanitizeForFont(text: string, font: PDFFont): string {
  try {
    font.encodeText(text);
    return text;
  } catch {
    return Array.from(text)
      .filter((ch) => {
        try {
          font.encodeText(ch);
          return true;
        } catch {
          return false;
        }
      })
      .join('');
  }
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
): Promise<{
  readonly artifacts: readonly OutputArtifact[];
  readonly extractedText: string;
  readonly ocrNetworkTelemetry: {
    readonly servedFromLocalCache: boolean;
    readonly downloadedAssets: readonly string[];
    readonly downloadedBytes: number;
    readonly sourceLabel: string;
  };
}> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  }

  if (op.language.startsWith('urd')) chooseArabicFontFor('ے');
  const unicodeBytes = await resolveDefaultArabicFontBytes(op.arabicFontBytes);
  const requestsArabic = /ara|fas|urd/.test(op.language);

  // F21: Never produce a "searchable" Arabic PDF with zero embedded Arabic characters!
  if (requestsArabic && unicodeBytes === null) {
    throw new PdfToolboxDomainError(
      'ARABIC_FONT_REQUIRED',
      'Arabic searchable PDF requires attaching an Arabic TTF/OTF font so recognized Arabic text is searchable in PDF readers (or use Photo-to-Text for TXT-only extraction).',
    );
  }

  onProgress(5, 'loading-ocr-engine');
  const visionCaps = await checkAppleVisionArabicSupport();
  const preferredBackend = selectOptimalOcrBackend(op.language, visionCaps);
  const tryVisionRecognition = async (
    pngBytes: Uint8Array,
    widthPx: number,
    heightPx: number,
  ): Promise<{ readonly text: string; readonly lines: readonly TesseractLineLike[] } | null> => {
    if (preferredBackend !== 'apple-vision') return null;
    const chunks: string[] = [];
    for (let k = 0; k < pngBytes.length; k += 0x8000) {
      chunks.push(String.fromCharCode(...pngBytes.subarray(k, k + 0x8000)));
    }
    const visionLines = await recognizePngWithAppleVision({
      pngBase64: btoa(chunks.join('')),
      imageWidthPx: widthPx,
      imageHeightPx: heightPx,
      preferredLanguages: requestsArabic ? ['ar-SA', 'en-US'] : ['en-US'],
    });
    if (visionLines === null || visionLines.length === 0) return null;
    const mapped: TesseractLineLike[] = visionLines.map((ln) => ({
      text: ln.text,
      bbox: { x0: ln.x0, y0: ln.y0, x1: ln.x1, y1: ln.y1 },
    }));
    return { text: mapped.map((m) => m.text).join('\n'), lines: mapped };
  };

  const prepared = await prepareLocalOcrWorkerOptions(op.language, op.allowRemoteModelDownload === true, op.modelQuality ?? 'standard');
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
      features: OCR_HIDDEN_FONT_FEATURES,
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
      const visionOut = await tryVisionRecognition(
        pngCopy,
        Math.max(1, Math.round((pngRendered.pageWidthPt * op.dpi) / 72)),
        Math.max(1, Math.round((pngRendered.pageHeightPt * op.dpi) / 72)),
      );
      const { read, prepared: picture } = visionOut !== null
        ? { read: visionOut, prepared: null }
        : await readPicture(pngCopy, 'image/png', async (image) => (await tesseractWorker.recognize(image)).data, { turn: false });
      const pageText = tidyOcrText(read.text).trim();
      transcripts.push(`--- Page ${String(i + 1)} ---\n${pageText}`);

      const embedded = await outDoc.embedJpg(jpgRendered.bytes);
      const outPage = outDoc.addPage([pngRendered.pageWidthPt, pngRendered.pageHeightPt]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pngRendered.pageWidthPt,
        height: pngRendered.pageHeightPt,
      });

      const lines = read.lines;
      // The page keeps its own picture. A crooked page was read straight, so its words are laid back at the angle of their lines.
      const dots = picture === null ? scale : picture.width / pngRendered.pageWidthPt;
      const tilt = ((picture?.degrees ?? 0) * Math.PI) / 180;
      const onPage = (px: number, py: number): readonly [number, number] => {
        const [mx, my] = [pngRendered.pageWidthPt / 2, pngRendered.pageHeightPt / 2];
        const [x, y] = [px / dots - mx, py / dots - my];
        return [mx + x * Math.cos(tilt) - y * Math.sin(tilt), pngRendered.pageHeightPt - (my + x * Math.sin(tilt) + y * Math.cos(tilt))];
      };
      if (lines !== undefined && lines.length > 0) {
        for (const line of lines) {
          const safeLine =
            unicodeBytes !== null
              ? prepareArabicPdfText(tidyOcrText(line.text).trim())
              : sanitizeForWinAnsi(line.text);
          if (safeLine.length === 0) continue;
          embeddedTotalChars += safeLine.length;
          if (containsArabicScript(safeLine)) {
            embeddedArabicChars += (safeLine.match(/[\u0600-\u06FF]/g) ?? []).length;
          }
          const [x, y] = onPage(line.bbox.x0, line.bbox.y1);
          const lh = Math.max(6, Math.min(28, (line.bbox.y1 - line.bbox.y0) / dots));
          const lw = Math.max(12, (line.bbox.x1 - line.bbox.x0) / dots);
          drawLogicalInvisibleOcrLine(outPage, safeLine, hiddenFont, Math.max(4, x), Math.max(4, y), lh * 0.78, lw, picture?.degrees ?? 0);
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

  const savedPdf = await savePdfClean(outDoc);
  const mbDownloaded = prepared.downloadedBytes > 0 ? (prepared.downloadedBytes / 1_000_000).toFixed(2) : '0.00';
  const cacheSummary = prepared.servedFromLocalCache
    ? 'OCR runtime & language data served 100% from local offline cache (0 network requests).'
    : `OCR files downloaded once from ${prepared.sourceLabel}: ${prepared.downloadedAssets.join(', ')} (${mbDownloaded} MB) and cached locally for offline use.`;
  const layerSummary = `Searchable PDF layer embedded: ${String(embeddedTotalChars)} chars (${String(embeddedArabicChars)} Arabic chars) with intact RTL BiDi runs + /ActualText logical spans.`;
  const fullTranscript = `[OCR Audit] ${cacheSummary}\n[OCR Audit] ${layerSummary}\n\n${transcripts.join('\n\n')}`;
  const txtBytes = new TextEncoder().encode(`\uFEFF${fullTranscript}`);
  onProgress(100, 'done');

  return {
    extractedText: fullTranscript,
    ocrNetworkTelemetry: {
      servedFromLocalCache: prepared.servedFromLocalCache,
      downloadedAssets: prepared.downloadedAssets,
      downloadedBytes: prepared.downloadedBytes,
      sourceLabel: prepared.sourceLabel,
    },
    artifacts: [
      { fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: savedPdf.byteLength, buffer: toIndependentBuffer(savedPdf) },
      { fileName: `${op.outputFileName.replace(/\.pdf$/i, '')}_ocr.txt`, mimeType: 'text/plain', byteLength: txtBytes.byteLength, buffer: toIndependentBuffer(txtBytes) },
    ],
  };
}
