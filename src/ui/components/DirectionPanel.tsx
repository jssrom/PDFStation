import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { asDocumentId, type JobId } from '@core/types';
import type { DirectionFinding, DirectionOperation, DirectionReport } from '@core/types.direction';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { changeLine, everythingToFix, fileOffers, improvements, isDoubtful, isOffer, joinWords, kindName, listOfPages, problemsInArabic, readable, readyList, reasonText } from '@core/utils/directionText';
import { arabicScore } from '@core/utils/arabicScore';
import { leftOver } from '@core/utils/directionLeft';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { buildCleanOutputName } from '@core/utils/securityUtils';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { checkDirection, checkedBefore, startDirectionJob } from '@ui/utils/directionCheck';
import { ArabicScoreBadge } from './ArabicScore';
import { Icon } from './Icon';
import type { PagePanelProps } from './PageMarksPanel';

interface DirectionPanelProps extends PagePanelProps<DirectionOperation> {
  readonly onSwitchTool: (tool: ActiveWorkspaceTool) => void;
}

type State =
  | { readonly kind: 'checking'; readonly percent: number }
  | { readonly kind: 'done'; readonly report: DirectionReport }
  | { readonly kind: 'error'; readonly message: string };

/** Fix Arabic Direction: checks the file by itself, shows every page before and after, and fixes what is ticked. */
export function DirectionPanel({ docKey, fileName, busy, loadPdfBuffer, onRunOperation, onSwitchTool }: DirectionPanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [state, setState] = useState<State>({ kind: 'checking', percent: 0 });
  const latest = useRef({ loadPdfBuffer, locale });
  useEffect(() => { latest.current = { loadPdfBuffer, locale }; });

  useEffect(() => {
    if (docKey === null) return;
    let live = true;
    const known = checkedBefore(docKey);
    setState(known === null ? { kind: 'checking', percent: 0 } : { kind: 'done', report: known });
    if (known !== null) return;
    const check = checkDirection(docKey, () => latest.current.loadPdfBuffer(), (percent) => { setState({ kind: 'checking', percent }); });
    check.report
      .then((report) => { if (live && report !== null) setState({ kind: 'done', report }); })
      .catch((error: unknown) => { if (live) setState({ kind: 'error', message: localizeToolboxError(error, latest.current.locale) }); });
    return () => { live = false; check.stop(); };
  }, [docKey]);

  // Without a file, the card above already says what to do.
  if (docKey === null) return null;
  return (
    <div className="direction" data-testid="fix-direction">
      {state.kind === 'checking' && <p role="status" className="redaction-wait">{isAr ? 'جارٍ فحص الاتجاه على جهازك…' : 'Checking the direction on your device…'} {`${String(state.percent)}%`}</p>}
      {state.kind === 'error' && <p className="alert-banner alert-banner--danger" role="alert">{state.message}</p>}
      {state.kind === 'done' && <Found docKey={docKey} fileName={fileName} report={state.report} busy={busy} loadPdfBuffer={loadPdfBuffer} onRunOperation={onRunOperation} onSwitchTool={onSwitchTool} isAr={isAr} />}
    </div>
  );
}

interface FoundProps extends Omit<DirectionPanelProps, 'docKey'> {
  readonly docKey: string;
  readonly report: DirectionReport;
  readonly isAr: boolean;
}

const PAGES_AT_FIRST = 12;

function summary(list: readonly DirectionFinding[], isAr: boolean): string {
  const sure = list.filter((f) => f.level === 'fix').length;
  const open = list.filter((f) => !isOffer(f)).length - sure;
  const offered = [...new Set(list.filter(isOffer).map((f) => f.kinds[0] ?? 'layout'))].filter((k) => k !== 'layout');
  return [
    sure > 0 ? (isAr ? problemsInArabic(sure) : `${String(sure)} ${sure === 1 ? 'problem' : 'problems'}`) : '',
    open > 0 ? (isAr ? `تحتاج نظرتك: ${String(open)}` : `${String(open)} for you to look at`) : '',
    ...offered.map((k) => kindName(k, isAr)),
  ].filter((t) => t.length > 0).join(' · ');
}

