import { useEffect, useMemo, useState } from 'react';
import type { OperationResult, OutputArtifact } from '@core/types';
import { sanitizeFileName } from '@core/utils/securityUtils';
import { useI18n } from '@i18n/I18nProvider';
import { triggerArtifactDownload } from '@ui/utils/safeDownload';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getSendReadyBadges(bytes: number, isAr: boolean): readonly { readonly label: string; readonly ok: boolean }[] {
  const mb = bytes / (1024 * 1024);
  return [
    { label: isAr ? 'بوابات حكومية (≤ 2MB)' : 'Gov Portal (≤ 2MB)', ok: mb <= 2 },
    { label: isAr ? 'Moodle (≤ 5MB)' : 'Moodle (≤ 5MB)', ok: mb <= 5 },
    { label: isAr ? 'البريد (≤ 20MB)' : 'Email (≤ 20MB)', ok: mb <= 20 },
    { label: isAr ? 'واتساب (≤ 100MB)' : 'WhatsApp (≤ 100MB)', ok: mb <= 100 },
  ];
}

function extensionForMime(mimeType: OutputArtifact['mimeType']): string {
  switch (mimeType) {
    case 'application/pdf': return '.pdf';
    case 'application/zip': return '.zip';
    case 'image/png': return '.png';
    case 'image/jpeg': return '.jpg';
    case 'text/plain': return '.txt';
    case 'text/markdown': return '.md';
    case 'text/csv': return '.csv';
    case 'image/svg+xml': return '.svg';
    case 'text/css': return '.css';
  }
}

function probeNativeFileShare(mimeType: OutputArtifact['mimeType']): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    const probe = new File([new Uint8Array([0])], `probe${extensionForMime(mimeType)}`, { type: mimeType });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export interface ResultCardProps {
  readonly result: OperationResult;
  readonly canCompareBeforeAfter: boolean;
  readonly onOpenBeforeAfter: (afterBuffer: ArrayBuffer) => void;
  readonly onOpenQuickViewer: (fileName: string, buffer: ArrayBuffer) => void;
  readonly onContinueWithArtifact: (fileName: string, buffer: ArrayBuffer, mode: 'replace' | 'keep-both') => void;
  readonly onArtifactDownloaded?: (fileName: string) => void;
  readonly onRepeatOnAnotherFile?: () => void;
  readonly onStartOver: () => void;
}

