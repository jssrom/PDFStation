import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { asDocumentId, asJobId, type JobId } from '@core/types';
import type { EditTextOperation, EditTextResult, PageParagraph } from '@core/types.paragraph';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { outcomeNotes, problemText } from '@core/utils/editTextWords';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { buildCleanOutputName } from '@core/utils/securityUtils';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { boxStyle } from './PageBoard';
import type { PagePanelProps } from './PageMarksPanel';

interface EditTextPanelProps extends PagePanelProps<EditTextOperation> { readonly onSwitchTool: (tool: ActiveWorkspaceTool) => void }

interface Page { readonly paragraphs: readonly PageParagraph[]; readonly picture: string; readonly isPicture: boolean; readonly pageCount: number }
interface Change { readonly pageIndex: number; readonly id: string; readonly text: string; readonly old: string }
interface Preview { readonly key: string; readonly picture: string; readonly result: EditTextResult }

const TYPING_PAUSE_MS = 700;
const short = (text: string): string => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > 60 ? `${line.slice(0, 60)}…` : line; };

/** Edit Text: tap a paragraph on the page, change its words, and see the page as it will be. */
export function EditTextPanel(props: EditTextPanelProps) {
  const { locale } = useI18n();
  if (props.docKey === null) return null;
  return <Editor key={props.docKey} {...props} docKey={props.docKey} isAr={locale === 'ar'} />;
}

