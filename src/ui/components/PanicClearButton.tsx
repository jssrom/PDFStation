import { useRef, useState } from 'react';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';
import { revokeAllDownloadUrls } from '@ui/utils/safeDownload';

export interface PanicClearButtonProps {
  readonly onBeforeReload: () => Promise<void>;
}

const OWNED_STORAGE_PREFIXES = ['pdftoolbox.', 'bayanpdf.'] as const;
const OWNED_CACHE_PREFIXES = ['pdftoolbox', 'bayanpdf', 'workbox'] as const;
const OWNED_IDB_PREFIXES = ['pdftoolbox', 'bayanpdf', 'tesseract', 'keyval'] as const;

export function isOwnedStorageKey(key: string): boolean {
  const lower = key.toLowerCase();
  return OWNED_STORAGE_PREFIXES.some((pref) => lower.startsWith(pref));
}

export function clearOwnedStorageEntries(storage: Storage): number {
  const toDelete: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i);
    if (k !== null && isOwnedStorageKey(k)) toDelete.push(k);
  }
  for (const k of toDelete) storage.removeItem(k);
  return toDelete.length;
}

export function PanicClearButton({ onBeforeReload }: PanicClearButtonProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const panicLabel = isAr ? 'مسح فوري للجلسة' : 'Panic Clear';
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [alsoClearAppCache, setAlsoClearAppCache] = useState(false);
  const [clearing, setClearing] = useState(false);
  const modalRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(confirmOpen, () => { if (!clearing) setConfirmOpen(false); }, modalRef);

  const handleConfirmClear = async (): Promise<void> => {
    setClearing(true);
    try {
      revokeAllDownloadUrls();
      await onBeforeReload();
      try {
        clearOwnedStorageEntries(window.localStorage);
        clearOwnedStorageEntries(window.sessionStorage);
      } catch {
        // Ignore restricted storage
      }
      if (alsoClearAppCache && 'caches' in window) {
        const keys = await window.caches.keys();
        const ownedCaches = keys.filter((k) => {
          const lower = k.toLowerCase();
          return OWNED_CACHE_PREFIXES.some((p) => lower.includes(p));
        });
        await Promise.all(ownedCaches.map((k) => window.caches.delete(k)));
      }
      if ('indexedDB' in window && typeof window.indexedDB.databases === 'function') {
        try {
          const dbs = await window.indexedDB.databases();
          const ownedDbs = dbs.filter((db) => {
            const name = db.name?.toLowerCase() ?? '';
            return name.length > 0 && OWNED_IDB_PREFIXES.some((p) => name.includes(p));
          });
          await Promise.all(
            ownedDbs.map(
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
          // Ignore browsers that restrict indexedDB.databases()
        }
      }
      window.location.reload();
    } finally {
      setClearing(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn btn--danger btn--sm"
        onClick={() => { setConfirmOpen(true); }}
      >
        🧹 {panicLabel}
      </button>

      {confirmOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={panicLabel}
          onClick={() => { if (!clearing) setConfirmOpen(false); }}
        >
          <div ref={modalRef} className="modal-card" onClick={(e) => { e.stopPropagation(); }}>
            <header className="modal-header">
              <strong>🧹 {panicLabel}</strong>
              <button type="button" className="icon-btn" onClick={() => { if (!clearing) setConfirmOpen(false); }} aria-label="Close">×</button>
            </header>
            <p className="alert-body" style={{ marginBlockEnd: '0.75rem' }}>
              {isAr
                ? 'سيتم مسح ملفاتك وإعدادات استوديو PDF المحفوظة على هذا الجهاز فقط دون التأثير على أي تطبيقات أخرى.'
                : 'This clears PDF Studio files, drafts, and settings stored on this device without affecting any other apps.'}
            </p>
            <label className="checkbox-label" style={{ marginBlockEnd: '0.85rem' }}>
              <input
                type="checkbox"
                checked={alsoClearAppCache}
                onChange={(e) => { setAlsoClearAppCache(e.target.checked); }}
              />
              <span>
                {isAr
                  ? 'مسح ذاكرة التخزين المؤقت للعمل دون اتصال وحزم OCR أيضاً'
                  : 'Also clear offline app & OCR caches (requires reload online)'}
              </span>
            </label>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <button type="button" className="btn btn--danger" disabled={clearing} onClick={() => { void handleConfirmClear(); }}>
                {clearing ? '...' : isAr ? 'تأكيد المسح الفوري' : 'Confirm Clear Now'}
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
