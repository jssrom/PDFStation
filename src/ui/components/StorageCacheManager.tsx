import { useEffect, useState } from 'react';
import {
  clearSessionFilesKeepOcrPacks,
  inspectSelectiveStorageUsage,
  type SelectiveStorageSnapshot,
} from '@core/utils/uxPolishBatch3Utils';
import { formatBytes } from '@core/state/workspaceDefaults';
import { useI18n } from '@i18n/I18nProvider';

/**
 * Suggestion #63: Selective Storage & Cache Manager letting users inspect storage usage
 * and wipe sensitive session caches while preserving one-time Arabic OCR downloads.
 */
export function StorageCacheManager() {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [snap, setSnap] = useState<SelectiveStorageSnapshot | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    void inspectSelectiveStorageUsage().then(setSnap);
  }, []);

  return (
    <details className="result-more-menu" style={{ marginBlockStart: '0.5rem' }}>
      <summary>💾 {isAr ? 'إدارة التخزين والذاكرة المؤقتة (إبقاء حزمة OCR)' : 'Selective Storage & OCR Cache Manager'}</summary>
      <div className="tool-panel" style={{ marginBlockStart: '0.45rem', gap: '0.4rem' }}>
        {snap !== null && (
          <p className="field-hint tabular-num" style={{ margin: 0 }}>
            {isAr
              ? `إجمالي التخزين: ${formatBytes(snap.totalEstimatedBytes)} · حزم OCR محفوظة: ${String(snap.ocrCacheCount)} · ذاكرة جلسات: ${String(snap.sessionCacheCount)} · تفضيلات: ${String(snap.localStorageKeyCount)}`
              : `Total storage: ${formatBytes(snap.totalEstimatedBytes)} · Cached OCR packs: ${String(snap.ocrCacheCount)} · Session caches: ${String(snap.sessionCacheCount)} · Pref keys: ${String(snap.localStorageKeyCount)}`}
          </p>
        )}
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            void clearSessionFilesKeepOcrPacks().then(async (res) => {
              setSnap(await inspectSelectiveStorageUsage());
              setStatusMsg(
                isAr
                  ? `✓ تم مسح ${String(res.clearedCaches)} ذاكرة جلسة مؤقتة مع الإبقاء على ${String(res.keptOcrCaches)} حزمة OCR.`
                  : `✓ Cleared ${String(res.clearedCaches)} session cache(s) while preserving ${String(res.keptOcrCaches)} OCR pack(s).`,
              );
            });
          }}
        >
          🧹 {isAr ? 'مسح ملفات الجلسة فقط (الإبقاء على حزمة OCR)' : 'Wipe Session Files Only (Keep OCR Pack)'}
        </button>
        {statusMsg !== null && <small className="text-safe">{statusMsg}</small>}
      </div>
    </details>
  );
}