function Found({ docKey, fileName, report, busy, loadPdfBuffer, onRunOperation, onSwitchTool, isAr }: FoundProps) {
  const { findings } = report;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(findings.filter((f) => f.level === 'fix').map((f) => f.id)));
  const [markFile, setMarkFile] = useState(true);
  const [allPages, setAllPages] = useState(false);
  const offers = useMemo(() => fileOffers(report, isAr), [report, isAr]);
  // Digits are offered in both styles. Only the style that was chosen is listed on the pages.
  const digits = findings.find((f) => f.kinds.includes('digits') && ticked.has(f.id))?.change?.to ?? null;
  const pages = useMemo(() => {
    const byPage = new Map<number, DirectionFinding[]>();
    for (const f of findings) if (!f.kinds.includes('digits') || f.change?.to === digits) byPage.set(f.pageIndex, [...(byPage.get(f.pageIndex) ?? []), f]);
    return [...byPage].sort(([a], [b]) => a - b);
  }, [findings, digits]);
  const [openPage, setOpenPage] = useState<number | null>(() => pages.find(([, list]) => list.some((f) => f.level === 'fix'))?.[0] ?? null);
  const sure = findings.filter((f) => f.level === 'fix').length;
  const open = findings.filter((f) => !isOffer(f)).length - sure;
  const marks = markFile && report.needsMarking;
  const chosen = findings.filter((f) => ticked.has(f.id));
  const better = useMemo(() => improvements(report, isAr), [report, isAr]);
  const everything = useMemo(() => everythingToFix(report), [report]);
  const score = useMemo(() => arabicScore(report), [report]);
  const run = (ids: readonly string[], mark: boolean): void => {
    onRunOperation({ tool: 'fix-arabic-direction', documentId: asDocumentId(docKey), mode: 'fix', language: report.language, ids, left: leftOver(report, ids), ...(score === null ? {} : { scoreBefore: score.score }), lean: report.lean, letters: report.letters, markFile: mark, pageIndex: 0, outputFileName: buildCleanOutputName(fileName, 'rtl') });
  };

  const tick = (ids: readonly string[], on: boolean, instead: readonly string[] = []): void => {
    setTicked((now) => {
      const next = new Set(now);
      if (on) for (const id of instead) next.delete(id);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });
  };

  if (report.arabicPages.length === 0 && findings.length === 0) {
    return (
      <div className="alert-banner alert-banner--notice" role="status">
        <span>{report.picturePages.length > 0
          ? (isAr ? 'صفحات هذا الملف صور، ولا يوجد فيها نص يمكن نقله.' : 'The pages of this file are pictures, so there is no text that can be moved.')
          : (isAr ? 'لا يوجد نص عربي في هذا الملف.' : 'There is no Arabic text in this file.')}</span>
      </div>
    );
  }

  const shown = allPages ? pages : pages.slice(0, PAGES_AT_FIRST);
  return (
    <>
      {score !== null && <ArabicScoreBadge score={score} />}
      <div className={`alert-banner ${sure > 0 ? 'alert-banner--notice' : better.length > 0 ? 'alert-banner--info' : 'alert-banner--safe'}`} role="status">
        <strong>
          {sure > 0
            ? (isAr ? `وجدنا ${problemsInArabic(sure)}${open > 0 ? `. تحتاج نظرتك: ${String(open)}` : ''}` : `${String(sure)} ${sure === 1 ? 'problem' : 'problems'} found${open > 0 ? `, and ${String(open)} for you to look at` : ''}`)
            : open > 0
              ? (isAr ? `الاتجاه سليم. تحتاج نظرتك: ${String(open)}` : `The direction is right. ${String(open)} for you to look at`)
              : better.length > 0
                ? (isAr ? 'الاتجاه سليم' : 'The direction is right')
                : (isAr ? '✓ لا مشاكل في اتجاه هذا الملف' : '✓ No direction problems in this file')}
        </strong>
        {better.length > 0 && <span>{isAr ? `يمكنك أيضاً تحسين: ${joinWords(better, true)}.` : `You can also improve: ${joinWords(better, false)}.`}</span>}
      </div>
      {everything.length > 0 && (
        <div className="direction-all">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => { setTicked(new Set(everything)); run(everything, report.needsMarking); }}>
            <Icon name="sparkles" size={18} /> {isAr ? `أصلح كل شيء (${String(everything.length)})` : `Fix everything (${String(everything.length)})`}
          </button>
          <p className="field-hint">{isAr ? 'أو اختر بنفسك من القائمة. ملفك الأصلي لا يتغير.' : 'Or choose from the list yourself. Your own file stays as it is.'}</p>
        </div>
      )}

      {shown.map(([pageIndex, list]) => {
        const own = list.filter((f) => f.level !== 'look' && !isOffer(f));
        const canChange = list.some((f) => f.level !== 'look');
        const on = own.filter((f) => ticked.has(f.id));
        const chosenHere = list.filter((f) => ticked.has(f.id)).map((f) => f.id);
        const isOpen = openPage === pageIndex;
        return (
          <section key={pageIndex} className="direction-page" aria-label={isAr ? `الصفحة ${String(pageIndex + 1)}` : `Page ${String(pageIndex + 1)}`}>
            <header>
              <label className="direction-page-name">
                {own.length > 0 && <input type="checkbox" checked={on.length === own.length} ref={(box) => { if (box !== null) box.indeterminate = on.length > 0 && on.length < own.length; }} onChange={(e) => { tick(own.map((f) => f.id), e.target.checked); }} />}
                <span>
                  <strong>{isAr ? `الصفحة ${String(pageIndex + 1)}` : `Page ${String(pageIndex + 1)}`}</strong>
                  <small>{summary(list, isAr)}</small>
                </span>
              </label>
              <button type="button" className="btn btn--sm" aria-expanded={isOpen} onClick={() => { setOpenPage(isOpen ? null : pageIndex); }}>
                {isOpen ? (isAr ? 'أغلق' : 'Close') : canChange ? (isAr ? 'قبل وبعد' : 'Before and after') : (isAr ? 'اعرض' : 'Show')}
              </button>
            </header>
            {isOpen && canChange && <BeforeAndAfter docKey={docKey} pageIndex={pageIndex} ids={chosenHere} report={report} loadPdfBuffer={loadPdfBuffer} isAr={isAr} />}
            {isOpen && <ul className="direction-findings">
              {list.map((f) => (
                <li key={f.id} className={`direction-finding direction-finding--${f.level}`}>
                  <label>
                    {f.level === 'look'
                      ? <span className="direction-look" aria-hidden="true">!</span>
                      : <input type="checkbox" checked={ticked.has(f.id)} onChange={(e) => { tick([f.id], e.target.checked); }} />}
                    <span>
                      {f.kinds.includes('layout')
                        ? <span className="direction-text">{kindName('layout', isAr)}</span>
                        : <><span className="direction-text" dir="rtl" lang="ar">{readable(f.text)}</span>
                          <small>{f.kinds.map((k) => kindName(k, isAr)).join(' · ')}</small>
                          {changeLine(f, isAr) !== null && <small>{changeLine(f, isAr)}</small>}</>}
                      {(f.level === 'look' || (f.level === 'choice' && (!isOffer(f) || f.kinds.includes('layout') || isDoubtful(f)))) && <small className="direction-reason">{reasonText(f, isAr)}</small>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>}
          </section>
        );
      })}
      {!allPages && pages.length > PAGES_AT_FIRST && (
        <button type="button" className="btn btn--sm" onClick={() => { setAllPages(true); }}>
          {isAr ? `اعرض باقي الصفحات (${String(pages.length - PAGES_AT_FIRST)})` : `Show the other pages (${String(pages.length - PAGES_AT_FIRST)})`}
        </button>
      )}

      {(chosen.length > 0 || offers.length > 0 || report.needsMarking) && (
        <>
          {offers.map((o) => {
            const on = o.ids.filter((id) => ticked.has(id)).length;
            return (
              <label key={o.id} className="checkbox-label">
                <input type="checkbox" checked={on === o.ids.length} ref={(box) => { if (box !== null) box.indeterminate = on > 0 && on < o.ids.length; }} onChange={(e) => { tick(o.ids, e.target.checked, o.instead); }} />
                <span>
                  {o.label}
                  <small className="field-hint direction-hint">{o.hint}</small>
                </span>
              </label>
            );
          })}
          {report.needsMarking && (
            <label className="checkbox-label">
              <input type="checkbox" checked={markFile} onChange={(e) => { setMarkFile(e.target.checked); }} />
              <span>
                {isAr ? 'سجّل في الملف أنه عربي ويُقرأ من اليمين' : 'Say in the file that it is Arabic and read from the right'}
                <small className="field-hint direction-hint">{isAr ? 'لقارئات الشاشة، ولعرض الصفحتين المتقابلتين بترتيبهما.' : 'For screen readers, and to show facing pages in the right order.'}</small>
              </span>
            </label>
          )}
          {report.hasSignature && <p className="field-hint">{isAr ? 'لن تحمل النسخة الجديدة التوقيع الرقمي.' : 'The new copy won’t carry the digital signature.'}</p>}
          <button
            type="button"
            className={everything.length > 0 ? 'btn page-work__run' : 'btn btn--primary page-work__run'}
            disabled={busy || (chosen.length === 0 && !marks)}
            onClick={() => { run(chosen.map((f) => f.id), marks); }}
          >
            {chosen.length > 0 ? (isAr ? `أصلح المحدد (${String(chosen.length)})` : `Fix what is ticked (${String(chosen.length)})`) : (isAr ? 'سجّل الاتجاه في الملف' : 'Mark the file')}
          </button>
          <p className="field-hint">{isAr ? 'ملفك الأصلي لا يتغير.' : 'Your own file stays as it is.'}</p>
        </>
      )}

      <Ready report={report} onSwitchTool={onSwitchTool} isAr={isAr} />
      <details className="redaction-limits">
        <summary>{isAr ? 'ما الذي لا تغيّره هذه الأداة؟' : 'What does this tool leave alone?'}</summary>
        <p className="field-hint">
          {isAr
            ? 'الكلمات والخطوط وشكل الأرقام تبقى كما هي ما لم تضع علامة على تغييرها. وتبقى الألوان، والفقرات الإنجليزية، والنص في الوسط. الصور والأسهم والمربعات تبقى في مكانها ما لم تختر قلب التصميم. قائمة الإملاء فيها الأخطاء المعروفة فقط، وليست مدققاً إملائياً كاملاً. ولا تترجم الأداة شيئاً، ولا يمكنها إعادة نص تحوّل إلى ????. وإذا وقف رقم في طرف السطر فقد لا يُعرف هل هو أوله أم آخره: انظر إلى الصورة قبل أن تحفظ.'
            : 'Words, fonts and the way numbers are written stay the same unless you tick a change. Colours, English paragraphs and centred text always stay. Pictures, arrows and boxes stay where they are unless you choose to turn the design around. The spelling list holds well-known mistakes only; it is not a full spell checker. Nothing is translated, and text that became ???? cannot be brought back. When a number stands at the edge of a line, it can be impossible to tell whether it comes first or last: look at the picture before you save.'}
        </p>
      </details>
    </>
  );
}

interface BeforeAndAfterProps {
  readonly docKey: string;
  readonly pageIndex: number;
  readonly ids: readonly string[];
  readonly report: DirectionReport;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly isAr: boolean;
}

/** The page as it is and as it will be, drawn again when a tick changes. */
function BeforeAndAfter({ docKey, pageIndex, ids, report, loadPdfBuffer, isAr }: BeforeAndAfterProps) {
  const [pictures, setPictures] = useState<{ readonly before: string; readonly after: string; readonly kept: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const urls = useRef<readonly string[]>([]);
  const free = useCallback((): void => { for (const url of urls.current) URL.revokeObjectURL(url); urls.current = []; }, []);
  useEffect(() => free, [free]);
  const key = ids.join('|');
  const load = useRef(loadPdfBuffer);
  useEffect(() => { load.current = loadPdfBuffer; });

  useEffect(() => {
    const run: { live: boolean; job: JobId | null } = { live: true, job: null };
    const isLive = (): boolean => run.live;
    // Several ticks in a row draw the page once.
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const buffer = await load.current();
          if (buffer === null || !isLive()) return;
          const { jobId, result } = startDirectionJob(docKey, buffer, { mode: 'preview', ids: key.length === 0 ? [] : key.split('|'), lean: report.lean, letters: report.letters, pageIndex }, () => { /* quick enough without */ });
          run.job = jobId;
          const direction = (await result).direction;
          run.job = null;
          if (!isLive() || direction === undefined || direction.before === null || direction.after === null) return;
          free();
          const [before, after] = [direction.before, direction.after].map((png) => URL.createObjectURL(new Blob([png.slice()], { type: 'image/png' })));
          if (before === undefined || after === undefined) return;
          urls.current = [before, after];
          setPictures({ before, after, kept: direction.unchangedPages.length > 0 });
          setFailed(false);
        } catch {
          if (isLive()) setFailed(true);
        }
      })();
    }, 150);
    return () => { run.live = false; clearTimeout(timer); if (run.job !== null) pdfWorkerPool.cancel(run.job); };
  }, [docKey, pageIndex, key, report, free]);

  if (failed) return <p className="field-hint">{isAr ? 'تعذّر رسم هذه الصفحة هنا.' : 'This page could not be drawn here.'}</p>;
  if (pictures === null) return <p className="field-hint" role="status">{isAr ? 'جارٍ رسم الصفحة…' : 'Drawing the page…'}</p>;
  return (
    <>
      <div className="direction-pictures" data-testid="direction-pictures">
        <figure><figcaption>{isAr ? 'قبل' : 'Before'}</figcaption><img src={pictures.before} alt={isAr ? `الصفحة ${String(pageIndex + 1)} قبل الإصلاح` : `Page ${String(pageIndex + 1)} before`} /></figure>
        <figure><figcaption>{isAr ? 'بعد' : 'After'}</figcaption><img src={pictures.after} alt={isAr ? `الصفحة ${String(pageIndex + 1)} بعد الإصلاح` : `Page ${String(pageIndex + 1)} after`} /></figure>
      </div>
      {pictures.kept && <p className="alert-banner alert-banner--notice">{isAr ? 'لم تكن النتيجة مضمونة في هذه الصفحة، فستبقى كما هي.' : 'The result was not certain on this page, so it will stay as it is.'}</p>}
    </>
  );
}

function Ready({ report, onSwitchTool, isAr }: { readonly report: DirectionReport; readonly onSwitchTool: (tool: ActiveWorkspaceTool) => void; readonly isAr: boolean }) {
  const list = readyList(report, isAr);
  return (
    <details className="direction-ready" open={list.some((l) => !l.good)}>
      <summary>{isAr ? 'جاهز للإرسال؟' : 'Ready to send?'}</summary>
      <ul>
        {list.map((l) => <li key={l.id} className={l.good ? 'is-good' : 'is-open'}>{l.text}</li>)}
      </ul>
      {report.picturePages.length > 0 && (
        <button type="button" className="btn btn--sm" onClick={() => { onSwitchTool('offline-ocr'); }}>{isAr ? `اقرأ نص الصور (ص ${listOfPages(report.picturePages, true)})` : `Read the text in the pictures (p. ${listOfPages(report.picturePages, false)})`}</button>
      )}
    </details>
  );
}
