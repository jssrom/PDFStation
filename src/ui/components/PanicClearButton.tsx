import { useModalA11y } from '@ui/hooks/useModalA11y';
import { useRef, useState } from 'react';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { revokeAllDownloadUrls } from '@ui/utils/safeDownload';

export interface PanicClearButtonProps {
  readonly onBeforeReload: () => Promise<void>;
}

export function PanicClearButton({ onBeforeReload }: PanicClearButtonProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(confirmOpen, () => { if (!clearing) setConfirmOpen(false); }, modalCardRef);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [alsoClearAppCache, setAlsoClearAppCache] = useState(false);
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
      if (alsoClearAppCache && 'caches' in window) {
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
                  if (db.name === undefined) { resolve(); return; }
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
    <>
      <button
        type="button"
        className="btn btn--danger-outline"
        disabled={clearing}
        title={isAr ? 'مسح فوري لكل الملفات والذاكرة على جهاز مشترك' : 'Wipe all local user files and storage on a shared PC'}
        onClick={() => { setConfirmOpen(true); }}
      >
        🚨 {isAr ? 'مسح فوري' : 'Panic Clear'}
      </button>

      {confirmOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Panic Clear"
          onClick={() => { if (!clearing) setConfirmOpen(false); }}
        >
          <div ref={modalCardRef} className="modal-card" onClick={(e) => { e.stopPropagation(); }}>
            <header className="modal-header">
              <strong>🚨 {isAr ? 'تأكيد المسح الفوري' : 'Confirm Panic Clear'}</strong>
              <button type="button" className="icon-btn" disabled={clearing} onClick={() => { setConfirmOpen(false); }} aria-label="Close">×</button>
            </header>
            <p className="alert-body" style={{ marginBlockEnd: '0.75rem' }}>
              {isAr
                ? 'سيؤدي هذا إلى إغلاق جميع العمليات ومسح كل ملفاتك وإعداداتك من المتصفح (OPFS، التخزين المحلي، IndexedDB) وإعادة تحميل الصفحة.'
                : 'This terminates active workers, deletes all your files and settings from browser storage (OPFS, localStorage, IndexedDB), and reloads the page.'}
            </p>
            <label className="checkbox-label" style={{ marginBlockEnd: '1rem' }}>
              <input
                type="checkbox"
                checked={alsoClearAppCache}
                onChange={(e) => { setAlsoClearAppCache(e.target.checked); }}
              />
              <span>
                {isAr
                  ? 'مسح ذاكرة التطبيق للعمل دون اتصال أيضاً (Cache Storage)'
                  : 'Also clear offline app cache (requires internet to reload)'}
              </span>
            </label>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <button
                type="button"
                className="btn btn--danger-outline"
                disabled={clearing}
                onClick={() => { void handlePanicClear(); }}
              >
                {clearing ? '...' : (isAr ? 'نعم، امسح الآن' : 'Yes, Wipe Everything')}
              </button>
              <button type="button" className="btn" disabled={clearing} onClick={() => { setConfirmOpen(false); }}>
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
