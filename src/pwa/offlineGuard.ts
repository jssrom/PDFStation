import { inAndroidApp } from './androidApp';

export interface OfflineGuardState {
  readonly isOnline: boolean;
  readonly isServiceWorkerReady: boolean;
  readonly cspEnforced: boolean;
  readonly externalRequestCount: number;
  readonly sameOriginRequestCount: number;
  readonly workerOcrExternalCount: number;
  readonly workerOcrDownloadedBytes: number;
  readonly workerOcrSourceNote: string | null;
}

type StateListener = (state: OfflineGuardState) => void;

function detectStrictCsp(): boolean {
  const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  const content = meta?.getAttribute('content') ?? '';
  return content.includes("connect-src 'none'") || content.includes("connect-src 'self'");
}

function classifyUrl(rawUrl: string): 'ignore' | 'same-origin' | 'external' {
  if (rawUrl.startsWith('blob:') || rawUrl.startsWith('data:')) return 'ignore';
  try {
    const parsed = new URL(rawUrl, window.location.href);
    return parsed.origin === window.location.origin ? 'same-origin' : 'external';
  } catch {
    return 'ignore';
  }
}

export class OfflineGuard {
  private state: OfflineGuardState = {
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    isServiceWorkerReady: false,
    cspEnforced: typeof document !== 'undefined' ? detectStrictCsp() : false,
    externalRequestCount: 0,
    sameOriginRequestCount: 0,
    workerOcrExternalCount: 0,
    workerOcrDownloadedBytes: 0,
    workerOcrSourceNote: null,
  };

  private readonly listeners = new Set<StateListener>();
  private observer: PerformanceObserver | null = null;
  private initialized = false;

  public init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    window.addEventListener('online', this.handleNetworkChange);
    window.addEventListener('offline', this.handleNetworkChange);

    if (inAndroidApp()) this.updateState({ isServiceWorkerReady: true }); // every file is inside the app
    else if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.ready.then(() => {
        this.updateState({ isServiceWorkerReady: true });
      });
    }

    // Measure actual resource requests on the page instead of showing a hard-coded string
    if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
      let extCount = 0;
      let sameCount = 0;
      for (const entry of performance.getEntriesByType('resource')) {
        const kind = classifyUrl(entry.name);
        if (kind === 'external') extCount += 1;
        else if (kind === 'same-origin') sameCount += 1;
      }
      this.updateState({ externalRequestCount: extCount, sameOriginRequestCount: sameCount });
    }

    if (typeof PerformanceObserver !== 'undefined') {
      try {
        this.observer = new PerformanceObserver((list) => {
          let extDelta = 0;
          let sameDelta = 0;
          for (const entry of list.getEntries()) {
            const kind = classifyUrl(entry.name);
            if (kind === 'external') extDelta += 1;
            else if (kind === 'same-origin') sameDelta += 1;
          }
          if (extDelta > 0 || sameDelta > 0) {
            this.updateState({
              externalRequestCount: this.state.externalRequestCount + extDelta,
              sameOriginRequestCount: this.state.sameOriginRequestCount + sameDelta,
            });
          }
        });
        this.observer.observe({ type: 'resource', buffered: false });
      } catch {
        // Fallback silently if browser lacks resource PerformanceObserver
      }
    }
  }

  public destroy(): void {
    if (!this.initialized || typeof window === 'undefined') return;
    window.removeEventListener('online', this.handleNetworkChange);
    window.removeEventListener('offline', this.handleNetworkChange);
    this.observer?.disconnect();
    this.observer = null;
    this.listeners.clear();
    this.initialized = false;
  }

  public recordWorkerOcrDownload(assetCount: number, downloadedBytes: number, sourceLabel: string): void {
    if (assetCount <= 0 && downloadedBytes <= 0) return;
    this.updateState({
      workerOcrExternalCount: this.state.workerOcrExternalCount + Math.max(1, assetCount),
      workerOcrDownloadedBytes: this.state.workerOcrDownloadedBytes + Math.max(0, downloadedBytes),
      workerOcrSourceNote: sourceLabel,
    });
  }

  public getState(): OfflineGuardState {
    return this.state;
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private readonly handleNetworkChange = (): void => {
    this.updateState({ isOnline: navigator.onLine });
  };

  private updateState(partial: Partial<OfflineGuardState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

export const offlineGuard = new OfflineGuard();
