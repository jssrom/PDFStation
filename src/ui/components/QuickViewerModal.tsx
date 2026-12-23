import { useEffect, useRef, useState } from 'react';
import { openLocalPdfJsDocument, type PdfJsDocument } from '@core/rendering/pdfjsLoader';
import { computeDocumentPositionHash, loadSavedReadingPage, saveReadingPage } from '@core/utils/readingPositionStore';
import {
  filterInstalledOfflineVoices,
  loadDocumentViewingDirection,
  saveDocumentViewingDirection,
  type DocumentViewingDirection,
} from '@core/utils/workspacePowerUserUtils';
import { clampCanvasDimensions, containsArabicScript } from '@core/utils/securityUtils';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';

export interface QuickViewerModalProps {
  readonly fileName: string;
  readonly buffer: ArrayBuffer | null;
  readonly initialPage?: number;
  readonly onClose: () => void;
}

export function QuickViewerModal({ fileName, buffer, initialPage, onClose }: QuickViewerModalProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(buffer !== null, onClose, modalCardRef);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loadedDoc, setLoadedDoc] = useState<PdfJsDocument | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [zoom, setZoom] = useState(1.2);
  const [loading, setLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [matchedPages, setMatchedPages] = useState<readonly number[]>([]);
  const [searching, setSearching] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [readingTheme, setReadingTheme] = useState<'normal' | 'sepia' | 'night'>('normal');
  const [invertDocColors, setInvertDocColors] = useState(false);
  const [recipientViewMode, setRecipientViewMode] = useState<'standard' | 'clean' | 'phone'>('standard');
  const [readingRulerOn, setReadingRulerOn] = useState(false);
  const [readingRulerYPercent, setReadingRulerYPercent] = useState(38);
  const [viewingDir, setViewingDir] = useState<DocumentViewingDirection>(() => loadDocumentViewingDirection(fileName, isAr ? 'rtl' : 'ltr'));
  const [dirCueMsg, setDirCueMsg] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const docPositionKey = buffer !== null ? computeDocumentPositionHash(buffer) : '';

  useEffect(() => {
    if (buffer === null) {
      setLoadedDoc(null);
      return;
    }

    const controller = new AbortController();
    const isCancelled = (): boolean => controller.signal.aborted;
    let currentDoc: PdfJsDocument | null = null;
    setPageNum(1);
    setMatchedPages([]);
    setSearchQuery('');
    setViewerError(null);
    setDirCueMsg(null);
    setVoiceNotice(null);
    setViewingDir(loadDocumentViewingDirection(fileName, isAr ? 'rtl' : 'ltr'));
    setLoading(true);
    setLoadedDoc(null);

    void openLocalPdfJsDocument(new Uint8Array(buffer))
      .then((doc) => {
        if (isCancelled()) {
          void doc.destroy();
          return;
        }
        currentDoc = doc;
        const startPage = initialPage !== undefined && initialPage >= 1 ? initialPage : loadSavedReadingPage(docPositionKey);
        setPageNum(Math.min(doc.numPages, Math.max(1, startPage)));
        setLoadedDoc(doc);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (isCancelled()) return;
        setLoading(false);
        setViewerError(
          err instanceof Error
            ? err.message
            : isAr ? 'تعذر عرض صفحات ملف PDF.' : 'Failed to render PDF pages.',
        );
      });

    return () => {
      controller.abort();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
      setSpeaking(false);
      if (currentDoc !== null) void currentDoc.destroy();
    };
  }, [buffer, docPositionKey, fileName, initialPage, isAr]);

  // ArrowLeft / ArrowRight page navigation when not typing in search input
  useEffect(() => {
    if (loadedDoc === null) return;
    const total = loadedDoc.numPages;
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement) return;
      const isRtlNav = viewingDir === 'rtl';
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPageNum((p) => (isRtlNav ? Math.max(1, p - 1) : Math.min(total, p + 1)));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPageNum((p) => (isRtlNav ? Math.min(total, p + 1) : Math.max(1, p - 1)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [loadedDoc, viewingDir]);

  // UI 9: Render at devicePixelRatio (up to 2x) for crisp Retina / iPhone text!
  useEffect(() => {
    if (loadedDoc === null) return;
    const controller = new AbortController();
    const isCancelled = (): boolean => controller.signal.aborted;
    const safePage = Math.min(loadedDoc.numPages, Math.max(1, pageNum));

    void loadedDoc
      .getPage(safePage)
      .then(async (page) => {
        try {
          if (isCancelled()) return;
          const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
          const cssVp = page.getViewport({ scale: zoom });
          const rawHiResVp = page.getViewport({ scale: zoom * dpr });
          const clamped = clampCanvasDimensions(rawHiResVp.width, rawHiResVp.height);
          const renderVp =
            clamped.scaleFactor < 1
              ? page.getViewport({ scale: zoom * dpr * clamped.scaleFactor })
              : rawHiResVp;

          const canvas = canvasRef.current;
          if (canvas === null) return;
          canvas.width = clamped.width;
          canvas.height = clamped.height;
          canvas.style.width = `${String(Math.round(cssVp.width))}px`;
          canvas.style.maxWidth = '100%';
          canvas.style.height = 'auto';

          const ctx = canvas.getContext('2d');
          if (ctx === null) return;
          ctx.direction = 'ltr';
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
        } finally {
          page.cleanup();
        }
      })
      .catch((err: unknown) => {
        if (!isCancelled()) setViewerError(err instanceof Error ? err.message : 'Page render failed.');
      });

    return () => { controller.abort(); };
  }, [loadedDoc, pageNum, zoom]);

  const handleSearch = async (): Promise<void> => {
    const q = searchQuery.trim().toLowerCase();
    if (loadedDoc === null || q.length === 0) { setMatchedPages([]); return; }
    setSearching(true);
    const hits: number[] = [];
    try {
      for (let i = 1; i <= loadedDoc.numPages; i += 1) {
        const page = await loadedDoc.getPage(i);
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


  // Student 6: Read selected PDF page aloud using built-in browser speech voices (offline, zero network)
  const handleToggleReadAloud = async (): Promise<void> => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || loadedDoc === null) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const safePage = Math.min(loadedDoc.numPages, Math.max(1, pageNum));
    const page = await loadedDoc.getPage(safePage);
    let pageText = '';
    try {
      const tc = await page.getTextContent();
      pageText = tc.items.map((it) => it.str ?? '').join(' ').replace(/\s+/g, ' ').trim();
    } finally {
      page.cleanup();
    }
    if (pageText.length === 0) return;

    const targetPrefix: 'ar' | 'en' = containsArabicScript(pageText) ? 'ar' : 'en';
    const rawVoices = window.speechSynthesis.getVoices();
    const offlineCheck = filterInstalledOfflineVoices(
      rawVoices.map((v) => ({ name: v.name, lang: v.lang, localService: v.localService })),
      targetPrefix,
    );
    setVoiceNotice(isAr ? offlineCheck.noticeAr : offlineCheck.noticeEn);
    if (!offlineCheck.available) {
      setSpeaking(false);
      return;
    }

    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(pageText.slice(0, 4000));
    const chosenVoice = rawVoices.find((v) => v.localService && v.lang.toLowerCase().startsWith(targetPrefix));
    if (chosenVoice !== undefined) utter.voice = chosenVoice;
    utter.lang = chosenVoice?.lang ?? (targetPrefix === 'ar' ? 'ar-SA' : 'en-US');
    utter.onend = () => { setSpeaking(false); };
    utter.onerror = () => { setSpeaking(false); };
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  useEffect(() => {
    if (loadedDoc !== null && pageNum >= 1 && docPositionKey.length > 0) {
      saveReadingPage(docPositionKey, pageNum);
    }
  }, [docPositionKey, loadedDoc, pageNum]);

  if (buffer === null) return null;
  const numPages = loadedDoc?.numPages ?? 0;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Preview ${fileName}`} onClick={onClose}>
      <div ref={modalCardRef} className="modal-card modal-card--wide" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>{fileName} ({numPages > 0 ? `${String(pageNum)} / ${String(numPages)}` : '...'})</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </header>

        <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.6rem' }}>
          <button type="button" className="btn btn--sm" disabled={pageNum <= 1} onClick={() => { setPageNum((p) => Math.max(1, p - 1)); }} aria-label="Previous page">◀</button>
          <button type="button" className="btn btn--sm" disabled={pageNum >= numPages} onClick={() => { setPageNum((p) => Math.min(numPages, p + 1)); }} aria-label="Next page">▶</button>
          <button type="button" className="btn btn--sm" onClick={() => { setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1)))); }} aria-label="Zoom out">−</button>
          <span className="meta-chip">{Math.round(zoom * 100)}%</span>
          <button type="button" className="btn btn--sm" onClick={() => { setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(1)))); }} aria-label="Zoom in">+</button>
          <button type="button" className="btn btn--sm" onClick={() => { setZoom(1.2); }}>{isAr ? 'ملاءمة' : 'Fit'}</button>
          <button type="button" className="btn btn--sm" onClick={() => {
            const canvas = canvasRef.current;
            if (canvas === null || canvas.width === 0) return;
            const imgDataUrl = canvas.toDataURL('image/png');
            const win = window.open('', '_blank', 'width=850,height=1000');
            if (win !== null) {
              win.opener = null;
              win.document.title = `${fileName} — Page ${String(pageNum)}`;
              const img = win.document.createElement('img');
              img.src = imgDataUrl;
              img.style.width = '100%';
              img.style.height = 'auto';
              img.onload = () => { win.focus(); win.print(); };
              win.document.body.style.margin = '0';
              win.document.body.appendChild(img);
            }
          }}>🖨 {isAr ? 'طباعة الصفحة' : 'Print Page'}</button>
          <button
            type="button"
            className={readingTheme === 'sepia' ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
            onClick={() => { setReadingTheme((m) => (m === 'sepia' ? 'normal' : 'sepia')); }}
          >
            {readingTheme === 'sepia' ? (isAr ? '☀ ورق أبيض حقيقي' : '☀ True White Paper') : (isAr ? '📖 ورق سيبيا' : '📖 Sepia Paper')}
          </button>
          <label className="checkbox-label" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>
            <input type="checkbox" checked={invertDocColors} onChange={(e) => { setInvertDocColors(e.target.checked); }} />
            <span>{isAr ? 'عكس ألوان المستند' : 'Invert document colors'}</span>
          </label>
          <button
            type="button"
            className={speaking ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
            disabled={loadedDoc === null}
            onClick={() => { void handleToggleReadAloud(); }}
          >
            {speaking ? (isAr ? '⏹ إيقاف القراءة' : '⏹ Stop Reading') : (isAr ? '🔊 اقرأ بصوت محلي' : '🔊 Read Aloud (Local)')}
          </button>
          <button
            type="button"
            className={readingRulerOn ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
            onClick={() => { setReadingRulerOn((v) => !v); }}
          >
            📏 {isAr ? 'مسطرة القراءة' : 'Reading Ruler'}
          </button>
          <button
            type="button"
            className={recipientViewMode !== 'standard' ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
            onClick={() => {
              setRecipientViewMode((m) => (m === 'standard' ? 'clean' : m === 'clean' ? 'phone' : 'standard'));
            }}
          >
            {recipientViewMode === 'phone' ? (isAr ? '📱 عرض الهاتف (390px)' : '📱 Phone Fit-Width') : recipientViewMode === 'clean' ? (isAr ? '👁 عرض المستلم النظيف' : '👁 Clean Recipient View') : (isAr ? '📱 معاينة المستلم' : '📱 Recipient View')}
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              const nextDir: DocumentViewingDirection = viewingDir === 'rtl' ? 'ltr' : 'rtl';
              setViewingDir(nextDir);
              saveDocumentViewingDirection(fileName, nextDir);
              setDirCueMsg(nextDir === 'rtl' ? (isAr ? 'اتجاه التصفح: من اليمين لليسار (التالي ←)' : 'Viewing direction: RTL (Next ←)') : (isAr ? 'اتجاه التصفح: من اليسار لليمين (التالي →)' : 'Viewing direction: LTR (Next →)'));
            }}
          >
            ↔ {viewingDir.toUpperCase()}
          </button>

          <input
            type="search"
            className="text-input"
            style={{ flex: 1, minInlineSize: '140px' }}
            value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); }}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleSearch(); }}
            placeholder={isAr ? 'ابحث عن كلمة داخل المستند...' : 'Search word inside PDF...'}
          />
          <button type="button" className="btn btn--sm btn--primary" disabled={searching || loadedDoc === null} onClick={() => { void handleSearch(); }}>
            {searching ? '...' : isAr ? 'بحث' : 'Find'}
          </button>
        </div>

        {matchedPages.length > 0 && (
          <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.6rem' }}>
            <span className="field-hint">{isAr ? 'وُجد في الصفحات:' : 'Matched pages:'}</span>
            {matchedPages.map((p) => (
              <button key={p} type="button" className={p === pageNum ? 'btn btn--sm btn--primary' : 'btn btn--sm'} onClick={() => { setPageNum(p); }}>
                {p}
              </button>
            ))}
          </div>
        )}

        {dirCueMsg !== null && <p className="field-hint text-safe" style={{ margin: '0 0 0.4rem' }} role="status">✓ {dirCueMsg}</p>}
        {voiceNotice !== null && <p className="field-hint" style={{ margin: '0 0 0.4rem' }} role="status">🔊 {voiceNotice}</p>}
        {readingRulerOn && (
          <label className="field" style={{ marginBlockEnd: '0.45rem' }}>
            <span>{isAr ? `موضع مسطرة القراءة (${String(readingRulerYPercent)}%) — لا يغيّر الملف المحفوظ` : `Reading ruler position (${String(readingRulerYPercent)}%) — display overlay only`}</span>
            <input type="range" min={5} max={92} value={readingRulerYPercent} onChange={(e) => { setReadingRulerYPercent(Number(e.target.value)); }} />
          </label>
        )}
        {viewerError !== null && <div className="alert-banner alert-banner--danger" role="alert">{viewerError}</div>}

        <div
          className={readingTheme === 'sepia' ? 'lightbox-body lightbox-body--sepia' : 'lightbox-body'}
          data-invert-doc={invertDocColors ? 'true' : 'false'}
          data-recipient-mode={recipientViewMode}
          style={{ position: 'relative' }}
        >
          {loading && <div className="thumb-skeleton" style={{ blockSize: '360px', inlineSize: '260px', aspectRatio: '210 / 297' }} aria-busy="true" />}
          <div className={recipientViewMode === 'phone' ? 'phone-recipient-frame' : ''} style={{ position: 'relative', display: 'inline-block' }}>
            <canvas
              ref={canvasRef}
              dir="ltr"
              className="lightbox-canvas"
              style={{
                backgroundColor: '#ffffff',
                filter: invertDocColors ? 'invert(0.92) hue-rotate(180deg)' : undefined,
                maxInlineSize: recipientViewMode === 'phone' ? '360px' : '100%',
              }}
            />
            {readingRulerOn && (
              <div
                className="reading-ruler-band"
                aria-hidden="true"
                style={{ top: `${String(readingRulerYPercent)}%` }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
