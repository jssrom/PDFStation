import { useEffect, useMemo, useRef, useState } from 'react';
import { asDocumentId, asJobId, type JobId, type PageReference } from '@core/types';
import type { RedactionCheckOperation, RedactionCheckReport, RedactionLeak } from '@core/types.redaction';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import {
  buildRedactionReportText, describeLeak, describePlace, describeSize, limitsText, pageList, personalDataLabel, verdictOf,
} from '@core/utils/redactionReportText';
import { isFound, leakSeenInPictures, personalDataInPictures, splitWords, wordFinder, type PictureText } from '@core/utils/wordSearch';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { buildCleanOutputName } from '@core/utils/securityUtils';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { WordsCheck } from './WordsCheck';
import { triggerArtifactDownload } from '@ui/utils/safeDownload';

export interface CheckedFile { readonly id: string; readonly name: string }

interface RedactionCheckPanelProps {
  readonly files: readonly CheckedFile[];
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  readonly busy: boolean;
  readonly loadPdfBuffer: (id: string) => Promise<ArrayBuffer>;
  readonly renderPage: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly onRunOperation: (operation: RedactionCheckOperation) => void;
  readonly onSwitchTool: (tool: ActiveWorkspaceTool) => void;
  /** Opens "Redact by Search" with these words filled in. */
  readonly onBlackOutWords: (words: readonly string[]) => void;
}

type FileState =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'checking'; readonly percent: number }
  | { readonly kind: 'done'; readonly report: RedactionCheckReport }
  | { readonly kind: 'error'; readonly message: string };

const WAITING: FileState = { kind: 'waiting' };
const NO_PICTURES: readonly PictureText[] = [];

/** Findings that leave with the old file, whatever is ticked. */
const GOES_ANYWAY: ReadonlySet<RedactionLeak['kind']> = new Set(['older-version', 'attachments', 'file-details']);
const placesInArabic = (n: number): string => (n === 1 ? 'موضع واحد' : n === 2 ? 'موضعان' : n <= 10 ? `${String(n)} مواضع` : `${String(n)} موضعاً`);
const thingsInArabic = (n: number): string => (n === 1 ? 'أمر واحد' : n === 2 ? 'أمرين' : n <= 10 ? `${String(n)} أمور` : `${String(n)} أمراً`);
const tickedAtFirst = (leak: RedactionLeak): boolean => leak.level === 'danger' || leak.kind === 'comments';

function saveText(text: string, fileName: string): void {
  const bytes = new TextEncoder().encode(`\uFEFF${text}`);
  triggerArtifactDownload({ fileName, mimeType: 'text/plain', byteLength: bytes.byteLength, buffer: bytes.buffer });
}

/** One operation of the check, run in the background worker. */
function runCheck(id: string, buffer: ArrayBuffer, more: Partial<RedactionCheckOperation>, onProgress: (percent: number) => void) {
  const documentId = asDocumentId(id);
  const jobId = asJobId(`redaction-check-${id}-${String(Date.now())}`);
  const operation: RedactionCheckOperation = { tool: 'check-redaction', documentId, mode: 'check', leaks: [], dpi: 200, outputFileName: '', ...more };
  return { jobId, result: pdfWorkerPool.execute({ type: 'EXECUTE_OPERATION', jobId, operation, sourceBuffers: { [documentId]: buffer } }, onProgress) };
}

