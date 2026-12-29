import fontkit from '../../utils/arabicFontkit';
import { PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { FixScanOperation, ScanSummary } from '../../types.pageWork';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';
import { prepareArabicPdfText } from '../../utils/securityUtils';
import { assertHasPages, loadMuPdfWasm } from '../wasm/wasmLoader';
import { prepareLocalOcrWorkerOptions } from './ocrAssetCache';
import { OCR_HIDDEN_FONT_FEATURES, drawLogicalInvisibleOcrLine } from './ocrEngine';
import { tidyOcrText } from './tidyOcrText';
import { findInk, findTilt, hasColour, inkShare, shrinkToGray, straighten, toGray, turnQuarters, whitenPaper, type Picture } from './scanPicture';

/**
 * Everything a scan usually needs, in one go: pages the right way up and straight, white paper instead
 * of shadows, empty pages out, and the words added so they can be searched. Pages that hold real text
 * are copied as they are, because turning them into pictures would only make them worse.
 */

type Progress = (percent: number, stage: string) => void;
type Matrix = readonly number[];
interface MuPixmap { getWidth(): number; getHeight(): number; getStride(): number; getPixels(): Uint8ClampedArray; asJPEG(quality: number, invert: boolean): Uint8Array; asPNG(): Uint8Array; destroy(): void }
interface MuPage {
  getBounds(): readonly number[];
  toPixmap(matrix: Matrix, colorspace: unknown, alpha: boolean, extras: boolean): MuPixmap;
  toStructuredText(options: string): { walk(walker: unknown): void; destroy(): void };
  runPageContents(device: unknown, matrix: Matrix): void;
  destroy(): void;
}
interface MuRuntime {
  readonly Device: new (callbacks: object) => { close(): void; destroy(): void };
  readonly Pixmap: new (colorspace: unknown, box: readonly number[], alpha: boolean) => MuPixmap;
  readonly ColorSpace: { readonly DeviceRGB: unknown; readonly DeviceGray: unknown };
}

export interface ReadLine { readonly text: string; readonly bbox: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } }
export interface ReadPage { readonly text: string; readonly confidence: number; readonly lines?: readonly ReadLine[] }
/** Reads the words in a picture. The tests put their own in its place. */
export interface PageReader { read(png: Uint8Array): Promise<ReadPage>; close(): Promise<void> }

const DPI = 200;
const LOW_CONFIDENCE = 62;

async function openReader(allowDownload: boolean): Promise<PageReader> {
  const prepared = await prepareLocalOcrWorkerOptions('ara+eng', allowDownload, 'standard');
  try {
    const tesseract = (await import('tesseract.js')) as unknown as { createWorker(langs: string, oem: number, options: unknown): Promise<{ recognize(image: Blob): Promise<{ readonly data: ReadPage }>; terminate(): Promise<void> }> };
    const worker = await tesseract.createWorker('ara+eng', 1, prepared.workerOptions);
    return {
      read: async (png) => (await worker.recognize(new Blob([png.slice().buffer], { type: 'image/png' }))).data,
      close: async () => { await worker.terminate(); prepared.revokeBlobUrls(); },
    };
  } catch (error) {
    prepared.revokeBlobUrls();
    throw new PdfToolboxDomainError('OCR_MODELS_NOT_INSTALLED', 'The text reader could not be started.', error instanceof Error ? error.message : undefined);
  }
}

/** A page is a scan when pictures fill most of it (some scanners cut a page into strips). Letters over the picture are an older text layer. */
function lookAtPage(mupdf: MuRuntime, page: MuPage): { readonly isPicture: boolean; readonly letters: number } {
  const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = page.getBounds();
  let area = 0;
  let letters = 0;
  const imageArea = (image: { destroy(): void }, m: Matrix): void => {
    image.destroy();
    area += Math.abs((m[0] ?? 0) * (m[3] ?? 0) - (m[1] ?? 0) * (m[2] ?? 0));
  };
  const free = (...things: readonly unknown[]): void => { for (const t of things) if (typeof t === 'object' && t !== null && 'destroy' in t) (t as { destroy(): void }).destroy(); };
  const device = new mupdf.Device({
    fillImage: imageArea, fillImageMask: imageArea,
    fillPath: free, strokePath: free, clipPath: free, clipStrokePath: free, clipImageMask: free,
    fillText: free, strokeText: free, clipText: free, clipStrokeText: free, ignoreText: free,
  });
  try {
    page.runPageContents(device, [1, 0, 0, 1, 0, 0]);
    device.close();
  } finally {
    device.destroy();
  }
  const st = page.toStructuredText('');
  try {
    st.walk({ onChar: (c: string, _at: unknown, font: { destroy(): void }) => { font.destroy(); if (/[\p{L}\p{N}]/u.test(c)) letters += 1; } });
  } finally {
    st.destroy();
  }
  return { isPicture: area > (x1 - x0) * (y1 - y0) * 0.55, letters };
}

function takePicture(mupdf: MuRuntime, page: MuPage): Picture {
  const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = page.getBounds();
  // Very large sheets are read a little coarser, so that a phone has room for them.
  const scale = Math.min(DPI / 72, 4200 / Math.max(1, x1 - x0, y1 - y0));
  const pixmap = page.toPixmap([scale, 0, 0, scale, 0, 0], mupdf.ColorSpace.DeviceRGB, false, true);
  try {
    const [width, height, stride] = [pixmap.getWidth(), pixmap.getHeight(), pixmap.getStride()];
    const pixels = pixmap.getPixels();
    if (stride === width * 3) return { width, height, rgb: pixels.slice() };
    const rgb = new Uint8ClampedArray(width * height * 3);
    for (let y = 0; y < height; y += 1) rgb.set(pixels.subarray(y * stride, y * stride + width * 3), y * width * 3);
    return { width, height, rgb };
  } finally {
    pixmap.destroy();
  }
}

