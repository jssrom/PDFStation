import type { DocumentId, PageReference } from '../types';

interface PdfJsViewport {
  readonly width: number;
  readonly height: number;
}

interface PdfJsPage {
  getViewport(params: { readonly scale: number; readonly rotation?: number }): PdfJsViewport;
  render(params: {
    readonly canvasContext: CanvasRenderingContext2D;
    readonly viewport: PdfJsViewport;
  }): { readonly promise: Promise<void>; cancel(): void };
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
      const baseViewport = page.getViewport({ scale: 1, rotation: pageRef.rotation });
      const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
      const scale = (targetWidthPx * dpr) / Math.max(1, baseViewport.width);
      const viewport = page.getViewport({ scale, rotation: pageRef.rotation });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (ctx === null) {
        throw new Error('Failed to create 2D context for thumbnail rendering.');
      }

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
      const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModule;
      const buffer = await loadBuffer(docId);
      return pdfjs.getDocument({
        data: new Uint8Array(buffer.slice(0)),
        useWorkerFetch: false,
      }).promise;
    })();

    this.openDocs.set(docId, promise);
    return promise;
  }
}
