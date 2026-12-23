import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { asDocumentId, asJobId } from '@core/types';
import type { RedactionCheckReport } from '@core/types.redaction';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { getOcrCacheReadiness } from '@core/engines/campus/ocrAssetCache';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { pageList } from '@core/utils/redactionReportText';
import { splitWords, wordFinder, type PictureText } from '@core/utils/wordSearch';
import { pdfWorkerPool } from '@core/workers/workerPool';

interface WordsCheckProps {
  readonly file: { readonly id: string; readonly name: string };
  readonly report: RedactionCheckReport;
  readonly typed: string;
  readonly onType: (typed: string) => void;
  readonly pictures: readonly PictureText[];
  readonly onRead: (pictures: readonly PictureText[]) => void;
  readonly loadPdfBuffer: (id: string) => Promise<ArrayBuffer>;
  readonly onSwitchTool: (tool: ActiveWorkspaceTool) => void;
  readonly onBlackOutWords: (words: readonly string[]) => void;
  readonly isAr: boolean;
}

type Reading = { readonly kind: 'idle' } | { readonly kind: 'reading'; readonly percent: number } | { readonly kind: 'error'; readonly message: string };

/** Looks for names a person types, and reads the words inside pictures when asked to. */
export function WordsCheck({ file, report, typed, onType, pictures, onRead, loadPdfBuffer, onSwitchTool, onBlackOutWords, isAr }: WordsCheckProps) {
  const [reading, setReading] = useState<Reading>({ kind: 'idle' });
  const [ready, setReady] = useState<boolean | null>(null);
  const controller = useRef<AbortController | null>(null);
  const hintId = useId();
  const hasPictures = report.pagesWithPictures.length > 0;

  useEffect(() => {
    if (!hasPictures) return;
    const alive = new AbortController();
    void getOcrCacheReadiness('ara+eng').then((s) => { if (!alive.signal.aborted) setReady(s.runtimeReady && s.languageReady); }).catch(() => { /* the button then offers the download */ });
    return () => { alive.abort(); controller.current?.abort(); };
  }, [hasPictures]);

  const find = useMemo(() => wordFinder(report, pictures), [report, pictures]);
  const words = find(splitWords(typed));
  const written = words.filter((w) => w.visible.length > 0).map((w) => w.word);
  const pictured = words.some((w) => w.inPictures.length > 0);
  const unread = hasPictures && pictures.length === 0;

  const readPictures = (): void => {
    const run = new AbortController();
    controller.current = run;
    setReading({ kind: 'reading', percent: 0 });
    void (async () => {
      const documentId = asDocumentId(file.id);
      const jobId = asJobId(`redaction-pictures-${file.id}-${String(Date.now())}`);
      run.signal.addEventListener('abort', () => { pdfWorkerPool.cancel(jobId); });
      try {
        const buffer = await loadPdfBuffer(file.id);
        const result = await pdfWorkerPool.execute(
          {
            type: 'EXECUTE_OPERATION', jobId, sourceBuffers: { [documentId]: buffer },
            // Pressing the button, which names the size, is the permission to fetch the language files once.
            operation: { tool: 'check-redaction', documentId, mode: 'read-pictures', leaks: [], dpi: 200, outputFileName: '', pages: report.pagesWithPictures, allowDownload: true },
          },
          (percent) => { if (!run.signal.aborted) setReading({ kind: 'reading', percent }); },
        );
        if (run.signal.aborted) return;
        onRead(result.pictureTexts ?? []);
        setReady(true);
        setReading({ kind: 'idle' });
      } catch (error) {
        if (!run.signal.aborted) setReading({ kind: 'error', message: localizeToolboxError(error, isAr ? 'ar' : 'en') });
      }
    })();
  };

  const where = (w: (typeof words)[number]): string => {
    const parts: string[] = [];
    if (w.visible.length > 0) parts.push(isAr ? `ظاهر في الصفحة ${pageList(w.visible, isAr)}` : `in plain sight on page ${pageList(w.visible, isAr)}`);
    if (w.inPictures.length > 0) parts.push(isAr ? `داخل صورة في الصفحة ${pageList(w.inPictures, isAr)}` : `in a picture on page ${pageList(w.inPictures, isAr)}`);
    if (w.hidden.length > 0) parts.push(isAr ? `مخفي ويمكن قراءته في الصفحة ${pageList(w.hidden, isAr)}` : `hidden but readable on page ${pageList(w.hidden, isAr)}`);
    if (w.inFile) parts.push(isAr ? 'في تعليق أو تفاصيل الملف أو نسخة سابقة' : 'in a comment, the file details or an earlier version');
    return parts.join(isAr ? '، ' : ', ');
  };

  return (
    <div className="redaction-words">
      <label className="field">
        <span>{isAr ? 'ابحث عن أسماء أو أرقام يجب ألا تكون في الملف' : 'Look for names or numbers that must not be in the file'}</span>
        <input type="text" className="text-input" dir="auto" autoComplete="off" value={typed} aria-describedby={hintId} onChange={(e) => { onType(e.target.value); }} placeholder={isAr ? 'مثال: سالم، 91234567' : 'For example: Salim, 91234567'} />
      </label>
      <small id={hintId} className="field-hint">{isAr ? 'افصل بينها بفاصلة. لا يُحفظ ما تكتبه.' : 'Put a comma between them. What you type is not saved.'}</small>
      {words.length > 0 && (
        <ul className="redaction-word-list" aria-live="polite">
          {words.map((w) => {
            const places = where(w);
            return (
              <li key={w.word} className={places.length > 0 ? 'is-found' : ''}>
                <strong dir="auto">{w.word}</strong>{' '}
                {places.length > 0 ? `✗ ${places}` : unread ? (isAr ? 'غير موجود في النص. الصور لم تُقرأ بعد.' : 'not in the text. Pictures have not been read yet.') : (isAr ? '✓ غير موجود' : '✓ not found')}
              </li>
            );
          })}
        </ul>
      )}
      {(written.length > 0 || pictured) && (
        <div className="redaction-word-actions">
          {written.length > 0 && (
            <button type="button" className="btn btn--sm" onClick={() => { onBlackOutWords(written); }}>
              {isAr ? 'اطمس هذه الكلمات' : 'Black out these words'}
            </button>
          )}
          {pictured && (
            <button type="button" className="btn btn--sm" onClick={() => { onSwitchTool('true-redaction'); }}>
              {isAr ? 'ارسم مستطيلاً على الصورة' : 'Draw a box over the picture'}
            </button>
          )}
        </div>
      )}

      {unread && reading.kind !== 'reading' && (
        <div className="redaction-pictures">
          <button type="button" className="btn btn--sm" onClick={readPictures}>
            {ready === true
              ? (isAr ? 'اقرأ الكلمات داخل الصور' : 'Read the words in pictures')
              : (isAr ? 'اقرأ الكلمات داخل الصور (تنزيل لمرة واحدة، حتى 21 ميجابايت)' : 'Read the words in pictures (one-time download, up to 21 MB)')}
          </button>
          <small className="field-hint">
            {isAr ? `في الصفحة ${pageList(report.pagesWithPictures, isAr)} صور. تُقرأ على جهازك، وقد تستغرق بعض الوقت.` : `There are pictures on page ${pageList(report.pagesWithPictures, isAr)}. They are read on your device, which can take a while.`}
          </small>
        </div>
      )}
      {reading.kind === 'reading' && (
        <p role="status">
          {isAr ? 'جارٍ قراءة الصور…' : 'Reading the pictures…'} {String(reading.percent)}%{' '}
          <button type="button" className="btn btn--sm" onClick={() => { controller.current?.abort(); setReading({ kind: 'idle' }); }}>{isAr ? 'أوقف' : 'Stop'}</button>
        </p>
      )}
      {reading.kind === 'error' && <p className="alert-banner alert-banner--danger" role="alert">{reading.message}</p>}
      {pictures.length > 0 && (
        <small className="field-hint">{isAr ? '✓ قُرئت الصور. قد يخطئ التعرّف في بعض الكلمات، فانظر إليها بنفسك أيضاً.' : '✓ Pictures read. The reader can get words wrong, so look at them yourself too.'}</small>
      )}
    </div>
  );
}
