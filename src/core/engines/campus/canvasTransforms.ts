import { PDFDocument, PageSizes } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation, ScannerFilter } from '../../types.campus';
import { clampCanvasDimensions } from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';
import { encodeRgbaBuffer, openMuPdfRasterSession } from '../raster/mupdfRasterizer';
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

export async function executeInvertDarkSlides(
  op: Extract<CampusToolOperation, { readonly tool: 'invert-dark-slides' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(5, 'loading-mupdf-renderer');
  const bytes = getBytes(sourceBuffers, op.documentId);
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const session = await openMuPdfRasterSession(bytes);
  const outDoc = await PDFDocument.create();
  const baseScale = op.dpi / 72;

  try {
    const total = session.numPages;
    const isDarkFlags: boolean[] = [];

    for (let i = 0; i < total; i += 1) {
      if (!op.autoDetectOnlyDark) {
        isDarkFlags.push(true);
      } else {
        const probe = session.renderPageRgba(i, 0.5);
        let lumSum = 0;
        let samples = 0;
        for (let p = 0; p < probe.rgba.length; p += 16) {
          lumSum += 0.299 * (probe.rgba[p] ?? 255) + 0.587 * (probe.rgba[p + 1] ?? 255) + 0.114 * (probe.rgba[p + 2] ?? 255);
          samples += 1;
        }
        isDarkFlags.push((samples > 0 ? lumSum / samples : 255) < 125);
      }
    }

    // Batch-copy untouched light pages as crisp vector PDF pages!
    const keptVectorIndices = isDarkFlags
      .map((dark, idx) => (dark ? -1 : idx))
      .filter((idx) => idx >= 0);
    const copiedVectorPages =
      keptVectorIndices.length > 0 ? await copyPagesClean(outDoc, srcDoc, keptVectorIndices) : [];
    let vectorCursor = 0;

    for (let i = 0; i < total; i += 1) {
      if (isDarkFlags[i] !== true) {
        const vecPage = copiedVectorPages[vectorCursor];
        vectorCursor += 1;
        if (vecPage !== undefined) outDoc.addPage(vecPage);
      } else {
        const rendered = session.renderPageRgba(i, baseScale);
        const data = rendered.rgba;
        for (let p = 0; p < data.length; p += 4) {
          data[p] = 255 - (data[p] ?? 0);
          data[p + 1] = 255 - (data[p + 1] ?? 0);
          data[p + 2] = 255 - (data[p + 2] ?? 0);
        }
        const jpgBytes = await encodeRgbaBuffer(data, rendered.width, rendered.height, 'image/jpeg', 0.86);
        const embedded = await outDoc.embedJpg(jpgBytes);
        const outPage = outDoc.addPage([rendered.pageWidthPt, rendered.pageHeightPt]);
        outPage.drawImage(embedded, { x: 0, y: 0, width: rendered.pageWidthPt, height: rendered.pageHeightPt });
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, total)) * 80), 'inverting-slides');
    }
  } finally {
    session.destroy();
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeAutoCrop(
  op: Extract<CampusToolOperation, { readonly tool: 'auto-crop' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const bytes = getBytes(sourceBuffers, op.documentId);
  const pdfLibDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const session = await openMuPdfRasterSession(bytes);

  try {
    const pages = pdfLibDoc.getPages();
    const threshold = Math.min(254, Math.max(180, op.whiteThreshold));
    const pad = Math.max(0, op.paddingPt);
    const detectedBoxes: ({ readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null)[] = [];

    for (let i = 0; i < pages.length; i += 1) {
      const libPage = pages[i];
      if (libPage === undefined) { detectedBoxes.push(null); continue; }
      const rendered = session.renderPageRgba(i, 1);
      const { width: w, height: h, rgba: data } = rendered;

      let minX = w; let minY = h; let maxX = 0; let maxY = 0;
      for (let y = 0; y < h; y += 2) {
        for (let x = 0; x < w; x += 2) {
          const idx = (y * w + x) * 4;
          if ((data[idx] ?? 255) < threshold || (data[idx + 1] ?? 255) < threshold || (data[idx + 2] ?? 255) < threshold) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (maxX > minX && maxY > minY) {
        const baseBox = libPage.getCropBox();
        const scaleX = baseBox.width / Math.max(1, w);
        const scaleY = baseBox.height / Math.max(1, h);

        const leftRel = Math.max(0, minX * scaleX - pad);
        const rightRel = Math.min(baseBox.width, maxX * scaleX + pad);
        const topRel = Math.max(0, minY * scaleY - pad);
        const bottomRel = Math.min(baseBox.height, maxY * scaleY + pad);

        detectedBoxes.push({
          x: baseBox.x + leftRel,
          y: baseBox.y + Math.max(0, baseBox.height - bottomRel),
          w: Math.max(36, rightRel - leftRel),
          h: Math.max(36, bottomRel - topRel),
        });
      } else {
        detectedBoxes.push(null);
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, pages.length)) * 75), 'auto-cropping');
    }

    // L9: Optional uniform union crop across all pages so lecture packs never jump sizes on tablets
    if (op.uniformCropAllPages === true) {
      const valid = detectedBoxes.filter((b): b is { readonly x: number; readonly y: number; readonly w: number; readonly h: number } => b !== null);
      if (valid.length > 0) {
        const unionX = Math.min(...valid.map((b) => b.x));
        const unionY = Math.min(...valid.map((b) => b.y));
        const unionRight = Math.max(...valid.map((b) => b.x + b.w));
        const unionTop = Math.max(...valid.map((b) => b.y + b.h));
        const unionW = Math.max(36, unionRight - unionX);
        const unionH = Math.max(36, unionTop - unionY);
        for (const libPage of pages) {
          libPage.setCropBox(unionX, unionY, unionW, unionH);
          libPage.setMediaBox(unionX, unionY, unionW, unionH);
        }
      }
    } else {
      for (let i = 0; i < pages.length; i += 1) {
        const libPage = pages[i];
        const box = detectedBoxes[i];
        if (libPage !== undefined && box !== null && box !== undefined) {
          libPage.setCropBox(box.x, box.y, box.w, box.h);
          libPage.setMediaBox(box.x, box.y, box.w, box.h);
        }
      }
    }
  } finally {
    session.destroy();
  }

  const saved = await savePdfClean(pdfLibDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

function applyScannerPixelFilter(data: Uint8ClampedArray, filter: ScannerFilter): void {
  if (filter === 'original') return;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 255; const g = data[i + 1] ?? 255; const b = data[i + 2] ?? 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (filter === 'bw-crisp') {
      const val = lum > 158 ? 255 : lum < 92 ? 0 : Math.round(((lum - 92) / 66) * 255);
      data[i] = val; data[i + 1] = val; data[i + 2] = val;
    } else if (filter === 'high-contrast') {
      data[i] = Math.min(255, Math.max(0, Math.round((r - 128) * 1.45 + 138)));
      data[i + 1] = Math.min(255, Math.max(0, Math.round((g - 128) * 1.45 + 138)));
      data[i + 2] = Math.min(255, Math.max(0, Math.round((b - 128) * 1.45 + 138)));
    } else if (lum > 175) {
      data[i] = 255; data[i + 1] = 255; data[i + 2] = 255;
    } else {
      data[i] = Math.max(0, Math.round(r * 0.85));
      data[i + 1] = Math.max(0, Math.round(g * 0.85));
      data[i + 2] = Math.max(0, Math.round(b * 0.85));
    }
  }
}

export async function executeCameraScanner(
  op: Extract<CampusToolOperation, { readonly tool: 'camera-scanner' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (op.frames.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No scanned photos provided.');
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable.');
  }

  const outDoc = await PDFDocument.create();
  for (let i = 0; i < op.frames.length; i += 1) {
    const frame = op.frames[i];
    if (frame === undefined) continue;
    const blob = new Blob([frame.buffer], { type: frame.mimeType });
    const bitmap = await createImageBitmap(blob);
    try {
      const inset = Math.min(0.2, Math.max(0, frame.cropInsetRatio));
      const sx = Math.round(bitmap.width * inset);
      const sy = Math.round(bitmap.height * inset);
      const sw = Math.max(1, Math.round(bitmap.width * (1 - inset * 2)));
      const sh = Math.max(1, Math.round(bitmap.height * (1 - inset * 2)));
      const clamped = clampCanvasDimensions(sw, sh);

      const canvas = new OffscreenCanvas(clamped.width, clamped.height);
      const ctx = canvas.getContext('2d');
      if (ctx === null) continue;

      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, clamped.width, clamped.height);
      if (frame.filter !== 'original') {
        const imgData = ctx.getImageData(0, 0, clamped.width, clamped.height);
        applyScannerPixelFilter(imgData.data, frame.filter);
        ctx.putImageData(imgData, 0, 0);
      }

      const jpgBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
      const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      canvas.width = 0; canvas.height = 0;

      const embedded = await outDoc.embedJpg(jpgBytes);
      let pageW = embedded.width;
      let pageH = embedded.height;
      if (op.paperSize !== 'FIT') {
        const base = op.paperSize === 'A4' ? PageSizes.A4 : PageSizes.Letter;
        const landscape = embedded.width > embedded.height;
        pageW = landscape ? base[1] : base[0];
        pageH = landscape ? base[0] : base[1];
      }

      const page = outDoc.addPage([pageW, pageH]);
      const margin = op.paperSize === 'FIT' ? 0 : 18;
      const scale = Math.min((pageW - margin * 2) / embedded.width, (pageH - margin * 2) / embedded.height);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      page.drawImage(embedded, { x: (pageW - drawW) / 2, y: (pageH - drawH) / 2, width: drawW, height: drawH });
    } finally {
      bitmap.close();
    }
    onProgress(10 + Math.round(((i + 1) / op.frames.length) * 85), 'enhancing-scans');
  }

  const saved = await savePdfClean(outDoc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

export async function executeRemoveBlankPages(
  op: Extract<CampusToolOperation, { readonly tool: 'remove-blank-pages' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly removedPages: readonly number[] }> {
  const bytes = getBytes(sourceBuffers, op.documentId);
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const session = await openMuPdfRasterSession(bytes);
  const keptIndices: number[] = [];
  const removedPages: number[] = [];

  try {
    const total = session.numPages;
    for (let i = 0; i < total; i += 1) {
      const rendered = session.renderPageRgba(i, 0.5);
      const data = rendered.rgba;
      const totalPixels = rendered.width * rendered.height;

      // Measure each page's own background luminance (median/mode bin) so grey scanned blanks are detected
      // while sparse title pages ("Chapter 2") with high-contrast dark ink are preserved!
      const hist = new Uint32Array(256);
      for (let p = 0; p < data.length; p += 4) {
        const lum = Math.round(0.299 * (data[p] ?? 255) + 0.587 * (data[p + 1] ?? 255) + 0.114 * (data[p + 2] ?? 255));
        hist[lum] = (hist[lum] ?? 0) + 1;
      }
      let bgLum = 255;
      let maxCount = 0;
      for (let l = 180; l <= 255; l += 1) {
        const c = hist[l] ?? 0;
        if (c > maxCount) {
          maxCount = c;
          bgLum = l;
        }
      }

      // Count pixels significantly darker than the page's own background (ink threshold = 32 levels below bg)
      let inkPixels = 0;
      const inkCutoff = Math.max(0, bgLum - 32);
      for (let p = 0; p < data.length; p += 4) {
        const lum = 0.299 * (data[p] ?? 255) + 0.587 * (data[p + 1] ?? 255) + 0.114 * (data[p + 2] ?? 255);
        if (lum < inkCutoff) inkPixels += 1;
      }

      const blankRatio = totalPixels > 0 ? 1 - inkPixels / totalPixels : 1;
      if (blankRatio >= op.whiteRatioThreshold && inkPixels < 25) {
        removedPages.push(i + 1);
      } else {
        keptIndices.push(i);
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, total)) * 75), 'detecting-blank-pages');
    }
  } finally {
    session.destroy();
  }

  if (keptIndices.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'All pages appeared blank at this threshold.');
  }

  // B2: Remove blank pages IN PLACE on srcDoc so bookmarks, metadata, forms & page labels are preserved!
  for (let i = removedPages.length - 1; i >= 0; i -= 1) {
    const p1 = removedPages[i];
    if (p1 !== undefined) srcDoc.removePage(p1 - 1);
  }
  const saved = await savePdfClean(srcDoc);
  onProgress(100, 'done');
  return {
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
    removedPages,
  };
}

/**
 * Suggestion #64: Estimates small scan tilt angle in degrees (-6° to +6°)
 * by maximizing row-sum variance of dark ink pixels across candidate shear angles.
 */
export function estimateScanSkewAngleDeg(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  if (width < 16 || height < 16) return 0;
  const stepX = Math.max(1, Math.floor(width / 120));
  const stepY = Math.max(1, Math.floor(height / 120));
  const cx = width / 2;
  const cy = height / 2;

  let bestAngle = 0;
  let bestVariance = -1;

  for (let deg = -6; deg <= 6; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const tanA = Math.tan(rad);
    const rowBins = new Float64Array(height);

    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const idx = (y * width + x) * 4;
        const lum = 0.299 * (rgba[idx] ?? 255) + 0.587 * (rgba[idx + 1] ?? 255) + 0.114 * (rgba[idx + 2] ?? 255);
        if (lum < 165) {
          const rotY = cy + (y - cy) + (x - cx) * tanA;
          const y0 = Math.floor(rotY);
          const frac = rotY - y0;
          if (y0 >= 0 && y0 < height) {
            rowBins[y0] = (rowBins[y0] ?? 0) + (1 - frac);
          }
          if (y0 + 1 >= 0 && y0 + 1 < height) {
            rowBins[y0 + 1] = (rowBins[y0 + 1] ?? 0) + frac;
          }
        }
      }
    }

    let mean = 0;
    for (let i = 0; i < height; i += 1) mean += rowBins[i] ?? 0;
    mean /= height;
    let variance = 0;
    for (let i = 0; i < height; i += 1) {
      const diff = (rowBins[i] ?? 0) - mean;
      variance += diff * diff;
    }
    if (
      variance > bestVariance + 1e-6 ||
      (Math.abs(variance - bestVariance) <= 1e-6 && Math.abs(deg) < Math.abs(bestAngle))
    ) {
      bestVariance = variance;
      bestAngle = deg;
    }
  }

  return Number(bestAngle.toFixed(1));
}

