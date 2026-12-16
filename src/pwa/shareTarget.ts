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
}
