import { useEffect, useRef, useState } from 'react';
import { openLocalPdfJsDocument, type PdfJsDocument } from '@core/rendering/pdfjsLoader';
import { useI18n } from '@i18n/I18nProvider';

export interface QuickViewerModalProps {
  readonly fileName: string;
  readonly buffer: ArrayBuffer | null;
  readonly onClose: () => void;
}

export function QuickViewerModal({ fileName, buffer, onClose }: QuickViewerModalProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loadedDoc, setLoadedDoc] = useState<PdfJsDocument | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [zoom, setZoom] = useState(1.2);
  const [loading, setLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [matchedPages, setMatchedPages] = useState<readonly number[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (buffer === null) {
      setLoadedDoc(null);
      return;
    }

    const state = { active: true };
    let currentDoc: PdfJsDocument | null = null;
    setPageNum(1);
    setMatchedPages([]);
    setSearchQuery('');
    setViewerError(null);
    setLoading(true);
    setLoadedDoc(null);

    void openLocalPdfJsDocument(new Uint8Array(buffer))
      .then((doc) => {
        if (!state.active) {
          void doc.destroy();
          return;
        }
        currentDoc = doc;
        setLoadedDoc(doc);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!state.active) return;
        setLoading(false);
        setViewerError(
          err instanceof Error
            ? err.message
            : isAr
              ? 'تعذر عرض صفحات ملف PDF.'
              : 'Failed to render PDF pages.',
        );
      });

    return () => {
      state.active = false;
      if (currentDoc !== null) {
        void currentDoc.destroy();
      }
    };
  }, [buffer, isAr]);

  useEffect(() => {
    if (loadedDoc === null) return;
    const state = { active: true };
    const safePage = Math.min(loadedDoc.numPages, Math.max(1, pageNum));

    void loadedDoc
      .getPage(safePage)
      .then(async (page) => {
        try {
          if (!state.active) return;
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
      })
      .catch((err: unknown) => {
        if (!state.active) return;
        setViewerError(err instanceof Error ? err.message : 'Page render failed.');
      });

    return () => {
      state.active = false;
    };
  }, [loadedDoc, pageNum, zoom]);

  const handleSearch = async (): Promise<void> => {
    const q = searchQuery.trim().toLowerCase();
    if (loadedDoc === null || q.length === 0) {
      setMatchedPages([]);
      return;
    }
    setSearching(true);
    const hits: number[] = [];
    try {
      for (let i = 1; i <= loadedDoc.numPages; i += 1) {
        const page = await loadedDoc.getPage(i);
        try {
          const tc = await page.getTextContent();
          const text = tc.items
            .map((item) => item.str ?? '')
            .join(' ')
            .toLowerCase();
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
  const numPages = loadedDoc?.numPages ?? 0;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${fileName}`}
      onClick={onClose}
    >
      <div
        className="modal-card modal-card--wide"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <header className="modal-header">
          <strong>
            👁 {fileName} ({numPages > 0 ? `${String(pageNum)} / ${String(numPages)}` : '...'})
          </strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.6rem' }}>
          <button
            type="button"
            className="btn btn--sm"
            disabled={pageNum <= 1}
            onClick={() => {
              setPageNum((p) => Math.max(1, p - 1));
            }}
          >
            ◀
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled={pageNum >= numPages}
            onClick={() => {
              setPageNum((p) => Math.min(numPages, p + 1));
            }}
          >
            ▶
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1))));
            }}
          >
            −
          </button>
          <span className="meta-chip">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(1))));
            }}
          >
            +
          </button>

          <input
            type="search"
            className="text-input"
            style={{ flex: 1, minInlineSize: '150px' }}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSearch();
            }}
            placeholder={isAr ? 'ابحث عن كلمة داخل المستند...' : 'Search word inside PDF...'}
          />
          <button
            type="button"
            className="btn btn--sm btn--primary"
            disabled={searching || loadedDoc === null}
            onClick={() => {
              void handleSearch();
            }}
          >
            {searching ? '...' : isAr ? 'بحث' : 'Find'}
          </button>
        </div>

        {matchedPages.length > 0 && (
          <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.6rem' }}>
            <span className="field-hint">{isAr ? 'وُجد في الصفحات:' : 'Matched pages:'}</span>
            {matchedPages.map((p) => (
              <button
                key={p}
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setPageNum(p);
                }}
              >
                {p}
              </button>
            ))}
          </div>
        )}

        {viewerError !== null && (
          <div className="alert-banner alert-banner--danger" role="alert">
            {viewerError}
          </div>
        )}

        <div className="lightbox-body">
          {loading && (
            <p className="field-hint">
              {isAr ? 'جارٍ تحميل صفحات المستند...' : 'Loading PDF pages...'}
            </p>
          )}
          <canvas ref={canvasRef} className="lightbox-canvas" />
        </div>
      </div>
    </div>
  );
}
