import { useCallback, useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import {
  warpPerspectiveRgba,
  type FourCorners,
} from '@core/utils/perspectiveWarp';
import { useI18n } from '@i18n/I18nProvider';
import { FilePick } from './FilePick';

export interface PhonePhotoRescuePanelProps {
  readonly hasRectifiedReady: boolean;
  /** A photo that was already chosen on the start page. */
  readonly startPhoto?: File | null;
  readonly onRectifiedBuffer: (buf: ArrayBuffer, fileName: string) => void;
}

const DEFAULT_CORNERS: FourCorners = [
  { x: 0.1, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.9, y: 0.9 },
  { x: 0.1, y: 0.9 },
];

export function PhonePhotoRescuePanel({
  hasRectifiedReady,
  startPhoto = null,
  onRectifiedBuffer,
}: PhonePhotoRescuePanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const srcCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);
  const [sourceName, setSourceName] = useState<string>('rescued-page');
  const [corners, setCorners] = useState<FourCorners>(DEFAULT_CORNERS);
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null);

  const showPhoto = useCallback((file: File): void => {
    setSourceName(file.name.replace(/\.[^.]+$/, ''));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setSourceImg(img);
      setCorners(DEFAULT_CORNERS);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { URL.revokeObjectURL(url); };
    img.src = url;
  }, []);
  useEffect(() => { if (startPhoto !== null) showPhoto(startPhoto); }, [showPhoto, startPhoto]);

  const handlePhotoSelect = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file === undefined) return;
    showPhoto(file);
    e.target.value = '';
  };

  // Draw source photo + 4 movable corner handles
  useEffect(() => {
    const canvas = srcCanvasRef.current;
    if (canvas === null || sourceImg === null) return;
    const maxW = 420;
    const scale = Math.min(1, maxW / Math.max(1, sourceImg.width));
    canvas.width = Math.max(1, Math.round(sourceImg.width * scale));
    canvas.height = Math.max(1, Math.round(sourceImg.height * scale));
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;

    ctx.drawImage(sourceImg, 0, 0, canvas.width, canvas.height);

    // Draw quadrilateral outline
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    corners.forEach((pt, idx) => {
      const px = pt.x * canvas.width;
      const py = pt.y * canvas.height;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.stroke();

    // Draw draggable corner handles
    corners.forEach((pt, idx) => {
      const px = pt.x * canvas.width;
      const py = pt.y * canvas.height;
      ctx.fillStyle = draggingCorner === idx ? '#10b981' : '#0369a1';
      ctx.beginPath();
      ctx.arc(px, py, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }, [corners, draggingCorner, sourceImg]);

  // Compute live perspective-warped A4 preview & emit JPEG buffer to parent
  useEffect(() => {
    if (sourceImg === null) return;
    const off = document.createElement('canvas');
    const srcScale = Math.min(1, 900 / Math.max(sourceImg.width, sourceImg.height));
    const sw = Math.max(2, Math.round(sourceImg.width * srcScale));
    const sh = Math.max(2, Math.round(sourceImg.height * srcScale));
    off.width = sw;
    off.height = sh;
    const offCtx = off.getContext('2d');
    if (offCtx === null) return;
    offCtx.drawImage(sourceImg, 0, 0, sw, sh);
    const srcData = offCtx.getImageData(0, 0, sw, sh);

    const dstW = 520;
    const dstH = 735; // A4 proportion (1:1.414)
    const warped = warpPerspectiveRgba(srcData.data, sw, sh, corners, dstW, dstH);

    const prev = previewCanvasRef.current;
    if (prev !== null) {
      prev.width = dstW;
      prev.height = dstH;
      const pCtx = prev.getContext('2d');
      if (pCtx !== null) {
        const imgData = new ImageData(new Uint8ClampedArray(warped), dstW, dstH);
        pCtx.putImageData(imgData, 0, 0);
        prev.toBlob((blob) => {
          if (blob !== null) {
            void blob.arrayBuffer().then((buf) => {
              onRectifiedBuffer(buf, `${sourceName}-rescued.pdf`);
            });
          }
        }, 'image/jpeg', 0.9);
      }
    }
    off.width = 0;
    off.height = 0;
  }, [corners, onRectifiedBuffer, sourceImg, sourceName]);

  const toNorm = (e: PointerEvent<HTMLCanvasElement>): { readonly x: number; readonly y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>): void => {
    const pt = toNorm(e);
    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    corners.forEach((c, idx) => {
      const d = Math.hypot(c.x - pt.x, c.y - pt.y);
      if (d < bestDist) { bestDist = d; bestIdx = idx; }
    });
    if (bestDist <= 0.14) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraggingCorner(bestIdx);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>): void => {
    if (draggingCorner === null) return;
    const pt = toNorm(e);
    setCorners((prev) => {
      const next = [...prev];
      next[draggingCorner] = pt;
      return next as unknown as FourCorners;
    });
  };

  return (
    <div className="tool-panel">
      <label className="field">
        <span>{isAr ? 'ارفع صورة ورقة مصورة بالهاتف (JPG / PNG / WebP)' : 'Import skewed phone photo (JPG / PNG / WebP)'}</span>
        <FilePick accept="image/jpeg,image/png,image/webp" onChange={handlePhotoSelect} />
      </label>

      {sourceImg !== null && (
        <>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <span className="field-hint" style={{ margin: 0 }}>
              {isAr ? 'اسحب النقاط الزرقاء الأربع على زوايا الورقة:' : 'Drag the 4 blue handles onto the page corners:'}
            </span>
            <button type="button" className="btn btn--sm" onClick={() => { setCorners(DEFAULT_CORNERS); }}>
              {isAr ? 'إعادة ضبط الزوايا' : 'Reset corners'}
            </button>
            {hasRectifiedReady && <span className="text-safe" style={{ fontSize: 'var(--text-xs)' }}>✓ {isAr ? 'جاهز للتصدير إلى A4' : 'Ready for A4 export'}</span>}
          </div>

          <div className="bayan-split-grid">
            <div>
              <div className="meta-chip" style={{ marginBlockEnd: '0.35rem' }}>{isAr ? '١. الصورة الأصلية (اسحب الزوايا)' : '1. Original photo (drag corners)'}</div>
              <canvas
                ref={srcCanvasRef}
                style={{ maxInlineSize: '100%', height: 'auto', touchAction: 'none', cursor: 'crosshair', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={() => { setDraggingCorner(null); }}
                onPointerCancel={() => { setDraggingCorner(null); }}
              />
            </div>
            <div>
              <div className="meta-chip" style={{ marginBlockEnd: '0.35rem' }}>{isAr ? '٢. معاينة الصفحة المستقيمة (A4)' : '2. Rectified A4 preview'}</div>
              <canvas
                ref={previewCanvasRef}
                style={{ maxInlineSize: '100%', height: 'auto', background: '#ffffff', borderRadius: '6px', border: '1px solid var(--border-subtle)' }}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
