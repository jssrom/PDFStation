import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { openLocalPdfJsDocument, type PdfJsDocument } from '@core/rendering/pdfjsLoader';
import {
  computePolygonArea,
  computePolylineLength,
  computeUnitsPerPixel,
  type MeasureUnit,
  type Point2D,
} from '@core/utils/drawingMeasureMath';
import { clampCanvasDimensions } from '@core/utils/securityUtils';
import { useI18n } from '@i18n/I18nProvider';
import { SegmentedControl } from './SegmentedControl';
import { NumberInput } from './NumberInput';

export interface DrawingMeasurePanelProps {
  readonly docKey: string | null;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
}

type MeasureMode = 'calibrate' | 'length' | 'area';

export function DrawingMeasurePanel({ docKey, loadPdfBuffer }: DrawingMeasurePanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);

  const [pdfDoc, setPdfDoc] = useState<PdfJsDocument | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [canvasDims, setCanvasDims] = useState<readonly [number, number]>([600, 800]);
  const [mode, setMode] = useState<MeasureMode>('calibrate');
  const [unit, setUnit] = useState<MeasureUnit>('m');
  const [knownDist, setKnownDist] = useState(5);
  const [calPoints, setCalPoints] = useState<readonly Point2D[]>([]);
  const [measurePoints, setMeasurePoints] = useState<readonly Point2D[]>([]);

  useEffect(() => {
    if (docKey === null) { setPdfDoc(null); return; }
    let aborted = false;
    const isAborted = (): boolean => aborted;
    let cur: PdfJsDocument | null = null;
    setPageNum(1);
    setCalPoints([]);
    setMeasurePoints([]);

    void loadPdfBuffer()
      .then(async (buf) => {
        if (isAborted() || buf === null) return;
        const doc = await openLocalPdfJsDocument(new Uint8Array(buf));
        if (isAborted()) { void doc.destroy(); return; }
        cur = doc;
        setPdfDoc(doc);
      })
      .catch(() => { /* ignore */ });

    return () => {
      aborted = true;
      if (cur !== null) void cur.destroy();
    };
  }, [docKey, loadPdfBuffer]);

  useEffect(() => {
    if (pdfDoc === null) return;
    let cancelled = false;
    void pdfDoc.getPage(Math.min(pdfDoc.numPages, Math.max(1, pageNum))).then(async (page) => {
      if (cancelled) return;
      const baseVp = page.getViewport({ scale: 1 });
      const clamped = clampCanvasDimensions(baseVp.width * 1.35, baseVp.height * 1.35);
      const vp = page.getViewport({ scale: 1.35 * clamped.scaleFactor });
      const canvas = canvasRef.current;
      const overlay = overlayRef.current;
      if (canvas === null || overlay === null) return;
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      overlay.width = canvas.width;
      overlay.height = canvas.height;
      setCanvasDims([canvas.width, canvas.height]);
      const ctx = canvas.getContext('2d');
      if (ctx === null) return;
      try {
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
      } finally {
        page.cleanup();
      }
    });
    return () => { cancelled = true; };
  }, [pageNum, pdfDoc]);

  const unitsPerPx =
    calPoints.length === 2 && calPoints[0] !== undefined && calPoints[1] !== undefined
      ? computeUnitsPerPixel(calPoints[0], calPoints[1], knownDist, canvasDims[0], canvasDims[1])
      : 0;

  const measuredLength = computePolylineLength(measurePoints, unitsPerPx, canvasDims[0], canvasDims[1]);
  const measuredArea = computePolygonArea(measurePoints, unitsPerPx, canvasDims[0], canvasDims[1]);

  // Draw calibration & measurement overlay
  useEffect(() => {
    const overlay = overlayRef.current;
    if (overlay === null) return;
    const ctx = overlay.getContext('2d');
    if (ctx === null) return;
    const [w, h] = canvasDims;
    ctx.clearRect(0, 0, w, h);

    // Draw calibration line (blue)
    if (calPoints.length > 0) {
      ctx.strokeStyle = '#0284c7';
      ctx.fillStyle = '#0284c7';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      calPoints.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x * w, p.y * h);
        else ctx.lineTo(p.x * w, p.y * h);
      });
      ctx.stroke();
      for (const p of calPoints) {
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Draw measurement polyline / polygon (emerald)
    if (measurePoints.length > 0) {
      ctx.strokeStyle = '#10b981';
      ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      measurePoints.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p.x * w, p.y * h);
        else ctx.lineTo(p.x * w, p.y * h);
      });
      if (mode === 'area' && measurePoints.length >= 3) {
        ctx.closePath();
        ctx.fill();
      }
      ctx.stroke();
      ctx.fillStyle = '#10b981';
      for (const p of measurePoints) {
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [calPoints, canvasDims, measurePoints, mode]);

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pt: Point2D = {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
    if (mode === 'calibrate') {
      setCalPoints((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]));
    } else {
      setMeasurePoints((prev) => [...prev, pt]);
    }
  };

  if (docKey === null) {
    return (
      <p className="field-hint">
        {isAr
          ? 'ارفع مخططاً هندسياً أو خريطة PDF أعلاه لمعايرة المقياس وقياس الأطوال والمساحات محلياً.'
          : 'Load a floor plan or engineering drawing PDF above to calibrate scale and measure lengths & areas locally.'}
      </p>
    );
  }

  return (
    <div className="tool-panel">
      <div className="form-grid">
        <SegmentedControl
          label={isAr ? 'وضع القياس' : 'Measurement mode'}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'calibrate' as const, label: isAr ? '١. معايرة المقياس' : '1. Calibrate scale' },
            { value: 'length' as const, label: isAr ? '٢. قياس طول' : '2. Measure length' },
            { value: 'area' as const, label: isAr ? '٣. قياس مساحة' : '3. Measure area' },
          ]}
        />
        <label className="field">
          <span>{isAr ? 'الطول الحقيقي المرجعي للمعايرة' : 'Known calibration length'}</span>
          <NumberInput
            min={0.01}
            step={0.5}
            className="text-input"
            value={knownDist}
            onChange={(e) => { setKnownDist(Math.max(0.01, Number(e.target.value) || 1)); }}
          />
        </label>
        <SegmentedControl
          label={isAr ? 'وحدة القياس' : 'Unit'}
          value={unit}
          onChange={setUnit}
          options={[
            { value: 'm' as const, label: 'm' },
            { value: 'cm' as const, label: 'cm' },
            { value: 'mm' as const, label: 'mm' },
            { value: 'ft' as const, label: 'ft' },
          ]}
        />
      </div>

      <div className="actions-row" style={{ marginBlockStart: 0 }}>
        {pdfDoc !== null && pdfDoc.numPages > 1 && (
          <>
            <button type="button" className="btn btn--sm" disabled={pageNum <= 1} onClick={() => { setPageNum((p) => p - 1); }}>◀</button>
            <span className="meta-chip">{String(pageNum)} / {String(pdfDoc.numPages)}</span>
            <button type="button" className="btn btn--sm" disabled={pageNum >= pdfDoc.numPages} onClick={() => { setPageNum((p) => p + 1); }}>▶</button>
          </>
        )}
        <button type="button" className="btn btn--sm" onClick={() => { setMeasurePoints([]); }}>
          {isAr ? 'مسح نقاط القياس' : 'Clear measurement'}
        </button>
        <button type="button" className="btn btn--sm" onClick={() => { setCalPoints([]); setMeasurePoints([]); }}>
          {isAr ? 'إعادة المعايرة' : 'Reset scale'}
        </button>
      </div>

      <div className="job-receipt-bar" aria-live="polite">
        <span>
          {unitsPerPx > 0
            ? isAr
              ? `✓ المقياس جاهز (${String(knownDist)} ${unit})`
              : `✓ Scale calibrated (${String(knownDist)} ${unit})`
            : isAr
              ? 'انقر على نقطتين لمسافة معلومة على المخطط للمعايرة'
              : 'Click 2 points of a known distance on the drawing to calibrate'}
        </span>
        {unitsPerPx > 0 && measurePoints.length >= 2 && (
          <strong>
            {isAr ? 'الطول الكلي:' : 'Total length:'} {measuredLength.toFixed(2)} {unit}
          </strong>
        )}
        {unitsPerPx > 0 && mode === 'area' && measurePoints.length >= 3 && (
          <strong>
            {isAr ? 'المساحة:' : 'Area:'} {measuredArea.toFixed(2)} {unit}²
          </strong>
        )}
      </div>

      <div style={{ position: 'relative', display: 'inline-block', maxInlineSize: '100%', overflow: 'auto', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-sm)' }}>
        <canvas ref={canvasRef} style={{ display: 'block', maxInlineSize: '100%', height: 'auto' }} />
        <canvas
          ref={overlayRef}
          onPointerDown={handlePointerDown}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'crosshair' }}
        />
      </div>
    </div>
  );
}
