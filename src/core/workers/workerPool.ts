import { getDeviceCapabilities } from '../device/capabilities';
import type {
  JobId,
  OperationResult,
  PdfInspectionReport,
  PdfToolboxError,
} from '../types';
import {
  extractUnifiedTransferables,
  type UnifiedWorkerRequest,
  type UnifiedWorkerResponse,
} from '../types.unified';

interface PendingJob {
  readonly jobId: JobId;
  readonly onProgress?: (percent: number, stage: string) => void;
  readonly resolve: (value: PdfInspectionReport | OperationResult) => void;
  readonly reject: (reason: PdfToolboxError) => void;
}

interface WorkerSlot {
  readonly worker: Worker;
  busyJobId: JobId | null;
}

interface QueuedTask {
  readonly request: UnifiedWorkerRequest;
  readonly pending: PendingJob;
}

const FORCE_TERMINATE_MS = 1500;

export class PdfWorkerPool {
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: QueuedTask[] = [];
  private readonly activeJobs = new Map<
    JobId,
    { readonly slot: WorkerSlot; readonly pending: PendingJob }
  >();
  private readonly maxWorkers: number;

  public constructor(maxWorkersOverride?: number) {
    this.maxWorkers = maxWorkersOverride ?? getDeviceCapabilities().maxWorkers;
  }

  public inspect(
    request: Extract<UnifiedWorkerRequest, { readonly type: 'INSPECT_PDF' }>,
  ): Promise<PdfInspectionReport> {
    return this.enqueue(request) as Promise<PdfInspectionReport>;
  }

  public execute(
    request: Extract<UnifiedWorkerRequest, { readonly type: 'EXECUTE_OPERATION' }>,
    onProgress?: (percent: number, stage: string) => void,
  ): Promise<OperationResult> {
    return this.enqueue(request, onProgress) as Promise<OperationResult>;
  }

  public cancel(jobId: JobId): void {
    const queueIndex = this.queue.findIndex((item) => item.pending.jobId === jobId);
    if (queueIndex !== -1) {
      const [removed] = this.queue.splice(queueIndex, 1);
      removed?.pending.reject({ code: 'JOB_CANCELLED', message: 'Cancelled while queued.' });
      return;
    }

    const active = this.activeJobs.get(jobId);
    if (active !== undefined) {
      active.slot.worker.postMessage({ type: 'CANCEL_JOB', jobId } satisfies UnifiedWorkerRequest);
      globalThis.setTimeout(() => {
        const stillActive = this.activeJobs.get(jobId);
        if (stillActive !== undefined) {
          this.activeJobs.delete(jobId);
          stillActive.pending.reject({
            code: 'JOB_CANCELLED',
            message: 'Force-terminated worker after cancellation timeout.',
          });
          stillActive.slot.worker.terminate();
          const idx = this.slots.indexOf(stillActive.slot);
          if (idx !== -1) this.slots.splice(idx, 1);
          this.dispatchNext();
        }
      }, FORCE_TERMINATE_MS);
    }
  }

  public terminateAll(): void {
    for (const slot of this.slots) {
      slot.worker.terminate();
    }
    this.slots.length = 0;
    this.activeJobs.clear();
    this.queue.length = 0;
  }

  private enqueue(
    request: UnifiedWorkerRequest,
    onProgress?: (percent: number, stage: string) => void,
  ): Promise<PdfInspectionReport | OperationResult> {
    return new Promise((resolve, reject) => {
      const pending: PendingJob = {
        jobId: request.jobId,
        ...(onProgress !== undefined ? { onProgress } : {}),
        resolve,
        reject,
      };
      this.queue.push({ request, pending });
      this.dispatchNext();
    });
  }

