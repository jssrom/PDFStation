import { PDFDocument, PageSizes } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation, ScannerFilter } from '../../types.campus';
import type { ProgressCallback } from '../structural/structuralEngine';

interface PdfJsViewport {
  readonly width: number;
  readonly height: number;
}

interface PdfJsPage {
  getViewport(params: { readonly scale: number }): PdfJsViewport;
  render(params: {
    readonly canvasContext: OffscreenCanvasRenderingContext2D;
    readonly viewport: PdfJsViewport;
  }): { readonly promise: Promise<void> };
  cleanup(): void;
}

interface PdfJsDocument {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPage>;
  destroy(): Promise<void>;
}

interface PdfJsModule {
  getDocument(src: { readonly data: Uint8Array; readonly useWorkerFetch: boolean }): {
    readonly promise: Promise<PdfJsDocument>;
  };
}

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getBytes(
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  docId: DocumentId,
): Uint8Array {
  const buf = sourceBuffers[docId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${docId}`);
  }
  return new Uint8Array(buf);
}

async function openPdfJs(bytes: Uint8Array): Promise<PdfJsDocument> {
  const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModule;
  return await pdfjs.getDocument({ data: bytes.slice(0), useWorkerFetch: false }).promise;
}

export async function executeInvertDarkSlides(
  op: Extract<CampusToolOperation, { readonly tool: 'invert-dark-slides' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable.');
  }

  onProgress(5, 'loading-renderer');
  const pdfJsDoc = await openPdfJs(getBytes(sourceBuffers, op.documentId));
  const outDoc = await PDFDocument.create();
  const scale = op.dpi / 72;

  try {
    const total = pdfJsDoc.numPages;
    for (let i = 0; i < total; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale });
        const canvas = new OffscreenCanvas(Math.max(1, Math.ceil(vp.width)), Math.max(1, Math.ceil(vp.height)));
        const ctx = canvas.getContext('2d');
        if (ctx === null) continue;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imgData.data;

        let lumSum = 0;
        let samples = 0;
        for (let p = 0; p < data.length; p += 16) {
          lumSum += 0.299 * (data[p] ?? 255) + 0.587 * (data[p + 1] ?? 255) + 0.114 * (data[p + 2] ?? 255);
          samples += 1;
        }
        const shouldInvert = !op.autoDetectOnlyDark || (samples > 0 ? lumSum / samples : 255) < 125;

        if (shouldInvert) {
          for (let p = 0; p < data.length; p += 4) {
            data[p] = 255 - (data[p] ?? 0);
            data[p + 1] = 255 - (data[p + 1] ?? 0);
            data[p + 2] = 255 - (data[p + 2] ?? 0);
          }
          ctx.putImageData(imgData, 0, 0);
        }

        const jpgBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
        const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
        canvas.width = 0;
        canvas.height = 0;

        const embedded = await outDoc.embedJpg(jpgBytes);
        const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
        outPage.drawImage(embedded, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
      } finally {
        page.cleanup();
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, total)) * 85), 'inverting-slides');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}

export async function executeAutoCrop(
  op: Extract<CampusToolOperation, { readonly tool: 'auto-crop' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable.');
  }

  const bytes = getBytes(sourceBuffers, op.documentId);
  const pdfLibDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pdfJsDoc = await openPdfJs(bytes);

  try {
    const pages = pdfLibDoc.getPages();
    const threshold = Math.min(254, Math.max(180, op.whiteThreshold));

    for (let i = 0; i < pages.length; i += 1) {
      const libPage = pages[i];
      if (libPage === undefined) continue;
      const jsPage = await pdfJsDoc.getPage(i + 1);
      try {
        const vp = jsPage.getViewport({ scale: 1 });
        const w = Math.max(1, Math.ceil(vp.width));
        const h = Math.max(1, Math.ceil(vp.height));
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d');
        if (ctx === null) continue;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        await jsPage.render({ canvasContext: ctx, viewport: vp }).promise;

        const data = ctx.getImageData(0, 0, w, h).data;
        canvas.width = 0;
        canvas.height = 0;

        let minX = w;
        let minY = h;
        let maxX = 0;
        let maxY = 0;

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
          const pad = Math.max(0, op.paddingPt);
          const cropX = Math.max(0, minX - pad);
          const cropTop = Math.max(0, minY - pad);
          const cropRight = Math.min(w, maxX + pad);
          const cropBottom = Math.min(h, maxY + pad);
          const pdfY = Math.max(0, h - cropBottom);
          const cropW = Math.max(36, cropRight - cropX);
          const cropH = Math.max(36, cropBottom - cropTop);
          libPage.setCropBox(cropX, pdfY, cropW, cropH);
          libPage.setMediaBox(cropX, pdfY, cropW, cropH);
        }
      } finally {
        jsPage.cleanup();
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, pages.length)) * 85), 'auto-cropping');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  const saved = await pdfLibDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}

function applyScannerPixelFilter(data: Uint8ClampedArray, filter: ScannerFilter): void {
  if (filter === 'original') return;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 255;
    const g = data[i + 1] ?? 255;
    const b = data[i + 2] ?? 255;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (filter === 'bw-crisp') {
      const val = lum > 158 ? 255 : lum < 92 ? 0 : Math.round(((lum - 92) / 66) * 255);
      data[i] = val;
      data[i + 1] = val;
      data[i + 2] = val;
    } else if (filter === 'high-contrast') {
      data[i] = Math.min(255, Math.max(0, Math.round((r - 128) * 1.45 + 138)));
      data[i + 1] = Math.min(255, Math.max(0, Math.round((g - 128) * 1.45 + 138)));
      data[i + 2] = Math.min(255, Math.max(0, Math.round((b - 128) * 1.45 + 138)));
    } else if (lum > 175) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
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
  if (op.frames.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No scanned photos provided.');
  }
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

      const canvas = new OffscreenCanvas(sw, sh);
      const ctx = canvas.getContext('2d');
      if (ctx === null) continue;

      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
      if (frame.filter !== 'original') {
        const imgData = ctx.getImageData(0, 0, sw, sh);
        applyScannerPixelFilter(imgData.data, frame.filter);
        ctx.putImageData(imgData, 0, 0);
      }

      const jpgBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
      const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
      canvas.width = 0;
      canvas.height = 0;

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

  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');
  return [
    {
      fileName: op.outputFileName,
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  ];
}

export async function executeRemoveBlankPages(
  op: Extract<CampusToolOperation, { readonly tool: 'remove-blank-pages' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly removedPages: readonly number[] }> {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable.');
  }

  const bytes = getBytes(sourceBuffers, op.documentId);
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pdfJsDoc = await openPdfJs(bytes);
  const keptIndices: number[] = [];
  const removedPages: number[] = [];

  try {
    const total = pdfJsDoc.numPages;
    for (let i = 0; i < total; i += 1) {
      const jsPage = await pdfJsDoc.getPage(i + 1);
      try {
        const vp = jsPage.getViewport({ scale: 0.4 });
        const w = Math.max(1, Math.ceil(vp.width));
        const h = Math.max(1, Math.ceil(vp.height));
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d');
        if (ctx === null) {
          keptIndices.push(i);
          continue;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        await jsPage.render({ canvasContext: ctx, viewport: vp }).promise;

        const data = ctx.getImageData(0, 0, w, h).data;
        canvas.width = 0;
        canvas.height = 0;

        let whitePixels = 0;
        const totalPixels = w * h;
        for (let p = 0; p < data.length; p += 4) {
          if ((data[p] ?? 255) >= 242 && (data[p + 1] ?? 255) >= 242 && (data[p + 2] ?? 255) >= 242) {
            whitePixels += 1;
          }
        }
        if ((totalPixels > 0 ? whitePixels / totalPixels : 1) >= op.whiteRatioThreshold) {
          removedPages.push(i + 1);
        } else {
          keptIndices.push(i);
        }
      } finally {
        jsPage.cleanup();
      }
      onProgress(10 + Math.round(((i + 1) / Math.max(1, total)) * 75), 'detecting-blank-pages');
    }
  } finally {
    await pdfJsDoc.destroy();
  }

  if (keptIndices.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'All pages appeared blank at this threshold.');
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, keptIndices);
  for (const p of copied) outDoc.addPage(p);
  const saved = await outDoc.save({ useObjectStreams: true });
  onProgress(100, 'done');

  return {
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: 'application/pdf',
        byteLength: saved.byteLength,
        buffer: toIndependentBuffer(saved),
      },
    ],
    removedPages,
  };
}
