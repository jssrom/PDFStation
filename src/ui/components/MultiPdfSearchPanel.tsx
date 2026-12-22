import { useCallback, useRef, useState, type DragEvent, type SyntheticEvent } from 'react';
import type { MultiPdfSearchHit } from '@core/engines/everyday/pdfSafetyAndSearchEngine';
import { useI18n } from '@i18n/I18nProvider';

interface PickedFile {
  readonly fileName: string;
  readonly buffer: ArrayBuffer;
}

type SearchState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'searching' }
  | { readonly kind: 'done'; readonly query: string; readonly hits: readonly MultiPdfSearchHit[] }
  | { readonly kind: 'error'; readonly message: string };

const MAX_SHOWN_HITS = 50;

/**
 * Search inside many PDFs at once. Files stay in memory on this device; the search ignores
 * vowel marks, hamza forms and ة/ه, and reads pages whose text layer lost letters a second way.
 */
export function MultiPdfSearchPanel() {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [files, setFiles] = useState<readonly PickedFile[]>([]);
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState>({ kind: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = useCallback(async (list: readonly File[]) => {
    const pdfs = list.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (pdfs.length === 0) return;
    const loaded = await Promise.all(pdfs.map(async (f) => ({ fileName: f.name, buffer: await f.arrayBuffer() })));
    setFiles((prev) => {
      const names = new Set(prev.map((p) => p.fileName));
      return [...prev, ...loaded.filter((l) => !names.has(l.fileName))];
    });
    setState({ kind: 'idle' });
  }, []);

  const runSearch = useCallback(
    async (e?: SyntheticEvent) => {
      e?.preventDefault();
      const q = query.trim();
      if (q.length === 0 || files.length === 0) return;
      setState({ kind: 'searching' });
      try {
        const { searchAcrossMultiplePdfsArabicAware } = await import('@core/engines/everyday/pdfSafetyAndSearchEngine');
        // Hand the engine copies: pdf.js and MuPDF may take ownership of the bytes they read.
        const hits = await searchAcrossMultiplePdfsArabicAware(
          files.map((f) => ({ fileName: f.fileName, buffer: f.buffer.slice(0) })),
          q,
        );
        setState({ kind: 'done', query: q, hits });
      } catch (err) {
        setState({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    },
    [files, query],
  );

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    void addFiles(Array.from(e.dataTransfer.files));
  };

  const totalHits = state.kind === 'done' ? state.hits.reduce((n, h) => n + h.matchCount, 0) : 0;
  const filesWithHits = state.kind === 'done' ? new Set(state.hits.map((h) => h.fileName)).size : 0;

  return (
    <div className="tool-panel" data-testid="multi-pdf-search">
      <div
        className="dropzone"
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={onDrop}
      >
        <p style={{ margin: 0 }}>
          {isAr ? 'اسحب ملفات PDF هنا أو اضغط لاختيار عدة ملفات' : 'Drop PDFs here or tap to pick several files'}
        </p>
        <small className="field-hint">
          {isAr ? 'تبقى الملفات على جهازك ولا تُرفع إلى أي مكان.' : 'Files stay on your device and are never uploaded.'}
        </small>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          aria-label={isAr ? 'اختر ملفات PDF للبحث' : 'Pick PDFs to search'}
          onChange={(e) => {
            void addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </div>

      {files.length > 0 && (
        <ul className="doc-list" aria-label={isAr ? 'الملفات المختارة' : 'Chosen files'}>
          {files.map((f) => (
            <li key={f.fileName} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'center' }}>
              <bdi>{f.fileName}</bdi>
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                aria-label={isAr ? `إزالة ${f.fileName}` : `Remove ${f.fileName}`}
                onClick={() => {
                  setFiles((prev) => prev.filter((p) => p.fileName !== f.fileName));
                  setState({ kind: 'idle' });
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <form className="actions-row" onSubmit={(e) => void runSearch(e)} style={{ marginBlockStart: '0.5rem' }}>
        <input
          type="search"
          className="text-input"
          style={{ flex: 1 }}
          value={query}
          onChange={(e) => { setQuery(e.target.value); }}
          placeholder={isAr ? 'الكلمة أو العبارة (مثال: الاختبار النهائي)' : 'Word or phrase (e.g. final exam)'}
          aria-label={isAr ? 'كلمة البحث' : 'Search words'}
        />
        <button
          type="submit"
          className="btn btn--primary"
          disabled={files.length === 0 || query.trim().length === 0 || state.kind === 'searching'}
        >
          {state.kind === 'searching' ? (isAr ? 'جارٍ البحث…' : 'Searching…') : isAr ? 'ابحث' : 'Search'}
        </button>
      </form>
      {files.length === 0 && (
        <small className="field-hint">{isAr ? 'أضف ملفاً واحداً على الأقل، ثم اكتب ما تبحث عنه.' : 'Add at least one file, then type what to find.'}</small>
      )}

      <div role="status" aria-live="polite">
        {state.kind === 'error' && <p className="alert-banner alert-banner--danger">{isAr ? 'تعذّر البحث في أحد الملفات.' : 'One of the files could not be searched.'}</p>}
        {state.kind === 'done' && state.hits.length === 0 && (
          <p className="alert-banner alert-banner--notice" data-testid="multi-search-empty">
            {isAr
              ? `لم يُعثر على «${state.query}» في ${String(files.length)} ملف. جرّب كلمة أقصر، وإن كان الملف ممسوحاً ضوئياً فشغّل «استخراج النص» عليه أولاً.`
              : `No match for “${state.query}” in ${String(files.length)} file(s). Try a shorter word; for a scanned file, run Extract Text (OCR) on it first.`}
          </p>
        )}
        {state.kind === 'done' && state.hits.length > 0 && (
          <>
            <p className="text-safe" data-testid="multi-search-summary">
              {isAr
                ? `✓ ${String(totalHits)} نتيجة في ${String(filesWithHits)} من ${String(files.length)} ملف.`
                : `✓ ${String(totalHits)} match(es) in ${String(filesWithHits)} of ${String(files.length)} file(s).`}
            </p>
            <ul className="doc-list">
              {state.hits.slice(0, MAX_SHOWN_HITS).map((h, i) => (
                <li key={`mh-${String(i)}`} style={{ fontSize: 'var(--text-sm)' }}>
                  <strong><bdi>{h.fileName}</bdi></strong> — {isAr ? `صفحة ${String(h.pageNumber)}` : `page ${String(h.pageNumber)}`}
                  {h.matchCount > 1 ? ` (×${String(h.matchCount)})` : ''}
                  <div dir="auto" className="field-hint">{h.snippet}</div>
                </li>
              ))}
            </ul>
            {state.hits.length > MAX_SHOWN_HITS && (
              <small className="field-hint">
                {isAr ? `تُعرض أول ${String(MAX_SHOWN_HITS)} صفحة فقط.` : `Showing the first ${String(MAX_SHOWN_HITS)} pages.`}
              </small>
            )}
          </>
        )}
      </div>
    </div>
  );
}
