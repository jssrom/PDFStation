import { PdfToolboxDomainError } from '../../errors';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import { prepareLocalOcrWorkerOptions } from './ocrAssetCache';

interface RecognizerModule {
  createWorker(langs: string, oem: number, options: unknown): Promise<{
    recognize(image: Blob): Promise<{ readonly data: { readonly text: string } }>;
    terminate(): Promise<void>;
  }>;
}

export interface RecognizedPage {
  /** 1-based. */
  readonly page: number;
  readonly text: string;
}

/** Reads the words that can be seen on some pages, pictures included. Nothing is uploaded. */
export async function recognizePages(
  buffer: ArrayBuffer,
  pages: readonly number[],
  allowDownload: boolean,
  onProgress: (percent: number, stage: string) => void,
): Promise<readonly RecognizedPage[]> {
  onProgress(3, 'loading-ocr-engine');
  const prepared = await prepareLocalOcrWorkerOptions('ara+eng', allowDownload, 'standard');
  try {
    const tesseract = (await import('tesseract.js')) as unknown as RecognizerModule;
    const worker = await tesseract.createWorker('ara+eng', 1, prepared.workerOptions).catch((error: unknown) => {
      throw new PdfToolboxDomainError('OCR_MODELS_NOT_INSTALLED', 'The text reader could not be started.', error instanceof Error ? error.message : undefined);
    });
    const session = await openMuPdfRasterSession(new Uint8Array(buffer));
    const out: RecognizedPage[] = [];
    try {
      for (const [i, page] of pages.entries()) {
        const { bytes } = session.renderPageEncoded(page - 1, 200 / 72, 'image/png', 0.9, true);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const { data } = await worker.recognize(new Blob([copy.buffer], { type: 'image/png' }));
        out.push({ page, text: data.text });
        onProgress(10 + Math.round(((i + 1) / pages.length) * 88), 'recognizing-text');
      }
    } finally {
      session.destroy();
      await worker.terminate();
    }
    return out;
  } finally {
    prepared.revokeBlobUrls();
  }
}
