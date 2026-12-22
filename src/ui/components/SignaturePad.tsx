import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { useI18n } from '@i18n/I18nProvider';

export interface SignaturePadProps {
  readonly hasSignature: boolean;
  readonly onCapturePng: (pngBuffer: ArrayBuffer) => void;
  readonly onClear: () => void;
}

export function SignaturePad({ hasSignature, onCapturePng, onClear }: SignaturePadProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<readonly [number, number] | null>(null);
  const [inkColor, setInkColor] = useState('#0f172a');
  const [pencilOnly, setPencilOnly] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas !== null) {
      canvas.width = 520;
      canvas.height = 180;
    }
  }, []);

  const getCoords = (e: PointerEvent<HTMLCanvasElement>): readonly [number, number] => {
    const canvas = canvasRef.current;
    if (canvas === null) return [0, 0];
    const rect = canvas.getBoundingClientRect();
    return [
      (e.clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
      (e.clientY - rect.top) * (canvas.height / Math.max(1, rect.height)),
    ];
  };

  const computeStrokeWidth = (e: PointerEvent<HTMLCanvasElement>): number => {
    if (e.pointerType === 'pen' && e.pressure > 0) {
      return Math.max(1.2, Math.min(6.0, 1.4 + e.pressure * 4.4));
    }
    return 2.8;
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>): void => {
    // App Store 2 & 6: Palm rejection on iPad when Apple Pencil mode is active
    if (pencilOnly && e.pointerType === 'touch') return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas === null || ctx === null || ctx === undefined) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCoords(e);
    lastPointRef.current = pt;
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = computeStrokeWidth(e);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt[0], pt[1]);
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>): void => {
    if (!drawingRef.current) return;
    if (pencilOnly && e.pointerType === 'touch') return;
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx === null || ctx === undefined) return;
    const nextPt = getCoords(e);
    const prevPt = lastPointRef.current ?? nextPt;
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = computeStrokeWidth(e);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prevPt[0], prevPt[1]);
    ctx.lineTo(nextPt[0], nextPt[1]);
    ctx.stroke();
    lastPointRef.current = nextPt;
  };

  const finalizeStroke = (): void => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPointRef.current = null;
    canvasRef.current?.toBlob((blob) => {
      if (blob !== null) void blob.arrayBuffer().then((buf) => { onCapturePng(buf); });
    }, 'image/png');
  };

  const handleUploadPng = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file !== undefined) void file.arrayBuffer().then((buf) => { onCapturePng(buf); });
    e.target.value = '';
  };

  return (
    <div className="signature-pad-wrap">
      <canvas
        ref={canvasRef}
        className="signature-canvas"
        style={{ touchAction: 'none' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finalizeStroke}
        onPointerCancel={finalizeStroke}
      />
      <div className="actions-row" style={{ marginBlockStart: '0.5rem' }}>
        <label className="checkbox-label">
          <span>{isAr ? 'لون الحبر:' : 'Ink:'}</span>
          <input type="color" value={inkColor} onChange={(e) => { setInkColor(e.target.value); }} />
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={pencilOnly} onChange={(e) => { setPencilOnly(e.target.checked); }} />
          <span>{isAr ? 'وضع القلم فقط (Apple Pencil / رفض راحة اليد)' : 'Stylus / Apple Pencil only (palm rejection)'}</span>
        </label>
        <button type="button" className="btn btn--sm" onClick={() => {
          const c = canvasRef.current;
          c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
          onClear();
        }}>
          {isAr ? 'مسح التوقيع' : 'Clear Pad'}
        </button>
        <label className="btn btn--sm">
          <span>{isAr ? 'أو رفع توقيع PNG' : 'Or upload PNG'}</span>
          <input type="file" accept="image/png" onChange={handleUploadPng} style={{ display: 'none' }} />
        </label>
        {hasSignature && <span className="text-safe" style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>✓ {isAr ? 'جاهز' : 'Ready'}</span>}
      </div>
    </div>
  );
}
