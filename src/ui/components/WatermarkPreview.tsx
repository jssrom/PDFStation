import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PageReference } from '@core/types';
import type { WatermarkPosition } from '@core/types.securityAndBatch';
import { useI18n } from '@i18n/I18nProvider';

export interface WatermarkPreviewProps {
  /** First page of the user's file, or null before a file is added. */
  readonly page: PageReference | null;
  readonly renderPage: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly pageWidthMm: number;
  readonly pageHeightMm: number;
  readonly text: string;
  readonly position: WatermarkPosition;
  readonly opacity: number;
  readonly fontSize: number;
  /** Page number text as it will appear on page 1, or an empty string. */
  readonly pageNumber: string;
}

const PT_PER_MM = 72 / 25.4;
const FONT = 'PdfStationStampFont';
let fontReady: Promise<boolean> | null = null;

/** The font the tool writes with, so letters and widths in the preview are the real ones. */
function loadStampFont(): Promise<boolean> {
  fontReady ??= new FontFace(FONT, `url(${new URL('fonts/DejaVuSans-ArabicLatin.ttf', document.baseURI).href})`)
    .load()
    .then((face) => { document.fonts.add(face); return true; })
    .catch(() => false);
  return fontReady;
}

function textWidth(text: string, size: number): number {
  const ctx = document.createElement('canvas').getContext('2d');
  if (ctx === null) return text.length * size * 0.5;
  ctx.font = `${String(size)}px ${FONT}, sans-serif`;
  return ctx.measureText(text).width;
}

/**
 * The watermark and page number on the first page of the user's own file, placed with the same
 * rules as executeWatermarkAndNumbering (36 pt from the edges, long text made smaller to fit).
 */
export function WatermarkPreview({ page, renderPage, pageWidthMm, pageHeightMm, text, position, opacity, fontSize, pageNumber }: WatermarkPreviewProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [aspect, setAspect] = useState(0);
  const [, setFontLoaded] = useState(false);

  useEffect(() => {
    const run = { live: true };
    void loadStampFont().then((ok) => { if (run.live) setFontLoaded(ok); });
    return () => { run.live = false; };
  }, []);

  const pageKey = page === null ? '' : `${page.documentId}:${String(page.sourcePageIndex)}:${String(page.rotation)}`;
  const pageRef = useRef(page);
  useLayoutEffect(() => { pageRef.current = page; }, [page]);
  useEffect(() => {
    const target = pageRef.current;
    if (target === null || pageKey === '') { setAspect(0); return; }
    const controller = new AbortController();
    void renderPage(target, controller.signal)
      .then((bitmap) => {
        const canvas = canvasRef.current;
        if (controller.signal.aborted || canvas === null) { bitmap.close(); return; }
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
        setAspect(bitmap.width / bitmap.height);
        bitmap.close();
      })
      .catch(() => { if (!controller.signal.aborted) setAspect(0); });
    return () => { controller.abort(); };
  }, [pageKey, renderPage]);

  // Page size in points, turned the way the page is shown.
  const long = Math.max(pageWidthMm, pageHeightMm) * PT_PER_MM;
  const short = Math.min(pageWidthMm, pageHeightMm) * PT_PER_MM;
  const landscape = aspect > 0 ? aspect > 1 : pageWidthMm > pageHeightMm;
  const w = landscape ? long : short;
  const h = landscape ? short : long;

  const mark = text.trim();
  const fullWidth = mark === '' ? 0 : textWidth(mark, fontSize);
  const room = position === 'diagonal' ? Math.hypot(w, h) * 0.72 : w - 72;
  const size = fullWidth > room ? Math.max(10, fontSize * (room / fullWidth)) : fontSize;
  const cap = size * 0.76;
  const [x, y, anchor] =
    position === 'top-start' ? [36, 36 + cap, 'left'] as const
    : position === 'bottom-end' ? [w - 36, h - 36, 'right'] as const
    : [w / 2, h / 2 + cap / 2, 'middle'] as const;
  // SVG's start and end follow the text direction; the tool measures from the left of the page.
  const rtl = /[\u0590-\u08FF\uFB1D-\uFEFC]/.test(mark);
  const textAnchor = anchor === 'middle' ? 'middle' : (anchor === 'left') === rtl ? 'end' : 'start';

  return (
    <figure className="page-preview">
      <div className="page-preview-sheet" style={{ aspectRatio: `${String(w)} / ${String(h)}`, inlineSize: `min(100%, ${String(Math.round(Math.min(280, (360 * w) / h)))}px)` }}>
        <canvas ref={canvasRef} hidden={aspect === 0} />
        <svg viewBox={`0 0 ${String(w)} ${String(h)}`} role="img" aria-label={isAr ? 'معاينة على صفحتك الأولى' : 'Preview on your first page'} fontFamily={`${FONT}, sans-serif`}>
          {mark !== '' && (
            <text x={x} y={y} fontSize={size} textAnchor={textAnchor} direction={rtl ? 'rtl' : 'ltr'} fill="rgb(89,89,115)" fillOpacity={opacity} transform={position === 'diagonal' ? `rotate(-45 ${String(w / 2)} ${String(h / 2)})` : undefined}>
              {mark}
            </text>
          )}
          {pageNumber !== '' && (
            <text x={w / 2} y={h - 22} fontSize={11} textAnchor="middle" fill="rgb(51,51,51)">{pageNumber}</text>
          )}
        </svg>
      </div>
      <figcaption className="field-hint">
        {page === null
          ? isAr ? 'أضف ملفك لترى النتيجة على صفحته الأولى.' : 'Add your file to see the result on its first page.'
          : isAr ? 'هكذا ستظهر صفحتك الأولى.' : 'This is how your first page will look.'}
      </figcaption>
    </figure>
  );
}
