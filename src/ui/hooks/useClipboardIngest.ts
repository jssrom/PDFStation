import { useEffect } from 'react';

/**
 * Suggestion #37: Extracted clipboard paste hook so `App.tsx` stays lean.
 */
export function useClipboardIngest(onPasteFiles: (files: readonly File[]) => void): void {
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const target = e.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      const items = e.clipboardData?.items;
      if (items === undefined) return;
      const pastedFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f !== null) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        onPasteFiles(pastedFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('paste', onPaste); };
  }, [onPasteFiles]);
}
