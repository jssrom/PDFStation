import { useModalA11y } from '@ui/hooks/useModalA11y';
import { useEffect, useRef, useState } from 'react';
import { openLocalPdfJsDocument } from '@core/rendering/pdfjsLoader';
import { useI18n } from '@i18n/I18nProvider';

async function renderFirstPageDataUrl(buffer: ArrayBuffer): Promise<string> {
  const doc = await openLocalPdfJsDocument(new Uint8Array(buffer));
  try {
    const page = await doc.getPage(1);
    try {
      const baseVp = page.getViewport({ scale: 1 });
      const scale = 800 / Math.max(1, baseVp.width);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(vp.width));
      canvas.height = Math.max(1, Math.ceil(vp.height));
      const ctx = canvas.getContext('2d');
      if (ctx === null) return '';
      ctx.direction = 'ltr';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const url = canvas.toDataURL('image/png');
      canvas.width = 0;
      canvas.height = 0;
      return url;
    } finally {
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
}

export interface BeforeAfterSliderProps {
  readonly beforeBuffer: ArrayBuffer;
  readonly afterBuffer: ArrayBuffer;
  readonly onClose: () => void;
}

export function BeforeAfterSlider({ beforeBuffer, afterBuffer, onClose }: BeforeAfterSliderProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(true, onClose, modalCardRef);

  const [viewMode, setViewMode] = useState<'slider' | 'side-by-side'>('slider');
  const [splitPct, setSplitPct] = useState(50);
  const [zoomPct, setZoomPct] = useState(100);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [beforeUrl, setBeforeUrl] = useState<string | null>(null);
  const [afterUrl, setAfterUrl] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    const state = { active: true };
    setErrMsg(null);
    void Promise.all([renderFirstPageDataUrl(beforeBuffer), renderFirstPageDataUrl(afterBuffer)])
      .then(([b, a]) => {
        if (!state.active) return;
        setBeforeUrl(b);
        setAfterUrl(a);
      })
      .catch((err: unknown) => {
        if (!state.active) return;
        setErrMsg(err instanceof Error ? err.message : 'Failed to render comparison.');
      });
    return () => { state.active = false; };
  }, [beforeBuffer, afterBuffer]);

  const imgTransform = {
    transform: `scale(${String(zoomPct / 100)}) translate(${String(panX)}px, ${String(panY)}px)`,
    transformOrigin: 'center center',
    transition: 'transform 120ms ease',
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={isAr ? 'مقارنة قبل وبعد' : 'Before and After Comparison'} onClick={onClose}>
      <div ref={modalCardRef} className="modal-card modal-card--wide" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>{isAr ? 'مقارنة الجودة: قبل ↔ بعد' : 'Quality Comparison: Before ↔ After'}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={isAr ? 'إغلاق' : 'Close'}>×</button>
        </header>

        <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.6rem', justifyContent: 'space-between' }}>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className={viewMode === 'slider' ? 'btn btn--sm btn--primary' : 'btn btn--sm'} onClick={() => { setViewMode('slider'); }}>
              ◧ {isAr ? 'منزلق متطابق' : 'Split slider'}
            </button>
            <button type="button" className={viewMode === 'side-by-side' ? 'btn btn--sm btn--primary' : 'btn btn--sm'} onClick={() => { setViewMode('side-by-side'); }}>
              ▥ {isAr ? 'جنباً إلى جنب' : 'Side by side'}
            </button>
          </div>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className="btn btn--sm" onClick={() => { setZoomPct((z) => Math.max(100, z - 25)); }}>−</button>
            <span className="meta-chip">{String(zoomPct)}%</span>
            <button type="button" className="btn btn--sm" onClick={() => { setZoomPct((z) => Math.min(250, z + 25)); }}>+</button>
            {zoomPct > 100 && (
              <>
                <button type="button" className="btn btn--sm" aria-label="Pan left" onClick={() => { setPanX((p) => p + 36); }}>←</button>
                <button type="button" className="btn btn--sm" aria-label="Pan right" onClick={() => { setPanX((p) => p - 36); }}>→</button>
                <button type="button" className="btn btn--sm" aria-label="Pan up" onClick={() => { setPanY((p) => p + 36); }}>↑</button>
                <button type="button" className="btn btn--sm" aria-label="Pan down" onClick={() => { setPanY((p) => p - 36); }}>↓</button>
                <button type="button" className="btn btn--sm" onClick={() => { setZoomPct(100); setPanX(0); setPanY(0); }}>{isAr ? 'إعادة ضبط' : 'Reset'}</button>
              </>
            )}
          </div>
        </div>

        {errMsg !== null ? (
          <div className="alert-banner alert-banner--danger" role="alert">{errMsg}</div>
        ) : beforeUrl === null || afterUrl === null ? (
          <p className="field-hint">{isAr ? 'جارٍ تحضير معاينة الصفحة الأولى...' : 'Rendering Page 1 comparison...'}</p>
        ) : viewMode === 'slider' ? (
          <>
            <div className="ba-stage" dir="ltr" style={{ overflow: 'hidden' }}>
              <img src={afterUrl} alt="After processing" className="ba-img" style={imgTransform} />
              <div className="ba-overlay" style={{ clipPath: `inset(0 ${String(100 - splitPct)}% 0 0)` }}>
                <img src={beforeUrl} alt="Before processing" className="ba-img" style={imgTransform} />
              </div>
              <div className="ba-divider" style={{ left: `${String(splitPct)}%` }} />
              <span className="ba-tag ba-tag--left">{isAr ? 'قبل (الأصل)' : 'Before'}</span>
              <span className="ba-tag ba-tag--right">{isAr ? 'بعد (الناتج)' : 'After'}</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={splitPct}
              aria-label={isAr ? 'منزلق المقارنة' : 'Comparison split slider'}
              className="ba-range"
              onChange={(e) => { setSplitPct(Number(e.target.value)); }}
            />
          </>
        ) : (
          <div className="bayan-split-grid" dir="ltr">
            <div style={{ overflow: 'hidden', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-sm)', background: '#ffffff' }}>
              <div className="meta-chip" style={{ margin: '0.4rem' }}>{isAr ? 'قبل (الأصل)' : 'Before (Original)'}</div>
              <img src={beforeUrl} alt="Before processing" style={{ width: '100%', display: 'block', ...imgTransform }} />
            </div>
            <div style={{ overflow: 'hidden', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-sm)', background: '#ffffff' }}>
              <div className="meta-chip" style={{ margin: '0.4rem' }}>{isAr ? 'بعد (الناتج)' : 'After (Result)'}</div>
              <img src={afterUrl} alt="After processing" style={{ width: '100%', display: 'block', ...imgTransform }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
