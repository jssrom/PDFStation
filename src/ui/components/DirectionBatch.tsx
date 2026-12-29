import { useEffect, useRef, useState } from 'react';
import type { JobId } from '@core/types';
import { arabicScore } from '@core/utils/arabicScore';
import { batchReportCsv, firstLook, stateText, waiting, zipBatch, type BatchRow } from '@core/utils/directionBatch';
import { leftAfter, leftLine, leftOver } from '@core/utils/directionLeft';
import { everythingToFix } from '@core/utils/directionText';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { buildCleanOutputName } from '@core/utils/securityUtils';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { startDirectionJob } from '@ui/utils/directionCheck';
import { downloadBlob } from '@ui/utils/safeDownload';
import { Icon } from './Icon';

interface DirectionBatchProps {
  readonly files: readonly { readonly id: string; readonly fileName: string }[];
  readonly loadPdfBuffer: (id: string) => Promise<ArrayBuffer | null>;
}
type Done = Readonly<Record<string, { readonly name: string; readonly buffer: ArrayBuffer }>>;

/** Fix Arabic Direction for many files: one after the other, each one checked again afterwards, with one report. */
export function DirectionBatch({ files, loadPdfBuffer }: DirectionBatchProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [rows, setRows] = useState<Readonly<Record<string, BatchRow>>>({});
  const [done, setDone] = useState<Done>({});
  const [running, setRunning] = useState(false);
  const run = useRef<{ stop: boolean; job: JobId | null }>({ stop: false, job: null });
  const stop = (): void => {
    run.current.stop = true;
    if (run.current.job !== null) pdfWorkerPool.cancel(run.current.job);
  };
  useEffect(() => stop, []);

  const start = async (): Promise<void> => {
    const now = { stop: false, job: null as JobId | null };
    run.current = now;
    setRunning(true);
    setDone({});
    setRows(Object.fromEntries(files.map((f) => [f.id, waiting(f.fileName)])));
    const job = async (id: string, buffer: ArrayBuffer, more: Parameters<typeof startDirectionJob>[2]) => {
      const { jobId, result } = startDirectionJob(id, buffer, more, () => { /* the row says that it is being worked on */ });
      now.job = jobId;
      try { return await result; } finally { now.job = null; }
    };
    const stopped = (): boolean => now.stop;
    for (const { id, fileName } of files) {
      if (stopped()) break;
      const show = (more: Partial<BatchRow>): void => { setRows((all) => ({ ...all, [id]: { ...(all[id] ?? waiting(fileName)), ...more } })); };
      show({ state: 'working' });
      try {
        const buffer = await loadPdfBuffer(id);
        if (buffer === null) throw new Error('No file');
        const report = (await job(id, buffer.slice(0), {})).direction?.report ?? null;
        if (report === null) throw new Error('No report');
        const ids = everythingToFix(report);
        const left = leftOver(report, ids);
        const before = arabicScore(report)?.score ?? null;
        const look = firstLook(report, ids);
        if (look !== 'work') { show({ state: look, before, after: before, left }); continue; }
        const outputFileName = buildCleanOutputName(fileName, 'rtl');
        const fixed = await job(id, buffer.slice(0), { mode: 'fix', ids, lean: report.lean, letters: report.letters, markFile: report.needsMarking, outputFileName });
        const made = fixed.artifacts[0];
        if (made === undefined || fixed.direction === undefined) throw new Error('No new file');
        const again = (await job(id, made.buffer.slice(0), {})).direction?.report ?? null;
        setDone((all) => ({ ...all, [id]: { name: made.fileName, buffer: made.buffer } }));
        show({ state: 'fixed', before, after: again === null ? null : arabicScore(again)?.score ?? null, fixed: fixed.direction.fixedCount + fixed.direction.newWords, left: leftAfter(left, fixed.direction.unchangedPages) });
      } catch (error: unknown) {
        // One broken file does not hold up the others.
        show(stopped() ? { state: 'waiting' } : { state: 'failed', message: localizeToolboxError(error, locale) });
      }
    }
    setRunning(false);
  };

  const list = files.map((f) => ({ id: f.id, row: rows[f.id] ?? waiting(f.fileName) }));
  const finished = list.filter(({ row }) => row.state !== 'waiting' && row.state !== 'working');
  const ready = files.flatMap((f) => (done[f.id] === undefined ? [] : [done[f.id]])).filter((f) => f !== undefined);
  const reportName = isAr ? 'تقرير-العربية.csv' : 'arabic-report.csv';
  const report = (): string => batchReportCsv(finished.map(({ row }) => row), isAr);
  return (
    <section className="direction-batch" data-testid="direction-batch" aria-label={isAr ? 'إصلاح كل الملفات' : 'Repair all files'}>
      <button type="button" className={running ? 'btn' : 'btn btn--primary direction-batch__run'} onClick={() => { if (running) stop(); else void start(); }}>
        {running
          ? (isAr ? `أوقف (${String(finished.length)} من ${String(files.length)})` : `Stop (${String(finished.length)} of ${String(files.length)})`)
          : <><Icon name="sparkles" size={18} /> {isAr ? `أصلح الملفات كلها (${String(files.length)})` : `Repair all files (${String(files.length)})`}</>}
      </button>
      {!running && finished.length === 0 && <p className="field-hint">{isAr ? 'يُفحص كل ملف ويُصلح ثم يُفحص مرة أخرى. ملفاتك الأصلية لا تتغير.' : 'Each file is checked, repaired and checked again. Your own files stay as they are.'}</p>}
      {(running || finished.length > 0) && (
        <ul aria-live="polite">
          {list.map(({ id, row }) => {
            const file = done[id];
            return (
              <li key={id} className={`direction-batch__row direction-batch__row--${row.state}`}>
                <span>
                  <strong dir="auto">{row.name}</strong>
                  <small>
                    {stateText(row, isAr)}
                    {row.before !== null && row.after !== null && row.state === 'fixed' && <> · {isAr ? 'الدرجة' : 'score'} <bdi>{String(row.before)}</bdi> {isAr ? '←' : '→'} <bdi>{String(row.after)}</bdi></>}
                  </small>
                  {row.left.length > 0 && row.state === 'fixed' && (
                    <details>
                      <summary>{isAr ? 'ما بقي ولماذا' : 'What stayed and why'}</summary>
                      {row.left.map((l) => { const line = leftLine(l, isAr); return <small key={`${l.what}|${l.why}`}>{line.what}: {line.why}</small>; })}
                    </details>
                  )}
                </span>
                {file !== undefined && <button type="button" className="btn btn--sm" aria-label={isAr ? `نزّل ${file.name}` : `Download ${file.name}`} onClick={() => { downloadBlob(new Blob([file.buffer], { type: 'application/pdf' }), file.name); }}><Icon name="download" size={16} /></button>}
              </li>
            );
          })}
        </ul>
      )}
      {!running && finished.length > 0 && (
        <div className="actions-row">
          {ready.length > 0 && (
            <button type="button" className="btn btn--primary" onClick={() => { downloadBlob(new Blob([zipBatch(ready, report(), reportName).slice()], { type: 'application/zip' }), isAr ? 'ملفات-مُصلحة.zip' : 'repaired-files.zip'); }}>
              <Icon name="download" size={18} /> {isAr ? `نزّل الملفات والتقرير (${String(ready.length)})` : `Download files and report (${String(ready.length)})`}
            </button>
          )}
          <button type="button" className="btn" onClick={() => { downloadBlob(new Blob([report()], { type: 'text/csv;charset=utf-8' }), reportName); }}>{isAr ? 'التقرير فقط (Excel)' : 'Report only (Excel)'}</button>
        </div>
      )}
      <h3>{isAr ? 'أو راجع ملفاً واحداً بنفسك' : 'Or go through one file yourself'}</h3>
    </section>
  );
}
