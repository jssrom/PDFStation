import { MAX_SAFE_IMAGE_DEFLATE_BYTES, safeUnzlibSync } from '../../utils/safeInflate';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import type { CompressionProfile } from '../../types';
import { clampCanvasDimensions } from '../../utils/securityUtils';
import { savePdfClean } from '../../utils/pdfCleanSave';

const MIN_IMAGE_BYTES_TO_RECOMPRESS = 16 * 1024;

function paethByte(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

export function unfilterPngPredictorBytes(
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
    const fType = raw[y * rowWithFilter] ?? 0;
    const srcStart = y * rowWithFilter + 1;
    const dstStart = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const xb = raw[srcStart + x] ?? 0;
      const a = x >= channels ? (out[dstStart + x - channels] ?? 0) : 0;
      const b = y > 0 ? (out[dstStart - stride + x] ?? 0) : 0;
      const c = y > 0 && x >= channels ? (out[dstStart - stride + x - channels] ?? 0) : 0;
      let recon = xb;
      if (fType === 1) recon = (xb + a) & 0xff;
      else if (fType === 2) recon = (xb + b) & 0xff;
      else if (fType === 3) recon = (xb + ((a + b) >> 1)) & 0xff;
      else if (fType === 4) recon = (xb + paethByte(a, b, c)) & 0xff;
      out[dstStart + x] = recon;
    }
  }
  return out;
}

function resolveSingleFilterName(doc: PDFDocument, dict: PDFDict): PDFName | null {
  const raw = dict.get(PDFName.of('Filter'));
  const resolved = raw !== undefined ? doc.context.lookup(raw) : undefined;
  if (resolved instanceof PDFName) return resolved;
  if (resolved instanceof PDFArray && resolved.size() === 1) {
    const f0 = resolved.get(0);
    if (f0 instanceof PDFName) return f0;
  }
  return null;
}

function resolvePredictorFromDecodeParms(doc: PDFDocument, dict: PDFDict): number | null {
  const raw = dict.get(PDFName.of('DecodeParms'));
  if (raw === undefined) return 1;
  const resolved = doc.context.lookup(raw);
  let dpDict: PDFDict | null = null;
  if (resolved instanceof PDFDict) dpDict = resolved;
  else if (resolved instanceof PDFArray && resolved.size() === 1) {
    const d0 = resolved.get(0);
    const d0Val = doc.context.lookup(d0);
    if (d0Val instanceof PDFDict) dpDict = d0Val;
  }
  if (dpDict === null) return null;
  const predObj = dpDict.get(PDFName.of('Predictor'));
  const pred = predObj instanceof PDFNumber ? predObj.asNumber() : 1;
  // Support None (1) and PNG Predictors (10-15); skip TIFF Predictor 2 or unknown predictors safely
  if (pred === 1 || (pred >= 10 && pred <= 15)) return pred;
  return null;
}

// B8: Use A4 long side (11.69 in) instead of short side (8.27 in) so 150 DPI full-page scans keep full 150 DPI
function targetMaxPixelsForDpi(dpi: 96 | 150 | 300): number {
  return Math.round(11.69 * dpi);
}

async function reencodeJpegBytes(
  rawBytes: Uint8Array,
  maxDimensionPx: number,
  quality: number,
): Promise<{ readonly bytes: Uint8Array; readonly width: number; readonly height: number } | null> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;

  const copy = new Uint8Array(rawBytes.byteLength);
  copy.set(rawBytes);
  const blob = new Blob([copy.buffer], { type: 'image/jpeg' });
  const bitmap = await createImageBitmap(blob);

  try {
    const longestSide = Math.max(bitmap.width, bitmap.height);
    const scale = longestSide > maxDimensionPx ? maxDimensionPx / longestSide : 1;
    const clamped = clampCanvasDimensions(bitmap.width * scale, bitmap.height * scale);

    const canvas = new OffscreenCanvas(clamped.width, clamped.height);
    const ctx = canvas.getContext('2d');
    if (ctx === null) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, clamped.width, clamped.height);

    const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const outBytes = new Uint8Array(await outBlob.arrayBuffer());
    canvas.width = 0; canvas.height = 0;

    if (outBytes.byteLength >= rawBytes.byteLength) return null;
    return { bytes: outBytes, width: clamped.width, height: clamped.height };
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

