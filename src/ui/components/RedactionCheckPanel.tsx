import { useEffect, useMemo, useRef, useState } from 'react';
import { asDocumentId, asJobId, type PageReference } from '@core/types';
import type { RedactionCheckOperation, RedactionCheckReport, RedactionLeak } from '@core/types.redaction';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import {
  buildRedactionReportText, describeLeak, describePlace, describeSize, limitsText, pageList, personalDataLabel, verdictOf,
} from '@core/utils/redactionReportText';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { buildCleanOutputName } from '@core/utils/securityUtils';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { triggerArtifactDownload } from '@ui/utils/safeDownload';

interface RedactionCheckPanelProps {
  readonly docKey: string | null;
  readonly fileName: string | null;
  readonly busy: boolean;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly renderPage: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly onRunOperation: (operation: RedactionCheckOperation) => void;
  readonly onSwitchTool: (tool: ActiveWorkspaceTool) => void;
}

type State =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking'; readonly percent: number }
  | { readonly kind: 'done'; readonly report: RedactionCheckReport }
  | { readonly kind: 'error'; readonly message: string };

/** Findings that leave with the old file, whatever is ticked. */
const GOES_ANYWAY: ReadonlySet<RedactionLeak['kind']> = new Set(['older-version', 'attachments', 'file-details']);
const placesInArabic = (n: number): string => (n === 1 ? 'موضع واحد' : n === 2 ? 'موضعان' : n <= 10 ? `${String(n)} مواضع` : `${String(n)} موضعاً`);
const thingsInArabic = (n: number): string => (n === 1 ? 'أمر واحد' : n === 2 ? 'أمرين' : n <= 10 ? `${String(n)} أمور` : `${String(n)} أمراً`);
const tickedAtFirst = (leak: RedactionLeak): boolean => leak.level === 'danger' || leak.kind === 'comments';

