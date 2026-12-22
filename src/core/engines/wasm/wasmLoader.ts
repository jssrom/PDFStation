import { PdfToolboxDomainError } from '../../errors';

export interface MuPdfObject {
  get(key: string): MuPdfObject | null;
  delete(key: string): void;
  isDictionary(): boolean;
  isNull(): boolean;
}

export interface MuPdfPixmap {
  getWidth(): number;
  getHeight(): number;
  getPixels(): Uint8Array;
  asPNG(): Uint8Array;
  asJPEG(quality: number, invert?: boolean): Uint8Array;
  destroy(): void;
}

export interface MuPdfBuffer {
  asString(): string;
  asUint8Array(): Uint8Array;
  destroy(): void;
}

export interface MuPdfDocumentWriter {
  beginPage(bounds: readonly [number, number, number, number]): unknown;
  endPage(): void;
  close(): void;
  destroy(): void;
}

export interface MuPdfPage {
  getObject(): MuPdfObject;
  getBounds(): readonly [number, number, number, number];
  toPixmap(
    matrix: readonly number[],
    colorspace: unknown,
    alpha: boolean,
    showAnnotations?: boolean,
  ): MuPdfPixmap;
  run?: (device: unknown, matrix: readonly number[]) => void;
  destroy(): void;
}

export interface MuPdfDocument {
  countPages(): number;
  getTrailer(): MuPdfObject;
  loadPage(index: number): MuPdfPage;
  bake(bakeAnnots: boolean, bakeWidgets: boolean): void;
  saveToBuffer(options: string): { asUint8Array(): Uint8Array };
  needsPassword(): boolean;
  authenticatePassword(password: string): boolean;
  destroy(): void;
}

export interface MuPdfWasmRuntime {
  readonly PDFDocument: {
    openDocument(buffer: Uint8Array, magic: string): MuPdfDocument;
  };
  readonly Matrix: {
    readonly identity?: readonly number[];
    scale(sx: number, sy: number): readonly number[];
  };
  readonly Buffer?: new () => MuPdfBuffer;
  readonly DocumentWriter?: new (
    buffer: MuPdfBuffer,
    format: string,
    options: string,
  ) => MuPdfDocumentWriter;
  readonly ColorSpace: {
    readonly DeviceRGB: unknown;
    readonly DeviceGray: unknown;
  };
}

let runtimePromise: Promise<MuPdfWasmRuntime> | null = null;

/**
 * Suggestion #41: Reports whether the ~10.4 MB MuPDF WASM runtime has been requested yet.
 * Remains `false` during cold start and lightweight pdf-lib operations.
 */
export function isMuPdfWasmLoaded(): boolean {
  return runtimePromise !== null;
}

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

/**
 * MuPDF opens badly damaged files (a download that was cut off, for example) as a document with no
 * pages, and saving that gives a tiny "successful" blank file. Call this before processing.
 */
export function assertHasPages(doc: MuPdfDocument): void {
  if (doc.countPages() === 0) {
    throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'No readable pages were found. The file is damaged or was not fully downloaded.');
  }
}
