import { zlibSync } from 'fflate';
import { PdfToolboxDomainError } from '../../errors';
import { clampCanvasDimensions } from '../../utils/securityUtils';
import { loadMuPdfWasm, type MuPdfDocument, type MuPdfWasmRuntime } from '../wasm/wasmLoader';

export interface RenderedPageRgba {
  readonly width: number;
  readonly height: number;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly rgba: Uint8ClampedArray;
}

export interface RenderedPageEncoded {
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly bytes: Uint8Array;
}

export interface MuPdfRasterSession {
  readonly numPages: number;
  renderPageRgba(pageIndex0: number, scale: number, showAnnotations?: boolean): RenderedPageRgba;
  renderPageSvg(pageIndex0: number): string;
  renderPageEncoded(
    pageIndex0: number,
    scale: number,
    format: 'image/png' | 'image/jpeg',
    jpegQuality?: number,
    grayscale?: boolean,
  ): RenderedPageEncoded;
  destroy(): void;
}

/**
 * Converts MuPDF pixmap bytes (3-channel RGB from alpha=false, or 4-channel RGBA)
 * into an opaque RGBA buffer composited onto white paper (255, 255, 255, 255).
 * Prevents transparent paper from reading as black (0, 0, 0, 0) in pixel-checking tools.
 */
export function normalizeMuPdfPixelsToOpaqueRgba(
  rawPixels: Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const pixelCount = Math.max(0, width * height);
  const rgba = new Uint8ClampedArray(pixelCount * 4);

  if (rawPixels.length >= pixelCount * 4) {
    // Composite RGBA over white paper so alpha=0 becomes opaque white (255, 255, 255, 255)
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = i * 4;
      const r = rawPixels[idx] ?? 0;
      const g = rawPixels[idx + 1] ?? 0;
      const b = rawPixels[idx + 2] ?? 0;
      const a = rawPixels[idx + 3] ?? 255;
      if (a === 255) {
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      } else if (a === 0) {
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = 255;
      } else {
        const inv = 255 - a;
        rgba[idx] = Math.round((r * a + 255 * inv) / 255);
        rgba[idx + 1] = Math.round((g * a + 255 * inv) / 255);
        rgba[idx + 2] = Math.round((b * a + 255 * inv) / 255);
        rgba[idx + 3] = 255;
      }
    }
    return rgba;
  }

  // Standard 3-channel RGB from alpha = false (MuPDF already cleared paper to opaque white)
  for (let i = 0; i < pixelCount; i += 1) {
    const src = i * 3;
    const dst = i * 4;
    rgba[dst] = rawPixels[src] ?? 255;
    rgba[dst + 1] = rawPixels[src + 1] ?? 255;
    rgba[dst + 2] = rawPixels[src + 2] ?? 255;
    rgba[dst + 3] = 255;
  }
  return rgba;
}

