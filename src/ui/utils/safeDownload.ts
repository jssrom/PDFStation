import type { OutputArtifact } from '@core/types';
import { sanitizeFileName } from '@core/utils/securityUtils';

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

function extensionForMime(mimeType: OutputArtifact['mimeType']): string {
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
  }
}

export function triggerArtifactDownload(artifact: OutputArtifact): void {
  const safeName = sanitizeFileName(artifact.fileName, extensionForMime(artifact.mimeType));
  const blob = new Blob([artifact.buffer], { type: artifact.mimeType });
  const objectUrl = URL.createObjectURL(blob);
  activeObjectUrls.add(objectUrl);

  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = safeName;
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
