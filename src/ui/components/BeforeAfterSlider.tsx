import { useEffect, useState } from 'react';
import { useI18n } from '@i18n/I18nProvider';

interface PdfJsViewport { readonly width: number; readonly height: number; }
interface PdfJsPage {
  getViewport(params: { readonly scale: number }): PdfJsViewport;
  render(params: { readonly canvasContext: CanvasRenderingContext2D; readonly viewport: PdfJsViewport }): { readonly promise: Promise<void> };
  cleanup(): void;
}
interface PdfJsDocument { getPage(pageNumber: number): Promise<PdfJsPage>; destroy(): Promise<void>; }
interface PdfJsModule { getDocument(src: { readonly data: Uint8Array; readonly useWorkerFetch: boolean }): { readonly promise: Promise<PdfJsDocument> }; }

async function renderFirstPageDataUrl(buffer: ArrayBuffer): Promise<string> {
  const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModule;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer.slice(0)), useWorkerFetch: false }).promise;
  try {
    const page = await doc.getPage(1);
    try {
      const baseVp = page.getViewport({ scale: 1 });
      const scale = 640 / Math.max(1, baseVp.width);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(vp.width));
      canvas.height = Math.max(1, Math.ceil(vp.height));
      const ctx = canvas.getContext('2d');
      if (ctx === null) return '';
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
  const [splitPct, setSplitPct] = useState(50);
  const [beforeUrl, setBeforeUrl] = useState<string | null>(null);
  const [afterUrl, setAfterUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([renderFirstPageDataUrl(beforeBuffer), renderFirstPageDataUrl(afterBuffer)]).then(([b, a]) => {
      if (!active) return;
      setBeforeUrl(b);
      setAfterUrl(a);
    });
    return () => { active = false; };
  }, [beforeBuffer, afterBuffer]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Before and After Comparison" onClick={onClose}>
      <div className="modal-card modal-card--wide" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>{isAr ? 'مقارنة الجودة: قبل ↔ بعد (اسحب المنزلق)' : 'Quality Comparison: Before ↔ After (Drag Slider)'}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </header>

        {beforeUrl === null || afterUrl === null ? (
          <p className="field-hint">{isAr ? 'جارٍ تحضير معاينة الصفحة الأولى...' : 'Rendering Page 1 comparison...'}</p>
        ) : (
          <>
            <div className="ba-stage" dir="ltr">
              <img src={afterUrl} alt="After processing" className="ba-img" />
              <div className="ba-overlay" style={{ clipPath: `inset(0 ${String(100 - splitPct)}% 0 0)` }}>
                <img src={beforeUrl} alt="Before processing" className="ba-img" />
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
              aria-label="Comparison split slider"
              className="ba-range"
              onChange={(e) => { setSplitPct(Number(e.target.value)); }}
            />
          </>
        )}
      </div>
    </div>
  );
}
