export interface PdfJsViewport {
  readonly width: number;
  readonly height: number;
  convertToViewportRectangle(
    rect: readonly [number, number, number, number],
  ): readonly [number, number, number, number];
}

export interface PdfJsTextItem {
  readonly str?: string;
  readonly hasEOL?: boolean;
  readonly width?: number;
  readonly transform?: readonly number[];
  readonly fontName?: string;
  /** Set on items rebuilt from MuPDF: Arabic letters are in reading order for certain. */
  readonly logicalOrder?: true;
}

export interface PdfJsPage {
  /** The rotation stored in the page itself (/Rotate). */
  readonly rotate: number;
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

function ensurePromiseWithResolvers(): void {
  const promiseCtor = Promise as unknown as {
    withResolvers?: <T>() => {
      readonly promise: Promise<T>;
      readonly resolve: (value: T | PromiseLike<T>) => void;
      readonly reject: (reason?: unknown) => void;
    };
  };
  if (typeof promiseCtor.withResolvers !== 'function') {
    promiseCtor.withResolvers = <T>() => {
      let resolveFn: (value: T | PromiseLike<T>) => void = () => {};
      let rejectFn: (reason?: unknown) => void = () => {};
      const promise = new Promise<T>((res, rej) => {
        resolveFn = res;
        rejectFn = rej;
      });
      return { promise, resolve: resolveFn, reject: rejectFn };
    };
  }
}

async function getConfiguredPdfJs(): Promise<PdfJsRawModule> {
  if (configuredPdfJsPromise === null) {
    configuredPdfJsPromise = (async () => {
      ensurePromiseWithResolvers();
      const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsRawModule;
      const isInsideWebWorker = typeof document === 'undefined';

      if (isInsideWebWorker) {
        const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs');
        const g = globalThis as Record<string, unknown>;
        if (g['pdfjsWorker'] === undefined) {
          g['pdfjsWorker'] = workerMod;
        }
      } else {
        const workerUrlModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrlModule.default;
      }

      return pdfjs;
    })();
  }
  return await configuredPdfJsPromise;
}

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
