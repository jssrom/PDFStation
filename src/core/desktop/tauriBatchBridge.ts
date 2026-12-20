import type { DesktopBatchProgress, DesktopBatchRequest } from '../types.securityAndBatch';

interface DiscoveredPdfFile {
  readonly path: string;
  readonly relativePath: string;
  readonly fileName: string;
  readonly sizeBytes: number;
}

interface TauriCoreApi {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
}

declare global {
  interface Window {
    __TAURI__?: {
      readonly core: TauriCoreApi;
    };
  }
}

export interface DesktopApprovedScopeSummary {
  readonly hasApprovedInput: boolean;
  readonly hasApprovedOutput: boolean;
  readonly inputDirName: string | null;
  readonly outputDirName: string | null;
}

export async function getDesktopApprovedBatchScope(): Promise<DesktopApprovedScopeSummary | null> {
  if (!isTauriDesktopRuntime()) return null;
  return getTauriCore().invoke<DesktopApprovedScopeSummary>('get_approved_batch_scope');
}

export async function clearDesktopApprovedBatchScope(): Promise<void> {
  if (!isTauriDesktopRuntime()) return;
  await getTauriCore().invoke<unknown>('clear_approved_batch_scope');
}

export function isTauriDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && window.__TAURI__?.core !== undefined;
}

function getTauriCore(): TauriCoreApi {
  const core = window.__TAURI__?.core;
  if (core === undefined) {
    throw new Error('Tauri Desktop runtime is not available in standard browser mode.');
  }
  return core;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

export async function runDesktopBatchFolder(
  request: DesktopBatchRequest,
  processSinglePdf: (fileName: string, buffer: ArrayBuffer) => Promise<ArrayBuffer>,
  onProgress: (progress: DesktopBatchProgress) => void,
): Promise<DesktopBatchProgress> {
  const core = getTauriCore();
  const discovered = await core.invoke<readonly DiscoveredPdfFile[]>('scan_pdf_folder', {
    request: {
      inputDir: request.inputDir,
      outputDir: request.outputDir,
      recursive: request.recursive,
    },
  });

  const failedFiles: { readonly filePath: string; readonly reason: string }[] = [];
  let processedFiles = 0;
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(request.maxConcurrency, discovered.length));

  const runWorker = async (): Promise<void> => {
    while (cursor < discovered.length) {
      const current = discovered[cursor];
      cursor += 1;
      if (current === undefined) return;

      try {
        const inputB64 = await core.invoke<string>('read_local_file_bytes', {
          filePath: current.path,
        });
        const outputBuffer = await processSinglePdf(current.fileName, base64ToArrayBuffer(inputB64));
        await core.invoke<unknown>('write_local_file_bytes', {
          relativeOutputPath: current.relativePath || current.fileName,
          base64Bytes: arrayBufferToBase64(outputBuffer),
        });
      } catch (error) {
        failedFiles.push({
          filePath: current.path,
          reason: error instanceof Error ? error.message : 'Unknown batch error',
        });
      } finally {
        processedFiles += 1;
        onProgress({
          totalFiles: discovered.length,
          processedFiles,
          failedFiles: [...failedFiles],
        });
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return {
    totalFiles: discovered.length,
    processedFiles,
    failedFiles,
  };
}
