import { useEffect } from 'react';
import { inAndroidApp } from '@pwa/androidApp';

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

export const canPasteFiles = (): boolean => !inAndroidApp() && typeof navigator !== 'undefined' && typeof (navigator.clipboard as Clipboard | undefined)?.read === 'function';

/** Pictures (and PDFs, where the browser allows it) that were copied. The browser may ask the person first. */
export async function readClipboardFiles(): Promise<readonly File[]> {
  const files: File[] = [];
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((t) => t === 'application/pdf') ?? item.types.find((t) => /^image\/(?:png|jpeg|webp)$/.test(t));
    if (type === undefined) continue;
    files.push(new File([await item.getType(type)], type === 'application/pdf' ? 'pasted.pdf' : `pasted.${type.slice(6).replace('jpeg', 'jpg')}`, { type }));
  }
  return files;
}
