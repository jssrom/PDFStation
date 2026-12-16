import type { MuPdfDocument } from 'mupdf';
import { PdfToolboxDomainError } from '../../errors';

export interface MuPdfWasmRuntime {
  readonly PDFDocument: {
    openDocument(buffer: Uint8Array, magic: string): MuPdfDocument;
  };
}

let runtimePromise: Promise<MuPdfWasmRuntime> | null = null;

export async function loadMuPdfWasm(): Promise<MuPdfWasmRuntime> {
  if (runtimePromise === null) {
    runtimePromise = (async () => {
      try {
        const loaded = (await import('mupdf')) as unknown as MuPdfWasmRuntime;
        if (typeof loaded.PDFDocument.openDocument !== 'function') {
          throw new Error('Invalid MuPDF WASM exports.');
        }
        return loaded;
      } catch (error) {
        runtimePromise = null;
        const details = error instanceof Error ? error.message : 'Unknown WASM load error';
        throw new PdfToolboxDomainError(
          'WASM_MODULE_LOAD_FAILED',
          'Failed to initialize local WASM engine.',
          details,
        );
      }
    })();
  }
  return runtimePromise;
}