export function RedactionCheckPanel({ files, selectedId, onSelect, busy, loadPdfBuffer, renderPage, onRunOperation, onSwitchTool, onBlackOutWords }: RedactionCheckPanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [states, setStates] = useState<ReadonlyMap<string, FileState>>(new Map());
  // Both stay while the person goes from file to file.
  const [typed, setTyped] = useState('');
  const [pictureTexts, setPictureTexts] = useState<ReadonlyMap<string, readonly PictureText[]>>(new Map());
  const finished = useRef(new Set<string>());
  const running = useRef<{ readonly id: string; readonly jobId: JobId } | null>(null);
  const latest = useRef({ files, selectedId, loadPdfBuffer, locale });
  useEffect(() => { latest.current = { files, selectedId, loadPdfBuffer, locale }; });
  const ids = files.map((f) => f.id).join('|');

  // One file after another; the chosen one always comes next. Files added meanwhile join the queue.
  const queue = useRef<AbortController | null>(null);
  useEffect(() => {
    if (queue.current !== null) return;
    const controller = new AbortController();
    queue.current = controller;
    const stopped = (): boolean => controller.signal.aborted;
    const put = (id: string, state: FileState): void => { if (!stopped()) setStates((all) => new Map(all).set(id, state)); };
    const nextId = (): string | null => {
      const left = latest.current.files.map((f) => f.id).filter((id) => !finished.current.has(id));
      return left.find((id) => id === latest.current.selectedId) ?? left[0] ?? null;
    };
    void (async () => {
      for (let id = nextId(); id !== null && !stopped(); id = nextId()) {
        const fileId = id;
        put(fileId, { kind: 'checking', percent: 0 });
        try {
          const buffer = await latest.current.loadPdfBuffer(fileId);
          if (stopped()) return;
          const job = runCheck(fileId, buffer, {}, (percent) => { put(fileId, { kind: 'checking', percent }); });
          running.current = { id: fileId, jobId: job.jobId };
          const { redactionCheck } = await job.result;
          if (redactionCheck !== undefined) put(fileId, { kind: 'done', report: redactionCheck.report });
        } catch (error) {
          if ((error as { readonly code?: unknown } | null)?.code === 'JOB_CANCELLED') { put(fileId, WAITING); continue; }
          put(fileId, { kind: 'error', message: localizeToolboxError(error, latest.current.locale) });
        } finally {
          if (!stopped()) running.current = null;
        }
        if (!stopped()) finished.current.add(fileId);
      }
      if (queue.current === controller) queue.current = null;
    })();
  }, [ids]);
  useEffect(() => () => {
    queue.current?.abort();
    queue.current = null;
    if (running.current !== null) pdfWorkerPool.cancel(running.current.jobId);
  }, []);

  // Tapping a file that was not checked yet puts it first.
  useEffect(() => {
    if (selectedId === null || running.current === null || running.current.id === selectedId || finished.current.has(selectedId)) return;
    pdfWorkerPool.cancel(running.current.jobId);
  }, [selectedId]);

  const selected = files.find((f) => f.id === selectedId) ?? null;
  if (selected === null) {
    return (
      <p className="field-hint">
        {isAr
          ? 'أضف ملفاً غُطّيت فيه أسماء أو أرقام، أو عدة ملفات معاً. يعرف الفحص هل ما زال النص تحت الغطاء ويمكن نسخه، ثم يحذفه فعلاً إن أردت.'
          : 'Add a file where names or numbers were covered up, or several files at once. The check finds out whether the text is still under the cover, and can then really remove it.'}
      </p>
    );
  }
  const state = states.get(selected.id) ?? WAITING;

  return (
    <div className="redaction-check" data-testid="redaction-check">
      {files.length > 1 && <FileVerdicts files={files} states={states} words={splitWords(typed)} pictureTexts={pictureTexts} selectedId={selected.id} onSelect={onSelect} isAr={isAr} />}
      {(state.kind === 'waiting' || state.kind === 'checking') && (
        <p role="status" className="redaction-wait">{isAr ? 'جارٍ فحص الملف على جهازك…' : 'Checking the file on your device…'} {state.kind === 'checking' ? `${String(state.percent)}%` : ''}</p>
      )}
      {state.kind === 'error' && <p className="alert-banner alert-banner--danger" role="alert">{state.message}</p>}
      {state.kind === 'done' && (
        <Findings
          key={selected.id}
          file={selected}
          report={state.report}
          typed={typed}
          onType={setTyped}
          pictures={pictureTexts.get(selected.id) ?? NO_PICTURES}
          onReadPictures={(texts) => { setPictureTexts((all) => new Map(all).set(selected.id, texts)); }}
          busy={busy}
          loadPdfBuffer={loadPdfBuffer}
          renderPage={renderPage}
          onRunOperation={onRunOperation}
          onSwitchTool={onSwitchTool}
          onBlackOutWords={onBlackOutWords}
          isAr={isAr}
        />
      )}
    </div>
  );
}

