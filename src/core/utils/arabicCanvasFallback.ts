import type { PDFDocument, PDFImage, PDFPage } from 'pdf-lib';

export interface CanvasArabicTextOptions {
  readonly fontSizePt: number;
  readonly colorHex: string;
  readonly bold?: boolean;
  readonly maxWidthPt?: number;
  readonly opacity?: number;
}

export interface RenderedArabicOverlay {
  readonly image: PDFImage;
  readonly widthPt: number;
  readonly heightPt: number;
}

const IMAGE_CACHE_BY_DOC = new WeakMap<PDFDocument, Map<string, RenderedArabicOverlay>>();

function getDocCache(doc: PDFDocument): Map<string, RenderedArabicOverlay> {
  let cache = IMAGE_CACHE_BY_DOC.get(doc);
  if (cache === undefined) {
    cache = new Map<string, RenderedArabicOverlay>();
    IMAGE_CACHE_BY_DOC.set(doc, cache);
  }
  return cache;
}

/**
 * Renders Arabic / BiDi text into a crisp 4x-supersampled transparent PNG via OffscreenCanvas
 * using the device's native OS Arabic shaping & fonts (zero uploads, 100% offline).
 * Cached per PDFDocument so multi-page titles or repeated letters embed only a single PNG.
 * Returns null safely in headless environments where OffscreenCanvas is unavailable.
 */
export async function embedArabicTextOverlay(
  doc: PDFDocument,
  text: string,
  options: CanvasArabicTextOptions,
): Promise<RenderedArabicOverlay | null> {
  const trimmed = text.trim();
  if (trimmed.length === 0 || typeof OffscreenCanvas === 'undefined') return null;

  const scale = 4; // ~288 DPI crispness for print & screen
  const weight = options.bold === true ? '700' : '400';
  const fontStack = '"Segoe UI", "Geeza Pro", "Tahoma", "Noto Sans Arabic", Arial, sans-serif';
  const cacheKey = `${trimmed}|${String(options.fontSizePt)}|${options.colorHex}|${weight}|${String(options.maxWidthPt ?? 0)}`;
  const cache = getDocCache(doc);
  const existing = cache.get(cacheKey);
  if (existing !== undefined) return existing;

  const fontPx = Math.max(8, options.fontSizePt) * scale;
  const fontSpec = `${weight} ${String(fontPx)}px ${fontStack}`;

  const probeCanvas = new OffscreenCanvas(16, 16);
  const probeCtx = probeCanvas.getContext('2d');
  if (probeCtx === null) return null;
  probeCtx.font = fontSpec;
  const metrics = probeCtx.measureText(trimmed);

  const padX = Math.ceil(fontPx * 0.25);
  const padY = Math.ceil(fontPx * 0.45);
  const rawWidthPx = Math.max(4, Math.ceil(metrics.width) + padX * 2);
  const maxWidthPx =
    options.maxWidthPt !== undefined && options.maxWidthPt > 0
      ? Math.max(32, Math.floor(options.maxWidthPt * scale))
      : rawWidthPx;
  const canvasW = Math.min(4096, Math.min(rawWidthPx, maxWidthPx));
  const canvasH = Math.min(1024, Math.max(16, Math.ceil(fontPx * 1.45) + padY));

  const canvas = new OffscreenCanvas(canvasW, canvasH);
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;

  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.font = fontSpec;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = options.colorHex;
  ctx.fillText(trimmed, canvasW - padX, canvasH / 2, Math.max(16, canvasW - padX * 2));

  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const pngBytes = new Uint8Array(await blob.arrayBuffer());
  canvas.width = 0;
  canvas.height = 0;

  const image = await doc.embedPng(pngBytes);
  const result: RenderedArabicOverlay = {
    image,
    widthPt: canvasW / scale,
    heightPt: canvasH / scale,
  };
  cache.set(cacheKey, result);
  return result;
}

/**
 * Draws an embedded Arabic PNG overlay aligned cleanly on a PDF page.
 * Returns true if drawn via canvas fallback, or false if OffscreenCanvas is unavailable.
 */
export async function drawArabicCanvasFallback(
  doc: PDFDocument,
  page: PDFPage,
  text: string,
  params: {
    readonly align: 'right' | 'left' | 'center';
    readonly anchorX: number; // right edge if align='right', left edge if 'left', center if 'center'
    readonly baselineY: number;
    readonly fontSizePt: number;
    readonly colorHex: string;
    readonly bold?: boolean;
    readonly maxWidthPt?: number;
    readonly opacity?: number;
  },
): Promise<boolean> {
  const overlay = await embedArabicTextOverlay(doc, text, {
    fontSizePt: params.fontSizePt,
    colorHex: params.colorHex,
    ...(params.bold !== undefined ? { bold: params.bold } : {}),
    ...(params.maxWidthPt !== undefined ? { maxWidthPt: params.maxWidthPt } : {}),
    ...(params.opacity !== undefined ? { opacity: params.opacity } : {}),
  });
  if (overlay === null) return false;

  const x =
    params.align === 'right'
      ? params.anchorX - overlay.widthPt
      : params.align === 'center'
        ? params.anchorX - overlay.widthPt / 2
        : params.anchorX;
  const y = params.baselineY - overlay.heightPt * 0.28;

  page.drawImage(overlay.image, {
    x,
    y,
    width: overlay.widthPt,
    height: overlay.heightPt,
    ...(params.opacity !== undefined ? { opacity: params.opacity } : {}),
  });
  return true;
}
