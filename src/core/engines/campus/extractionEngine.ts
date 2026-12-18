import { unzlibSync, zipSync, type Zippable } from 'fflate';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import {
  clampCanvasDimensions,
  containsArabicScript,
  neutralizeCsvFormula,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * B21: Reverses PNG row-filter predictors (Predictor 10-15) used inside FlateDecode PDF images.
 */
function unfilterPngPredictor(
  raw: Uint8Array,
  width: number,
  height: number,
  channels: number,
): Uint8Array | null {
  const stride = width * channels;
  const rowWithFilter = stride + 1;
  if (raw.byteLength < height * rowWithFilter) return null;

  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filterType = raw[y * rowWithFilter] ?? 0;
    const srcRowStart = y * rowWithFilter + 1;
    const dstRowStart = y * stride;

    for (let x = 0; x < stride; x += 1) {
      const xByte = raw[srcRowStart + x] ?? 0;
      const a = x >= channels ? (out[dstRowStart + x - channels] ?? 0) : 0;
      const b = y > 0 ? (out[dstRowStart - stride + x] ?? 0) : 0;
      const c = y > 0 && x >= channels ? (out[dstRowStart - stride + x - channels] ?? 0) : 0;

      let recon = xByte;
      if (filterType === 1) recon = (xByte + a) & 0xff;
      else if (filterType === 2) recon = (xByte + b) & 0xff;
      else if (filterType === 3) recon = (xByte + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) recon = (xByte + paethPredictor(a, b, c)) & 0xff;

      out[dstRowStart + x] = recon;
    }
  }
  return out;
}

function resolveColorChannels(doc: PDFDocument, dict: PDFDict): 1 | 3 | 4 | null {
  const cs = dict.get(PDFName.of('ColorSpace'));
  if (cs === PDFName.of('DeviceGray')) return 1;
  if (cs === PDFName.of('DeviceRGB')) return 3;
  if (cs === PDFName.of('DeviceCMYK')) return 4;

  // Handle [/ICCBased streamRef] arrays commonly produced by Word, Acrobat, and macOS Preview
  const csArr = dict.lookupMaybe(PDFName.of('ColorSpace'), PDFArray);
  if (csArr !== undefined && csArr.size() >= 2 && csArr.get(0) === PDFName.of('ICCBased')) {
    const iccRef = csArr.get(1);
    const iccObj = doc.context.lookup(iccRef);
    if (iccObj instanceof PDFRawStream) {
      const nObj = iccObj.dict.get(PDFName.of('N'));
      const n = nObj instanceof PDFNumber ? nObj.asNumber() : 0;
      if (n === 1 || n === 3 || n === 4) return n;
    }
  }
  return null;
}