export async function openMuPdfRasterSession(bytes: Uint8Array): Promise<MuPdfRasterSession> {
  const mupdf: MuPdfWasmRuntime = await loadMuPdfWasm();
  const doc: MuPdfDocument = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  const numPages = doc.countPages();

  const computeEffectiveScale = (
    pageWidthPt: number,
    pageHeightPt: number,
    requestedScale: number,
  ): number => {
    const clamped = clampCanvasDimensions(pageWidthPt * requestedScale, pageHeightPt * requestedScale);
    return clamped.scaleFactor < 1 ? requestedScale * clamped.scaleFactor : requestedScale;
  };

  return {
    numPages,

    renderPageRgba(pageIndex0: number, scale: number, showAnnotations = true): RenderedPageRgba {
      const page = doc.loadPage(pageIndex0);
      try {
        const [x0, y0, x1, y1] = page.getBounds();
        const pageWidthPt = Math.max(1, x1 - x0);
        const pageHeightPt = Math.max(1, y1 - y0);
        const effectiveScale = computeEffectiveScale(pageWidthPt, pageHeightPt, scale);
        const matrix = mupdf.Matrix.scale(effectiveScale, effectiveScale);
        // Critical 1: alpha = false so empty paper renders as opaque white (255, 255, 255)
        const pixmap = page.toPixmap(matrix, mupdf.ColorSpace.DeviceRGB, false, showAnnotations);
        try {
          const width = pixmap.getWidth();
          const height = pixmap.getHeight();
          const rgba = normalizeMuPdfPixelsToOpaqueRgba(pixmap.getPixels(), width, height);
          return { width, height, pageWidthPt, pageHeightPt, rgba };
        } finally {
          pixmap.destroy();
        }
      } finally {
        page.destroy();
      }
    },

    renderPageEncoded(
      pageIndex0: number,
      scale: number,
      format: 'image/png' | 'image/jpeg',
      jpegQuality = 0.88,
      grayscale = false,
    ): RenderedPageEncoded {
      const page = doc.loadPage(pageIndex0);
      try {
        const [x0, y0, x1, y1] = page.getBounds();
        const pageWidthPt = Math.max(1, x1 - x0);
        const pageHeightPt = Math.max(1, y1 - y0);
        const effectiveScale = computeEffectiveScale(pageWidthPt, pageHeightPt, scale);
        const matrix = mupdf.Matrix.scale(effectiveScale, effectiveScale);
        const cs = grayscale ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;
        const pixmap = page.toPixmap(matrix, cs, false, true);
        try {
          const raw =
            format === 'image/png'
              ? pixmap.asPNG()
              : pixmap.asJPEG(Math.max(20, Math.min(100, Math.round(jpegQuality * 100))), false);
          return {
            pageWidthPt,
            pageHeightPt,
            bytes: new Uint8Array(raw),
          };
        } finally {
          pixmap.destroy();
        }
      } finally {
        page.destroy();
      }
    },

    renderPageSvg(pageIndex0: number): string {
      const page = doc.loadPage(pageIndex0);
      try {
        const bounds = page.getBounds();
        if (
          mupdf.Buffer !== undefined &&
          mupdf.DocumentWriter !== undefined &&
          typeof page.run === 'function'
        ) {
          const buf = new mupdf.Buffer();
          const writer = new mupdf.DocumentWriter(buf, 'svg', '');
          try {
            const dev = writer.beginPage(bounds);
            page.run(dev, mupdf.Matrix.identity ?? [1, 0, 0, 1, 0, 0]);
            writer.endPage();
            writer.close();
            return new TextDecoder('utf-8').decode(buf.asUint8Array());
          } finally {
            buf.destroy();
          }
        }
        const pageW = Math.max(1, bounds[2] - bounds[0]);
        const pageH = Math.max(1, bounds[3] - bounds[1]);
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${String(pageW)}pt" height="${String(pageH)}pt" viewBox="0 0 ${String(pageW)} ${String(pageH)}"></svg>`;
      } finally {
        page.destroy();
      }
    },

    destroy(): void {
      doc.destroy();
    },
  };
}

const PNG_CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function pngCrc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = (PNG_CRC32_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type4: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type4.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, pngCrc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

/**
 * Pure-JS RGBA -> PNG encoder fallback using fflate zlibSync so true pixel redaction
 * works identically in Node/Vitest and headless runtimes without OffscreenCanvas.
 */
function encodeRgbaToPngPure(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // Filter type 0 (None)
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIhdr = makePngChunk('IHDR', ihdr);
  const cIdat = makePngChunk('IDAT', zlibSync(raw, { level: 3 }));
  const cIend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  let offset = 0;
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

export async function encodeRgbaBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'image/jpeg' | 'image/png',
  quality = 0.86,
): Promise<Uint8Array> {
  if (typeof OffscreenCanvas === 'undefined') {
    if (format === 'image/png') {
      return encodeRgbaToPngPure(rgba, width, height);
    }
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable.');
  }
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', '2D context unavailable.');
  }
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  const blob = await canvas.convertToBlob({
    type: format,
    ...(format === 'image/jpeg' ? { quality } : {}),
  });
  const out = new Uint8Array(await blob.arrayBuffer());
  canvas.width = 0;
  canvas.height = 0;
  return out;
}
