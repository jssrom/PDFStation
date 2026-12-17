import { PdfToolboxDomainError } from '../errors';
import type { DocumentId } from '../types';

const WORKSPACE_DIR = 'pdftoolbox-workspace';
const MIN_HEADROOM_BYTES = 16 * 1024 * 1024;

export type StorageBackendKind = 'opfs' | 'blob-fallback';

export class HybridDocumentStore {
  private rootDirPromise: Promise<FileSystemDirectoryHandle> | null = null;
  private readonly fallbackBlobs = new Map<DocumentId, Blob>();
  private readonly backendByDoc = new Map<DocumentId, StorageBackendKind>();

  private async hasSufficientQuota(requiredBytes: number): Promise<boolean> {
    if (!('storage' in navigator) || typeof navigator.storage.estimate !== 'function') {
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

  private async getWorkspaceDir(): Promise<FileSystemDirectoryHandle> {
    if (this.rootDirPromise === null) {
      this.rootDirPromise = (async () => {
        if (!('storage' in navigator) || typeof navigator.storage.getDirectory !== 'function') {
          throw new PdfToolboxDomainError('OPFS_NOT_AVAILABLE', 'OPFS API is unavailable.');
        }
        const root = await navigator.storage.getDirectory();
        return root.getDirectoryHandle(WORKSPACE_DIR, { create: true });
      })();
    }
    return this.rootDirPromise;
  }

  private toSafeFileName(documentId: DocumentId): string {
    return `${documentId.replace(/[^a-zA-Z0-9_-]/g, '_')}.bin`;
  }

  public async writeFromBlob(
    documentId: DocumentId,
    blob: Blob,
  ): Promise<{ readonly bytes: number; readonly backend: StorageBackendKind }> {
    const hasSpace = await this.hasSufficientQuota(blob.size);
    if (!hasSpace) {
      throw new PdfToolboxDomainError(
        'MEMORY_LIMIT_EXCEEDED',
        'Insufficient local storage quota for this file.',
      );
    }

    try {
      const dir = await this.getWorkspaceDir();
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
      return { bytes: blob.size, backend: 'opfs' };
    } catch {
      this.fallbackBlobs.set(documentId, blob);
      this.backendByDoc.set(documentId, 'blob-fallback');
      return { bytes: blob.size, backend: 'blob-fallback' };
    }
  }

  public async readAsArrayBuffer(documentId: DocumentId): Promise<ArrayBuffer> {
    const backend = this.backendByDoc.get(documentId);
    if (backend === 'blob-fallback') {
      const blob = this.fallbackBlobs.get(documentId);
      if (blob === undefined) {
        throw new PdfToolboxDomainError(
          'UNKNOWN_PROCESSING_ERROR',
          `Document not found: ${documentId}`,
        );
      }
      return blob.arrayBuffer();
    }

    const dir = await this.getWorkspaceDir();
    const handle = await dir.getFileHandle(this.toSafeFileName(documentId));
    const file = await handle.getFile();
    return file.arrayBuffer();
  }

  public async remove(documentId: DocumentId): Promise<void> {
    const backend = this.backendByDoc.get(documentId);
    this.backendByDoc.delete(documentId);
    this.fallbackBlobs.delete(documentId);

    // Always try deleting from OPFS unless explicitly known to be blob-fallback (fixes post-reload Dismiss leak)
    if (backend !== 'blob-fallback') {
      try {
        const dir = await this.getWorkspaceDir();
        await dir.removeEntry(this.toSafeFileName(documentId));
      } catch {
        // Already removed or OPFS unavailable
      }
    }
  }

  public async clearAll(): Promise<void> {
    this.fallbackBlobs.clear();
    this.backendByDoc.clear();
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(WORKSPACE_DIR, { recursive: true });
      this.rootDirPromise = null;
    } catch {
      // Ignore if directory does not exist
    }
  }
}

export const documentStore = new HybridDocumentStore();
