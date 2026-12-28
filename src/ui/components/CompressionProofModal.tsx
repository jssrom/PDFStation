import { useEffect, useRef, useState } from 'react';
import { openLocalPdfJsDocument } from '@core/rendering/pdfjsLoader';
import type { CompressionPreset } from '@core/types';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';

export interface CompressionProofModalProps {
  readonly open: boolean;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly pageCount: number;
  readonly onChoosePreset: (preset: CompressionPreset) => void;
  readonly onClose: () => void;
}

interface CandidateSample {
  readonly dataUrl: string;
  readonly pageBytes: number;
}

async function renderCandidate(buf: ArrayBuffer, dpi: number, quality: number): Promise<CandidateSample> {
  const doc = await openLocalPdfJsDocument(new Uint8Array(buf));
  try {
    const page = await doc.getPage(1);
    try {
      const vp = page.getViewport({ scale: dpi / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.min(1800, Math.round(vp.width)));
      canvas.height = Math.max(1, Math.min(2400, Math.round(vp.height)));
      const ctx = canvas.getContext('2d');
      if (ctx === null) return { dataUrl: '', pageBytes: 0 };
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const approxBytes = Math.round(((dataUrl.length - 'data:image/jpeg;base64,'.length) * 3) / 4);
      canvas.width = 0;
      canvas.height = 0;
      return { dataUrl, pageBytes: Math.max(1024, approxBytes) };
    } finally {
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
}

export function CompressionProofModal({
  open,
  loadPdfBuffer,
  pageCount,
  onChoosePreset,
  onClose,
}: CompressionProofModalProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const cardRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(open, onClose, cardRef);

  const [webCand, setWebCand] = useState<CandidateSample | null>(null);
  const [balCand, setBalCand] = useState<CandidateSample | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomMode, setZoomMode] = useState<'full' | 'crop-2x' | 'crop-3x'>('crop-2x');

  useEffect(() => {
    if (!open) return;
    let active = true;
    const isActive = (): boolean => active;
    setWebCand(null);
    setBalCand(null);
    setError(null);
    void loadPdfBuffer()
      .then(async (buf) => {
        if (!isActive() || buf === null) return;
        const [w, b] = await Promise.all([
          renderCandidate(buf, 96, 0.58),
          renderCandidate(buf, 150, 0.78),
        ]);
        if (!isActive()) return;
        setWebCand(w);
        setBalCand(b);
      })
      .catch((err: unknown) => {
        if (isActive()) setError(err instanceof Error ? err.message : 'Preview failed');
      });
    return () => { active = false; };
  }, [loadPdfBuffer, open]);

  if (!open) return null;

  const fmtEstTotal = (pageBytes: number): string => {
    const total = pageBytes * Math.max(1, pageCount);
    return total >= 1_000_000 ? `~${(total / 1_000_000).toFixed(2)} MB` : `~${String(Math.round(total / 1000))} KB`;
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={isAr ? 'مقارنة إعدادين للضغط' : 'Compare two compression candidates'} onClick={onClose}>
      <div ref={cardRef} className="modal-card modal-card--wide" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>⚖ {isAr ? 'مقارنة قرار الضغط: أوضح عينة نصية بالتكبير نفسه' : 'Compression Decision Proof: Same-Zoom Text Comparison'}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={isAr ? 'إغلاق' : 'Close'}>×</button>
        </header>
        <div className="actions-row" style={{ marginBlock: '0 0.65rem' }}>
          <button type="button" className={zoomMode === 'full' ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setZoomMode('full'); }}>{isAr ? 'الصفحة كاملة (1×)' : 'Full page (1×)'}</button>
          <button type="button" className={zoomMode === 'crop-2x' ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setZoomMode('crop-2x'); }}>{isAr ? 'تركيز منطقة النص (2×)' : 'Text crop zoom (2×)'}</button>
          <button type="button" className={zoomMode === 'crop-3x' ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setZoomMode('crop-3x'); }}>{isAr ? 'فحص دقيق للحروف (3×)' : 'Detail glyph zoom (3×)'}</button>
        </div>

        {error !== null ? (
          <div className="alert-banner alert-banner--danger" role="alert">{error}</div>
        ) : webCand === null || balCand === null ? (
          <p className="field-hint">{isAr ? 'جارٍ توليد عينة سريعة للصفحة الأولى...' : 'Rendering quick Page 1 proofs...'}</p>
        ) : (
          <div className="bayan-split-grid">
            <div className="card" style={{ padding: '0.7rem' }}>
              <div className="unified-frame-title-row">
                <strong>{isAr ? 'لواتساب والبريد (الأصغر)' : 'For WhatsApp and email (smallest)'}</strong>
                <span className="badge-pill">{fmtEstTotal(webCand.pageBytes)}</span>
              </div>
              <div style={{ overflow: 'hidden', maxBlockSize: zoomMode === 'full' ? 'none' : '240px', marginBlock: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-subtle)' }}>
                <img src={webCand.dataUrl} alt="Web 96 DPI sample" style={{ width: '100%', display: 'block', transformOrigin: '50% 30%', transform: zoomMode === 'crop-3x' ? 'scale(3)' : zoomMode === 'crop-2x' ? 'scale(2)' : 'none' }} />
              </div>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => { onChoosePreset('web'); onClose(); }}>
                {isAr ? 'اختيار وضع Web (أصغر حجم)' : 'Choose Web (Smallest)'}
              </button>
            </div>
            <div className="card" style={{ padding: '0.7rem' }}>
              <div className="unified-frame-title-row">
                <strong>{isAr ? 'للقراءة على الشاشة' : 'For reading on a screen'}</strong>
                <span className="badge-pill">{fmtEstTotal(balCand.pageBytes)}</span>
              </div>
              <div style={{ overflow: 'hidden', maxBlockSize: zoomMode === 'full' ? 'none' : '240px', marginBlock: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-subtle)' }}>
                <img src={balCand.dataUrl} alt="Balanced 150 DPI sample" style={{ width: '100%', display: 'block', transformOrigin: '50% 30%', transform: zoomMode === 'crop-3x' ? 'scale(3)' : zoomMode === 'crop-2x' ? 'scale(2)' : 'none' }} />
              </div>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => { onChoosePreset('balanced'); onClose(); }}>
                {isAr ? 'اختيار وضع Balanced (أوضح نص)' : 'Choose Balanced (Crisper text)'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
