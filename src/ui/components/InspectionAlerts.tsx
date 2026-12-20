import { useState } from 'react';
import type { DocumentId, PdfInspectionReport } from '@core/types';
import { adviseLowMemoryBatching } from '@core/utils/workspaceUxUtils';
import { useI18n } from '@i18n/I18nProvider';

export interface InspectionAlertsProps {
  readonly reports: readonly PdfInspectionReport[];
  readonly acknowledgedSignedDocIds: ReadonlySet<DocumentId>;
  readonly onToggleAcknowledgeSigned: (docId: DocumentId, confirmed: boolean) => void;
  readonly onJumpToFlatten: () => void;
  readonly onJumpToUnlock: () => void;
  readonly onQuickRepairDamaged?: (docId: DocumentId) => void;
  readonly onSessionUnlock?: (docId: DocumentId, password: string) => Promise<void>;
}

export function InspectionAlerts({
  reports,
  acknowledgedSignedDocIds,
  onToggleAcknowledgeSigned,
  onJumpToFlatten,
  onJumpToUnlock,
  onQuickRepairDamaged,
  onSessionUnlock,
}: InspectionAlertsProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const [sessionPwById, setSessionPwById] = useState<Readonly<Record<string, string>>>({});
  const [unlockingDocId, setUnlockingDocId] = useState<string | null>(null);

  const signedReports = reports.filter((r) => r.hasDigitalSignature);
  const scriptReports = reports.filter((r) => r.hasEmbeddedScripts);
  const unverifiedByteScriptReports = reports.filter((r) => !r.hasEmbeddedScripts && (r.unverifiedScriptByteTokens?.length ?? 0) > 0);
  const encryptedReports = reports.filter((r) => r.isEncrypted);
  const corruptedReports = reports.filter((r) => r.isCorrupted);
  const deviceMem = typeof navigator !== 'undefined' && 'deviceMemory' in navigator ? Number((navigator as { readonly deviceMemory?: number }).deviceMemory) : undefined;
  const largeReports = reports.filter(
    (r) =>
      r.warnings.includes('LARGE_FILE_OPFS_RECOMMENDED') ||
      adviseLowMemoryBatching(r.pageCount, r.fileSizeBytes, deviceMem).shouldAdvise,
  );

  if (
    signedReports.length === 0 &&
    scriptReports.length === 0 &&
    unverifiedByteScriptReports.length === 0 &&
    encryptedReports.length === 0 &&
    corruptedReports.length === 0 &&
    largeReports.length === 0
  ) {
    return null;
  }

  return (
    <div className="alerts-stack" aria-live="polite">
      {signedReports.map((r) => (
        <div key={`sig-${r.documentId}`} className="alert-banner alert-banner--warn" role="alert">
          <div className="alert-content">
            <strong>
              {dict.warnings.digitalSignatureTitle} — <bdi><code>{r.fileName}</code></bdi>
            </strong>
            <p className="alert-body">{dict.warnings.digitalSignatureBody}</p>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={acknowledgedSignedDocIds.has(r.documentId)}
                onChange={(e) => {
                  onToggleAcknowledgeSigned(r.documentId, e.target.checked);
                }}
              />
              <span>
                {isAr
                  ? `أدرك أن تعديل "${r.fileName}" سيبطل توقيعه الرقمي في النسخة الناتجة`
                  : `I understand modifying "${r.fileName}" invalidates its signature in the exported copy`}
              </span>
            </label>
          </div>
        </div>
      ))}

      {scriptReports.length > 0 && (
        <div className="alert-banner alert-banner--danger" role="alert">
          <div className="alert-content">
            <strong>
              {dict.warnings.embeddedScriptsTitle} (
              {scriptReports
                .map((r) => {
                  const objs = r.confirmedScriptObjects?.slice(0, 3).join(', ');
                  return `${r.fileName}: ${r.detectedScriptTokens.join(', ')}${objs !== undefined && objs.length > 0 ? ` [${objs}]` : ''}`;
                })
                .join(' | ')})
            </strong>
            <p className="alert-body">{dict.warnings.embeddedScriptsBody}</p>
          </div>
          <button type="button" className="btn btn--sm" onClick={onJumpToFlatten}>
            {isAr ? 'فتح أداة التعقيم' : 'Open Sanitize'}
          </button>
        </div>
      )}

      {unverifiedByteScriptReports.length > 0 && (
        <div className="alert-banner alert-banner--info" role="status">
          <div className="alert-content">
            <strong>
              {isAr ? 'ملاحظة فحص بايتات غير مؤكدة (بدون مفاتيح سكربت في بنية PDF):' : 'Unverified raw byte token notice (no standalone script action found in parsed objects):'}{' '}
              {unverifiedByteScriptReports.map((r) => `${r.fileName} (${(r.unverifiedScriptByteTokens ?? []).join(', ')})`).join(' | ')}
            </strong>
            <p className="alert-body">
              {isAr
                ? 'قد تظهر هذه الأنماط داخل بيانات ثنائية مضغوطة ولا تثبت وجود سكربت نشط ولا تُعد شهادة أمان — يمكنك استخدام التعقيم إذا رغبت.'
                : 'These byte patterns can appear inside compressed streams and do not confirm an active script (nor certify the file safe). Use Sanitize if you want a flattened copy.'}
            </p>
          </div>
          <button type="button" className="btn btn--sm" onClick={onJumpToFlatten}>
            {isAr ? 'أداة التعقيم' : 'Sanitize'}
          </button>
        </div>
      )}

      {encryptedReports.map((r) => (
        <div key={`enc-${r.documentId}`} className="alert-banner alert-banner--warn" role="alert">
          <div className="alert-content">
            <strong>
              {dict.warnings.encryptedTitle} — <bdi><code>{r.fileName}</code></bdi>
            </strong>
            <p className="alert-body">{dict.warnings.encryptedBody}</p>
            {onSessionUnlock !== undefined && (
              <div className="actions-row" style={{ marginBlockStart: '0.45rem' }}>
                <input
                  type="password"
                  className="text-input"
                  style={{ maxInlineSize: '230px' }}
                  placeholder={isAr ? 'كلمة المرور (تُحفظ للجلسة فقط)' : 'Password (remembered for this tab only)'}
                  value={sessionPwById[r.documentId] ?? ''}
                  onChange={(e) => { setSessionPwById((prev) => ({ ...prev, [r.documentId]: e.target.value })); }}
                />
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  disabled={unlockingDocId === r.documentId || (sessionPwById[r.documentId] ?? '').length === 0}
                  onClick={() => {
                    const pw = sessionPwById[r.documentId] ?? '';
                    setUnlockingDocId(r.documentId);
                    void onSessionUnlock(r.documentId, pw).finally(() => {
                      setUnlockingDocId(null);
                      setSessionPwById((prev) => ({ ...prev, [r.documentId]: '' }));
                    });
                  }}
                >
                  {unlockingDocId === r.documentId ? '...' : isAr ? 'فتح للجلسة الحالية' : 'Unlock Once for Session'}
                </button>
                <button type="button" className="btn btn--sm" onClick={onJumpToUnlock}>
                  {isAr ? 'أداة إزالة كلمة المرور' : 'Unlock Tool'}
                </button>
              </div>
            )}
          </div>
        </div>
      ))}

      {corruptedReports.map((r) => (
        <div key={`corr-${r.documentId}`} className="alert-banner alert-banner--warn" role="alert">
          <div className="alert-content">
            <strong>
              {dict.warnings.corruptedTitle} — <bdi><code>{r.fileName}</code></bdi>
            </strong>
            <p className="alert-body">{dict.warnings.corruptedBody}</p>
          </div>
          {onQuickRepairDamaged !== undefined && (
            <button type="button" className="btn btn--sm btn--primary" onClick={() => { onQuickRepairDamaged(r.documentId); }}>
              🔧 {isAr ? 'إصلاح الملف بـ MuPDF' : 'Repair Damaged PDF'}
            </button>
          )}
        </div>
      ))}

      {largeReports.length > 0 && (
        <div className="alert-banner alert-banner--info" role="status">
          <div className="alert-content">
            <strong>
              {isAr ? 'تم تفعيل مخزن الملفات الكبيرة' : 'Large-File Local Storage Active'} (
              {largeReports.map((r) => r.fileName).join(', ')})
            </strong>
            <p className="alert-body">
              {isAr
                ? 'تم عزل الملف الكبير لحماية ذاكرة الجهاز أثناء المعالجة.'
                : 'Large file isolated locally to protect device RAM during processing.'}{' '}
              {(() => {
                const firstLg = largeReports[0];
                if (firstLg === undefined) return null;
                const adv = adviseLowMemoryBatching(firstLg.pageCount, firstLg.fileSizeBytes, deviceMem);
                return isAr ? adv.adviceAr : adv.adviceEn;
              })()}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
