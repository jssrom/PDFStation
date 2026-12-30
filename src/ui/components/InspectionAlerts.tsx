import type { DocumentId, PdfInspectionReport } from '@core/types';
import { formatBytes } from '@core/utils/formatBytes';
import { heavyFile, partsInArabic, type HeavyFile } from '@core/utils/heavyFile';
import { useI18n } from '@i18n/I18nProvider';

export interface InspectionAlertsProps {
  readonly reports: readonly PdfInspectionReport[];
  readonly acknowledgedSignedDocIds: ReadonlySet<DocumentId>;
  readonly onToggleAcknowledgeSigned: (docId: DocumentId, confirmed: boolean) => void;
  readonly onJumpToFlatten: () => void;
  /** Null when the open tool is the way out itself. */
  readonly onSplit: (() => void) | null;
}

const IS_PHONE = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
const deviceMemory = (): number | undefined => (navigator as { readonly deviceMemory?: number }).deviceMemory;

export function InspectionAlerts({
  reports,
  acknowledgedSignedDocIds,
  onToggleAcknowledgeSigned,
  onJumpToFlatten,
  onSplit,
}: InspectionAlertsProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';

  const signedReports = reports.filter((r) => r.hasDigitalSignature);
  const scriptReports = reports.filter((r) => r.hasEmbeddedScripts);
  const unverifiedByteScriptReports = reports.filter((r) => !r.hasEmbeddedScripts && (r.unverifiedScriptByteTokens?.length ?? 0) > 0);
  const heavy = reports.map((report) => ({ report, heavy: heavyFile(report.pageCount, report.fileSizeBytes, IS_PHONE, deviceMemory()) })).filter((r): r is { readonly report: PdfInspectionReport; readonly heavy: HeavyFile } => r.heavy !== null);

  if (
    signedReports.length === 0 &&
    scriptReports.length === 0 &&
    unverifiedByteScriptReports.length === 0 &&
    heavy.length === 0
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

      {heavy.map(({ report: r, heavy: h }) => (
        <div key={`heavy-${r.documentId}`} className="alert-banner alert-banner--warn" role="status" data-testid="heavy-file">
          <div className="alert-content">
            <strong>
              {isAr ? 'ملف كبير' : 'A big file'}: <bdi>{r.fileName}</bdi> ({formatBytes(r.fileSizeBytes)}{isAr ? '، ' : ', '}{String(r.pageCount)} {isAr ? 'صفحة' : r.pageCount === 1 ? 'page' : 'pages'})
            </strong>
            <p className="alert-body">
              {h.phone
                ? (isAr ? 'قد يبطئ هاتفك أو يغلق الصفحة قبل أن ينتهي العمل.' : 'It may slow your phone down, or close the page before the work is done.')
                : (isAr ? 'قد يستغرق العمل عليه وقتاً، وقد تمتلئ ذاكرة المتصفح.' : 'It may take a while, and the browser may run out of memory.')}{' '}
              {onSplit !== null && (isAr ? `الأسلم أن تقسّمه إلى ${partsInArabic(h.parts)} وتعمل على كل جزء.` : `It is safer to split it into ${String(h.parts)} parts and work on each one.`)}
            </p>
          </div>
          {onSplit !== null && <button type="button" className="btn btn--sm" onClick={onSplit}>{isAr ? 'قسّم الملف أولاً' : 'Split the file first'}</button>}
        </div>
      ))}
    </div>
  );
}
