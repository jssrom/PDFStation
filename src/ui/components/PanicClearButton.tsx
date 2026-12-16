import { useState } from 'react';
import { useI18n } from '@i18n/I18nProvider';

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
      await onBeforeReload();
      try { window.localStorage.clear(); window.sessionStorage.clear(); } catch { /* ignore */ }
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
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
      title={isAr ? 'مسح فوري لكل الملفات والذاكرة على جهاز مشترك' : 'Wipe all local files and caches on a shared computer'}
      onClick={() => { void handlePanicClear(); }}
    >
      🚨 {isAr ? 'مسح فوري' : 'Panic Clear'}
    </button>
  );
}
