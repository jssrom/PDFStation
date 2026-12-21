import { isUniversityLabModeActive } from '../utils/preferencesStore';
import { PdfToolboxDomainError } from '../errors';
import type { DocumentId } from '../types';

const LEGACY_WORKSPACE_DIR = 'pdftoolbox-workspace';
const TEMP_SESSIONS_ROOT_DIR = 'pdftoolbox-temp-sessions';
const BACKUP_DIR = 'pdftoolbox-backups';
const TAB_LEASE_PREFIX = 'pdftoolbox.tab.lease.';
const TAB_LEASE_TTL_MS = 60_000;
const MIN_HEADROOM_BYTES = 16 * 1024 * 1024;

export type StorageBackendKind = 'opfs' | 'blob-fallback';
export type DocumentStorageScope = 'temp' | 'backup';

function createTabSessionId(): string {
  return `tab-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`;
}

// Newer DOM types declare entries() themselves; older browsers may not have it, so keep it optional.
type IterableDirectoryHandle = Omit<FileSystemDirectoryHandle, 'entries'> & {
  entries?: () => AsyncIterable<[string, FileSystemHandle]>;
};

/**
 * Pure lease-expiry check used to decide whether another tab's OPFS temp directory is abandoned (F08).
 */
export function isTabLeaseExpired(lastHeartbeatMs: number | null, nowMs: number, ttlMs = TAB_LEASE_TTL_MS): boolean {
  if (lastHeartbeatMs === null || !Number.isFinite(lastHeartbeatMs)) return true;
  return nowMs - lastHeartbeatMs > ttlMs;
}

