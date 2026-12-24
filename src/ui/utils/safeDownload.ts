import type { OutputArtifact } from '@core/types';
import { sanitizeFileName } from '@core/utils/securityUtils';
import { inAndroidApp, saveInAndroid } from '@pwa/androidApp';

const REVOKE_DELAY_MS = 60_000;
const activeObjectUrls = new Set<string>();

export function revokeAllDownloadUrls(): void {
  for (const url of activeObjectUrls) {
    URL.revokeObjectURL(url);
  }
  activeObjectUrls.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', revokeAllDownloadUrls);
}

export function extensionForMime(mimeType: OutputArtifact['mimeType']): string {
  switch (mimeType) {
    case 'application/pdf': return '.pdf';
    case 'application/zip': return '.zip';
    case 'image/png': return '.png';
    case 'image/jpeg': return '.jpg';
    case 'text/plain': return '.txt';
    case 'text/markdown': return '.md';
    case 'text/csv': return '.csv';
    case 'image/svg+xml': return '.svg';
    case 'text/css': return '.css';
    case 'text/calendar': return '.ics';
    case 'application/json': return '.json';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': return '.docx';
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': return '.xlsx';
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation': return '.pptx';
  }
}

/** Saves a file: as a download in the browser, or into the phone's Downloads in the Android app. */
export function downloadBlob(blob: Blob, fileName: string): void {
  if (inAndroidApp()) {
    const isAr = document.documentElement.lang === 'ar';
    void saveInAndroid(blob, fileName, isAr ? 'حُفظ في التنزيلات' : 'Saved in Downloads').then((saved) => {
      if (!saved) window.alert(isAr ? 'تعذر حفظ الملف. تأكد من وجود مساحة كافية في الهاتف.' : 'The file could not be saved. Check that the phone has enough free space.');
    });
    return;
  }
  const objectUrl = URL.createObjectURL(blob);
  activeObjectUrls.add(objectUrl);

  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';

  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
    activeObjectUrls.delete(objectUrl);
  }, REVOKE_DELAY_MS);
}

export function triggerArtifactDownload(artifact: OutputArtifact): void {
  downloadBlob(new Blob([artifact.buffer], { type: artifact.mimeType }), sanitizeFileName(artifact.fileName, extensionForMime(artifact.mimeType)));
}

interface SaveWindow {
  showSaveFilePicker?(options: { readonly suggestedName: string; readonly types: readonly { readonly accept: Readonly<Record<string, readonly string[]>> }[] }): Promise<{
    readonly name: string;
    createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
  }>;
}

export const canChoosePlace = (): boolean => typeof window !== 'undefined' && typeof (window as SaveWindow).showSaveFilePicker === 'function';

/** Asks where to save the file and under which name (Chrome and Edge on computers). Returns the name, or null when closed. */
export async function saveArtifactAs(artifact: OutputArtifact): Promise<string | null> {
  const ending = extensionForMime(artifact.mimeType);
  const page = window as SaveWindow;
  if (page.showSaveFilePicker === undefined) return null;
  try {
    const handle = await page.showSaveFilePicker({ suggestedName: sanitizeFileName(artifact.fileName, ending), types: [{ accept: { [artifact.mimeType]: [ending] } }] });
    const out = await handle.createWritable();
    await out.write(new Blob([artifact.buffer], { type: artifact.mimeType }));
    await out.close();
    return handle.name;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
}
