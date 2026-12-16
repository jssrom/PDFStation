import type { DocumentId } from '../types';
import { documentStore } from './opfsStorage';

const RECOVERY_META_KEY = 'pdftoolbox.recovery.session.v1';

export interface RecoverableDocMeta {
  readonly id: DocumentId;
  readonly fileName: string;
  readonly fileSizeBytes: number;
  readonly savedAt: number;
}

export function loadRecoverableSession(): readonly RecoverableDocMeta[] {
  try {
    const raw = window.localStorage.getItem(RECOVERY_META_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as readonly RecoverableDocMeta[]).filter(
      (item) => typeof item.id === 'string' && typeof item.fileName === 'string',
    );
  } catch {
    return [];
  }
}

export async function persistSessionBackup(
  entries: readonly { readonly id: DocumentId; readonly fileName: string; readonly blob: Blob }[],
): Promise<void> {
  const metas: RecoverableDocMeta[] = [];
  for (const entry of entries) {
    try {
      await documentStore.writeFromBlob(entry.id, entry.blob);
      metas.push({
        id: entry.id,
        fileName: entry.fileName,
        fileSizeBytes: entry.blob.size,
        savedAt: Date.now(),
      });
    } catch {
      // Non-fatal if OPFS quota is tight
    }
  }
  try {
    window.localStorage.setItem(RECOVERY_META_KEY, JSON.stringify(metas));
  } catch {
    // Ignore private mode restrictions
  }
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
      const buffer = await documentStore.readAsArrayBuffer(meta.id);
      files.push(new File([buffer], meta.fileName, { type: 'application/pdf' }));
    } catch {
      // Skip missing OPFS entry
    }
  }
  return files;
}
