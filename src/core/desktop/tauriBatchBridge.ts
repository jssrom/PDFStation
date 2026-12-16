import type { DesktopBatchProgress, DesktopBatchRequest } from '../types.v2';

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
        const rawNumbers = await core.invoke<number[]>('read_local_file_bytes', {
          filePath: current.path,
        });
        const inputBytes = new Uint8Array(rawNumbers);
        const outputBuffer = await processSinglePdf(current.fileName, inputBytes.buffer);
        await core.invoke<unknown>('write_local_file_bytes', {
          relativeOutputPath: current.relativePath || current.fileName,
          bytes: Array.from(new Uint8Array(outputBuffer)),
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
