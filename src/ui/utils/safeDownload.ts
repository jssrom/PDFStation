import type { OutputArtifact } from '@core/types';

const REVOKE_DELAY_MS = 60_000;
const activeObjectUrls = new Set<string>();

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const url of activeObjectUrls) {
      URL.revokeObjectURL(url);
    }
    activeObjectUrls.clear();
  });
}

export function triggerArtifactDownload(artifact: OutputArtifact): void {
  const blob = new Blob([artifact.buffer], { type: artifact.mimeType });
  const objectUrl = URL.createObjectURL(blob);
  activeObjectUrls.add(objectUrl);

  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = artifact.fileName;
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
