import { zipSync, type Zippable } from 'fflate';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact, ToolOperation } from '../../types';
import type { ProgressCallback } from './structuralEngine';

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

function toIndependentArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function executePdfToImages(
  op: Extract<ToolOperation, { readonly tool: 'pdf-to-images' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  const rawBuffer = sourceBuffers[op.documentId];
  if (rawBuffer === undefined) {
    throw new PdfToolboxDomainError(
      'UNKNOWN_PROCESSING_ERROR',
      `Missing source buffer for document: ${op.documentId}`,
    );
  }

  onProgress(5, 'loading-pdfjs-renderer');
  const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModule;
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(rawBuffer),
    useWorkerFetch: false,
  }).promise;

  try {
    const totalPages = doc.numPages;
    const targetIndices =
      op.pageIndices !== undefined && op.pageIndices.length > 0
        ? op.pageIndices.filter((idx) => idx >= 0 && idx < totalPages)
        : Array.from({ length: totalPages }, (_, idx) => idx);

    if (targetIndices.length === 0) {
      throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No valid pages to render.');
    }

    const scale = op.dpi / 72;
    const ext = op.format === 'image/png' ? 'png' : 'jpg';
    const produced: { readonly name: string; readonly bytes: Uint8Array }[] = [];

    for (let i = 0; i < targetIndices.length; i += 1) {
      const pageIdx = targetIndices[i];
      if (pageIdx === undefined) continue;

      const page = await doc.getPage(pageIdx + 1);
      try {
        const viewport = page.getViewport({ scale });
        const canvas = new OffscreenCanvas(
          Math.max(1, Math.ceil(viewport.width)),
          Math.max(1, Math.ceil(viewport.height)),
        );
        const ctx = canvas.getContext('2d');
        if (ctx === null) {
          throw new PdfToolboxDomainError(
            'UNKNOWN_PROCESSING_ERROR',
            'Unable to create OffscreenCanvas 2D context.',
          );
        }

        if (op.format === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        await page.render({ canvasContext: ctx, viewport }).promise;
        const blob = await canvas.convertToBlob({
          type: op.format,
          ...(op.format === 'image/jpeg' ? { quality: op.quality } : {}),
        });
        const bytes = new Uint8Array(await blob.arrayBuffer());

        canvas.width = 0;
        canvas.height = 0;

        const numLabel = String(pageIdx + 1).padStart(3, '0');
        produced.push({
          name: `${op.outputBaseName}_page_${numLabel}.${ext}`,
          bytes,
        });
      } finally {
        page.cleanup();
      }

      onProgress(10 + Math.round(((i + 1) / targetIndices.length) * 80), 'rendering-pages');
    }

    if (op.outputAsZip && produced.length > 1) {
      onProgress(95, 'archiving-zip');
      const zipInput: Zippable = {};
      for (const file of produced) {
        zipInput[file.name] = [file.bytes, { level: 0 }];
      }
      const zipBytes = zipSync(zipInput);
      onProgress(100, 'done');
      return [
        {
          fileName: `${op.outputBaseName}.zip`,
          mimeType: 'application/zip',
          byteLength: zipBytes.byteLength,
          buffer: toIndependentArrayBuffer(zipBytes),
        },
      ];
    }

    onProgress(100, 'done');
    return produced.map((file) => ({
      fileName: file.name,
      mimeType: op.format,
      byteLength: file.bytes.byteLength,
      buffer: toIndependentArrayBuffer(file.bytes),
    }));
  } finally {
    await doc.destroy();
  }
}
