export interface PdfJsViewport {
  readonly width: number;
  readonly height: number;
}

export interface PdfJsTextItem {
  readonly str?: string;
  readonly hasEOL?: boolean;
  readonly transform?: readonly number[];
}

export interface PdfJsPage {
  getViewport(params: { readonly scale: number; readonly rotation?: number }): PdfJsViewport;
  render(params: {
    readonly canvasContext: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    readonly viewport: PdfJsViewport;
  }): { readonly promise: Promise<void>; cancel(): void };
  getTextContent(): Promise<{ readonly items: readonly PdfJsTextItem[] }>;
  cleanup(): void;
}

export interface PdfJsDocument {
  readonly numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPage>;
  destroy(): Promise<void>;
}

interface PdfJsRawModule {
  readonly GlobalWorkerOptions: {
    workerSrc: string;
  };
  getDocument(src: {
    readonly data: Uint8Array;
    readonly useWorkerFetch: boolean;
    readonly isEvalSupported: boolean;
  }): {
    readonly promise: Promise<PdfJsDocument>;
  };
}

let configuredPdfJsPromise: Promise<PdfJsRawModule> | null = null;

async function getConfiguredPdfJs(): Promise<PdfJsRawModule> {
  if (configuredPdfJsPromise === null) {
    configuredPdfJsPromise = (async () => {
      const [pdfjs, workerUrlModule] = await Promise.all([
        import('pdfjs-dist') as unknown as Promise<PdfJsRawModule>,
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrlModule.default;
      return pdfjs;
    })();
  }
  return await configuredPdfJsPromise;
}

/**
 * Opens a local PDF in-memory using pdfjs-dist v4 with its same-origin bundled worker
 * (100% compatible with GitHub Pages base paths and CSP connect-src 'none').
 */
export async function openLocalPdfJsDocument(data: Uint8Array): Promise<PdfJsDocument> {
  const pdfjs = await getConfiguredPdfJs();
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return await pdfjs.getDocument({
    data: copy,
    useWorkerFetch: false,
    isEvalSupported: false,
  }).promise;
}
