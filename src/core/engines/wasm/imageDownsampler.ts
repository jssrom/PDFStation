import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import type { CompressionProfile } from '../../types';

const MIN_IMAGE_BYTES_TO_RECOMPRESS = 16 * 1024;

function targetMaxPixelsForDpi(dpi: 96 | 150 | 300): number {
  return Math.round(8.27 * dpi);
}

async function reencodeJpegBytes(
  rawBytes: Uint8Array,
  maxDimensionPx: number,
  quality: number,
): Promise<{ readonly bytes: Uint8Array; readonly width: number; readonly height: number } | null> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    return null;
  }

  const copy = new Uint8Array(rawBytes.byteLength);
  copy.set(rawBytes);
  const blob = new Blob([copy.buffer], { type: 'image/jpeg' });
  const bitmap = await createImageBitmap(blob);

  try {
    const longestSide = Math.max(bitmap.width, bitmap.height);
    const scale = longestSide > maxDimensionPx ? maxDimensionPx / longestSide : 1;
    const nextW = Math.max(1, Math.round(bitmap.width * scale));
    const nextH = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = new OffscreenCanvas(nextW, nextH);
    const ctx = canvas.getContext('2d');
    if (ctx === null) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, nextW, nextH);

    const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const outBytes = new Uint8Array(await outBlob.arrayBuffer());

    canvas.width = 0;
    canvas.height = 0;

    if (outBytes.byteLength >= rawBytes.byteLength) {
      return null;
    }
    return { bytes: outBytes, width: nextW, height: nextH };
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

export async function downsampleEmbeddedImages(
  originalBytes: Uint8Array,
  profile: CompressionProfile,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(originalBytes, {
    updateMetadata: false,
    throwOnInvalidObject: false,
  });

  const maxDimensionPx = targetMaxPixelsForDpi(profile.targetDpi);
  const indirectObjects = doc.context.enumerateIndirectObjects();
  let modifiedAnyImage = false;

  for (const [ref, obj] of indirectObjects) {
    if (!(obj instanceof PDFRawStream)) continue;

    const dict = obj.dict;
    const subtype = dict.get(PDFName.of('Subtype'));
    if (subtype !== PDFName.of('Image')) continue;
    if (dict.has(PDFName.of('SMask')) || dict.has(PDFName.of('Mask'))) continue;

    const filter = dict.get(PDFName.of('Filter'));
    if (filter !== PDFName.of('DCTDecode')) continue;

    const rawContents = obj.contents;
    if (rawContents.byteLength < MIN_IMAGE_BYTES_TO_RECOMPRESS) continue;

    const reencoded = await reencodeJpegBytes(rawContents, maxDimensionPx, profile.jpegQuality);
    if (reencoded === null) continue;

    dict.set(PDFName.of('Width'), PDFNumber.of(reencoded.width));
    dict.set(PDFName.of('Height'), PDFNumber.of(reencoded.height));
    dict.set(PDFName.of('Length'), PDFNumber.of(reencoded.bytes.byteLength));
    dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
    dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));

    const replacementStream = PDFRawStream.of(dict, reencoded.bytes);
    doc.context.assign(ref, replacementStream);
    modifiedAnyImage = true;
  }

  if (!modifiedAnyImage) {
    return originalBytes;
  }
  return doc.save({ useObjectStreams: true });
}