export class HybridDocumentStore {
  private readonly tabId = createTabSessionId();
  private tempDirPromise: Promise<FileSystemDirectoryHandle> | null = null;
  private backupDirPromise: Promise<FileSystemDirectoryHandle> | null = null;
  private readonly fallbackBlobs = new Map<DocumentId, Blob>();
  private readonly backendByDoc = new Map<DocumentId, StorageBackendKind>();
  private readonly scopeByDoc = new Map<DocumentId, DocumentStorageScope>();
  private heartbeatTimer: number | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      this.touchTabLease();
      this.heartbeatTimer = window.setInterval(() => {
        this.touchTabLease();
      }, 15_000);
      window.addEventListener('pagehide', () => {
        this.releaseTabLease();
        void this.purgeOwnTempSession();
      });
    }
  }

  public getTabSessionId(): string {
    return this.tabId;
  }

  private touchTabLease(): void {
    try {
      if (!isUniversityLabModeActive()) window.localStorage.setItem(`${TAB_LEASE_PREFIX}${this.tabId}`, String(Date.now()));
    } catch {
      // Ignore private mode restrictions
    }
  }

  private releaseTabLease(): void {
    if (this.heartbeatTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    try {
      window.localStorage.removeItem(`${TAB_LEASE_PREFIX}${this.tabId}`);
    } catch {
      // Ignore
    }
  }

  private async hasSufficientQuota(requiredBytes: number): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('storage' in navigator) || typeof navigator.storage.estimate !== 'function') {
      return true;
    }
    try {
      const { quota, usage } = await navigator.storage.estimate();
      if (quota === undefined || usage === undefined) return true;
      return quota - usage > requiredBytes + MIN_HEADROOM_BYTES;
    } catch {
      return true;
    }
  }

  private async getOpfsRoot(): Promise<FileSystemDirectoryHandle> {
    if (typeof navigator === 'undefined' || !('storage' in navigator) || typeof navigator.storage.getDirectory !== 'function') {
      throw new PdfToolboxDomainError('OPFS_NOT_AVAILABLE', 'OPFS API is unavailable.');
    }
    return navigator.storage.getDirectory();
  }

  private async getScopeDir(scope: DocumentStorageScope): Promise<FileSystemDirectoryHandle> {
    if (scope === 'backup') {
      if (this.backupDirPromise === null) {
        this.backupDirPromise = (async () => {
          const root = await this.getOpfsRoot();
          return root.getDirectoryHandle(BACKUP_DIR, { create: true });
        })();
      }
      return this.backupDirPromise;
    }
    if (this.tempDirPromise === null) {
      this.tempDirPromise = (async () => {
        const root = await this.getOpfsRoot();
        const sessionsRoot = await root.getDirectoryHandle(TEMP_SESSIONS_ROOT_DIR, { create: true });
        return sessionsRoot.getDirectoryHandle(this.tabId, { create: true });
      })();
    }
    return this.tempDirPromise;
  }

  private toSafeFileName(documentId: DocumentId): string {
    return `${documentId.replace(/[^a-zA-Z0-9_-]/g, '_')}.bin`;
  }

  public async writeFromBlob(
    documentId: DocumentId,
    blob: Blob,
    scope: DocumentStorageScope = 'temp',
  ): Promise<{ readonly bytes: number; readonly backend: StorageBackendKind }> {
    const hasSpace = await this.hasSufficientQuota(blob.size);
    if (!hasSpace) {
      throw new PdfToolboxDomainError(
        'MEMORY_LIMIT_EXCEEDED',
        'Insufficient local storage quota for this file.',
      );
    }

    try {
      const dir = await this.getScopeDir(scope);
      const handle = await dir.getFileHandle(this.toSafeFileName(documentId), { create: true });

      if (typeof handle.createWritable !== 'function') {
        throw new Error('createWritable_unsupported');
      }

      const writable = await handle.createWritable();
      try {
        await blob.stream().pipeTo(writable);
      } catch (err) {
        await writable.abort();
        throw err;
      }

      this.fallbackBlobs.delete(documentId);
      this.backendByDoc.set(documentId, 'opfs');
      this.scopeByDoc.set(documentId, scope);
      return { bytes: blob.size, backend: 'opfs' };
    } catch {
      this.fallbackBlobs.set(documentId, blob);
      this.backendByDoc.set(documentId, 'blob-fallback');
      this.scopeByDoc.set(documentId, scope);
      return { bytes: blob.size, backend: 'blob-fallback' };
    }
  }

  public async readAsArrayBuffer(
    documentId: DocumentId,
    preferredScope?: DocumentStorageScope,
  ): Promise<ArrayBuffer> {
    const backend = this.backendByDoc.get(documentId);
    if (backend === 'blob-fallback') {
      const blob = this.fallbackBlobs.get(documentId);
      if (blob === undefined) {
        throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Document not found: ${documentId}`);
      }
      return blob.arrayBuffer();
    }

    const fileName = this.toSafeFileName(documentId);
    const primaryScope = preferredScope ?? this.scopeByDoc.get(documentId) ?? 'temp';
    const order: readonly DocumentStorageScope[] = primaryScope === 'backup' ? ['backup', 'temp'] : ['temp', 'backup'];

    for (const sc of order) {
      try {
        const dir = await this.getScopeDir(sc);
        const handle = await dir.getFileHandle(fileName);
        const file = await handle.getFile();
        return await file.arrayBuffer();
      } catch {
        // Try next scope
      }
    }

    const root = await this.getOpfsRoot();
    const legacy = await root.getDirectoryHandle(LEGACY_WORKSPACE_DIR);
    const handle = await legacy.getFileHandle(fileName);
    const file = await handle.getFile();
    return file.arrayBuffer();
  }

  public async remove(documentId: DocumentId): Promise<void> {
    const backend = this.backendByDoc.get(documentId);
    this.backendByDoc.delete(documentId);
    this.scopeByDoc.delete(documentId);
    this.fallbackBlobs.delete(documentId);

    if (backend !== 'blob-fallback') {
      const fileName = this.toSafeFileName(documentId);
      for (const sc of ['temp', 'backup'] as const) {
        try {
          const dir = await this.getScopeDir(sc);
          await dir.removeEntry(fileName);
        } catch {
          // Already removed
        }
      }
      try {
        const root = await this.getOpfsRoot();
        const legacy = await root.getDirectoryHandle(LEGACY_WORKSPACE_DIR);
        await legacy.removeEntry(fileName);
      } catch {
        // Ignore
      }
    }
  }

  public async purgeOwnTempSession(): Promise<void> {
    try {
      const root = await this.getOpfsRoot();
      const sessionsRoot = await root.getDirectoryHandle(TEMP_SESSIONS_ROOT_DIR);
      await sessionsRoot.removeEntry(this.tabId, { recursive: true });
      this.tempDirPromise = null;
    } catch {
      // Ignore if not created
    }
  }

  /**
   * F08: Startup cleanup purging abandoned temporary OPFS directories from closed/reloaded tabs
   * while respecting live multi-tab heartbeats and opt-in backups.
   */
  public async purgeAbandonedTempSessions(keepBackupIds: ReadonlySet<DocumentId>): Promise<number> {
    let removedCount = 0;
    const now = Date.now();
    const activeTabIds = new Set<string>([this.tabId]);

    if (typeof window !== 'undefined') {
      try {
        const staleLeaseKeys: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (k === null || !k.startsWith(TAB_LEASE_PREFIX)) continue;
          const id = k.slice(TAB_LEASE_PREFIX.length);
          const rawTs = window.localStorage.getItem(k);
          const ts = rawTs !== null ? Number(rawTs) : null;
          if (id === this.tabId || !isTabLeaseExpired(ts, now)) {
            activeTabIds.add(id);
          } else {
            staleLeaseKeys.push(k);
          }
        }
        for (const k of staleLeaseKeys) window.localStorage.removeItem(k);
      } catch {
        // Ignore restricted storage
      }
    }

    try {
      const root = await this.getOpfsRoot();
      try {
        const sessionsRoot = (await root.getDirectoryHandle(TEMP_SESSIONS_ROOT_DIR)) as IterableDirectoryHandle;
        if (typeof sessionsRoot.entries === 'function') {
          const staleDirs: string[] = [];
          for await (const [name] of sessionsRoot.entries()) {
            if (!activeTabIds.has(name)) staleDirs.push(name);
          }
          for (const dirName of staleDirs) {
            try {
              await sessionsRoot.removeEntry(dirName, { recursive: true });
              removedCount += 1;
            } catch {
              // Ignore in-use entry
            }
          }
        }
      } catch {
        // No temp sessions root yet
      }

      try {
        const legacyDir = (await root.getDirectoryHandle(LEGACY_WORKSPACE_DIR)) as IterableDirectoryHandle;
        if (keepBackupIds.size === 0) {
          await root.removeEntry(LEGACY_WORKSPACE_DIR, { recursive: true });
          removedCount += 1;
        } else if (typeof legacyDir.entries === 'function') {
          const allowedFiles = new Set(Array.from(keepBackupIds).map((id) => this.toSafeFileName(id)));
          const toDrop: string[] = [];
          for await (const [name] of legacyDir.entries()) {
            if (!allowedFiles.has(name)) toDrop.push(name);
          }
          for (const f of toDrop) {
            try {
              await legacyDir.removeEntry(f);
              removedCount += 1;
            } catch {
              // Ignore
            }
          }
        }
      } catch {
        // No legacy dir
      }

      if (keepBackupIds.size === 0) {
        try {
          await root.removeEntry(BACKUP_DIR, { recursive: true });
          this.backupDirPromise = null;
          removedCount += 1;
        } catch {
          // Ignore
        }
      }
    } catch {
      // OPFS unavailable
    }

    return removedCount;
  }

  public async clearAll(): Promise<void> {
    this.fallbackBlobs.clear();
    this.backendByDoc.clear();
    this.scopeByDoc.clear();
    await this.purgeOwnTempSession();
    try {
      const root = await this.getOpfsRoot();
      await root.removeEntry(BACKUP_DIR, { recursive: true }).catch(() => {});
      await root.removeEntry(LEGACY_WORKSPACE_DIR, { recursive: true }).catch(() => {});
      this.backupDirPromise = null;
      this.tempDirPromise = null;
    } catch {
      // Ignore
    }
  }
}

export const documentStore = new HybridDocumentStore();