export function RedactionCheckPanel({ docKey, fileName, busy, loadPdfBuffer, renderPage, onRunOperation, onSwitchTool }: RedactionCheckPanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [showText, setShowText] = useState(false);
  const [openPage, setOpenPage] = useState<number | null>(null);
  const loadRef = useRef(loadPdfBuffer);
  loadRef.current = loadPdfBuffer;
  const localeRef = useRef(locale);
  localeRef.current = locale;

  useEffect(() => {
    setShowText(false);
    setOpenPage(null);
    if (docKey === null) { setState({ kind: 'idle' }); return; }
    const controller = new AbortController();
    const stopped = (): boolean => controller.signal.aborted;
    const jobId = asJobId(`redaction-check-${docKey}-${String(Date.now())}`);
    setState({ kind: 'checking', percent: 0 });
    void (async () => {
      try {
        const buffer = await loadRef.current();
        if (buffer === null || stopped()) return;
        const documentId = asDocumentId(docKey);
        const operation: RedactionCheckOperation = { tool: 'check-redaction', documentId, mode: 'check', leaks: [], dpi: 200, outputFileName: '' };
        const result = await pdfWorkerPool.execute(
          { type: 'EXECUTE_OPERATION', jobId, operation, sourceBuffers: { [documentId]: buffer } },
          (percent) => { if (!stopped()) setState({ kind: 'checking', percent }); },
        );
        if (stopped() || result.redactionCheck === undefined) return;
        const { report } = result.redactionCheck;
        setTicked(new Set(report.leaks.filter(tickedAtFirst).map((l) => l.id)));
        setState({ kind: 'done', report });
      } catch (error) {
        if (!stopped()) setState({ kind: 'error', message: localizeToolboxError(error, localeRef.current) });
      }
    })();
    return () => { controller.abort(); pdfWorkerPool.cancel(jobId); };
  }, [docKey]);

  const report = state.kind === 'done' ? state.report : null;
  /** Pages that have to become a picture: everything found on such a page goes together. */
  const goingPages = useMemo(
    () => new Set((report?.leaks ?? []).filter((l) => ticked.has(l.id) && l.asPicture && l.pageIndex !== null).map((l) => l.pageIndex)),
    [report, ticked],
  );

  if (state.kind === 'idle') {
    return (
      <p className="field-hint">
        {isAr
          ? 'أضف ملفاً غُطّيت فيه أسماء أو أرقام. يعرف الفحص هل ما زال النص تحت الغطاء ويمكن نسخه، ثم يحذفه فعلاً إن أردت.'
          : 'Add a file where names or numbers were covered up. The check finds out whether the text is still under the cover, and can then really remove it.'}
      </p>
    );
  }
  if (state.kind === 'checking') {
    return <p role="status">{isAr ? 'جارٍ فحص الملف على جهازك…' : 'Checking the file on your device…'} {String(state.percent)}%</p>;
  }
  if (state.kind === 'error') return <p className="alert-banner alert-banner--danger" role="alert">{state.message}</p>;

  // What can surely be read comes first; the order inside each part stays the page order.
  const leaks = [...state.report.leaks].sort((a, b) => Number(b.level === 'danger') - Number(a.level === 'danger'));
  const verdict = verdictOf(state.report);
  const dangers = leaks.filter((l) => l.level === 'danger').length;
  const reviews = leaks.length - dangers;
  const goesAlong = (l: RedactionLeak): boolean => GOES_ANYWAY.has(l.kind) || (l.pageIndex !== null && goingPages.has(l.pageIndex));
  const going = leaks.filter((l) => ticked.has(l.id) || goesAlong(l));
  const picturePages = [...goingPages].filter((p) => p !== null).map((p) => p + 1).sort((a, b) => a - b);
  const hasHiddenText = leaks.some((l) => l.text.length > 0);
  const list = (nums: readonly number[]): string => pageList(nums, isAr);

  const saveReport = (): void => {
    const text = `\uFEFF${buildRedactionReportText(fileName ?? '', state.report, isAr)}`;
    const bytes = new TextEncoder().encode(text);
    triggerArtifactDownload({ fileName: buildCleanOutputName(fileName ?? 'document.pdf', 'redaction-check', '.txt'), mimeType: 'text/plain', byteLength: bytes.byteLength, buffer: bytes.buffer });
  };

  return (
    <div className="redaction-check" data-testid="redaction-check">
      <div className={`alert-banner ${verdict === 'danger' ? 'alert-banner--danger' : verdict === 'review' ? 'alert-banner--notice' : 'alert-banner--safe'}`} role="status">
        <strong>
          {verdict === 'danger'
            ? (isAr ? `✗ ما زال بالإمكان قراءة ما أُخفي: ${placesInArabic(dangers)}` : `✗ Hidden parts can still be read: ${dangers === 1 ? '1 place' : `${String(dangers)} places`}`)
            : reviews > 0
              ? (isAr ? `لا يوجد نص تحت الأغطية، لكن انظر إلى ${thingsInArabic(reviews)}` : `No text under covers, but look at ${reviews === 1 ? '1 thing' : `${String(reviews)} things`}`)
              : verdict === 'review'
                ? (isAr ? 'لم يُعثر على شيء مخفي، لكن بعض الصفحات تحتاج إلى نظرك' : 'Nothing hidden was found, but some pages need your own eyes')
                : (isAr ? '✓ لم يُعثر على شيء مخفي في هذا الملف' : '✓ Nothing hidden was found in this file')}
        </strong>
      </div>

      {leaks.length > 0 && (
        <ul className="redaction-findings">
          {leaks.map((leak) => {
            const along = goesAlong(leak);
            const fixed = GOES_ANYWAY.has(leak.kind) || (along && !ticked.has(leak.id));
            const size = describeSize(leak, isAr);
            const { pageIndex, box } = leak;
            return (
              <li key={leak.id} className={`redaction-finding redaction-finding--${leak.level}`}>
                <label className="redaction-finding-main">
                  <input
                    type="checkbox"
                    checked={ticked.has(leak.id) || along}
                    disabled={fixed}
                    onChange={(e) => {
                      const next = new Set(ticked);
                      if (e.target.checked) next.add(leak.id); else next.delete(leak.id);
                      setTicked(next);
                    }}
                  />
                  <span>
                    <strong>{describeLeak(leak, isAr)}</strong>
                    <small>{describePlace(leak, isAr)}{size.length > 0 ? ` · ${size}` : ''}</small>
                  </span>
                </label>
                {pageIndex !== null && box !== null && docKey !== null && (
                  <button
                    type="button"
                    className="redaction-map"
                    aria-expanded={openPage === pageIndex}
                    aria-label={isAr ? `أرني المكان في الصفحة ${String(pageIndex + 1)}` : `Show the place on page ${String(pageIndex + 1)}`}
                    onClick={() => { setOpenPage(openPage === pageIndex ? null : pageIndex); }}
                  >
                    <span style={{ insetBlockStart: `${String(box.yRatio * 100)}%`, left: `${String(box.xRatio * 100)}%`, inlineSize: `${String(box.widthRatio * 100)}%`, blockSize: `${String(box.heightRatio * 100)}%` }} />
                  </button>
                )}
                {showText && leak.text.length > 0 && <pre className="redaction-text" dir="auto">{leak.text}</pre>}
              </li>
            );
          })}
        </ul>
      )}

      {openPage !== null && docKey !== null && (
        <PageWithMarks docKey={docKey} pageIndex={openPage} leaks={leaks.filter((l) => l.pageIndex === openPage)} renderPage={renderPage} isAr={isAr} />
      )}

      {state.report.unreadablePages.length > 0 && (
        <p className="alert-banner alert-banner--notice">{isAr ? `تعذّرت قراءة الصفحة ${list(state.report.unreadablePages)}، فلم تُفحص.` : `Could not be read, so not checked: page ${list(state.report.unreadablePages)}.`}</p>
      )}
      {state.report.pictureOnlyPages.length > 0 && (
        <p className="field-hint">{isAr ? `صفحات هي صور فقط (${list(state.report.pictureOnlyPages)}): انظر بنفسك إلى ما يظهر فيها.` : `Only a picture: page ${list(state.report.pictureOnlyPages)}. Look for yourself at what it shows.`}</p>
      )}
      {state.report.visiblePersonal.length > 0 && (
        <div className="redaction-visible">
          <p className="field-hint">
            {isAr ? 'ظاهر للجميع في الصفحات: ' : 'In plain sight on the pages: '}
            {state.report.visiblePersonal.map((v) => `${personalDataLabel(v.kind, isAr)} × ${String(v.count)} (${isAr ? 'ص' : 'p.'} ${list(v.pages)})`).join(' · ')}
          </p>
          <button type="button" className="btn btn--sm" onClick={() => { onSwitchTool('redact-by-search'); }}>
            {isAr ? 'اطمس كلمات أو أرقاماً' : 'Black out words or numbers'}
          </button>
        </div>
      )}

      {going.length > 0 && (
        <>
          <p className="field-hint">
            {picturePages.length > 0 && (isAr
              ? `ستتحول إلى صورة: الصفحة ${list(picturePages)}، فلا يمكن تحديد نصها أو البحث فيه. `
              : `${picturePages.length === 1 ? `Page ${list(picturePages)} becomes a picture, so its` : `Pages ${list(picturePages)} become pictures, so their`} text can’t be selected or searched. `)}
            {going.some((l) => l.pageIndex !== null && !goingPages.has(l.pageIndex)) && (isAr ? 'يُحذف النص المخفي وحده، ويبقى باقي الصفحة نصاً. ' : 'Only the hidden text is deleted; the rest of the page stays text. ')}
            {state.report.hasSignature && (isAr ? 'لن تحمل النسخة الجديدة التوقيع الرقمي. ' : 'The new copy won’t carry the digital signature. ')}
            {isAr ? 'ملفك الأصلي لا يتغير.' : 'Your own file stays as it is.'}
          </p>
          <button
            type="button"
            className="btn btn--primary redaction-remove"
            disabled={busy || docKey === null}
            onClick={() => {
              if (docKey === null) return;
              onRunOperation({ tool: 'check-redaction', documentId: asDocumentId(docKey), mode: 'remove', leaks: going, dpi: 200, outputFileName: buildCleanOutputName(fileName ?? 'document.pdf', 'redacted') });
            }}
          >
            {isAr ? `احذف المحدد نهائياً (${String(going.length)}) وافحص من جديد` : `Remove for good (${String(going.length)}) and check again`}
          </button>
        </>
      )}

      <div className="actions-row">
        {hasHiddenText && (
          <button type="button" className="btn btn--sm" aria-pressed={showText} onClick={() => { setShowText(!showText); }}>
            {showText ? (isAr ? 'أخفِ النص' : 'Hide the text') : (isAr ? 'أظهر النص المخفي' : 'Show the hidden text')}
          </button>
        )}
        <button type="button" className="btn btn--sm" onClick={saveReport}>{isAr ? 'احفظ تقريراً بلا النص المخفي' : 'Save a report without the hidden text'}</button>
      </div>
      {hasHiddenText && !showText && (
        <small className="field-hint">{isAr ? 'أظهر النص في ملفاتك أنت فقط، وانتبه لمن يرى شاشتك.' : 'Only show it for your own files, and mind who can see your screen.'}</small>
      )}
      <details className="redaction-limits">
        <summary>{isAr ? 'ما الذي لا يراه هذا الفحص؟' : 'What can’t this check see?'}</summary>
        <p className="field-hint">{limitsText(isAr)}</p>
      </details>
    </div>
  );
}

