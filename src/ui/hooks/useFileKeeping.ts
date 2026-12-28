import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentId, PageReference } from '@core/types';
import { loadRecoverableSession, persistSessionBackup, saveSessionLayout } from '@core/memory/sessionRecovery';
import { isUniversityLabModeActive } from '@core/utils/preferencesStore';

const OPEN_KEY = 'pdfstation.files.open.v1';
const ANSWER_KEY = 'pdfstation.files.keep.answer.v1';

const remember = (key: string, value: string | null): void => {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else if (!isUniversityLabModeActive()) window.localStorage.setItem(key, value);
  } catch { /* private window */ }
};
const recall = (key: string): string | null => { try { return window.localStorage.getItem(key); } catch { return null; } };

interface FileKeeping {
  readonly enabled: boolean;
  readonly docs: readonly { readonly id: DocumentId; readonly report: { readonly fileName: string } }[];
  readonly pages: readonly PageReference[];
  readonly tool: string;
  readonly loadBuffer: (id: DocumentId) => Promise<ArrayBuffer>;
}

/**
 * "Bring my files back" (only if the person wants it). While it is on, the order and the turns of the pages are kept
 * with the files. While it is off, only the fact that files were open is noted, never their names, so
 * that someone whose page was closed can be asked once whether to keep them next time.
 */
export function useFileKeeping({ enabled, docs, pages, tool, loadBuffer }: FileKeeping): { readonly offer: boolean; readonly asked: () => void; readonly answer: (yes: boolean) => void } {
  const [offer, setOffer] = useState(() => !enabled && recall(OPEN_KEY) === '1' && recall(ANSWER_KEY) === null && !isUniversityLabModeActive());
  const hadFiles = useRef(false);
  const latest = useRef({ docs, loadBuffer });
  useEffect(() => { latest.current = { docs, loadBuffer }; });

  const open = docs.length > 0;
  useEffect(() => {
    if (open) { hadFiles.current = true; if (!enabled) remember(OPEN_KEY, '1'); }
    if (enabled || (!open && hadFiles.current)) remember(OPEN_KEY, null);
    if (!enabled || (!open && hadFiles.current)) saveSessionLayout(null);
  }, [enabled, open]);

  // Turned on while files are open: keep these too, not only the next ones.
  useEffect(() => {
    if (!enabled) return;
    const kept = new Set(loadRecoverableSession().map((m) => m.id));
    const missing = latest.current.docs.filter((d) => !kept.has(d.id));
    if (missing.length === 0 || !hadFiles.current) return;
    void Promise.all(missing.map(async (d) => ({ id: d.id, fileName: d.report.fileName, blob: new Blob([await latest.current.loadBuffer(d.id)], { type: 'application/pdf' }), alreadyInOpfs: false })))
      .then(persistSessionBackup)
      .catch(() => { /* a file that cannot be read is not kept */ });
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !open) return;
    const timer = window.setTimeout(() => {
      saveSessionLayout({ tool, pages: pages.slice(0, 5000).map((p) => ({ file: p.documentId, page: p.sourcePageIndex, turn: p.rotation })) });
    }, 500);
    return () => { window.clearTimeout(timer); };
  }, [enabled, open, pages, tool]);

  // Seen once is enough: whoever leaves the question alone is not asked again.
  const asked = useCallback(() => { remember(ANSWER_KEY, 'asked'); }, []);

  return {
    offer,
    asked,
    answer: (yes) => {
      remember(ANSWER_KEY, yes ? 'yes' : 'no');
      remember(OPEN_KEY, null);
      setOffer(false);
    },
  };
}
