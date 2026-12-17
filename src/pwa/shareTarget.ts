interface LaunchParamsLike {
  readonly files?: readonly { getFile(): Promise<File> }[];
}
interface LaunchQueueLike {
  setConsumer(consumer: (params: LaunchParamsLike) => void): void;
}
declare global {
  interface Window {
    readonly launchQueue?: LaunchQueueLike;
  }
}

const SHARE_TARGET_CACHE = 'pdftoolbox-share-target-v1';

async function consumeCachedShareTargetFiles(): Promise<readonly File[]> {
  if (typeof window === 'undefined' || !('caches' in window)) return [];
  const params = new URLSearchParams(window.location.search);
  if (params.get('share-target') !== '1') return [];

  try {
    const cache = await window.caches.open(SHARE_TARGET_CACHE);
    const keys = await cache.keys();
    const files: File[] = [];
    for (const req of keys) {
      const resp = await cache.match(req);
      if (resp === undefined) continue;
      const blob = await resp.blob();
      const rawName = resp.headers.get('X-Shared-Filename') ?? 'shared-document.pdf';
      const mimeType = blob.type || 'application/pdf';
      files.push(new File([blob], rawName, { type: mimeType }));
      await cache.delete(req);
    }
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    return files;
  } catch {
    return [];
  }
}

export function registerPwaFileLaunchConsumer(onFiles: (files: readonly File[]) => void): void {
  if (typeof window === 'undefined') return;

  if (window.launchQueue !== undefined) {
    window.launchQueue.setConsumer((params) => {
      const handles = params.files;
      if (handles === undefined || handles.length === 0) return;
      void Promise.all(handles.map((h) => h.getFile())).then((files) => {
        if (files.length > 0) onFiles(files);
      });
    });
  }

  void consumeCachedShareTargetFiles().then((shared) => {
    if (shared.length > 0) onFiles(shared);
  });
}