interface FileVerdictsProps {
  readonly files: readonly CheckedFile[];
  readonly states: ReadonlyMap<string, FileState>;
  /** Names or numbers to look for in all of them. */
  readonly words: readonly string[];
  readonly pictureTexts: ReadonlyMap<string, readonly PictureText[]>;
  readonly selectedId: string;
  readonly onSelect: (id: string) => void;
  readonly isAr: boolean;
}

/** All files with one answer each: which can be sent, and which need work. */
function FileVerdicts({ files, states, words, pictureTexts, selectedId, onSelect, isAr }: FileVerdictsProps) {
  const reports = files.flatMap((f) => { const s = states.get(f.id); return s?.kind === 'done' ? [{ file: f, report: s.report }] : []; });
  const finders = useMemo(
    () => new Map([...states].flatMap(([id, s]) => (s.kind === 'done' ? [[id, wordFinder(s.report, pictureTexts.get(id) ?? NO_PICTURES)] as const] : []))),
    [states, pictureTexts],
  );
  const wordsIn = (id: string): readonly string[] => (finders.get(id)?.(words) ?? []).filter(isFound).map((w) => w.word);
  const unsafe = reports.filter((r) => verdictOf(r.report) === 'danger').length;
  const failed = files.filter((f) => states.get(f.id)?.kind === 'error').length;
  const allDone = files.every((f) => { const kind = states.get(f.id)?.kind; return kind === 'done' || kind === 'error'; });
  const answer = (state: FileState): { readonly look: string; readonly text: string } => {
    if (state.kind === 'waiting') return { look: 'wait', text: isAr ? 'في الانتظار' : 'Waiting' };
    if (state.kind === 'checking') return { look: 'wait', text: `${isAr ? 'جارٍ الفحص' : 'Checking'} ${String(state.percent)}%` };
    if (state.kind === 'error') return { look: 'danger', text: isAr ? 'تعذّر فحصه' : 'Could not be checked' };
    const verdict = verdictOf(state.report);
    const dangers = state.report.leaks.filter((l) => l.level === 'danger').length;
    if (verdict === 'danger') return { look: 'danger', text: isAr ? `✗ لا ترسله: ${placesInArabic(dangers)}` : `✗ Don’t send: ${String(dangers)} ${dangers === 1 ? 'place' : 'places'}` };
    if (verdict === 'review') return { look: 'review', text: isAr ? '! انظر إليه أولاً' : '! Look at it first' };
    return { look: 'clean', text: isAr ? '✓ لا شيء مخفي' : '✓ Nothing hidden' };
  };
  return (
    <section className="redaction-files" aria-label={isAr ? 'نتيجة كل ملف' : 'Result for each file'}>
      <p className="field-hint" role="status">
        {!allDone
          ? (isAr ? `فُحص ${String(reports.length)} من ${String(files.length)}` : `${String(reports.length)} of ${String(files.length)} checked`)
          : unsafe > 0
            ? (isAr ? `${String(unsafe)} من ${String(files.length)} ما زال فيه نص مخفي يمكن قراءته` : `${String(unsafe)} of ${String(files.length)} still have hidden text that can be read`)
            : failed > 0
              ? ''
              : (isAr ? 'لا يوجد نص مخفي يمكن قراءته في أي ملف' : 'None of the files has hidden text that can be read')}
        {allDone && failed > 0 && (isAr ? ` تعذّر فحص ${String(failed)} من ${String(files.length)}، فلا تعتبرها آمنة.` : ` ${String(failed)} of ${String(files.length)} could not be checked, so don’t treat ${failed === 1 ? 'it' : 'them'} as safe.`)}
      </p>
      <ul>
        {files.map((f) => {
          const { look, text } = answer(states.get(f.id) ?? WAITING);
          const found = wordsIn(f.id);
          return (
            <li key={f.id}>
              <button type="button" aria-pressed={f.id === selectedId} onClick={() => { onSelect(f.id); }}>
                <span dir="auto">{f.name}</span>
                <small className={`redaction-answer redaction-answer--${look}`}>{text}</small>
                {found.length > 0 && <small className="redaction-answer redaction-answer--danger redaction-answer--words" dir="auto">{isAr ? 'فيه: ' : 'Contains: '}{found.join(isAr ? '، ' : ', ')}</small>}
              </button>
            </li>
          );
        })}
      </ul>
      {allDone && reports.length > 0 && (
        <button type="button" className="btn btn--sm" onClick={() => { saveText(reports.map((r) => buildRedactionReportText(r.file.name, r.report, isAr)).join('\n\n────────\n\n'), 'redaction-check-all.txt'); }}>
          {isAr ? 'احفظ تقريراً واحداً لكل الملفات' : 'Save one report for all files'}
        </button>
      )}
    </section>
  );
}