async function reencodeFlateToJpeg(
  compressedBytes: Uint8Array,
  srcW: number,
  srcH: number,
  channels: 1 | 3,
  predictor: number,
  maxDimensionPx: number,
  quality: number,
): Promise<{ readonly bytes: Uint8Array; readonly width: number; readonly height: number } | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  if (srcW <= 0 || srcH <= 0 || srcW * srcH > 16_777_216) return null;

  try {
    let raw: Uint8Array = safeUnzlibSync(compressedBytes, MAX_SAFE_IMAGE_DEFLATE_BYTES);
    if (predictor >= 10) {
      const unfiltered = unfilterPngPredictorBytes(raw, srcW, srcH, channels);
      if (unfiltered === null) return null;
      raw = unfiltered;
    }
    if (raw.byteLength < srcW * srcH * channels) return null;

    const srcCanvas = new OffscreenCanvas(srcW, srcH);
    const srcCtx = srcCanvas.getContext('2d');
    if (srcCtx === null) return null;
    const imgData = srcCtx.createImageData(srcW, srcH);
    const dst = imgData.data;
    const total = srcW * srcH;

    for (let p = 0; p < total; p += 1) {
      const d = p * 4;
      if (channels === 1) {
        const g = raw[p] ?? 0;
        dst[d] = g; dst[d + 1] = g; dst[d + 2] = g; dst[d + 3] = 255;
      } else {
        const s = p * 3;
        dst[d] = raw[s] ?? 0; dst[d + 1] = raw[s + 1] ?? 0; dst[d + 2] = raw[s + 2] ?? 0; dst[d + 3] = 255;
      }
    }
    srcCtx.putImageData(imgData, 0, 0);

    const longestSide = Math.max(srcW, srcH);
    const scale = longestSide > maxDimensionPx ? maxDimensionPx / longestSide : 1;
    const clamped = clampCanvasDimensions(srcW * scale, srcH * scale);

    let outCanvas = srcCanvas;
    if (clamped.width !== srcW || clamped.height !== srcH) {
      const scaled = new OffscreenCanvas(clamped.width, clamped.height);
      const sCtx = scaled.getContext('2d');
      if (sCtx !== null) {
        sCtx.imageSmoothingEnabled = true;
        sCtx.imageSmoothingQuality = 'high';
        sCtx.drawImage(srcCanvas, 0, 0, clamped.width, clamped.height);
        outCanvas = scaled;
      }
    }

    const outBlob = await outCanvas.convertToBlob({ type: 'image/jpeg', quality });
    const outBytes = new Uint8Array(await outBlob.arrayBuffer());
    srcCanvas.width = 0; srcCanvas.height = 0;
    if (outCanvas !== srcCanvas) { outCanvas.width = 0; outCanvas.height = 0; }

    if (outBytes.byteLength >= compressedBytes.byteLength) return null;
    return { bytes: outBytes, width: clamped.width, height: clamped.height };
  } catch {
    return null;
  }
}

export async function downsampleEmbeddedImages(
  originalBytes: Uint8Array,
  profile: CompressionProfile,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(originalBytes, { updateMetadata: false, throwOnInvalidObject: false });
  const maxDimensionPx = targetMaxPixelsForDpi(profile.targetDpi);
  const indirectObjects = doc.context.enumerateIndirectObjects();
  let modifiedAnyImage = false;

  for (const [ref, obj] of indirectObjects) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    if (dict.has(PDFName.of('SMask')) || dict.has(PDFName.of('Mask'))) continue;

    const rawContents = obj.contents;
    if (rawContents.byteLength < MIN_IMAGE_BYTES_TO_RECOMPRESS) continue;

    const filter = resolveSingleFilterName(doc, dict);
    let reencoded: { readonly bytes: Uint8Array; readonly width: number; readonly height: number } | null = null;

    if (filter === PDFName.of('DCTDecode')) {
      reencoded = await reencodeJpegBytes(rawContents, maxDimensionPx, profile.jpegQuality);
    } else if (filter === PDFName.of('FlateDecode')) {
      // Compress large FlateDecode raster images including PNG Predictor 10-15 charts & screenshots
      const predictor = resolvePredictorFromDecodeParms(doc, dict);
      const wObj = dict.get(PDFName.of('Width'));
      const hObj = dict.get(PDFName.of('Height'));
      const bpcObj = dict.get(PDFName.of('BitsPerComponent'));
      const cs = dict.get(PDFName.of('ColorSpace'));
      const w = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
      const h = hObj instanceof PDFNumber ? hObj.asNumber() : 0;
      const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
      const channels: 1 | 3 | null =
        cs === PDFName.of('DeviceGray') ? 1 : cs === PDFName.of('DeviceRGB') ? 3 : null;
      if (predictor !== null && bpc === 8 && channels !== null && w > 0 && h > 0) {
        reencoded = await reencodeFlateToJpeg(rawContents, w, h, channels, predictor, maxDimensionPx, profile.jpegQuality);
      }
    }

    if (reencoded === null) continue;

    dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    dict.set(PDFName.of('Width'), PDFNumber.of(reencoded.width));
    dict.set(PDFName.of('Height'), PDFNumber.of(reencoded.height));
    dict.set(PDFName.of('Length'), PDFNumber.of(reencoded.bytes.byteLength));
    dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
    dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
    dict.delete(PDFName.of('Decode'));
    dict.delete(PDFName.of('DecodeParms'));

    doc.context.assign(ref, PDFRawStream.of(dict, reencoded.bytes));
    modifiedAnyImage = true;
  }

  return modifiedAnyImage ? savePdfClean(doc) : originalBytes;
}
