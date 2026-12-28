import { asDocumentId, asJobId, type JobId, type OperationResult } from '@core/types';
import type { DirectionOperation, DirectionReport } from '@core/types.direction';
import { pdfWorkerPool } from '@core/workers/workerPool';

/** One job of Fix Arabic Direction in the background worker, for the check and the pictures. */
export function startDirectionJob(docKey: string, buffer: ArrayBuffer, more: Partial<DirectionOperation>, onProgress: (percent: number) => void): { readonly jobId: JobId; readonly result: Promise<OperationResult> } {
  const documentId = asDocumentId(docKey);
  const jobId = asJobId(`direction-${docKey}-${String(Date.now())}-${more.mode ?? 'check'}`);
  const operation: DirectionOperation = { tool: 'fix-arabic-direction', documentId, mode: 'check', ids: [], lean: null, letters: null, markFile: false, pageIndex: 0, outputFileName: '', ...more };
  return { jobId, result: pdfWorkerPool.execute({ type: 'EXECUTE_OPERATION', jobId, operation, sourceBuffers: { [documentId]: buffer } }, onProgress) };
}

/** The last file that was checked, so that the start page and the tool do not check it twice. */
let last: { readonly docKey: string; readonly report: DirectionReport } | null = null;
export const checkedBefore = (docKey: string): DirectionReport | null => (last?.docKey === docKey ? last.report : null);
export const forgetCheckedFile = (): void => { last = null; };

/** Checks a file. `stop` ends it when nobody waits for the answer any more. */
export function checkDirection(docKey: string, load: () => Promise<ArrayBuffer | null>, onProgress: (percent: number) => void): { readonly report: Promise<DirectionReport | null>; readonly stop: () => void } {
  const run: { live: boolean; job: JobId | null } = { live: true, job: null };
  const isLive = (): boolean => run.live;
  const report = (async (): Promise<DirectionReport | null> => {
    const known = checkedBefore(docKey);
    if (known !== null) return known;
    const buffer = await load();
    if (buffer === null || !isLive()) return null;
    const { jobId, result } = startDirectionJob(docKey, buffer, {}, (percent) => { if (isLive()) onProgress(percent); });
    run.job = jobId;
    const found = (await result).direction?.report ?? null;
    run.job = null;
    if (!isLive()) return null;
    if (found !== null) last = { docKey, report: found };
    return found;
  })();
  return { report, stop: () => { run.live = false; if (run.job !== null) pdfWorkerPool.cancel(run.job); } };
}
