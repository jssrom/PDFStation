import type { PdfInspectionReport } from '@core/types';
import { useI18n } from '@i18n/I18nProvider';

export interface InspectionAlertsProps {
  readonly reports: readonly PdfInspectionReport[];
  readonly signatureConfirmed: boolean;
  readonly onSignatureConfirmChange: (confirmed: boolean) => void;
  readonly onJumpToFlatten: () => void;
  readonly onJumpToUnlock: () => void;
}

export function InspectionAlerts({
  reports,
  signatureConfirmed,
  onSignatureConfirmChange,
  onJumpToFlatten,
  onJumpToUnlock,
}: InspectionAlertsProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';

  const hasSignature = reports.some((r) => r.hasDigitalSignature);
  const hasScripts = reports.some((r) => r.hasEmbeddedScripts);
  const hasEncrypted = reports.some((r) => r.isEncrypted);
  const hasCorrupted = reports.some((r) => r.isCorrupted);
  const hasLargeOpfs = reports.some((r) => r.warnings.includes('LARGE_FILE_OPFS_RECOMMENDED'));

  const scriptTokens = Array.from(
    new Set(reports.flatMap((r) => r.detectedScriptTokens)),
  ).join(', ');

  if (!hasSignature && !hasScripts && !hasEncrypted && !hasCorrupted && !hasLargeOpfs) {
    return null;
  }

  return (
    <div className="alerts-stack" aria-live="polite">
      {hasSignature && (
        <div className="alert-banner alert-banner--warn" role="alert">
          <div className="alert-content">
            <strong>{dict.warnings.digitalSignatureTitle}</strong>
            <p className="alert-body">{dict.warnings.digitalSignatureBody}</p>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={signatureConfirmed}
                onChange={(e) => {
                  onSignatureConfirmChange(e.target.checked);
                }}
              />
              <span>
                {isAr
                  ? 'أدرك أن النسخة الناتجة ستفقد التوقيع الرقمي (الملف الأصلي لن يُمس)'
                  : 'I understand the exported copy will invalidate the signature (original untouched)'}
              </span>
            </label>
          </div>
        </div>
      )}

      {hasScripts && (
        <div className="alert-banner alert-banner--danger" role="alert">
          <div className="alert-content">
            <strong>
              {dict.warnings.embeddedScriptsTitle} ({scriptTokens})
            </strong>
            <p className="alert-body">{dict.warnings.embeddedScriptsBody}</p>
          </div>
          <button type="button" className="btn btn--sm" onClick={onJumpToFlatten}>
            {isAr ? 'فتح أداة التعقيم' : 'Open Sanitize'}
          </button>
        </div>
      )}

      {hasEncrypted && (
        <div className="alert-banner alert-banner--warn" role="alert">
          <div className="alert-content">
            <strong>{dict.warnings.encryptedTitle}</strong>
            <p className="alert-body">{dict.warnings.encryptedBody}</p>
          </div>
          <button type="button" className="btn btn--sm" onClick={onJumpToUnlock}>
            {isAr ? 'فك القفل (AES-256)' : 'Unlock PDF'}
          </button>
        </div>
      )}

      {hasCorrupted && (
        <div className="alert-banner alert-banner--warn" role="alert">
          <div className="alert-content">
            <strong>{dict.warnings.corruptedTitle}</strong>
            <p className="alert-body">{dict.warnings.corruptedBody}</p>
          </div>
        </div>
      )}

      {hasLargeOpfs && (
        <div className="alert-banner alert-banner--info" role="status">
          <div className="alert-content">
            <strong>
              {isAr ? 'تم تفعيل تخزين OPFS للملف الكبير' : 'OPFS Large-File Offloading Active'}
            </strong>
            <p className="alert-body">
              {isAr
                ? 'تم عزل الملف في مخزن المتصفح الخاص لحماية ذاكرة الهاتف أثناء المعالجة.'
                : 'File stored in Origin Private File System to protect device RAM.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