interface FindingsProps extends Pick<RedactionCheckPanelProps, 'busy' | 'loadPdfBuffer' | 'renderPage' | 'onRunOperation' | 'onSwitchTool' | 'onBlackOutWords'> {
  readonly file: CheckedFile;
  readonly report: RedactionCheckReport;
  readonly typed: string;
  readonly onType: (typed: string) => void;
  readonly pictures: readonly PictureText[];
  readonly onReadPictures: (pictures: readonly PictureText[]) => void;
  readonly isAr: boolean;
}

/** What was found in one file, and what to do about it. */
function Findings({ file, report, typed, onType, pictures, onReadPictures, busy, loadPdfBuffer, renderPage, onRunOperation, onSwitchTool, onBlackOutWords, isAr }: FindingsProps) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(report.leaks.filter(tickedAtFirst).map((l) => l.id)));
  const [showText, setShowText] = useState(false);
  const [openPage, setOpenPage] = useState<number | null>(null);
  const docKey = file.id;
  /** Pages that have to become a picture: everything found on such a page goes together. */
  const goingPages = useMemo(
    () => new Set(report.leaks.filter((l) => ticked.has(l.id) && l.asPicture && l.pageIndex !== null).map((l) => l.pageIndex)),
    [report, ticked],
  );

  // What can surely be read comes first; the order inside each part stays the page order.
  const leaks = [...report.leaks].sort((a, b) => Number(b.level === 'danger') - Number(a.level === 'danger'));
  const verdict = verdictOf(report);
  const dangers = leaks.filter((l) => l.level === 'danger').length;
  const reviews = leaks.length - dangers;
  const goesAlong = (l: RedactionLeak): boolean => GOES_ANYWAY.has(l.kind) || (l.pageIndex !== null && goingPages.has(l.pageIndex));
  const going = leaks.filter((l) => ticked.has(l.id) || goesAlong(l));
  const picturePages = [...goingPages].filter((p) => p !== null).map((p) => p + 1).sort((a, b) => a - b);
  const hasHiddenText = leaks.some((l) => l.text.length > 0);
  const list = (nums: readonly number[]): string => pageList(nums, isAr);

  const saveReport = (): void => {
    saveText(buildRedactionReportText(file.name, report, isAr), buildCleanOutputName(file.name, 'redaction-check', '.txt'));
  };
  const personal = [...report.visiblePersonal, ...personalDataInPictures(report, pictures).map((v) => ({ ...v, inPicture: true }))];

  return (
    <>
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
                    {leakSeenInPictures(leak, pictures).length > 0 && (
                      <small>{isAr ? `ويُقرأ أيضاً داخل صورة في الصفحة ${list(leakSeenInPictures(leak, pictures))}` : `can also be read in a picture on page ${list(leakSeenInPictures(leak, pictures))}`}</small>
                    )}
                  </span>
                </label>
                {pageIndex !== null && box !== null && (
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

      {openPage !== null && (
        <PageWithMarks docKey={docKey} pageIndex={openPage} leaks={leaks.filter((l) => l.pageIndex === openPage)} renderPage={renderPage} isAr={isAr} />
      )}

      {report.unreadablePages.length > 0 && (
        <p className="alert-banner alert-banner--notice">{isAr ? `تعذّرت قراءة الصفحة ${list(report.unreadablePages)}، فلم تُفحص.` : `Could not be read, so not checked: page ${list(report.unreadablePages)}.`}</p>
      )}
      {report.pictureOnlyPages.length > 0 && (
        <p className="field-hint">{isAr ? `صفحات هي صور فقط (${list(report.pictureOnlyPages)}): انظر بنفسك إلى ما يظهر فيها.` : `Only a picture: page ${list(report.pictureOnlyPages)}. Look for yourself at what it shows.`}</p>
      )}
      {personal.length > 0 && (
        <div className="redaction-visible">
          <p className="field-hint">
            {isAr ? 'ظاهر للجميع في الصفحات: ' : 'In plain sight on the pages: '}
            {personal.map((v) => `${personalDataLabel(v.kind, isAr)} × ${String(v.count)} (${isAr ? 'ص' : 'p.'} ${list(v.pages)}${'inPicture' in v ? (isAr ? '، داخل صورة' : ', in a picture') : ''})`).join(' · ')}
          </p>
          {report.visiblePersonal.length > 0 ? (
            <button type="button" className="btn btn--sm" onClick={() => { onSwitchTool('redact-by-search'); }}>
              {isAr ? 'اطمس كلمات أو أرقاماً' : 'Black out words or numbers'}
            </button>
          ) : (
            <button type="button" className="btn btn--sm" onClick={() => { onSwitchTool('true-redaction'); }}>
              {isAr ? 'ارسم مستطيلاً على الصورة' : 'Draw a box over the picture'}
            </button>
          )}
        </div>
      )}

      <WordsCheck file={file} report={report} typed={typed} onType={onType} pictures={pictures} onRead={onReadPictures} loadPdfBuffer={loadPdfBuffer} onSwitchTool={onSwitchTool} onBlackOutWords={onBlackOutWords} isAr={isAr} />

      {going.length > 0 && (
        <>
          <p className="field-hint">
            {picturePages.length > 0 && (isAr
              ? `ستتحول إلى صورة: الصفحة ${list(picturePages)}، فلا يمكن تحديد نصها أو البحث فيه. `
              : `${picturePages.length === 1 ? `Page ${list(picturePages)} becomes a picture, so its` : `Pages ${list(picturePages)} become pictures, so their`} text can’t be selected or searched. `)}
            {going.some((l) => l.pageIndex !== null && !goingPages.has(l.pageIndex)) && (isAr ? 'يُحذف النص المخفي وحده، ويبقى باقي الصفحة نصاً. ' : 'Only the hidden text is deleted; the rest of the page stays text. ')}
            {report.hasSignature && (isAr ? 'لن تحمل النسخة الجديدة التوقيع الرقمي. ' : 'The new copy won’t carry the digital signature. ')}
            {isAr ? 'ملفك الأصلي لا يتغير.' : 'Your own file stays as it is.'}
          </p>
          <button
            type="button"
            className="btn btn--primary redaction-remove"
            disabled={busy}
            onClick={() => {
              onRunOperation({ tool: 'check-redaction', documentId: asDocumentId(docKey), mode: 'remove', leaks: going, dpi: 200, outputFileName: buildCleanOutputName(file.name, 'redacted') });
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
    </>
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