async function decodeFlateImageToPng(
  rawCompressed: Uint8Array,
  width: number,
  height: number,
  channels: 1 | 3 | 4,
  predictor: number,
): Promise<Uint8Array | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  if (width <= 0 || height <= 0 || width * height > 16_777_216) return null;

  try {
    let raw: Uint8Array = unzlibSync(rawCompressed);
    if (predictor >= 10) {
      const unfiltered = unfilterPngPredictor(raw, width, height, channels);
      if (unfiltered === null) return null;
      raw = unfiltered;
    }
    if (raw.byteLength < width * height * channels) return null;

    const clamped = clampCanvasDimensions(width, height);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) return null;

    const imgData = ctx.createImageData(width, height);
    const dst = imgData.data;
    const totalPixels = width * height;

    for (let p = 0; p < totalPixels; p += 1) {
      const dstIdx = p * 4;
      if (channels === 1) {
        const g = raw[p] ?? 0;
        dst[dstIdx] = g; dst[dstIdx + 1] = g; dst[dstIdx + 2] = g; dst[dstIdx + 3] = 255;
      } else if (channels === 3) {
        const s = p * 3;
        dst[dstIdx] = raw[s] ?? 0; dst[dstIdx + 1] = raw[s + 1] ?? 0; dst[dstIdx + 2] = raw[s + 2] ?? 0; dst[dstIdx + 3] = 255;
      } else {
        const s = p * 4;
        const c = (raw[s] ?? 0) / 255; const m = (raw[s + 1] ?? 0) / 255; const y = (raw[s + 2] ?? 0) / 255; const k = (raw[s + 3] ?? 0) / 255;
        dst[dstIdx] = Math.round(255 * (1 - c) * (1 - k));
        dst[dstIdx + 1] = Math.round(255 * (1 - m) * (1 - k));
        dst[dstIdx + 2] = Math.round(255 * (1 - y) * (1 - k));
        dst[dstIdx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    let targetCanvas = canvas;
    if (clamped.scaleFactor < 1) {
      const scaled = new OffscreenCanvas(clamped.width, clamped.height);
      const sCtx = scaled.getContext('2d');
      if (sCtx !== null) {
        sCtx.drawImage(canvas, 0, 0, clamped.width, clamped.height);
        targetCanvas = scaled;
      }
    }

    const blob = await targetCanvas.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    canvas.width = 0; canvas.height = 0;
    if (targetCanvas !== canvas) { targetCanvas.width = 0; targetCanvas.height = 0; }
    return bytes;
  } catch {
    return null;
  }
}

function describePdfFilter(filterObj: unknown): string {
  if (filterObj instanceof PDFName) return filterObj.decodeText();
  if (filterObj instanceof PDFArray && filterObj.size() > 0) {
    const names: string[] = [];
    for (let i = 0; i < filterObj.size(); i += 1) {
      const f = filterObj.get(i);
      if (f instanceof PDFName) names.push(f.decodeText());
    }
    return names.join('+') || 'Unknown';
  }
  return 'Raw';
}

export async function executeExtractImages(
  op: Extract<CampusToolOperation, { readonly tool: 'extract-images' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  onProgress(10, 'scanning-image-objects');
  const rawBytes = new Uint8Array(buf);
  const doc = await PDFDocument.load(rawBytes, { updateMetadata: false, throwOnInvalidObject: false });

  const zipInput: Zippable = {};
  let foundCount = 0;
  const fallbackFilterCounts = new Map<string, number>();

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;

    const filter = dict.get(PDFName.of('Filter'));
    const filterName = describePdfFilter(filter);
    if (filter === PDFName.of('DCTDecode')) {
      foundCount += 1;
      const idxLabel = String(foundCount).padStart(3, '0');
      zipInput[sanitizeZipEntryName(`${op.outputBaseName}_img_${idxLabel}.jpg`)] = [obj.contents, { level: 0 }];
    } else if (filter === PDFName.of('JPXDecode')) {
      foundCount += 1;
      const idxLabel = String(foundCount).padStart(3, '0');
      zipInput[sanitizeZipEntryName(`${op.outputBaseName}_img_${idxLabel}.jp2`)] = [obj.contents, { level: 0 }];
    } else if (filter === PDFName.of('FlateDecode')) {
      const wObj = dict.get(PDFName.of('Width'));
      const hObj = dict.get(PDFName.of('Height'));
      const bpcObj = dict.get(PDFName.of('BitsPerComponent'));
      const w = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
      const h = hObj instanceof PDFNumber ? hObj.asNumber() : 0;
      const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
      const channels = resolveColorChannels(doc, dict);
      const decodeParms = dict.lookupMaybe(PDFName.of('DecodeParms'), PDFDict);
      const predObj = decodeParms?.get(PDFName.of('Predictor'));
      const predictor = predObj instanceof PDFNumber ? predObj.asNumber() : 1;

      if (bpc === 8 && channels !== null && w > 0 && h > 0) {
        const pngBytes = await decodeFlateImageToPng(obj.contents, w, h, channels, predictor);
        if (pngBytes !== null) {
          foundCount += 1;
          const idxLabel = String(foundCount).padStart(3, '0');
          zipInput[sanitizeZipEntryName(`${op.outputBaseName}_img_${idxLabel}.png`)] = [pngBytes, { level: 0 }];
          continue;
        }
      }
      fallbackFilterCounts.set(`${filterName}(${String(bpc)}bpc)`, (fallbackFilterCounts.get(`${filterName}(${String(bpc)}bpc)`) ?? 0) + 1);
    } else {
      fallbackFilterCounts.set(filterName, (fallbackFilterCounts.get(filterName) ?? 0) + 1);
    }
  }

  const totalFallbackImages = Array.from(fallbackFilterCounts.values()).reduce((a, b) => a + b, 0);
  if (totalFallbackImages > 0 && foundCount === 0) {
    onProgress(40, 'decoding-ccitt-jbig2-via-mupdf');
    const session = await openMuPdfRasterSession(rawBytes);
    try {
      const scale = 200 / 72;
      for (let i = 0; i < session.numPages; i += 1) {
        const rendered = session.renderPageEncoded(i, scale, 'image/png', 0.92, false);
        foundCount += 1;
        const idxLabel = String(foundCount).padStart(3, '0');
        zipInput[sanitizeZipEntryName(`${op.outputBaseName}_scan_p${idxLabel}.png`)] = [rendered.bytes, { level: 0 }];
        onProgress(40 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 40), 'decoding-ccitt-jbig2-via-mupdf');
      }
    } finally {
      session.destroy();
    }
  }

  if (foundCount === 0) {
    const filterSummary =
      totalFallbackImages > 0
        ? ` Found ${String(totalFallbackImages)} image(s) using unsupported filters (${Array.from(fallbackFilterCounts.keys()).join(', ')}) — try PDF to Images.`
        : '';
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', `No extractable embedded images found in this PDF.${filterSummary}`);
  }

  if (totalFallbackImages > 0) {
    const filterList = Array.from(fallbackFilterCounts.entries())
      .map(([k, v]) => `- ${k}: ${String(v)} object(s)`)
      .join('\n');
    const note = [
      'PDF Station — Image Extraction Note',
      `Extracted files: ${String(foundCount)}`,
      'Scanned/special-filter image streams detected:',
      filterList,
      'CCITT/JBIG2/1-bit scans were decoded cleanly to 200 DPI PNG via MuPDF WASM.',
    ].join('\n');
    zipInput[sanitizeZipEntryName(`${op.outputBaseName}_extraction_note.txt`)] = [
      new TextEncoder().encode(`\uFEFF${note}`),
      { level: 0 },
    ];
  }

  onProgress(85, 'archiving-images-zip');
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return [{ fileName: sanitizeZipEntryName(`${op.outputBaseName}_images.zip`), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentBuffer(zipBytes) }];
}