  private acquireIdleSlot(): WorkerSlot | null {
    const idle = this.slots.find((s) => s.busyJobId === null);
    if (idle !== undefined) return idle;
    if (this.slots.length < this.maxWorkers) {
      const worker = new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' });
      const slot: WorkerSlot = { worker, busyJobId: null };
      worker.onmessage = (event: MessageEvent<UnifiedWorkerResponse>) => {
        this.handleWorkerMessage(slot, event.data);
      };
      worker.onerror = (err) => {
        this.handleWorkerCrash(slot, err.message);
      };
      this.slots.push(slot);
      return slot;
    }
    return null;
  }

  private dispatchNext(): void {
    while (this.queue.length > 0) {
      const slot = this.acquireIdleSlot();
      if (slot === null) return;
      const next = this.queue.shift();
      if (next === undefined) return;
      slot.busyJobId = next.pending.jobId;
      this.activeJobs.set(next.pending.jobId, { slot, pending: next.pending });
      const transferables = extractUnifiedTransferables(next.request);
      slot.worker.postMessage(next.request, transferables);
    }
  }

  private handleWorkerMessage(slot: WorkerSlot, message: UnifiedWorkerResponse): void {
    const entry = this.activeJobs.get(message.jobId);
    if (entry === undefined) return;

    if (message.type === 'PROGRESS') {
      entry.pending.onProgress?.(message.percent, message.stage);
      return;
    }

    this.activeJobs.delete(message.jobId);
    slot.busyJobId = null;

    if (message.type === 'INSPECT_SUCCESS') {
      entry.pending.resolve(message.report);
    } else if (message.type === 'OPERATION_SUCCESS') {
      entry.pending.resolve(message.result);
    } else {
      entry.pending.reject(message.error);
    }

    this.dispatchNext();
  }

  private handleWorkerCrash(slot: WorkerSlot, message: string): void {
    if (slot.busyJobId !== null) {
      const entry = this.activeJobs.get(slot.busyJobId);
      if (entry !== undefined) {
        this.activeJobs.delete(slot.busyJobId);
        entry.pending.reject({
          code: 'UNKNOWN_PROCESSING_ERROR',
          message: `Worker crashed: ${message}`,
        });
      }
    }
    slot.worker.terminate();
    const index = this.slots.indexOf(slot);
    if (index !== -1) this.slots.splice(index, 1);
    this.dispatchNext();
  }
}

export const pdfWorkerPool = new PdfWorkerPool();

export interface ParallelPageChunkOptions {
  readonly totalPages: number;
  readonly concurrency?: number;
  readonly signal?: AbortSignal;
  readonly onPageDone?: (completedPages: number, totalPages: number) => void;
}

/**
 * Suggestion #57: Multi-core parallel runner for page-independent workloads
 * (OCR, downsampling, thumbnail rendering, visual diff) capped at `Math.min(4, concurrency)`
 * with cooperative AbortSignal support and deterministic page-order results.
 */
export async function executeParallelPageChunks<T>(
  options: ParallelPageChunkOptions,
  runPage: (pageIndex0: number, signal?: AbortSignal) => Promise<T>,
): Promise<readonly T[]> {
  const total = Math.max(0, Math.round(options.totalPages));
  if (total === 0) return [];
  const hw = typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
    ? Math.max(1, navigator.hardwareConcurrency - 1)
    : 2;
  const maxConcurrency = Math.max(1, Math.min(4, Math.round(options.concurrency ?? hw)));
  const results = new Array<T>(total);
  let nextIndex = 0;
  let completed = 0;
  const isAborted = (): boolean => options.signal?.aborted === true;

  const workerLoop = async (): Promise<void> => {
    while (nextIndex < total) {
      if (isAborted()) return;
      const idx = nextIndex;
      nextIndex += 1;
      const value = await runPage(idx, options.signal);
      if (isAborted()) return;
      results[idx] = value;
      completed += 1;
      options.onPageDone?.(completed, total);
    }
  };

  const laneCount = Math.min(maxConcurrency, total);
  await Promise.all(Array.from({ length: laneCount }, () => workerLoop()));
  return isAborted() ? results.slice(0, completed) : results;
}
