import './olderBrowsers';
import { withSignsInPlace } from './readerOrder';

export interface PdfJsViewport {
  readonly width: number;
  readonly height: number;
  /** From a place in the file to a place on the page as it is drawn. */
  convertToViewportPoint(x: number, y: number): readonly number[];
}

/** Where a box of the file is on the drawn page: first one corner, then the opposite one. */
export function boxOnPage(viewport: Pick<PdfJsViewport, 'convertToViewportPoint'>, [x0, y0, x1, y1]: readonly [number, number, number, number]): readonly [number, number, number, number] {
  const [ax = 0, ay = 0] = viewport.convertToViewportPoint(x0, y0);
  const [bx = 0, by = 0] = viewport.convertToViewportPoint(x1, y1);
  return [ax, ay, bx, by];
}

export interface PdfJsTextItem {
  readonly str?: string;
  readonly hasEOL?: boolean;
  readonly width?: number;
  readonly transform?: readonly number[];
  readonly fontName?: string;
  /** The direction PDF.js read it in. */
  readonly dir?: string;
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

/** Closing goes through the task that opened the file: it also ends the worker behind it. */
interface PdfJsLoadingTask {
  readonly promise: Promise<Omit<PdfJsDocument, 'destroy'>>;
  destroy(): Promise<void>;
}

interface PdfJsRawModule {
  readonly GlobalWorkerOptions: {
    workerSrc: string;
  };
  getDocument(src: {
    readonly data: Uint8Array;
    readonly useWorkerFetch: boolean;
    readonly disableWorkerRendering: boolean;
    readonly BinaryDataFactory: typeof PictureDecoders;
  }): PdfJsLoadingTask;
}

/**
 * PDF.js keeps the decoders for JPEG 2000 and JBIG2 pictures (scans, mostly) in files of their own and asks
 * for them by name when a page needs one. The build gives files other names, so they are looked up here.
 */
class PictureDecoders {
  async fetch({ filename }: { readonly filename: string }): Promise<Uint8Array> {
    const file = filename === 'openjpeg.wasm' ? await import('pdfjs-dist/wasm/openjpeg.wasm?url')
      : filename === 'jbig2.wasm' ? await import('pdfjs-dist/wasm/jbig2.wasm?url') : null;
    // Fonts and character maps are not brought along. PDF.js then uses the ones of the device.
    if (file === null) throw new Error(`Not part of this app: ${filename}`);
    const answer = await fetch(file.default);
    if (!answer.ok) throw new Error(`Could not read ${filename}`);
    return new Uint8Array(await answer.arrayBuffer());
  }
}

let configuredPdfJsPromise: Promise<PdfJsRawModule> | null = null;

async function getConfiguredPdfJs(): Promise<PdfJsRawModule> {
  if (configuredPdfJsPromise === null) {
    configuredPdfJsPromise = (async () => {
      // The "legacy" build is the same reader. It also brings what phones with an older system are missing.
      const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.min.mjs')) as unknown as PdfJsRawModule;
      const isInsideWebWorker = typeof document === 'undefined';

      if (isInsideWebWorker) {
        const workerMod = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
        const g = globalThis as Record<string, unknown>;
        if (g['pdfjsWorker'] === undefined) {
          g['pdfjsWorker'] = workerMod;
        }
      } else {
        const workerUrlModule = await import('./pdfjsWorker?worker&url');
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrlModule.default;
      }

      return pdfjs;
    })();
  }
  return await configuredPdfJsPromise;
}

/** The page as PDF.js gives it, with the signs of Arabic lines at their places. */
function inOrder(page: PdfJsPage): PdfJsPage {
  return {
    rotate: page.rotate,
    getViewport: (params) => page.getViewport(params),
    render: (params) => page.render(params),
    getTextContent: async () => {
      const { items } = await page.getTextContent();
      return { items: items.map((it) => (it.dir === 'rtl' && it.str !== undefined ? { ...it, str: withSignsInPlace(it.str) } : it)) };
    },
    cleanup: () => { page.cleanup(); },
  };
}

export async function openLocalPdfJsDocument(data: Uint8Array): Promise<PdfJsDocument> {
  const pdfjs = await getConfiguredPdfJs();
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const task = pdfjs.getDocument({
    data: copy,
    useWorkerFetch: false,
    // Pages are drawn on the canvas that asks for them, without a second worker.
    disableWorkerRendering: true,
    BinaryDataFactory: PictureDecoders,
  });
  try {
    const doc = await task.promise;
    return { numPages: doc.numPages, getPage: async (pageNumber) => inOrder(await doc.getPage(pageNumber)), destroy: () => task.destroy() };
  } catch (error) {
    await task.destroy();
    throw error;
  }
}
