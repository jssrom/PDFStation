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
  const [inkColor, setInkColor] = useState('#0f172a');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas !== null) { canvas.width = 480; canvas.height = 170; }
  }, []);

  const getCoords = (e: PointerEvent<HTMLCanvasElement>): readonly [number, number] => {
    const canvas = canvasRef.current;
    if (canvas === null) return [0, 0];
    const rect = canvas.getBoundingClientRect();
    return [(e.clientX - rect.left) * (canvas.width / Math.max(1, rect.width)), (e.clientY - rect.top) * (canvas.height / Math.max(1, rect.height))];
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas === null || ctx === null || ctx === undefined) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const [x, y] = getCoords(e);
    ctx.strokeStyle = inkColor; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(x, y);
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>): void => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx === null || ctx === undefined) return;
    const [x, y] = getCoords(e);
    ctx.lineTo(x, y); ctx.stroke();
  };

  const finalizeStroke = (): void => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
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
      <canvas ref={canvasRef} className="signature-canvas" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={finalizeStroke} onPointerCancel={finalizeStroke} />
      <div className="actions-row" style={{ marginBlockStart: '0.5rem' }}>
        <label className="checkbox-label">
          <span>{isAr ? 'لون الحبر:' : 'Ink:'}</span>
          <input type="color" value={inkColor} onChange={(e) => { setInkColor(e.target.value); }} />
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
        {hasSignature && <span className="text-safe" style={{ fontSize: '0.85rem', fontWeight: 600 }}>✓ {isAr ? 'جاهز' : 'Ready'}</span>}
      </div>
    </div>
  );
}
