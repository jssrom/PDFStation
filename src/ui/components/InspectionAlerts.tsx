import type { DocumentId, PdfInspectionReport } from '@core/types';
import { useI18n } from '@i18n/I18nProvider';

export interface InspectionAlertsProps {
  readonly reports: readonly PdfInspectionReport[];
  readonly acknowledgedSignedDocIds: ReadonlySet<DocumentId>;
  readonly onToggleAcknowledgeSigned: (docId: DocumentId, confirmed: boolean) => void;
  readonly onJumpToFlatten: () => void;
  readonly onJumpToUnlock: () => void;
}

export function InspectionAlerts({
  reports,
  acknowledgedSignedDocIds,
  onToggleAcknowledgeSigned,
  onJumpToFlatten,
  onJumpToUnlock,
}: InspectionAlertsProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';

  const signedReports = reports.filter((r) => r.hasDigitalSignature);
  const scriptReports = reports.filter((r) => r.hasEmbeddedScripts);
  const encryptedReports = reports.filter((r) => r.isEncrypted);
  const corruptedReports = reports.filter((r) => r.isCorrupted);
  const largeReports = reports.filter((r) => r.warnings.includes('LARGE_FILE_OPFS_RECOMMENDED'));

  if (
    signedReports.length === 0 &&
    scriptReports.length === 0 &&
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
              {dict.warnings.digitalSignatureTitle} — <code>{r.fileName}</code>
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
              {scriptReports.map((r) => `${r.fileName}: ${r.detectedScriptTokens.join(', ')}`).join(' | ')})
            </strong>
            <p className="alert-body">{dict.warnings.embeddedScriptsBody}</p>
          </div>
          <button type="button" className="btn btn--sm" onClick={onJumpToFlatten}>
            {isAr ? 'فتح أداة التعقيم' : 'Open Sanitize'}
          </button>
        </div>
      )}

      {encryptedReports.length > 0 && (
        <div className="alert-banner alert-banner--warn" role="alert">
          <div className="alert-content">
            <strong>
              {dict.warnings.encryptedTitle} ({encryptedReports.map((r) => r.fileName).join(', ')})
            </strong>
            <p className="alert-body">{dict.warnings.encryptedBody}</p>
          </div>
          <button type="button" className="btn btn--sm" onClick={onJumpToUnlock}>
            {isAr ? 'فك القفل (AES-256)' : 'Unlock PDF'}
          </button>
        </div>
      )}

      {corruptedReports.length > 0 && (
        <div className="alert-banner alert-banner--warn" role="alert">
          <div className="alert-content">
            <strong>
              {dict.warnings.corruptedTitle} ({corruptedReports.map((r) => r.fileName).join(', ')})
            </strong>
            <p className="alert-body">{dict.warnings.corruptedBody}</p>
          </div>
        </div>
      )}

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
                : 'Large file isolated locally to protect device RAM during processing.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
