import { isUniversityLabModeActive } from '../utils/preferencesStore';
import { asDocumentId, type DocumentId } from '../types';
import { documentStore } from './opfsStorage';

const RECOVERY_META_KEY = 'pdftoolbox.recovery.session.v1';

export interface RecoverableDocMeta {
  readonly id: DocumentId;
  readonly fileName: string;
  readonly fileSizeBytes: number;
  readonly savedAt: number;
}

function isValidMeta(raw: unknown): raw is RecoverableDocMeta {
  if (typeof raw !== 'object' || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj['id'] === 'string' &&
    obj['id'].length > 0 &&
    typeof obj['fileName'] === 'string' &&
    obj['fileName'].length > 0 &&
    typeof obj['fileSizeBytes'] === 'number' &&
    Number.isFinite(obj['fileSizeBytes']) &&
    obj['fileSizeBytes'] >= 0 &&
    typeof obj['savedAt'] === 'number' &&
    Number.isFinite(obj['savedAt'])
  );
}

export function loadRecoverableSession(): readonly RecoverableDocMeta[] {
  try {
    const raw = window.localStorage.getItem(RECOVERY_META_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidMeta)
      .slice(0, 20)
      .map((item) => ({
        id: asDocumentId(item.id),
        fileName: item.fileName,
        fileSizeBytes: item.fileSizeBytes,
        savedAt: item.savedAt,
      }));
  } catch {
    return [];
  }
}

function saveMetaList(metas: readonly RecoverableDocMeta[]): void {
  try {
    if (metas.length === 0) {
      window.localStorage.removeItem(RECOVERY_META_KEY);
    } else {
      if (!isUniversityLabModeActive()) window.localStorage.setItem(RECOVERY_META_KEY, JSON.stringify(metas.slice(-20)));
    }
  } catch {
    // Ignore private mode restrictions
  }
}

export async function persistSessionBackup(
  entries: readonly {
    readonly id: DocumentId;
    readonly fileName: string;
    readonly blob: Blob;
    readonly alreadyInOpfs: boolean;
  }[],
): Promise<void> {
  const existing = loadRecoverableSession();
  const byId = new Map<DocumentId, RecoverableDocMeta>(existing.map((m) => [m.id, m]));

  for (const entry of entries) {
    try {
      const written = await documentStore.writeFromBlob(entry.id, entry.blob, 'backup');
      const persistedInOpfs = written.backend === 'opfs';
      if (persistedInOpfs) {
        byId.set(entry.id, {
          id: entry.id,
          fileName: entry.fileName,
          fileSizeBytes: entry.blob.size,
          savedAt: Date.now(),
        });
      }
    } catch {
      // Non-fatal if OPFS quota is tight
    }
  }

  saveMetaList(Array.from(byId.values()));
}

export function removeRecoverableDocMeta(docId: DocumentId): void {
  const remaining = loadRecoverableSession().filter((m) => m.id !== docId);
  saveMetaList(remaining);
}

export function clearRecoverableSessionMeta(): void {
  try {
    window.localStorage.removeItem(RECOVERY_META_KEY);
  } catch {
    // Ignore
  }
}

export async function restoreFilesFromSession(
  metas: readonly RecoverableDocMeta[],
): Promise<readonly File[]> {
  const files: File[] = [];
  for (const meta of metas) {
    try {
      const buffer = await documentStore.readAsArrayBuffer(meta.id, 'backup');
      files.push(new File([buffer], meta.fileName, { type: 'application/pdf' }));
      await documentStore.remove(meta.id);
    } catch {
      // Skip missing OPFS entry
    }
  }
  clearRecoverableSessionMeta();
  return files;
}

export async function deleteRecoverableSessionFiles(
  metas: readonly RecoverableDocMeta[],
): Promise<void> {
  for (const meta of metas) {
    try {
      await documentStore.remove(meta.id);
    } catch {
      // Ignore already-deleted entries
    }
  }
  clearRecoverableSessionMeta();
}

const LEGACY_MIGRATION_FLAG = 'pdftoolbox.recovery.optin.migrated.v2';

export async function migrateLegacySessionBackupOnce(optInEnabled: boolean): Promise<void> {
  try {
    if (window.localStorage.getItem(LEGACY_MIGRATION_FLAG) === '1') return;
    if (!isUniversityLabModeActive()) window.localStorage.setItem(LEGACY_MIGRATION_FLAG, '1');
    if (!optInEnabled) {
      const stale = loadRecoverableSession();
      if (stale.length > 0) await deleteRecoverableSessionFiles(stale);
    }
  } catch {
    // Ignore storage errors
  }
}
