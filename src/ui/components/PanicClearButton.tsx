import { useState } from 'react';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { revokeAllDownloadUrls } from '@ui/utils/safeDownload';

export interface PanicClearButtonProps {
  readonly onBeforeReload: () => Promise<void>;
}

export function PanicClearButton({ onBeforeReload }: PanicClearButtonProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [clearing, setClearing] = useState(false);

  const handlePanicClear = async (): Promise<void> => {
    setClearing(true);
    try {
      pdfWorkerPool.terminateAll();
      revokeAllDownloadUrls();
      await onBeforeReload();
      try {
        window.localStorage.clear();
        window.sessionStorage.clear();
      } catch {
        // Ignore restricted storage
      }
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ('indexedDB' in window && typeof window.indexedDB.databases === 'function') {
        try {
          const dbs = await window.indexedDB.databases();
          await Promise.all(
            dbs.map(
              (db) =>
                new Promise<void>((resolve) => {
                  if (db.name === undefined) {
                    resolve();
                    return;
                  }
                  const req = window.indexedDB.deleteDatabase(db.name);
                  req.onsuccess = () => { resolve(); };
                  req.onerror = () => { resolve(); };
                  req.onblocked = () => { resolve(); };
                }),
            ),
          );
        } catch {
          // Ignore browsers without databases() permission
        }
      }
    } finally {
      window.location.reload();
    }
  };

  return (
    <button
      type="button"
      className="btn btn--danger-outline"
      disabled={clearing}
      title={isAr ? 'مسح فوري لكل الملفات والذاكرة والعمال على جهاز مشترك' : 'Immediately wipe all local files, workers, IndexedDB, and caches'}
      onClick={() => {
        void handlePanicClear();
      }}
    >
      🚨 {isAr ? 'مسح فوري' : 'Panic Clear'}
    </button>
  );
}
