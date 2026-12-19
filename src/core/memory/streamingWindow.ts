export interface BoundedWindowOptions {
  readonly totalItems: number;
  readonly windowSize?: number;
  readonly mobileMemoryCapMb?: number;
  readonly signal?: AbortSignal;
  readonly onWindowDone?: (completedCount: number, totalCount: number) => void;
}

export interface StreamingWindowMetrics {
  readonly totalProcessed: number;
  readonly windowsExecuted: number;
  readonly recommendedOpfsSpill: boolean;
  readonly closedBitmapCount: number;
}

/**
 * Suggestion #42: Processes heavy multi-page PDF workloads in bounded page windows
 * (default 10 pages/chunk) with cooperative cancellation, OPFS spill signaling,
 * and automatic `ImageBitmap.close()` resource tracking.
 */
export async function processInBoundedPageWindows<T>(
  options: BoundedWindowOptions,
  processItem: (index0: number, trackBitmap: (bmp: { close(): void }) => void) => Promise<T>,
): Promise<{ readonly results: readonly T[]; readonly metrics: StreamingWindowMetrics }> {
  const total = Math.max(0, Math.round(options.totalItems));
  const winSize = Math.max(1, Math.min(32, Math.round(options.windowSize ?? 10)));
  const capMb = Math.max(64, options.mobileMemoryCapMb ?? 256);
  const results: T[] = [];
  let windowsExecuted = 0;
  let closedBitmapCount = 0;
  const isAborted = (): boolean => options.signal?.aborted === true;

  for (let start = 0; start < total; start += winSize) {
    if (isAborted()) break;
    const end = Math.min(total, start + winSize);
    const windowBitmaps: { close(): void }[] = [];
    const trackBitmap = (bmp: { close(): void }): void => {
      windowBitmaps.push(bmp);
    };

    try {
      for (let i = start; i < end; i += 1) {
        if (isAborted()) break;
        results.push(await processItem(i, trackBitmap));
      }
    } finally {
      for (const bmp of windowBitmaps) {
        try {
          bmp.close();
          closedBitmapCount += 1;
        } catch {
          // Ignore double-close
        }
      }
    }

    windowsExecuted += 1;
    options.onWindowDone?.(Math.min(end, results.length), total);
  }

  // Recommend OPFS spill when estimated RGBA working set exceeds 50% of mobile RAM cap
  const estimatedPeakMb = total * 4.5;
  return {
    results,
    metrics: {
      totalProcessed: results.length,
      windowsExecuted,
      recommendedOpfsSpill: estimatedPeakMb > capMb * 0.5,
      closedBitmapCount,
    },
  };
}