export function ResultCard({ result, canCompareBeforeAfter, onOpenBeforeAfter, onOpenQuickViewer, onContinueWithArtifact, onArtifactDownloaded, onRepeatOnAnotherFile, onStartOver }: ResultCardProps) {
  const [downloadedName, setDownloadedName] = useState<string | null>(null);
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const [copied, setCopied] = useState(false);
  const [customNames, setCustomNames] = useState<Readonly<Record<number, string>>>({});

  useEffect(() => {
    const init: Record<number, string> = {};
    result.artifacts.forEach((a, idx) => { init[idx] = a.fileName; });
    setCustomNames(init);
  }, [result]);

  const shareSupportByIdx = useMemo(() => result.artifacts.map((a) => probeNativeFileShare(a.mimeType)), [result.artifacts]);
  const report = result.compressionReport;
  const preflight = result.preflightSummary;
  const diff = result.diffSummary;

  const handleCopyText = (): void => {
    if (result.extractedText === undefined) return;
    void navigator.clipboard.writeText(result.extractedText).then(() => {
      setCopied(true);
      window.setTimeout(() => { setCopied(false); }, 2500);
    });
  };

  const handleShare = async (artifact: OutputArtifact, renamed: string): Promise<void> => {
    try {
      const safeName = sanitizeFileName(renamed, extensionForMime(artifact.mimeType));
      const file = new File([artifact.buffer], safeName, { type: artifact.mimeType });
      await navigator.share({ files: [file], title: safeName });
    } catch {
      // User dismissed share sheet
    }
  };

  return (
    <section className="card result-card" data-testid="result-card">
      <header className="result-header">
        <h2 className="result-title">✓ {dict.app.readyResultTitle}</h2>
        <span className="meta-chip">{result.durationMs} ms</span>
      </header>

      {result.artifacts.length > 0 && (() => {
        const first = result.artifacts[0];
        if (first === undefined) return null;
        const sizeLabel = formatBytes(first.byteLength);
        const whatsappReady = first.byteLength <= 16_000_000;
        const plainSentence =
          report !== undefined && !report.keptOriginal
            ? isAr
              ? `أصبح حجم ملفك الآن ${sizeLabel} (كان ${formatBytes(report.originalBytes)}) — ${whatsappReady ? 'جاهز للإرسال عبر واتساب والبوابات.' : 'تم ضغطه بأقصى درجة ممكنة.'}`
              : `Your file is now ${sizeLabel} (was ${formatBytes(report.originalBytes)}) — ${whatsappReady ? 'small enough for WhatsApp and portals.' : 'compressed cleanly.'}`
            : isAr
              ? `ملفك جاهز بحجم ${sizeLabel} (${String(result.artifacts.length)} ملف) — نُفّذ بالكامل داخل جهازك.`
              : `Your output is ready at ${sizeLabel} (${String(result.artifacts.length)} file${result.artifacts.length > 1 ? 's' : ''}) — processed 100% locally.`;
        return <p className="alert-body" style={{ marginBlockEnd: '0.6rem', fontWeight: 600 }}>{plainSentence}</p>;
      })()}

      {report !== undefined && (
        <div className="compression-summary">
          {report.targetMet === false && report.targetBytes !== undefined && (
            <p className="alert-body text-warn">
              ⚠ {isAr
                ? `لم يتمكن الضغط من الوصول للحد المطلوب (${formatBytes(report.targetBytes)}) دون تشويه النص؛ تم حفظ أصغر نسخة ممكنة.`
                : `Could not reach the target size (${formatBytes(report.targetBytes)}) without destroying readability; saved the smallest achievable copy.`}
            </p>
          )}
          {report.keptOriginal ? (
            <p className="alert-body">{dict.compression.noSavingsNotice}</p>
          ) : (
            <>
              <div className="compression-metrics">
                <span>{isAr ? 'قبل:' : 'Before:'} <strong>{formatBytes(report.originalBytes)}</strong></span>
                <span>→</span>
                <span>{isAr ? 'بعد:' : 'After:'} <strong className="text-safe">{formatBytes(report.compressedBytes)}</strong></span>
                <span className="badge-pill">-{report.savedPercent}% ({formatBytes(report.savedBytes)})</span>
              </div>
              <div className="savings-bar-track" aria-hidden="true">
                <div className="savings-bar-fill" style={{ inlineSize: `${String(Math.max(4, 100 - report.savedPercent))}%` }} />
              </div>
            </>
          )}
        </div>
      )}

      {result.removedPages !== undefined && (
        <p className="alert-body">
          {result.removedPages.length === 0
            ? (isAr ? 'لم يتم العثور على صفحات فارغة.' : 'No blank pages were detected.')
            : (isAr ? `تم حذف ${String(result.removedPages.length)} صفحة فارغة: ${result.removedPages.join(', ')}` : `Removed ${String(result.removedPages.length)} blank page(s): ${result.removedPages.join(', ')}`)}
        </p>
      )}

      {result.strippedLinksCount !== undefined && (
        <p className="alert-body">
          {isAr ? `تمت إزالة ${String(result.strippedLinksCount)} رابط تشعبي من المستند بنجاح.` : `Removed ${String(result.strippedLinksCount)} clickable hyperlink(s) from the document.`}
        </p>
      )}

      {result.generatedOwnerPassword !== undefined && (
        <div className="alert-banner alert-banner--info" style={{ marginBlock: '0.65rem' }} role="status">
          <span>
            🔑 {isAr ? 'كلمة مرور المالك المولّدة تلقائياً (احفظها لتعديل الصلاحيات لاحقاً):' : 'Auto-generated Owner Password (save this to change permissions later):'}{' '}
            <code dir="ltr">{result.generatedOwnerPassword}</code>
          </span>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              if (result.generatedOwnerPassword !== undefined) {
                void navigator.clipboard.writeText(result.generatedOwnerPassword);
              }
            }}
          >
            {isAr ? 'نسخ' : 'Copy'}
          </button>
        </div>
      )}

      {preflight !== undefined && (
        <div className="preflight-box">
          <p className={preflight.readyForPrint ? 'text-safe' : 'text-warn'}>
            <strong>{preflight.readyForPrint ? (isAr ? '✓ جاهز للطباعة' : '✓ Ready for Print') : (isAr ? '⚠ ملاحظات قبل الطباعة' : '⚠ Preflight Warnings')}</strong>
          </p>
          <ul className="doc-list">
            {preflight.issues.map((issue) => (
              <li key={issue.code} className="doc-item">
                <span>{issue.severity === 'pass' ? '✅' : issue.severity === 'warn' ? '⚠️' : '❌'} {issue.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {diff !== undefined && (
        <div className="preflight-box">
          <p><strong>{isAr ? `المقارنة البصرية: ${String(diff.changedPageCount)} صفحة مختلفة` : `Visual Diff: ${String(diff.changedPageCount)} changed page(s)`}</strong></p>
          <ul className="doc-list">
            {diff.pages.map((p) => (
              <li key={p.pageNumber} className="doc-item">
                <span>{isAr ? `صفحة ${String(p.pageNumber)}` : `Page ${String(p.pageNumber)}`} — <strong>{isAr ? (p.status === 'identical' ? 'مطابقة' : p.status === 'changed' ? 'مختلفة' : p.status === 'added' ? 'مضافة' : 'محذوفة') : p.status}</strong> ({p.diffPercent}%)</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.extractedText !== undefined && (
        <div className="extracted-preview">
          <div className="result-header" style={{ marginBlockEnd: '0.5rem' }}>
            <strong>{isAr ? 'النص المستخرج' : 'Extracted Text'}</strong>
            <button type="button" className="btn btn--sm" onClick={handleCopyText}>
              {copied ? (isAr ? '✓ تم النسخ' : '✓ Copied') : (isAr ? 'نسخ النص' : 'Copy Text')}
            </button>
          </div>
          <textarea readOnly className="text-input extracted-textarea" rows={7} value={result.extractedText} />
        </div>
      )}

      {result.artifacts.map((artifact, idx) => {
        const safeFinalName = sanitizeFileName(customNames[idx] ?? artifact.fileName, extensionForMime(artifact.mimeType));
        const isPdf = artifact.mimeType === 'application/pdf';
        const badges = getSendReadyBadges(artifact.byteLength, isAr);

        return (
          <div key={`${artifact.fileName}-${String(idx)}`} className="artifact-row">
            <div className="form-grid" style={{ alignItems: 'end' }}>
              <label className="field">
                <span>{isAr ? 'اسم الملف قبل التنزيل' : 'Rename File Before Download'}</span>
                <input type="text" className="text-input" value={customNames[idx] ?? artifact.fileName} onChange={(e) => { setCustomNames((prev) => ({ ...prev, [idx]: e.target.value })); }} />
              </label>
              <div className="send-badges">
                {badges.map((b) => (
                  <span key={b.label} className={b.ok ? 'send-badge send-badge--ok' : 'send-badge send-badge--over'}>
                    {b.ok ? '✓' : '×'} {b.label}
                  </span>
                ))}
              </div>
            </div>

            <div className="actions-row">
              <button type="button" className="btn btn--primary" onClick={() => { triggerArtifactDownload({ ...artifact, fileName: safeFinalName }); setDownloadedName(safeFinalName); onArtifactDownloaded?.(safeFinalName); }}>
                ⬇ {dict.actions.download} ({formatBytes(artifact.byteLength)})
              </button>
              {shareSupportByIdx[idx] === true && (
                <button type="button" className="btn" onClick={() => { void handleShare(artifact, safeFinalName); }}>
                  📤 {isAr ? 'مشاركة فورية' : 'Share'}
                </button>
              )}
              {isPdf && (
                <>
                  <button type="button" className="btn" onClick={() => { onContinueWithArtifact(safeFinalName, artifact.buffer, 'replace'); }}>
                    ➜ {isAr ? 'استبدال الأصلي ومتابعة التعديل' : 'Continue (Replace Original)'}
                  </button>
                  <button type="button" className="btn btn--sm" onClick={() => { onContinueWithArtifact(safeFinalName, artifact.buffer, 'keep-both'); }}>
                    + {isAr ? 'إضافة بجانب الأصلي' : 'Keep Both'}
                  </button>
                </>
              )}
              {isPdf && (
                <button type="button" className="btn" onClick={() => { onOpenQuickViewer(safeFinalName, artifact.buffer); }}>
                  👁 {isAr ? 'معاينة النتيجة' : 'Preview Output'}
                </button>
              )}
              {isPdf && canCompareBeforeAfter && (
                <button type="button" className="btn" onClick={() => { onOpenBeforeAfter(artifact.buffer); }}>
                  ◧ {isAr ? 'مقارنة قبل ↔ بعد' : 'Before ↔ After Slider'}
                </button>
              )}
            </div>
          </div>
        );
      })}

      {onRepeatOnAnotherFile !== undefined && (
        <div className="actions-row" style={{ marginBlockStart: '0.75rem' }}>
          <button type="button" className="btn btn--sm" onClick={onRepeatOnAnotherFile}>
            ↻ {isAr ? 'كرّر نفس العملية على ملف آخر' : 'Do the same to another file'}
          </button>
        </div>
      )}

      {downloadedName !== null && (
        <div className="alert-banner alert-banner--info" style={{ marginBlockStart: '0.85rem' }} role="status">
          <span>
            ✓ {isAr
              ? `تم تنزيل "${downloadedName}" في مجلد التنزيلات (Downloads) على جهازك.`
              : `Saved "${downloadedName}" to your device’s Downloads folder.`}
          </span>
          <button type="button" className="btn btn--sm" onClick={onStartOver}>
            {isAr ? 'البدء بملف جديد' : 'Start Over'}
          </button>
        </div>
      )}
    </section>
  );
}
