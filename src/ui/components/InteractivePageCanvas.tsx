import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { openLocalPdfJsDocument, type PdfJsDocument } from '@core/rendering/pdfjsLoader';
import type { RedactionBox } from '@core/types.campus';
import type { FormFillOverlayItem } from '@core/types.everyday';
import { clampCanvasDimensions } from '@core/utils/securityUtils';
import { useI18n } from '@i18n/I18nProvider';

export interface InteractivePageCanvasProps {
  readonly mode: 'point' | 'box';
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly docKey: string | null;
  readonly boxes?: readonly RedactionBox[];
  readonly opaqueBoxes?: boolean;
  readonly onAddBox?: (box: RedactionBox) => void;
  readonly fillItems?: readonly FormFillOverlayItem[];
  readonly onPickPoint?: (pageNumber: number, xRatio: number, yRatio: number) => void;
  readonly boxHintAr?: string;
  readonly boxHintEn?: string;
}

export function InteractivePageCanvas({
  mode,
  loadPdfBuffer,
  docKey,
  boxes,
  opaqueBoxes = false,
  onAddBox,
  fillItems,
  onPickPoint,
  boxHintAr,
  boxHintEn,
}: InteractivePageCanvasProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PdfJsDocument | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [dragStart, setDragStart] = useState<readonly [number, number] | null>(null);
  const [dragCurrent, setDragCurrent] = useState<readonly [number, number] | null>(null);
  const [thumbHand, setThumbHand] = useState<'right' | 'left'>('right');
  const [canvasZoom, setCanvasZoom] = useState<number>(1);

  useEffect(() => {
    if (docKey === null) { setPdfDoc(null); return; }
    const controller = new AbortController();
    const isCancelled = (): boolean => controller.signal.aborted;
    let current: PdfJsDocument | null = null;
    setPageNum(1);

    void loadPdfBuffer()
      .then(async (buf) => {
        if (isCancelled() || buf === null) return;
        const doc = await openLocalPdfJsDocument(new Uint8Array(buf));
        if (isCancelled()) { void doc.destroy(); return; }
        current = doc;
        setPdfDoc(doc);
      })
      .catch(() => { if (!isCancelled()) setPdfDoc(null); });

    return () => { controller.abort(); if (current !== null) void current.destroy(); };
  }, [docKey, loadPdfBuffer]);

  useEffect(() => {
    if (pdfDoc === null) return;
    const controller = new AbortController();
    const isCancelled = (): boolean => controller.signal.aborted;
    const safePage = Math.min(pdfDoc.numPages, Math.max(1, pageNum));

    void pdfDoc.getPage(safePage).then(async (page) => {
      try {
        if (isCancelled()) return;
        const baseVp = page.getViewport({ scale: 1 });
        const targetScale = 560 / Math.max(1, baseVp.width);
        const rawVp = page.getViewport({ scale: targetScale });
        const clamped = clampCanvasDimensions(rawVp.width, rawVp.height);
        const vp = clamped.scaleFactor < 1 ? page.getViewport({ scale: targetScale * clamped.scaleFactor }) : rawVp;
        const canvas = canvasRef.current;
        if (canvas === null) return;
        canvas.width = clamped.width; canvas.height = clamped.height;
        const ctx = canvas.getContext('2d');
        if (ctx === null) return;
        ctx.direction = 'ltr'; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
      } finally {
        page.cleanup();
      }
    });

    return () => { controller.abort(); };
  }, [pdfDoc, pageNum]);

  const toRatio = (e: PointerEvent<HTMLDivElement>): readonly [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    return [
      Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))),
      Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height))),
    ];
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    const pt = toRatio(e);
    if (mode === 'point') { onPickPoint?.(pageNum, pt[0], pt[1]); return; }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragStart(pt); setDragCurrent(pt);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (mode !== 'box' || dragStart === null) return;
    setDragCurrent(toRatio(e));
  };

  const handlePointerUp = (): void => {
    if (mode !== 'box' || dragStart === null || dragCurrent === null) { setDragStart(null); setDragCurrent(null); return; }
    const xRatio = Math.min(dragStart[0], dragCurrent[0]);
    const yRatio = Math.min(dragStart[1], dragCurrent[1]);
    const widthRatio = Math.abs(dragCurrent[0] - dragStart[0]);
    const heightRatio = Math.abs(dragCurrent[1] - dragStart[1]);

    if (widthRatio >= 0.015 && heightRatio >= 0.01) {
      onAddBox?.({
        pageIndex: pageNum - 1,
        xRatio: Number(xRatio.toFixed(3)),
        yRatio: Number(yRatio.toFixed(3)),
        widthRatio: Number(widthRatio.toFixed(3)),
        heightRatio: Number(heightRatio.toFixed(3)),
      });
    }
    setDragStart(null); setDragCurrent(null);
  };

  if (docKey === null || pdfDoc === null) return null;

  const pageBoxes = (boxes ?? []).filter((b) => b.pageIndex === pageNum - 1);
  const pageFills = (fillItems ?? []).filter((f) => f.pageNumber === pageNum);
  const previewRect =
    dragStart !== null && dragCurrent !== null
      ? {
          left: Math.min(dragStart[0], dragCurrent[0]) * 100,
          top: Math.min(dragStart[1], dragCurrent[1]) * 100,
          width: Math.abs(dragCurrent[0] - dragStart[0]) * 100,
          height: Math.abs(dragCurrent[1] - dragStart[1]) * 100,
        }
      : null;

  return (
    <div className="interactive-canvas-box">
      <div
        className="actions-row"
        data-thumb-hand={thumbHand}
        style={{
          marginBlockStart: 0,
          marginBlockEnd: '0.5rem',
          justifyContent: thumbHand === 'right' ? 'flex-end' : 'flex-start',
        }}
      >
        <button type="button" className="btn btn--sm" disabled={pageNum <= 1} onClick={() => { setPageNum((p) => Math.max(1, p - 1)); }}>◀</button>
        <span className="meta-chip">{isAr ? `صفحة ${String(pageNum)} من ${String(pdfDoc.numPages)}` : `Page ${String(pageNum)} / ${String(pdfDoc.numPages)}`}</span>
        <button type="button" className="btn btn--sm" disabled={pageNum >= pdfDoc.numPages} onClick={() => { setPageNum((p) => Math.min(pdfDoc.numPages, p + 1)); }}>▶</button>
        <button type="button" className="btn btn--sm" onClick={() => { setCanvasZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2)))); }} aria-label={isAr ? 'تصغير المعاينة' : 'Zoom out'}>−</button>
        <span className="meta-chip" dir="ltr">{String(Math.round(canvasZoom * 100))}%</span>
        <button type="button" className="btn btn--sm" onClick={() => { setCanvasZoom((z) => Math.min(2, Number((z + 0.25).toFixed(2)))); }} aria-label={isAr ? 'تكبير المعاينة' : 'Zoom in'}>+</button>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => { setThumbHand((h) => (h === 'right' ? 'left' : 'right')); }}
          title={isAr ? 'تبديل حافة الإبهام للتحكم بيد واحدة' : 'Switch thumb edge for one-handed control'}
        >
          🤚 {thumbHand === 'right' ? (isAr ? 'يد يمنى' : 'Right hand') : (isAr ? 'يد يسرى' : 'Left hand')}
        </button>
        <span className="field-hint">
          {mode === 'box'
            ? (isAr
                ? (boxHintAr ?? 'اسحب فوق الصفحة لتحديد المستطيل المطلوب مباشرة')
                : (boxHintEn ?? 'Click & drag directly on the page to draw a selection box'))
            : (isAr ? 'انقر في أي موضع على الصفحة لوضع النص أو العلامة بدقة' : 'Click anywhere on the page to place a text or mark item')}
        </span>
      </div>

      <div className="interactive-stage" dir="ltr" style={{ transform: canvasZoom !== 1 ? `scale(${String(canvasZoom)})` : undefined, transformOrigin: "top left" }} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp}>
        <canvas ref={canvasRef} className="interactive-canvas" />
        {pageBoxes.map((box, idx) => (
          <div key={`rb-${String(idx)}`} className={opaqueBoxes ? 'overlay-redaction-box overlay-redaction-box--opaque' : 'overlay-redaction-box'} data-opaque={opaqueBoxes ? 'true' : 'false'} style={{ left: `${String(box.xRatio * 100)}%`, top: `${String(box.yRatio * 100)}%`, width: `${String(box.widthRatio * 100)}%`, height: `${String(box.heightRatio * 100)}%` }} />
        ))}
        {previewRect !== null && (
          <div className="overlay-redaction-box overlay-redaction-box--draft" style={{ left: `${String(previewRect.left)}%`, top: `${String(previewRect.top)}%`, width: `${String(previewRect.width)}%`, height: `${String(previewRect.height)}%` }} />
        )}
        {pageFills.map((item) => (
          <span key={item.id} className="overlay-fill-pin" style={{ left: `${String(item.xRatio * 100)}%`, top: `${String(item.yRatio * 100)}%` }}>
            {item.kind === 'checkmark' ? '✓' : item.kind === 'circle' ? '○' : item.text || 'T'}
          </span>
        ))}
      </div>
    </div>
  );
}