function encode(mupdf: MuRuntime, picture: Picture, format: 'jpeg' | 'png'): Uint8Array {
  const gray = format === 'png' || !hasColour(picture);
  const pixmap = new mupdf.Pixmap(gray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB, [0, 0, picture.width, picture.height], false);
  try {
    pixmap.getPixels().set(gray ? toGray(picture) : picture.rgb);
    return (format === 'png' ? pixmap.asPNG() : pixmap.asJPEG(78, false)).slice();
  } finally {
    pixmap.destroy();
  }
}

/** Puts the words, unseen, where they stand in the picture. */
function addWords(page: PDFPage, read: ReadPage, font: PDFFont, scale: number): void {
  const height = page.getHeight();
  for (const line of read.lines ?? []) {
    const text = prepareArabicPdfText(tidyOcrText(line.text).trim());
    if (text === '') continue;
    const { x0, y0, x1, y1 } = line.bbox;
    const size = Math.max(6, Math.min(28, (y1 - y0) / scale)) * 0.78;
    drawLogicalInvisibleOcrLine(page, text, font, Math.max(4, x0 / scale), Math.max(4, height - y1 / scale), size, Math.max(12, (x1 - x0) / scale));
  }
}

export async function executeFixScan(
  op: FixScanOperation,
  sources: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: Progress,
  makeReader: (allowDownload: boolean) => Promise<PageReader> = openReader,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly removedPages: readonly number[]; readonly extractedText?: string; readonly pageWork: { readonly scan: ScanSummary } }> {
  const buffer = sources[op.documentId];
  if (buffer === undefined) throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'The file is no longer open.');
  const bytes = new Uint8Array(buffer);
  onProgress(3, op.readText ? 'loading-ocr-engine' : 'reading-pages');
  const runtime = await loadMuPdfWasm();
  const mupdf = runtime as unknown as MuRuntime;
  const reader = op.readText ? await makeReader(op.allowDownload) : null;
  const opened = runtime.PDFDocument.openDocument(bytes, 'application/pdf');
  const straightened: number[] = [];
  const turned: number[] = [];
  const untouched: number[] = [];
  const blank: number[] = [];
  const texts: string[] = [];

  try {
    assertHasPages(opened);
    const source = await PDFDocument.load(bytes, { updateMetadata: false });
    const out = await PDFDocument.create();
    let font: PDFFont | null = null;
    if (reader !== null) {
      const fontBytes = await resolveDefaultArabicFontBytes(op.arabicFontBytes);
      if (fontBytes === null) throw new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'The font for the text layer is missing.');
      out.registerFontkit(fontkit);
      font = await out.embedFont(new Uint8Array(fontBytes), { subset: false, features: OCR_HIDDEN_FONT_FEATURES });
    }

    const count = opened.countPages();
    for (let i = 0; i < count; i += 1) {
      const page = opened.loadPage(i) as unknown as MuPage;
      try {
        const look = lookAtPage(mupdf, page);
        let picture = takePicture(mupdf, page);
        const small = shrinkToGray(picture, 1000);
        const ink = findInk(small);
        if (op.dropBlankPages && look.letters === 0 && inkShare(ink, small.width, small.height) < 0.00035) { blank.push(i + 1); continue; }
        // Real text and drawings stay as they are. So does a scan that can be searched already, when its words are not read again.
        if (!look.isPicture || (look.letters > 20 && reader === null)) {
          const [copy] = await copyPagesClean(out, source, [i]);
          if (copy !== undefined) out.addPage(copy);
          untouched.push(i + 1);
          continue;
        }
        const tilt = findTilt(ink, small.width, small.height);
        if (op.whitePaper) picture = whitenPaper(picture);

        // Lines that run down the page can be read from the left or the right side; the words tell which.
        const start = tilt.sideways && reader !== null ? 1 : 0;
        const upright = (quarters: number): Picture => straighten(turnQuarters(picture, quarters), tilt.degrees);
        let quarters = start;
        let done = upright(start);
        let read: ReadPage | null = null;
        if (reader !== null) {
          read = await reader.read(encode(mupdf, done, 'png'));
          if (read.confidence < LOW_CONFIDENCE) {
            const other = upright(start + 2);
            const second = await reader.read(encode(mupdf, other, 'png'));
            if (second.confidence > read.confidence + 5) { read = second; done = other; quarters = start + 2; }
          }
        }
        if (quarters !== 0) turned.push(i + 1);
        if (Math.abs(tilt.degrees) >= 0.15 && (!tilt.sideways || quarters % 2 === 1)) straightened.push(i + 1);

        const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = page.getBounds();
        const [w, h] = quarters % 2 === 1 ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
        const sheet = out.addPage([w, h]);
        sheet.drawImage(await out.embedJpg(encode(mupdf, done, 'jpeg')), { x: 0, y: 0, width: w, height: h });
        if (read !== null && font !== null) {
          addWords(sheet, read, font, done.width / w);
          if (read.text.trim() !== '') texts.push(tidyOcrText(read.text).trim());
        }
      } finally {
        page.destroy();
        onProgress(8 + Math.round(((i + 1) / count) * 84), reader === null ? 'straightening-pages' : 'recognizing-text');
      }
    }
    if (out.getPageCount() === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'All pages are blank.');
    const saved = await savePdfClean(out);
    onProgress(100, 'done');
    return {
      artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: saved.slice().buffer }],
      removedPages: blank,
      ...(texts.length > 0 ? { extractedText: texts.join('\n\n') } : {}),
      pageWork: { scan: { straightened, turned, untouched } },
    };
  } finally {
    opened.destroy();
    await reader?.close();
  }
}
