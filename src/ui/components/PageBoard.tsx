import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { asDocumentId, asJobId } from '@core/types';
import type { MakeFormOperation, MarkPdfOperation, PageBox, PageWorkResult } from '@core/types.pageWork';
import { openLocalPdfJsDocument, type PdfJsDocument } from '@core/rendering/pdfjsLoader';
import type { PagePoint } from '@core/utils/pageSelection';
import { clampCanvasDimensions } from '@core/utils/securityUtils';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';

export const NOTHING: PageWorkResult = {};

export const boxStyle = (b: PageBox) => ({ left: `${String(b.x * 100)}%`, top: `${String(b.y * 100)}%`, width: `${String(b.w * 100)}%`, height: `${String(b.h * 100)}%` });

/** Asks the background worker something about the open file. Nothing is saved. */
export async function readFromPage(docKey: string, buffer: ArrayBuffer, question: Partial<MarkPdfOperation> & Pick<MarkPdfOperation, 'tool'> | Pick<MakeFormOperation, 'tool'>, onProgress: (percent: number) => void = () => { /* quick */ }): Promise<PageWorkResult> {
  const documentId = asDocumentId(docKey);
  const jobId = asJobId(`page-work-${docKey}-${String(Date.now())}-${Math.random().toString(36).slice(2, 7)}`);
  const operation: MarkPdfOperation | MakeFormOperation = question.tool === 'make-form'
    ? { tool: 'make-form', documentId, mode: 'read', fields: [], outputFileName: '' }
    : { documentId, pageIndex: 0, marks: [], removeRefs: [], author: '', outputFileName: '', ...question, mode: 'read' };
  const result = await pdfWorkerPool.execute({ type: 'EXECUTE_OPERATION', jobId, operation, sourceBuffers: { [documentId]: buffer } }, onProgress);
  return result.pageWork ?? {};
}

export interface PageBoardProps {
  readonly docKey: string;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly pageIndex: number;
  readonly onPage: (pageIndex: number) => void;
  /** Where the finger or the mouse went down, where it is now, and whether it was let go. */
  readonly onDraw: (from: PagePoint, to: PagePoint, done: boolean) => void;
  readonly onDrawCancelled: () => void;
  readonly label: string;
  /** What lies on the page: marks or fields. */
  readonly children: ReactNode;
}

/** One page to draw on. Up and down still scrolls the screen on a phone; sideways draws. */
export function PageBoard({ docKey, loadPdfBuffer, pageIndex, onPage, onDraw, onDrawCancelled, label, children }: PageBoardProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const start = useRef<PagePoint | null>(null);
  const [pdf, setPdf] = useState<PdfJsDocument | null>(null);
  const [zoom, setZoom] = useState(1);
  const load = useRef(loadPdfBuffer);
  useEffect(() => { load.current = loadPdfBuffer; });

  useEffect(() => {
    const controller = new AbortController();
    const stopped = (): boolean => controller.signal.aborted;
    let opened: PdfJsDocument | null = null;
    setPdf(null);
    void load.current().then(async (buffer) => {
      if (stopped() || buffer === null) return;
      opened = await openLocalPdfJsDocument(new Uint8Array(buffer));
      if (stopped()) void opened.destroy();
      else setPdf(opened);
    }).catch(() => { /* the message about the file is shown above the tool */ });
    return () => { controller.abort(); if (opened !== null) void opened.destroy(); };
  }, [docKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (pdf === null || canvas === null) return;
    const controller = new AbortController();
    const stopped = (): boolean => controller.signal.aborted;
    void pdf.getPage(pageIndex + 1).then(async (page) => {
      try {
        const base = page.getViewport({ scale: 1 });
        const wanted = (Math.max(320, canvas.parentElement?.clientWidth ?? 560) * Math.min(2, window.devicePixelRatio)) / Math.max(1, base.width);
        const size = clampCanvasDimensions(base.width * wanted, base.height * wanted);
        // Drawn aside first, so the old page stays until the new one is ready.
        const aside = document.createElement('canvas');
        aside.width = size.width;
        aside.height = size.height;
        const ctx = aside.getContext('2d');
        if (ctx === null || stopped()) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, aside.width, aside.height);
        await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: wanted * size.scaleFactor }) }).promise;
        if (stopped()) return;
        canvas.width = aside.width;
        canvas.height = aside.height;
        canvas.getContext('2d')?.drawImage(aside, 0, 0);
      } finally {
        page.cleanup();
      }
    }).catch(() => { /* the page stays white */ });
    return () => { controller.abort(); };
  }, [pdf, pageIndex, zoom]);

  const pointOf = (e: PointerEvent<HTMLDivElement>): PagePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const part = (v: number): number => Math.min(1, Math.max(0, v));
    return [part((e.clientX - rect.left) / Math.max(1, rect.width)), part((e.clientY - rect.top) / Math.max(1, rect.height))];
  };
  const count = pdf?.numPages ?? 1;

  return (
    <div className="page-board">
      <div className="actions-row page-board__bar">
        <button type="button" className="btn btn--sm" disabled={pageIndex <= 0} onClick={() => { onPage(pageIndex - 1); }}>{isAr ? 'السابقة' : 'Previous'}</button>
        <span className="meta-chip">{isAr ? `صفحة ${String(pageIndex + 1)} من ${String(count)}` : `Page ${String(pageIndex + 1)} of ${String(count)}`}</span>
        <button type="button" className="btn btn--sm" disabled={pageIndex + 1 >= count} onClick={() => { onPage(pageIndex + 1); }}>{isAr ? 'التالية' : 'Next'}</button>
        <button type="button" className="btn btn--sm" aria-pressed={zoom > 1} onClick={() => { setZoom(zoom > 1 ? 1 : 2); }}>{zoom > 1 ? (isAr ? 'الحجم العادي' : 'Normal size') : (isAr ? 'أكبر' : 'Larger')}</button>
      </div>
      <div className="page-board__scroll">
        <div
          className="page-board__page"
          dir="ltr"
          role="group"
          aria-label={label}
          style={{ inlineSize: `${String(zoom * 100)}%` }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const at = pointOf(e);
            start.current = at;
            e.currentTarget.setPointerCapture(e.pointerId);
            onDraw(at, at, false);
          }}
          onPointerMove={(e) => { if (start.current !== null) onDraw(start.current, pointOf(e), false); }}
          onPointerUp={(e) => {
            if (start.current === null) return;
            const from = start.current;
            start.current = null;
            onDraw(from, pointOf(e), true);
          }}
          onPointerCancel={() => { start.current = null; onDrawCancelled(); }}
        >
          <canvas ref={canvasRef} />
          {children}
        </div>
      </div>
    </div>
  );
}
