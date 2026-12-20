import { zipSync, type Zippable } from 'fflate';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact, ToolOperation } from '../../types';
import { sanitizeZipEntryName } from '../../utils/securityUtils';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import type { ProgressCallback } from './structuralEngine';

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
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing source buffer for document: ${op.documentId}`);
  }

  onProgress(5, 'loading-mupdf-renderer');
  const session = await openMuPdfRasterSession(new Uint8Array(rawBuffer));
  try {
    const totalPages = session.numPages;
    const targetIndices =
      op.pageIndices !== undefined && op.pageIndices.length > 0
        ? op.pageIndices.filter((idx) => idx >= 0 && idx < totalPages)
        : Array.from({ length: totalPages }, (_, idx) => idx);
    if (targetIndices.length === 0) {
      throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No valid pages to render.');
    }

    const baseScale = op.dpi / 72;
    const ext = op.format === 'image/png' ? 'png' : 'jpg';
    const produced: { readonly name: string; readonly bytes: Uint8Array }[] = [];

    for (let i = 0; i < targetIndices.length; i += 1) {
      const pageIdx = targetIndices[i];
      if (pageIdx === undefined) continue;
      const rendered = session.renderPageEncoded(pageIdx, baseScale, op.format, op.quality, false);
      const padDigits = Math.max(3, String(totalPages).length);
      const numLabel = String(pageIdx + 1).padStart(padDigits, '0');
      produced.push({
        name: sanitizeZipEntryName(`${op.outputBaseName}_page_${numLabel}.${ext}`),
        bytes: rendered.bytes,
      });
      onProgress(10 + Math.round(((i + 1) / targetIndices.length) * 80), 'rendering-pages');
    }

    if ((op.outputAsZip || produced.length > 25) && produced.length > 1) {
      onProgress(95, 'archiving-zip');
      const zipInput: Zippable = {};
      for (const file of produced) zipInput[file.name] = [file.bytes, { level: 0 }];
      const zipBytes = zipSync(zipInput);
      onProgress(100, 'done');
      return [{ fileName: sanitizeZipEntryName(`${op.outputBaseName}.zip`), mimeType: 'application/zip', byteLength: zipBytes.byteLength, buffer: toIndependentArrayBuffer(zipBytes) }];
    }

    onProgress(100, 'done');
    return produced.map((file) => ({
      fileName: file.name,
      mimeType: op.format,
      byteLength: file.bytes.byteLength,
      buffer: toIndependentArrayBuffer(file.bytes),
    }));
  } finally {
    session.destroy();
  }
}
