import { PdfToolboxDomainError } from '../../errors';
import { clampCanvasDimensions } from '../../utils/securityUtils';
import { loadMuPdfWasm, type MuPdfDocument, type MuPdfWasmRuntime } from './wasmLoader';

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
  renderPageEncoded(
    pageIndex0: number,
    scale: number,
    format: 'image/png' | 'image/jpeg',
    jpegQuality?: number,
    grayscale?: boolean,
  ): RenderedPageEncoded;
  destroy(): void;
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
        const pixmap = page.toPixmap(matrix, mupdf.ColorSpace.DeviceRGB, true, showAnnotations);
        try {
          const width = pixmap.getWidth();
          const height = pixmap.getHeight();
          // Copy out of WASM linear memory before destroying pixmap
          const rgba = new Uint8ClampedArray(pixmap.getPixels());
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

    destroy(): void {
      doc.destroy();
    },
  };
}

/**
 * Encodes an RGBA pixel buffer to JPEG or PNG using OffscreenCanvas (for post-processed pixel buffers
 * such as Invert Dark Slides, Visual Diff, and True Redaction).
 */
export async function encodeRgbaBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'image/jpeg' | 'image/png',
  quality = 0.86,
): Promise<Uint8Array> {
  if (typeof OffscreenCanvas === 'undefined') {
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
