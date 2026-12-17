import { useModalA11y } from '@ui/hooks/useModalA11y';
import { useEffect, useRef, useState } from 'react';
import type { PageReference } from '@core/types';
import { useI18n } from '@i18n/I18nProvider';

export interface LightboxModalProps {
  readonly page: PageReference | null;
  readonly pageNumber: number;
  readonly renderHighRes: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly onClose: () => void;
}

export function LightboxModal({ page, pageNumber, renderHighRes, onClose }: LightboxModalProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(page !== null, onClose, modalCardRef);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (page === null) return;
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [page, onClose]);

  useEffect(() => {
    if (page === null) return;
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    void renderHighRes(page, controller.signal)
      .then((bitmap) => {
        if (!active) { bitmap.close(); return; }
        const canvas = canvasRef.current;
        if (canvas !== null) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d');
          if (ctx !== null) { ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0); }
        }
        bitmap.close();
        setLoading(false);
      })
      .catch(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [page, renderHighRes]);

  if (page === null) return null;
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Page ${String(pageNumber)}`} onClick={onClose}>
      <div ref={modalCardRef} className="modal-card modal-card--wide" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>{isAr ? `معاينة مكبّرة — صفحة ${String(pageNumber)}` : `Zoom Preview — Page ${String(pageNumber)}`}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="lightbox-body">
          {loading && <p className="field-hint">{isAr ? 'جارٍ التصيير...' : 'Rendering...'}</p>}
          <canvas ref={canvasRef} className="lightbox-canvas" />
        </div>
      </div>
    </div>
  );
}
