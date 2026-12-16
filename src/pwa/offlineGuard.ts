export interface OfflineGuardState {
  readonly isOnline: boolean;
  readonly isServiceWorkerReady: boolean;
  readonly cspEnforced: boolean;
}

type StateListener = (state: OfflineGuardState) => void;

function detectStrictCsp(): boolean {
  const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  const content = meta?.getAttribute('content') ?? '';
  return content.includes("connect-src 'none'") || content.includes("connect-src 'self'");
}

export class OfflineGuard {
  private state: OfflineGuardState = {
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    isServiceWorkerReady: false,
    cspEnforced: typeof document !== 'undefined' ? detectStrictCsp() : false,
  };

  private readonly listeners = new Set<StateListener>();
  private initialized = false;

  public init(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    window.addEventListener('online', this.handleNetworkChange);
    window.addEventListener('offline', this.handleNetworkChange);

    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.ready.then(() => {
        this.updateState({ isServiceWorkerReady: true });
      });
    }
  }

  public destroy(): void {
    if (!this.initialized || typeof window === 'undefined') return;
    window.removeEventListener('online', this.handleNetworkChange);
    window.removeEventListener('offline', this.handleNetworkChange);
    this.listeners.clear();
    this.initialized = false;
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
