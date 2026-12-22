import type { DocumentId, PageReference } from '../types';
import { clampCanvasDimensions } from '../utils/securityUtils';
import { openLocalPdfJsDocument, type PdfJsDocument } from './pdfjsLoader';

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

export class PdfThumbnailRenderer {
  private readonly openDocs = new Map<DocumentId, Promise<PdfJsDocument>>();

  public async renderPageBitmap(
    pageRef: PageReference,
    loadBuffer: (id: DocumentId) => Promise<ArrayBuffer>,
    signal: AbortSignal,
    targetWidthPx = 170,
  ): Promise<ImageBitmap> {
    if (isAborted(signal)) {
      throw new DOMException('Thumbnail render aborted', 'AbortError');
    }

    const pdfDoc = await this.getOrOpenDocument(pageRef.documentId, loadBuffer);
    if (isAborted(signal)) {
      throw new DOMException('Thumbnail render aborted', 'AbortError');
    }

    const page = await pdfDoc.getPage(pageRef.sourcePageIndex + 1);
    try {
      // `rotation` replaces the page's own rotation, so add the two: phone scans and landscape
      // pages often carry one, and leaving it out showed them lying on their side.
      const rotation = (page.rotate + pageRef.rotation) % 360;
      const baseViewport = page.getViewport({ scale: 1, rotation });
      const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
      const scale = (targetWidthPx * dpr) / Math.max(1, baseViewport.width);
      const rawViewport = page.getViewport({ scale, rotation });
      const clamped = clampCanvasDimensions(rawViewport.width, rawViewport.height);
      const viewport = clamped.scaleFactor < 1 ? page.getViewport({ scale: scale * clamped.scaleFactor, rotation }) : rawViewport;

      const canvas = document.createElement('canvas');
      canvas.width = clamped.width;
      canvas.height = clamped.height;

      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx === null) {
        throw new Error('Failed to create 2D context for thumbnail rendering.');
      }

      ctx.direction = 'ltr';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const renderTask = page.render({ canvasContext: ctx, viewport });
      const onAbort = (): void => {
        renderTask.cancel();
      };
      signal.addEventListener('abort', onAbort, { once: true });

      try {
        await renderTask.promise;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }

      if (isAborted(signal)) {
        canvas.width = 0;
        canvas.height = 0;
        throw new DOMException('Thumbnail render aborted', 'AbortError');
      }

      const bitmap = await createImageBitmap(canvas);
      canvas.width = 0;
      canvas.height = 0;
      return bitmap;
    } finally {
      page.cleanup();
    }
  }

  public async closeDocument(docId: DocumentId): Promise<void> {
    const existing = this.openDocs.get(docId);
    if (existing !== undefined) {
      this.openDocs.delete(docId);
      try {
        const doc = await existing;
        await doc.destroy();
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  public async closeAll(): Promise<void> {
    const ids = Array.from(this.openDocs.keys());
    await Promise.all(ids.map((id) => this.closeDocument(id)));
  }

  private getOrOpenDocument(
    docId: DocumentId,
    loadBuffer: (id: DocumentId) => Promise<ArrayBuffer>,
  ): Promise<PdfJsDocument> {
    const existing = this.openDocs.get(docId);
    if (existing !== undefined) return existing;

    const promise = (async () => {
      const buffer = await loadBuffer(docId);
      return await openLocalPdfJsDocument(new Uint8Array(buffer));
    })();

    this.openDocs.set(docId, promise);
    return promise;
  }
}