/**
 * Suggestion #64: Levels uneven lighting shadows using a coarse local paper-background grid,
 * whitens gray phone-photo paper, and preserves crisp dark ink text.
 */
export function applyShadowRemovalAndWhitenRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  whiteLiftStrength = 0.85,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  if (width <= 0 || height <= 0) return out;

  const gridCols = Math.max(1, Math.min(12, Math.round(width / 48)));
  const gridRows = Math.max(1, Math.min(16, Math.round(height / 48)));
  const cellW = width / gridCols;
  const cellH = height / gridRows;
  const bgEst = new Float32Array(gridCols * gridRows);

  for (let gr = 0; gr < gridRows; gr += 1) {
    for (let gc = 0; gc < gridCols; gc += 1) {
      const x0 = Math.floor(gc * cellW);
      const x1 = Math.min(width, Math.ceil((gc + 1) * cellW));
      const y0 = Math.floor(gr * cellH);
      const y1 = Math.min(height, Math.ceil((gr + 1) * cellH));
      let maxLum = 140;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * width + x) * 4;
          const lum = 0.299 * (rgba[i] ?? 255) + 0.587 * (rgba[i + 1] ?? 255) + 0.114 * (rgba[i + 2] ?? 255);
          if (lum > maxLum) maxLum = lum;
        }
      }
      bgEst[gr * gridCols + gc] = Math.max(110, maxLum);
    }
  }

  const strength = Math.max(0.2, Math.min(1, whiteLiftStrength));
  for (let y = 0; y < height; y += 1) {
    const gr = Math.min(gridRows - 1, Math.floor(y / cellH));
    for (let x = 0; x < width; x += 1) {
      const gc = Math.min(gridCols - 1, Math.floor(x / cellW));
      const localBg = bgEst[gr * gridCols + gc] ?? 230;
      const gain = 1 + ((255 / localBg) - 1) * strength;
      const i = (y * width + x) * 4;
      const r = Math.min(255, Math.round((rgba[i] ?? 255) * gain));
      const g = Math.min(255, Math.round((rgba[i + 1] ?? 255) * gain));
      const b = Math.min(255, Math.round((rgba[i + 2] ?? 255) * gain));
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 236) {
        out[i] = 255;
        out[i + 1] = 255;
        out[i + 2] = 255;
      } else {
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
      }
      out[i + 3] = 255;
    }
  }

  return out;
}
