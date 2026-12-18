import { useRef, useState } from 'react';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';
import { revokeAllDownloadUrls } from '@ui/utils/safeDownload';

export interface PanicClearButtonProps {
  readonly onBeforeReload: () => Promise<void>;
}

const OWNED_STORAGE_PREFIXES = ['pdftoolbox.', 'pdfstation.', 'bayanpdf.'] as const;
const OWNED_CACHE_EXACT_PREFIXES = ['pdftoolbox-', 'pdfstation-', 'bayanpdf-', 'tesseract-ocr-'] as const;
const OWNED_IDB_EXACT_NAMES = new Set(['pdftoolbox-session-v1', 'bayanpdf-session-v1', 'tesseract-ocr-cache']);
const OWNED_IDB_EXACT_PREFIXES = ['pdftoolbox-', 'pdftoolbox.', 'pdfstation-', 'pdfstation.', 'bayanpdf-'] as const;

export function isOwnedStorageKey(key: string): boolean {
  const lower = key.toLowerCase();
  return OWNED_STORAGE_PREFIXES.some((pref) => lower.startsWith(pref));
}

/**
 * F09: Strict Cache API ownership matcher — matches ONLY PDF Station owned cache namespaces
 * or Workbox precache scoped specifically to this app's pathname (never otherapp-workbox-*).
 */
export function isOwnedCacheName(cacheName: string, appPathScope = '/PDFStation/'): boolean {
  const lower = cacheName.toLowerCase();
  if (OWNED_CACHE_EXACT_PREFIXES.some((pref) => lower.startsWith(pref))) return true;
  if (lower.startsWith('workbox-precache-')) {
    const cleanScope = appPathScope.toLowerCase().replace(/^\/+|\/+$/g, '');
    return cleanScope.length > 0 && lower.includes(`/${cleanScope}/`);
  }
  return false;
}

/**
 * F09: Strict IndexedDB ownership matcher — matches ONLY exact owned database names or
 * app-prefixed DBs (never unrelated same-origin stores like otherapp-keyval-v9).
 */
export function isOwnedIdbName(dbName: string): boolean {
  const lower = dbName.toLowerCase().trim();
  if (lower.length === 0) return false;
  if (OWNED_IDB_EXACT_NAMES.has(lower)) return true;
  return OWNED_IDB_EXACT_PREFIXES.some((pref) => lower.startsWith(pref));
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
        const appScope = window.location.pathname.endsWith('/') ? window.location.pathname : `${window.location.pathname}/`;
        const ownedCaches = keys.filter((k) => isOwnedCacheName(k, appScope));
        await Promise.all(ownedCaches.map((k) => window.caches.delete(k)));
      }
      if ('indexedDB' in window && typeof window.indexedDB.databases === 'function') {
        try {
          const dbs = await window.indexedDB.databases();
          const ownedDbs = dbs.filter((db) => db.name !== undefined && isOwnedIdbName(db.name));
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
                ? 'سيتم مسح ملفاتك وإعدادات محطة PDF المحفوظة على هذا الجهاز فقط دون التأثير على أي تطبيقات أخرى.'
                : 'This clears PDF Station files, drafts, and settings stored on this device without affecting any other apps.'}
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