interface PageWithMarksProps {
  readonly docKey: string;
  readonly pageIndex: number;
  readonly leaks: readonly RedactionLeak[];
  readonly renderPage: RedactionCheckPanelProps['renderPage'];
  readonly isAr: boolean;
}

/** The page as it looks, with a red outline around each place that was found. */
function PageWithMarks({ docKey, pageIndex, leaks, renderPage, isAr }: PageWithMarksProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setReady(false);
    void renderPage({ documentId: asDocumentId(docKey), sourcePageIndex: pageIndex, rotation: 0 }, controller.signal)
      .then((bitmap) => {
        const canvas = canvasRef.current;
        if (controller.signal.aborted || canvas === null) { bitmap.close(); return; }
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
        bitmap.close();
        setReady(true);
        boxRef.current?.scrollIntoView({ block: 'nearest' });
      })
      .catch(() => { /* the small map already shows the place */ });
    return () => { controller.abort(); };
  }, [docKey, pageIndex, renderPage]);

  return (
    <div className="redaction-page" ref={boxRef} role="img" aria-label={isAr ? `الصفحة ${String(pageIndex + 1)} وعليها الأماكن` : `Page ${String(pageIndex + 1)} with the places marked`}>
      <canvas ref={canvasRef} />
      {ready && leaks.map((l) => l.box !== null && (
        <span key={l.id} style={{ top: `${String(l.box.yRatio * 100)}%`, left: `${String(l.box.xRatio * 100)}%`, width: `${String(l.box.widthRatio * 100)}%`, height: `${String(l.box.heightRatio * 100)}%` }} />
      ))}
    </div>
  );
}
