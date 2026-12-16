import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@i18n/I18nProvider';

interface PdfJsViewport { readonly width: number; readonly height: number; }
interface PdfJsPage {
  getViewport(params: { readonly scale: number }): PdfJsViewport;
  render(params: { readonly canvasContext: CanvasRenderingContext2D; readonly viewport: PdfJsViewport }): { readonly promise: Promise<void> };
  getTextContent(): Promise<{ readonly items: readonly { readonly str?: string }[] }>;
  cleanup(): void;
}
interface PdfJsDocument { readonly numPages: number; getPage(pageNumber: number): Promise<PdfJsPage>; destroy(): Promise<void>; }
interface PdfJsModule { getDocument(src: { readonly data: Uint8Array; readonly useWorkerFetch: boolean }): { readonly promise: Promise<PdfJsDocument> }; }

export interface QuickViewerModalProps {
  readonly fileName: string;
  readonly buffer: ArrayBuffer | null;
  readonly onClose: () => void;
}

export function QuickViewerModal({ fileName, buffer, onClose }: QuickViewerModalProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const docRef = useRef<PdfJsDocument | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [zoom, setZoom] = useState(1.2);
  const [searchQuery, setSearchQuery] = useState('');
  const [matchedPages, setMatchedPages] = useState<readonly number[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (buffer === null) return;
    const state = { active: true };
    setPageNum(1);
    setMatchedPages([]);
    setSearchQuery('');

    void (async () => {
      const pdfjs = (await import('pdfjs-dist')) as unknown as PdfJsModule;
      const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer.slice(0)), useWorkerFetch: false }).promise;
      if (!state.active) { await doc.destroy(); return; }
      docRef.current = doc;
      setNumPages(doc.numPages);
    })();

    return () => {
      state.active = false;
      const d = docRef.current;
      docRef.current = null;
      if (d !== null) void d.destroy();
    };
  }, [buffer]);

  useEffect(() => {
    const doc = docRef.current;
    if (doc === null || numPages === 0) return;
    let active = true;
    void doc.getPage(Math.min(numPages, Math.max(1, pageNum))).then(async (page) => {
      try {
        if (!active) return;
        const vp = page.getViewport({ scale: zoom });
        const canvas = canvasRef.current;
        if (canvas === null) return;
        canvas.width = Math.max(1, Math.ceil(vp.width));
        canvas.height = Math.max(1, Math.ceil(vp.height));
        const ctx = canvas.getContext('2d');
        if (ctx === null) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
      } finally {
        page.cleanup();
      }
    });
    return () => { active = false; };
  }, [numPages, pageNum, zoom]);

  const handleSearch = async (): Promise<void> => {
    const doc = docRef.current;
    const q = searchQuery.trim().toLowerCase();
    if (doc === null || q.length === 0) { setMatchedPages([]); return; }
    setSearching(true);
    const hits: number[] = [];
    try {
      for (let i = 1; i <= doc.numPages; i += 1) {
        const page = await doc.getPage(i);
        try {
          const tc = await page.getTextContent();
          const text = tc.items.map((item) => item.str ?? '').join(' ').toLowerCase();
          if (text.includes(q)) hits.push(i);
        } finally {
          page.cleanup();
        }
      }
      setMatchedPages(hits);
      const firstHit = hits[0];
      if (firstHit !== undefined) setPageNum(firstHit);
    } finally {
      setSearching(false);
    }
  };

  if (buffer === null) return null;
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Preview ${fileName}`} onClick={onClose}>
      <div className="modal-card modal-card--wide" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>👁 {fileName} ({pageNum} / {numPages})</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </header>

        <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.6rem' }}>
          <button type="button" className="btn btn--sm" disabled={pageNum <= 1} onClick={() => { setPageNum((p) => Math.max(1, p - 1)); }}>◀</button>
          <button type="button" className="btn btn--sm" disabled={pageNum >= numPages} onClick={() => { setPageNum((p) => Math.min(numPages, p + 1)); }}>▶</button>
          <button type="button" className="btn btn--sm" onClick={() => { setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1)))); }}>−</button>
          <span className="meta-chip">{Math.round(zoom * 100)}%</span>
          <button type="button" className="btn btn--sm" onClick={() => { setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(1)))); }}>+</button>

          <input
            type="search"
            className="text-input"
            style={{ flex: 1, minInlineSize: '150px' }}
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); }}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleSearch(); }}
            placeholder={isAr ? 'ابحث عن كلمة داخل المستند...' : 'Search word inside PDF...'}
          />
          <button type="button" className="btn btn--sm btn--primary" disabled={searching} onClick={() => { void handleSearch(); }}>
            {searching ? '...' : isAr ? 'بحث' : 'Find'}
          </button>
        </div>

        {matchedPages.length > 0 && (
          <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.6rem' }}>
            <span className="field-hint">{isAr ? 'وُجد في الصفحات:' : 'Matched pages:'}</span>
            {matchedPages.map((p) => (
              <button key={p} type="button" className="btn btn--sm" onClick={() => { setPageNum(p); }}>
                {p}
              </button>
            ))}
          </div>
        )}

        <div className="lightbox-body">
          <canvas ref={canvasRef} className="lightbox-canvas" />
        </div>
      </div>
    </div>
  );
}