export function escapeCsvCell(value: string): string {
  const safe = neutralizeCsvFormula(value);
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export interface PositionedTextCell { readonly x: number; readonly y: number; readonly text: string; readonly width?: number; }

export function clusterTextItemsToCsvRows(
  cells: readonly PositionedTextCell[],
  rowTolerancePt = 4,
  colGapPt = 18,
): readonly (readonly string[])[] {
  if (cells.length === 0) return [];
  const sorted = [...cells].sort((a, b) => (Math.abs(a.y - b.y) > rowTolerancePt ? b.y - a.y : a.x - b.x));
  const rows: PositionedTextCell[][] = [];
  for (const cell of sorted) {
    const lastRow = rows.at(-1);
    const anchor = lastRow?.[0];
    if (lastRow !== undefined && anchor !== undefined && Math.abs(anchor.y - cell.y) <= rowTolerancePt) lastRow.push(cell);
    else rows.push([cell]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const cols: string[] = [];
    let currentCol = '';
    let prevRightEdge: number | null = null;
    for (const item of row) {
      if (prevRightEdge !== null && item.x - prevRightEdge > colGapPt) {
        cols.push(currentCol.trim());
        currentCol = item.text;
      } else {
        currentCol = currentCol.length > 0 ? `${currentCol} ${item.text}` : item.text;
      }
      const itemWidth = item.width !== undefined && item.width > 0 ? item.width : item.text.length * 4.8;
      prevRightEdge = item.x + itemWidth;
    }
    if (currentCol.trim().length > 0) cols.push(currentCol.trim());

    // B20: For predominantly Arabic RTL table rows, reverse column order so column 1 is on the right
    const arabicCols = cols.filter((c) => containsArabicScript(c)).length;
    if (cols.length > 1 && arabicCols >= Math.ceil(cols.length / 2)) {
      return [...cols].reverse();
    }
    return cols;
  });
}

export async function executeExtractTablesCsv(
  op: Extract<CampusToolOperation, { readonly tool: 'extract-tables-csv' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  onProgress(10, 'loading-table-parser');
  const doc = await openLocalPdfJsDocument(new Uint8Array(buf));
  const csvLines: string[] = [];

  try {
    for (let i = 0; i < doc.numPages; i += 1) {
      const page = await doc.getPage(i + 1);
      try {
        const content = await page.getTextContent();
        const cells: PositionedTextCell[] = [];
        for (const item of content.items) {
          const text = item.str?.trim() ?? '';
          const transform = item.transform;
          if (text.length === 0 || transform === undefined) continue;
          cells.push({
            x: transform[4] ?? 0,
            y: transform[5] ?? 0,
            text,
            ...(typeof item.width === 'number' && item.width > 0 ? { width: item.width } : {}),
          });
        }
        const rows = clusterTextItemsToCsvRows(cells);
        if (rows.length > 0) {
          csvLines.push(escapeCsvCell(`# Page ${String(i + 1)}`));
          for (const row of rows) csvLines.push(row.map(escapeCsvCell).join(','));
          csvLines.push('');
        }
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, doc.numPages)) * 80), 'extracting-tables');
    }
  } finally {
    await doc.destroy();
  }

  const csvBody = csvLines.join('\n');
  const encoded = new TextEncoder().encode(`\uFEFF${csvBody}`);
  onProgress(100, 'done');
  return {
    extractedText: csvBody,
    artifacts: [{ fileName: op.outputFileName, mimeType: 'text/csv', byteLength: encoded.byteLength, buffer: toIndependentBuffer(encoded) }],
  };
}
