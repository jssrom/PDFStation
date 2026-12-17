import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import type { ProgressCallback } from '../structural/structuralEngine';
import { openMuPdfRasterSession } from '../wasm/mupdfRasterizer';

interface TesseractWorkerOptions {
  readonly workerPath?: string;
  readonly corePath?: string;
  readonly langPath?: string;
  readonly workerBlobURL?: boolean;
}

interface TesseractLineLike {
  readonly text: string;
  readonly bbox: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
}

interface TesseractWorkerLike {
  recognize(image: Blob): Promise<{
    readonly data: { readonly text: string; readonly lines?: readonly TesseractLineLike[] };
  }>;
  terminate(): Promise<void>;
}

interface TesseractModuleLike {
  createWorker(
    langs: string,
    oem?: number,
    options?: TesseractWorkerOptions,
  ): Promise<TesseractWorkerLike>;
}

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function resolveLocalOcrBaseUrl(): string {
  const base = import.meta.env.BASE_URL || '/';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return new URL(`${normalized}ocr/`, self.location.origin).href;
}

/**
 * Strictly local-only Offline OCR: points Tesseract workerPath, corePath, and langPath
 * exclusively to same-origin `/ocr/` so it NEVER reaches out to public CDNs (jsDelivr).
 */
export async function executeOfflineOcr(
  op: Extract<CampusToolOperation, { readonly tool: 'offline-ocr' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  }

  onProgress(5, 'loading-local-ocr-wasm');
  const ocrBase = resolveLocalOcrBaseUrl();
  let tesseractWorker: TesseractWorkerLike;
  try {
    const tesseract = (await import('tesseract.js')) as unknown as TesseractModuleLike;
    tesseractWorker = await tesseract.createWorker(op.language, 1, {
      workerPath: `${ocrBase}worker.min.js`,
      corePath: `${ocrBase}tesseract-core.wasm.js`,
      langPath: ocrBase,
      workerBlobURL: false,
    });
  } catch (err) {
    throw new PdfToolboxDomainError(
      'WASM_MODULE_LOAD_FAILED',
      'Offline OCR requires self-hosted language & engine files in public/ocr/ (worker.min.js, tesseract-core.wasm.js, ara.traineddata.gz / eng.traineddata.gz). Public CDN downloads are disabled to preserve Zero-Network privacy.',
      err instanceof Error ? err.message : 'Local OCR assets not found',
    );
  }

  const session = await openMuPdfRasterSession(new Uint8Array(buf));
  const outDoc = await PDFDocument.create();
  const hiddenFont = await outDoc.embedFont(StandardFonts.Helvetica);
  const transcripts: string[] = [];
  const scale = op.dpi / 72;

  try {
    for (let i = 0; i < session.numPages; i += 1) {
      const pngRendered = session.renderPageEncoded(i, scale, 'image/png', 0.9, false);
      const jpgRendered = session.renderPageEncoded(i, scale, 'image/jpeg', 0.85, false);

      const pngCopy = new Uint8Array(pngRendered.bytes.byteLength);
      pngCopy.set(pngRendered.bytes);
      const recognized = await tesseractWorker.recognize(new Blob([pngCopy.buffer], { type: 'image/png' }));
      const pageText = recognized.data.text.trim();
      transcripts.push(`--- Page ${String(i + 1)} ---\n${pageText}`);

      const embedded = await outDoc.embedJpg(jpgRendered.bytes);
      const outPage = outDoc.addPage([pngRendered.pageWidthPt, pngRendered.pageHeightPt]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pngRendered.pageWidthPt,
        height: pngRendered.pageHeightPt,
      });

      const lines = recognized.data.lines;
      if (lines !== undefined && lines.length > 0) {
        for (const line of lines) {
          const safeLine = line.text.replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ').trim();
          if (safeLine.length === 0) continue;
          const lx = Math.max(4, line.bbox.x0 / scale);
          const ly = Math.max(4, pngRendered.pageHeightPt - line.bbox.y1 / scale);
          const lh = Math.max(6, Math.min(28, (line.bbox.y1 - line.bbox.y0) / scale));
          outPage.drawText(safeLine, {
            x: lx,
            y: ly,
            size: lh * 0.78,
            font: hiddenFont,
            color: rgb(0, 0, 0),
            opacity: 0.001,
          });
        }
      } else {
        const safeFallback = pageText.replace(/[^\x20-\x7E\xA0-\xFF\n]/g, ' ').trim();
        if (safeFallback.length > 0) {
          outPage.drawText(safeFallback.slice(0, 3500), {
            x: 12,
            y: pngRendered.pageHeightPt - 24,
            size: 6,
            font: hiddenFont,
            color: rgb(0, 0, 0),
            opacity: 0.001,
            maxWidth: Math.max(40, pngRendered.pageWidthPt - 24),
          });
        }
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, session.numPages)) * 80), 'recognizing-text');
    }
  } finally {
    session.destroy();
    await tesseractWorker.terminate();
  }

  const savedPdf = await outDoc.save({ useObjectStreams: true });
  const fullTranscript = transcripts.join('\n\n');
  const txtBytes = new TextEncoder().encode(`\uFEFF${fullTranscript}`);
  onProgress(100, 'done');

  return {
    extractedText: fullTranscript,
    artifacts: [
      { fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: savedPdf.byteLength, buffer: toIndependentBuffer(savedPdf) },
      { fileName: `${op.outputFileName.replace(/\.pdf$/i, '')}_ocr.txt`, mimeType: 'text/plain', byteLength: txtBytes.byteLength, buffer: toIndependentBuffer(txtBytes) },
    ],
  };
}
