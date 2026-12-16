import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { clampCanvasDimensions } from '../../utils/securityUtils';
import type { ProgressCallback } from '../structural/structuralEngine';

interface TesseractWorkerLike { recognize(image: Blob): Promise<{ readonly data: { readonly text: string } }>; terminate(): Promise<void>; }
interface TesseractModuleLike { createWorker(langs: string): Promise<TesseractWorkerLike>; }

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function executeOfflineOcr(
  op: Extract<CampusToolOperation, { readonly tool: 'offline-ocr' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'OffscreenCanvas unavailable for OCR.');
  }
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) {
    throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  }

  onProgress(5, 'loading-ocr-wasm');
  let tesseractWorker: TesseractWorkerLike;
  try {
    const tesseract = (await import('tesseract.js')) as unknown as TesseractModuleLike;
    tesseractWorker = await tesseract.createWorker(op.language);
  } catch (err) {
    throw new PdfToolboxDomainError(
      'WASM_MODULE_LOAD_FAILED',
      'Offline OCR is blocked from fetching remote CDN models by strict Zero-Network CSP. Host ara.traineddata / eng.traineddata locally under /ocr/ to enable 100% offline OCR.',
      err instanceof Error ? err.message : 'OCR worker init failed',
    );
  }

  const pdfJsDoc = await openLocalPdfJsDocument(new Uint8Array(buf));
  const outDoc = await PDFDocument.create();
  const hiddenFont = await outDoc.embedFont(StandardFonts.Helvetica);
  const transcripts: string[] = [];
  const scale = op.dpi / 72;

  try {
    for (let i = 0; i < pdfJsDoc.numPages; i += 1) {
      const page = await pdfJsDoc.getPage(i + 1);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const rawVp = page.getViewport({ scale });
        const clamped = clampCanvasDimensions(rawVp.width, rawVp.height);
        const vp = clamped.scaleFactor < 1 ? page.getViewport({ scale: scale * clamped.scaleFactor }) : rawVp;
        const canvas = new OffscreenCanvas(clamped.width, clamped.height);
        const ctx = canvas.getContext('2d');
        if (ctx === null) continue;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
        const jpgBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
        canvas.width = 0;
        canvas.height = 0;

        const recognized = await tesseractWorker.recognize(pngBlob);
        const pageText = recognized.data.text.trim();
        transcripts.push(`--- Page ${String(i + 1)} ---\n${pageText}`);

        const embedded = await outDoc.embedJpg(new Uint8Array(await jpgBlob.arrayBuffer()));
        const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
        outPage.drawImage(embedded, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });

        const asciiSafe = pageText.replace(/[^\x20-\x7E\n]/g, ' ').trim();
        if (asciiSafe.length > 0) {
          outPage.drawText(asciiSafe.slice(0, 3500), {
            x: 12,
            y: baseVp.height - 24,
            size: 6,
            font: hiddenFont,
            color: rgb(0, 0, 0),
            opacity: 0.001,
            maxWidth: Math.max(40, baseVp.width - 24),
          });
        }
      } finally {
        page.cleanup();
      }
      onProgress(15 + Math.round(((i + 1) / Math.max(1, pdfJsDoc.numPages)) * 80), 'recognizing-text');
    }
  } finally {
    await pdfJsDoc.destroy();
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
