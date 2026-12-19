import { useEffect, useRef, useState } from 'react';
import { openLocalPdfJsDocument } from '@core/rendering/pdfjsLoader';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';

export interface ReadabilityLoupeModalProps {
  readonly fileName: string;
  readonly buffer: ArrayBuffer | null;
  readonly onClose: () => void;
}

/**
 * Suggestion #22: 1:1 / 2x Readability Loupe to inspect Arabic diacritics & small print
 * sharpness on compressed or cleaned scan outputs before downloading.
 */
export function ReadabilityLoupeModal({ fileName, buffer, onClose }: ReadabilityLoupeModalProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scale, setScale] = useState<2 | 3>(2);
  const [busy, setBusy] = useState(false);

  useModalA11y(buffer !== null, onClose, dialogRef);

  useEffect(() => {
    if (buffer === null) return;
    let cancelled = false;
    const isCancelled = (): boolean => cancelled;
    setBusy(true);
    void openLocalPdfJsDocument(new Uint8Array(buffer))
      .then(async (doc) => {
        try {
          if (isCancelled()) return;
          const page = await doc.getPage(1);
          try {
            const vp = page.getViewport({ scale });
            const canvas = canvasRef.current;
            if (canvas === null || isCancelled()) return;
            canvas.width = Math.min(1800, Math.round(vp.width));
            canvas.height = Math.min(2200, Math.round(vp.height));
            const ctx = canvas.getContext('2d');
            if (ctx === null) return;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
          } finally {
            page.cleanup();
          }
        } finally {
          await doc.destroy();
          if (!isCancelled()) setBusy(false);
        }
      })
      .catch(() => { if (!isCancelled()) setBusy(false); });
    return () => { cancelled = true; };
  }, [buffer, scale]);

  if (buffer === null) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={isAr ? 'عدسة فحص وضوح النص' : 'Readability Loupe'} onClick={onClose}>
      <div ref={dialogRef} className="modal-card modal-card--wide" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>🔎 {isAr ? `عدسة الوضوح 1:1 — ${fileName}` : `1:1 Readability Loupe — ${fileName}`}</strong>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className={scale === 2 ? 'btn btn--sm btn--primary' : 'btn btn--sm'} onClick={() => { setScale(2); }}>200%</button>
            <button type="button" className={scale === 3 ? 'btn btn--sm btn--primary' : 'btn btn--sm'} onClick={() => { setScale(3); }}>300%</button>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
          </div>
        </header>
        <p className="field-hint" style={{ margin: '0 0 0.5rem' }}>
          {isAr
            ? 'تحقق من وضوح التشكيل العربي والخطوط الدقيقة والأختام قبل تنزيل الملف.'
            : 'Inspect Arabic diacritics, small print, and stamps at high magnification before downloading.'}
        </p>
        <div className="loupe-scroll-viewport">
          {busy && <div className="thumb-skeleton" style={{ blockSize: '260px', inlineSize: '100%' }} aria-busy="true" />}
          <canvas ref={canvasRef} style={{ background: '#ffffff', display: busy ? 'none' : 'block' }} />
        </div>
      </div>
    </div>
  );
}