function Editor({ docKey, fileName, busy, loadPdfBuffer, onRunOperation, onSwitchTool, isAr }: EditTextPanelProps & { readonly docKey: string; readonly isAr: boolean }) {
  const [pageIndex, setPageIndex] = useState(0);
  const [pages, setPages] = useState<ReadonlyMap<number, Page>>(new Map());
  const [changes, setChanges] = useState<readonly Change[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [showOld, setShowOld] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ loadPdfBuffer, isAr });
  useEffect(() => { latest.current = { loadPdfBuffer, isAr }; });
  const urls = useRef<string[]>([]);
  useEffect(() => () => { for (const url of urls.current) URL.revokeObjectURL(url); }, []);
  const pictureOf = useCallback((png: Uint8Array): string => { const url = URL.createObjectURL(new Blob([png.slice()], { type: 'image/png' })); urls.current.push(url); return url; }, []);
  const box = useRef<HTMLTextAreaElement | null>(null);

  const ask = useCallback(async (more: Pick<EditTextOperation, 'mode' | 'pageIndex' | 'edits'>, onJob: (job: JobId) => void): Promise<EditTextResult | null> => {
    const buffer = await latest.current.loadPdfBuffer();
    if (buffer === null) return null;
    const documentId = asDocumentId(docKey);
    const jobId = asJobId(`edit-text-${docKey}-${String(Date.now())}-${more.mode}`);
    onJob(jobId);
    const operation: EditTextOperation = { tool: 'edit-text', documentId, outputFileName: '', ...more };
    return (await pdfWorkerPool.execute({ type: 'EXECUTE_OPERATION', jobId, operation, sourceBuffers: { [documentId]: buffer } }, () => { /* quick enough without */ })).editText ?? null;
  }, [docKey]);

  const page = pages.get(pageIndex);
  const known = page !== undefined;
  useEffect(() => {
    if (known) return;
    const run: { live: boolean; job: JobId | null } = { live: true, job: null };
    void ask({ mode: 'read', pageIndex, edits: [] }, (job) => { run.job = job; })
      .then((read) => {
        run.job = null;
        if (!run.live || read?.picture == null) return;
        const picture = pictureOf(read.picture);
        setPages((all) => new Map(all).set(pageIndex, { paragraphs: read.paragraphs, picture, isPicture: read.isPicture, pageCount: read.pageCount }));
      })
      .catch((e: unknown) => { if (run.live) setError(localizeToolboxError(e, latest.current.isAr ? 'ar' : 'en')); });
    return () => { run.live = false; if (run.job !== null) pdfWorkerPool.cancel(run.job); };
  }, [ask, known, pageIndex, pictureOf]);

  const here = useMemo(() => changes.filter((c) => c.pageIndex === pageIndex), [changes, pageIndex]);
  const key = here.length === 0 ? '' : JSON.stringify([pageIndex, here.map((c) => [c.id, c.text])]);
  useEffect(() => {
    if (key === '') return;
    const run: { live: boolean; job: JobId | null } = { live: true, job: null };
    const [index, edits] = JSON.parse(key) as [number, [string, string][]];
    const timer = setTimeout(() => {
      void ask({ mode: 'preview', pageIndex: index, edits: edits.map(([id, text]) => ({ pageIndex: index, id, text })) }, (job) => { run.job = job; })
        .then((result) => {
          run.job = null;
          if (!run.live || result?.picture == null) return;
          setPreview({ key, picture: pictureOf(result.picture), result });
          setError(null);
        })
        .catch((e: unknown) => { if (run.live) setError(localizeToolboxError(e, latest.current.isAr ? 'ar' : 'en')); });
    }, TYPING_PAUSE_MS);
    return () => { run.live = false; clearTimeout(timer); if (run.job !== null) pdfWorkerPool.cancel(run.job); };
  }, [ask, key, pictureOf]);

  const current = page?.paragraphs.find((p) => p.id === chosen) ?? null;
  const textNow = current === null ? '' : here.find((c) => c.id === current.id)?.text ?? current.text;
  const change = (p: PageParagraph, text: string): void => {
    setShowOld(false);
    setError(null);
    setChanges((all) => {
      const others = all.filter((c) => !(c.pageIndex === pageIndex && c.id === p.id));
      return text === p.text ? others : [...others, { pageIndex, id: p.id, text, old: p.text }];
    });
  };
  useEffect(() => { if (chosen !== null) { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } }, [chosen]);

  const goTo = (index: number): void => { setPageIndex(index); setChosen(null); setShowOld(false); setError(null); };
  const isFresh = preview !== null && preview.key === key;
  // While somebody types, the last picture of this page stays.
  const samePage = preview !== null && key !== '' && preview.key.startsWith(`[${String(pageIndex)},`);
  const after = samePage && !showOld ? preview : null;
  const outcomeOf = (id: string) => (samePage ? preview.result.outcomes.find((o) => o.id === id && o.pageIndex === pageIndex) : undefined);
  const notes = current === null || !isFresh ? [] : ((o) => (o === undefined ? [] : outcomeNotes(o, isAr)))(outcomeOf(current.id));
  const count = page?.pageCount ?? [...pages.values()][0]?.pageCount ?? 1;

  return (
    <div className="edit-text" data-testid="edit-text">
      <p className="field-hint edit-text__lead">{isAr ? 'المس الفقرة التي تريد تعديلها.' : 'Tap the paragraph you want to change.'}</p>
      {count > 1 && <div className="actions-row page-board__bar">
        <button type="button" className="btn btn--sm" disabled={pageIndex <= 0} onClick={() => { goTo(pageIndex - 1); }}>{isAr ? 'السابقة' : 'Previous'}</button>
        <span className="meta-chip">{isAr ? `صفحة ${String(pageIndex + 1)} من ${String(count)}` : `Page ${String(pageIndex + 1)} of ${String(count)}`}</span>
        <button type="button" className="btn btn--sm" disabled={pageIndex + 1 >= count} onClick={() => { goTo(pageIndex + 1); }}>{isAr ? 'التالية' : 'Next'}</button>
      </div>}

      {error !== null && <p className="alert-banner alert-banner--danger" role="alert">{error}</p>}
      {page === undefined && error === null && <p className="field-hint" role="status">{isAr ? 'جارٍ قراءة الصفحة على جهازك…' : 'Reading the page on your device…'}</p>}
      {page !== undefined && (
        <div className="edit-text__page" dir="ltr">
          <img src={after?.picture ?? page.picture} alt={isAr ? `الصفحة ${String(pageIndex + 1)}` : `Page ${String(pageIndex + 1)}`} />
          {page.paragraphs.map((p) => {
            const isChanged = here.some((c) => c.id === p.id);
            return (
              <button
                key={p.id}
                type="button"
                className={`edit-text__paragraph${p.id === chosen ? ' is-chosen' : ''}${isChanged ? ' is-changed' : ''}${p.locked !== null ? ' is-locked' : ''}`}
                style={boxStyle(after?.result.places[p.id] ?? p.box)}
                aria-pressed={p.id === chosen}
                aria-label={isAr ? `عدّل: ${short(p.text)}` : `Edit: ${short(p.text)}`}
                onClick={() => { setChosen(p.id); }}
              />
            );
          })}
          {samePage && <button type="button" className="btn btn--sm edit-text__compare" dir={isAr ? 'rtl' : 'ltr'} aria-pressed={showOld} onClick={() => { setShowOld(!showOld); }}>{showOld ? (isAr ? 'اعرض الجديدة' : 'Show the new one') : (isAr ? 'اعرض الأصل' : 'Show the original')}</button>}
        </div>
      )}
      {page !== undefined && page.paragraphs.length === 0 && (
        <div className="alert-banner alert-banner--notice" role="status">
          <span>{page.isPicture ? (isAr ? 'هذه الصفحة صورة، فلا فقرات فيها. ارسم مربعاً فوق الكلمة واكتب الصحيح.' : 'This page is a picture, so it has no paragraphs. Draw a box over the word and type the right one.') : (isAr ? 'لا نص في هذه الصفحة.' : 'There is no text on this page.')}</span>
          {page.isPicture && <button type="button" className="btn btn--sm" onClick={() => { onSwitchTool('fix-typo'); }}>{isAr ? 'ارسم مربعاً' : 'Draw a box'}</button>}
        </div>
      )}

      {current !== null && current.locked !== null && <p className="alert-banner alert-banner--notice" role="status">{problemText(current.locked, isAr)}</p>}
      {current !== null && current.locked === null && (
        <div className="edit-text__box">
          <label className="field">
            <span>{isAr ? 'نص الفقرة' : 'Text of the paragraph'}</span>
            <textarea ref={box} className="text-input" dir={current.rtl ? 'rtl' : 'ltr'} rows={Math.min(9, Math.max(2, Math.ceil(textNow.length / 42) + (textNow.match(/\n/g) ?? []).length))} value={textNow} onChange={(e) => { change(current, e.target.value); }} />
          </label>
          <div className="actions-row">
            <button type="button" className="btn btn--sm" onClick={() => { setChosen(null); }}>{isAr ? 'تم' : 'Done'}</button>
            {textNow !== current.text && <button type="button" className="btn btn--sm" onClick={() => { change(current, current.text); }}>{isAr ? 'أعد النص الأصلي' : 'Put the old text back'}</button>}
          </div>
          <div role="status" aria-live="polite">
            {textNow !== current.text && !isFresh && error === null && <p className="field-hint">{isAr ? 'جارٍ ترتيب الأسطر…' : 'Setting the lines…'}</p>}
            {isFresh && textNow.trim() === '' && <p className="field-hint">{isAr ? 'ستُحذف هذه الفقرة من الملف.' : 'This paragraph will be deleted from the file.'}</p>}
            {notes.map((n) => <p key={n} className="field-hint">{n}</p>)}
          </div>
        </div>
      )}

      {changes.length > 0 && (
        <>
          <ul className="edit-text__list" aria-label={isAr ? 'تعديلاتك' : 'Your changes'}>
            {[...changes].sort((a, b) => a.pageIndex - b.pageIndex || Number(a.id) - Number(b.id)).map((c) => {
              const outcome = c.pageIndex === pageIndex ? outcomeOf(c.id) : undefined;
              return (
                <li key={`${String(c.pageIndex)}-${c.id}`}>
                  <button type="button" className="edit-text__place" onClick={() => { if (c.pageIndex !== pageIndex) goTo(c.pageIndex); setChosen(c.id); }}>
                    <small>{isAr ? `ص ${String(c.pageIndex + 1)}` : `p. ${String(c.pageIndex + 1)}`}{outcome?.problem != null ? (isAr ? ' · لم يُنفّذ' : ' · not done') : ''}</small>
                    <bdi>{c.text.trim() === '' ? (isAr ? `حذف: ${short(c.old)}` : `Deleted: ${short(c.old)}`) : short(c.text)}</bdi>
                  </button>
                  <button type="button" className="btn btn--sm" onClick={() => { setError(null); setChanges((all) => all.filter((o) => o !== c)); }}>{isAr ? 'تراجع' : 'Undo'}</button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="btn btn--primary page-work__run"
            disabled={busy}
            onClick={() => { onRunOperation({ tool: 'edit-text', documentId: asDocumentId(docKey), mode: 'write', pageIndex: 0, edits: changes.map(({ pageIndex: p, id, text }) => ({ pageIndex: p, id, text })), outputFileName: buildCleanOutputName(fileName, 'edited') }); }}
          >
            {isAr ? `احفظ نسخة معدّلة (${String(changes.length)})` : `Save an edited copy (${String(changes.length)})`}
          </button>
          <p className="field-hint">{isAr ? 'ملفك الأصلي لا يتغير.' : 'Your own file stays as it is.'}</p>
        </>
      )}
    </div>
  );
}
