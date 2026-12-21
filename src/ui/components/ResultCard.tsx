import { useEffect, useMemo, useState } from 'react';
import type { OperationResult, OutputArtifact } from '@core/types';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { recordLocalFeedback } from '@core/utils/feedbackStore';
import { sanitizeFileName } from '@core/utils/securityUtils';
import { buildQualityIssueMap } from '@core/utils/catalogAndQualityBadgesUtils';
import { compareReopenedExportCopy, tagNumericProvenance, type ExportVerificationResult } from '@core/utils/workspacePowerUserUtils';
import {
  buildPrintableTaskReceipt,
  buildProofStripPanels,
  classifyExportVariantRole,
} from '@core/utils/deviceAndExportUtils';
import { getPreflightFixBridge } from '@core/utils/top10UpgradesUtils';
import { buildCompactOutcomePill } from '@core/utils/uxPolishBatch1Utils';
import {
  applySmartNameChip,
  getNextBestStepChains,
  type SmartNameChipKind,
} from '@core/utils/uxPolishBatch2Utils';
import {
  isDesktopFolderSaveSupported,
  pickDesktopDestinationFolder,
  saveArtifactsToDesktopFolder,
  type DirectoryHandleLike,
} from '@core/utils/uxPolishBatch3Utils';
import { ReadabilityLoupeModal } from './ReadabilityLoupeModal';
import { ResultThumbnail } from './ResultThumbnail';
import { getPostSaveLocationHint } from '@core/utils/workspaceUxUtils';
import { useI18n } from '@i18n/I18nProvider';
import { triggerArtifactDownload } from '@ui/utils/safeDownload';
import { SizeLimitBar } from './SizeLimitBar';

function formatBytes(bytes: number): string {
  if (bytes < 1_000) return `${String(bytes)} B`;
  if (bytes < 1_000_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}

function getSendReadyBadges(bytes: number, isAr: boolean): readonly { readonly label: string; readonly ok: boolean }[] {
  const mb = bytes / 1_000_000;
  return [
    { label: isAr ? 'بوابات حكومية (≤ 2 MB)' : 'Gov Portal (≤ 2 MB)', ok: mb <= 2 },
    { label: isAr ? 'Moodle (≤ 5 MB)' : 'Moodle (≤ 5 MB)', ok: mb <= 5 },
    { label: isAr ? 'البريد (≤ 20 MB)' : 'Email (≤ 20 MB)', ok: mb <= 20 },
    { label: isAr ? 'واتساب (≤ 100 MB)' : 'WhatsApp (≤ 100 MB)', ok: mb <= 100 },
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
    case 'text/calendar': return '.ics';
    case 'application/json': return '.json';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': return '.docx';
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
  readonly onOpenQuickViewer: (fileName: string, buffer: ArrayBuffer, initialPage?: number) => void;
  readonly onJumpToFixTool?: (tool: ActiveWorkspaceTool) => void;
  readonly onContinueWithArtifact: (fileName: string, buffer: ArrayBuffer, mode: 'replace' | 'keep-both', nextTool?: ActiveWorkspaceTool) => void;
  readonly onArtifactDownloaded?: (fileName: string) => void;
  readonly onRepeatOnAnotherFile?: () => void;
  readonly onStartOver: () => void;
  /** Size of the input file, to show "before → after" on PDF results. */
  readonly sourceBytes?: number;
}

export function ResultCard({ result, canCompareBeforeAfter, onOpenBeforeAfter, onOpenQuickViewer, onJumpToFixTool, onContinueWithArtifact, onArtifactDownloaded, onRepeatOnAnotherFile, onStartOver, sourceBytes }: ResultCardProps) {
  const [downloadedItem, setDownloadedItem] = useState<{ readonly index: number; readonly fileName: string } | null>(null);
  const [feedbackGiven, setFeedbackGiven] = useState<'yes' | 'no' | null>(null);
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const [copied, setCopied] = useState(false);
  const [customNames, setCustomNames] = useState<Readonly<Record<number, string>>>({});
  const [testOpenPw, setTestOpenPw] = useState('');
  const [testOpenStatus, setTestOpenStatus] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [reopenVerify, setReopenVerify] = useState<ExportVerificationResult | null>(null);
  const [receiptIncludeNames, setReceiptIncludeNames] = useState(false);
  const [loupeTarget, setLoupeTarget] = useState<{ readonly fileName: string; readonly buffer: ArrayBuffer } | null>(null);
  const [desktopFolderHandle, setDesktopFolderHandle] = useState<DirectoryHandleLike | null>(null);
  const [folderSaveMsg, setFolderSaveMsg] = useState<string | null>(null);
  const [partialRedactionConfirmed, setPartialRedactionConfirmed] = useState(false);

  useEffect(() => {
    setDownloadedItem(null);
    setFeedbackGiven(null);
    setReopenVerify(null);
    setTestOpenPw('');
    setTestOpenStatus('idle');
    setLoupeTarget(null);
    setFolderSaveMsg(null);
    setPartialRedactionConfirmed(false);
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
        <h2 className="result-title" style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
          <span className="result-check-anim" aria-hidden="true">{result.redactionReport?.status === 'partial' ? '⚠' : '✓'}</span>
          {result.redactionReport?.status === 'partial'
            ? (isAr ? 'اكتمل جزئياً — يرجى المراجعة قبل التنزيل' : 'Partly Done — Review Before Downloading')
            : result.artifacts.length === 0
              ? (isAr ? 'اكتمل الفحص المحلي' : 'Local Check Complete')
              : dict.app.readyResultTitle}
        </h2>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          {(() => {
            const firstArt = result.artifacts[0];
            const pill =
              firstArt !== undefined && report !== undefined
                ? buildCompactOutcomePill({ originalBytes: report.originalBytes, resultBytes: firstArt.byteLength, isAr })
                : null;
            return pill !== null ? <span className="badge-pill send-badge--ok tabular-num">{pill}</span> : null;
          })()}
          <span className="meta-chip">{result.durationMs} ms</span>
        </div>
      </header>

      {result.artifacts.length > 0 && isDesktopFolderSaveSupported() && (
        <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.5rem', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              void (async () => {
                const handle = desktopFolderHandle ?? (await pickDesktopDestinationFolder());
                if (handle === null) return;
                setDesktopFolderHandle(handle);
                const mapped = result.artifacts.map((art, i) => ({
                  ...art,
                  fileName: sanitizeFileName(customNames[i] ?? art.fileName, extensionForMime(art.mimeType)),
                }));
                const written = await saveArtifactsToDesktopFolder(handle, mapped);
                setFolderSaveMsg(
                  isAr
                    ? `✓ تم حفظ ${String(written)} ملف مباشرة داخل المجلد «${handle.name}».`
                    : `✓ Saved ${String(written)} file(s) directly to folder "${handle.name}".`,
                );
              })();
            }}
          >
            📁 {desktopFolderHandle !== null
              ? (isAr ? `حفظ مباشر في مجلد «${desktopFolderHandle.name}»` : `Save All to "${desktopFolderHandle.name}"`)
              : (isAr ? 'حفظ مباشر في مجلد على الجهاز' : 'Save Directly to Desktop Folder')}
          </button>
          {folderSaveMsg !== null && <small className="text-safe">{folderSaveMsg}</small>}
        </div>
      )}

      {result.artifacts.length > 0 && (() => {
        const first = result.artifacts[0];
        if (first === undefined) return null;
        const sizeLabel = formatBytes(first.byteLength);
        const whatsappReady = first.byteLength <= 100_000_000;
        const plainSentence =
          report !== undefined && !report.keptOriginal
            ? report.targetMet === false && report.targetBytes !== undefined
              ? isAr
                ? `أصبح حجم ملفك ${sizeLabel} (كان ${formatBytes(report.originalBytes)}) — لا يزال أكبر من الحد المطلوب (${formatBytes(report.targetBytes)}) بمقدار ${String(Math.max(0, first.byteLength - report.targetBytes))} بايت.`
                : `Your file is now ${sizeLabel} (was ${formatBytes(report.originalBytes)}) — still ${String(Math.max(0, first.byteLength - report.targetBytes))} bytes over your ${formatBytes(report.targetBytes)} limit.`
              : isAr
                ? `أصبح حجم ملفك الآن ${sizeLabel} (كان ${formatBytes(report.originalBytes)}) — ${whatsappReady ? 'جاهز للإرسال عبر واتساب والبوابات.' : 'تم ضغطه بأقصى درجة ممكنة.'}`
                : `Your file is now ${sizeLabel} (was ${formatBytes(report.originalBytes)}) — ${whatsappReady ? 'small enough for WhatsApp and portals.' : 'compressed cleanly.'}`
            : isAr
              ? `ملفك جاهز بحجم ${sizeLabel} (${String(result.artifacts.length)} ملف) — نُفّذ بالكامل داخل جهازك.`
              : `Your output is ready at ${sizeLabel} (${String(result.artifacts.length)} file${result.artifacts.length > 1 ? 's' : ''}) — processed 100% locally.`;
        return <p className="alert-body" style={{ marginBlockEnd: '0.6rem', fontWeight: 600 }}>{plainSentence}</p>;
      })()}

      {result.redactionReport !== undefined && (() => {
        const rr = result.redactionReport;
        const needsAck = rr.missedTerms.length > 0 && !partialRedactionConfirmed;
        return (
          <div className={rr.status === 'partial' ? 'alert-banner alert-banner--warn' : 'alert-banner alert-banner--safe'} role="status" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '0.45rem', marginBlockEnd: '0.6rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
              <strong>
                {rr.status === 'partial'
                  ? (isAr
                      ? `⚠ اكتمل جزئياً: تم طمس ${String(rr.totalMatchedRegions)} موضعاً، بينما لم يُعثر على ${String(rr.missedTerms.length)} عبارة.`
                      : `⚠ Partly done: ${String(rr.totalMatchedRegions)} region(s) redacted, but ${String(rr.missedTerms.length)} search term(s) had 0 matches.`)
                  : (isAr
                      ? `✓ تم الطمس الدائم لـ ${String(rr.totalMatchedRegions)} موضعاً مع التحقق البصري من تغطية الصناديق.`
                      : `✓ ${String(rr.totalMatchedRegions)} region(s) permanently redacted & independently pixel-verified.`)}
              </strong>
              {rr.damagedTextLayerDetected && onJumpToFixTool !== undefined && (
                <button type="button" className="btn btn--sm" onClick={() => { onJumpToFixTool('offline-ocr'); }}>
                  🔎 {isAr ? 'تشغيل OCR المحلي أولاً' : 'Run Offline OCR First'}
                </button>
              )}
            </div>
            <div className="chips-scroll-row" role="list" aria-label={isAr ? 'تفصيل نتائج كل عبارة' : 'Per-term redaction counts'}>
              {rr.termStats.map((st) => (
                <span
                  key={`rr-${st.term}`}
                  role="listitem"
                  className={st.matchCount === 0 ? 'send-badge send-badge--over' : 'send-badge send-badge--ok'}
                >
                  {st.matchCount === 0
                    ? (isAr ? `✕ ${st.term}: 0 نتائج` : `✕ ${st.term}: 0 found`)
                    : (isAr ? `✓ ${st.term}: ${String(st.matchCount)}` : `✓ ${st.term}: ${String(st.matchCount)} found`)}
                </span>
              ))}
            </div>
            {rr.warningNote !== undefined && <small className="field-hint" style={{ margin: 0 }}>{rr.warningNote}</small>}
            {rr.missedTerms.length > 0 && (
              <label className="checkbox-label" style={{ marginBlockStart: '0.2rem' }}>
                <input
                  type="checkbox"
                  checked={partialRedactionConfirmed}
                  onChange={(e) => { setPartialRedactionConfirmed(e.target.checked); }}
                />
                <span>
                  {isAr
                    ? 'أفهم أن بعض العبارات لم يُعثر عليها في طبقة النص وسأراجع الصفحات يدوياً قبل المشاركة.'
                    : 'I understand some search terms had 0 matches and I will review the output before sharing.'}
                </span>
              </label>
            )}
            {needsAck && (
              <small className="text-warn" style={{ fontWeight: 600 }}>
                {isAr ? 'زر التنزيل مقفل مؤقتاً حتى تؤكّد المراجعة أعلاه.' : 'Download is paused until you confirm the missed-term warning above.'}
              </small>
            )}
          </div>
        );
      })()}

      {report !== undefined && (
        <div className="compression-summary">
          {report.targetMet === false && report.targetBytes !== undefined && (
            <div className="alert-banner alert-banner--warn" role="status" style={{ marginBlockEnd: '0.5rem' }}>
              <span>
                ⚠ {isAr
                  ? `لم يتمكن الضغط من الوصول للحد المطلوب (${formatBytes(report.targetBytes)}): يتجاوز الناتج الحد بـ ${String(Math.max(0, report.compressedBytes - report.targetBytes))} بايت؛ تم حفظ أصغر نسخة ممكنة.`
                  : `Could not reach your ${formatBytes(report.targetBytes)} limit (${String(Math.max(0, report.compressedBytes - report.targetBytes))} bytes over cap); saved the smallest achievable copy.`}
              </span>
              {onJumpToFixTool !== undefined && (
                <button type="button" className="btn btn--sm btn--primary" onClick={() => { onJumpToFixTool('split-by-size'); }}>
                  ✂ {isAr ? 'تقسيم تلقائي لأجزاء تحت الحد' : 'Auto-split into parts under cap'}
                </button>
              )}
            </div>
          )}
          {report.keptOriginal ? (
            <>
              <p className="alert-body">{dict.compression.noSavingsNotice}</p>
              <SizeLimitBar
                originalBytes={report.originalBytes}
                resultBytes={report.compressedBytes}
                limitBytes={report.targetBytes ?? 5_000_000}
              />
            </>
          ) : (
            <>
              <div className="compression-metrics">
                <span>{isAr ? 'قبل:' : 'Before:'} <strong>{formatBytes(report.originalBytes)}</strong></span>
                <span>→</span>
                <span>{isAr ? 'بعد:' : 'After:'} <strong className="text-safe">{formatBytes(report.compressedBytes)}</strong></span>
                <span className="badge-pill">-{report.savedPercent}% ({formatBytes(report.savedBytes)})</span>
              </div>
              <SizeLimitBar
                originalBytes={report.originalBytes}
                resultBytes={report.compressedBytes}
                limitBytes={report.targetBytes ?? 5_000_000}
              />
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

      {result.tool === 'encrypt' && result.artifacts[0] !== undefined && (
        <div className="storage-explain-box" style={{ marginBlock: '0.65rem' }} role="region" aria-label={isAr ? 'اختبار فتح النسخة المحمية' : 'Test-open encrypted copy'}>
          <strong>🔑 {isAr ? 'اختبار فتح النسخة المشفّرة قبل مغادرة الأداة:' : 'Verify Encrypted Copy Before Leaving:'}</strong>
          <div className="actions-row" style={{ marginBlockStart: '0.35rem' }}>
            <input
              type="password"
              className="text-input"
              style={{ maxInlineSize: '210px' }}
              value={testOpenPw}
              onChange={(e) => { setTestOpenPw(e.target.value); setTestOpenStatus('idle'); }}
              placeholder={isAr ? 'أدخل كلمة مرور الفتح للتجربة' : 'Enter open password to test'}
            />
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={testOpenPw.length === 0}
              onClick={() => {
                const art = result.artifacts[0];
                if (art === undefined) return;
                void (async () => {
                  try {
                    const { loadMuPdfWasm } = await import('@core/engines/wasm/wasmLoader');
                    const mupdf = await loadMuPdfWasm();
                    const muDoc = mupdf.PDFDocument.openDocument(new Uint8Array(art.buffer), 'application/pdf');
                    try {
                      const ok = !muDoc.needsPassword() || muDoc.authenticatePassword(testOpenPw);
                      setTestOpenStatus(ok ? 'ok' : 'fail');
                    } finally {
                      muDoc.destroy();
                    }
                  } catch {
                    setTestOpenStatus('fail');
                  }
                })();
              }}
            >
              ✓ {isAr ? 'اختبار الفتح محلياً' : 'Test Open Locally'}
            </button>
            {testOpenStatus === 'ok' && <span className="badge-pill send-badge--ok">✓ {isAr ? 'كلمة المرور تفتح الملف بنجاح' : 'Password opens file cleanly'}</span>}
            {testOpenStatus === 'fail' && <span className="badge-pill send-badge--over">× {isAr ? 'كلمة المرور غير صحيحة' : 'Password rejected'}</span>}
          </div>
          {diff?.pages.some((p) => (p.changedTextSnippets?.length ?? 0) > 0) && (
            <div className="storage-explain-box" style={{ marginBlockStart: '0.5rem' }}>
              <strong>📝 {isAr ? 'الفروقات النصية المكتشفة:' : 'Detected Text Changes:'}</strong>
              <ul className="doc-list" style={{ marginBlockStart: '0.3rem' }}>
                {diff.pages
                  .filter((p) => (p.changedTextSnippets?.length ?? 0) > 0)
                  .slice(0, 8)
                  .map((p) => (
                    <li key={`tdiff-${String(p.pageNumber)}`} style={{ fontSize: '0.82rem' }}>
                      <strong>{isAr ? `ص ${String(p.pageNumber)}:` : `Page ${String(p.pageNumber)}:`}</strong>{' '}
                      {(p.changedTextSnippets ?? []).join(' · ')}
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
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
            <strong>
              {result.tool === 'lms-submission-check'
                ? preflight.readyForPrint
                  ? isAr ? '✓ جاهز للتسليم عبر البوابة الجامعية' : '✓ Ready for Portal Submission'
                  : isAr ? '⚠ ملاحظات قبل التسليم' : '⚠ Portal Submission Warnings'
                : preflight.readyForPrint
                  ? isAr ? '✓ جاهز للطباعة' : '✓ Ready for Print'
                  : isAr ? '⚠ ملاحظات قبل الطباعة' : '⚠ Preflight Warnings'}
            </strong>
          </p>
          {(() => {
            const firstPdf = result.artifacts.find((a) => a.mimeType === 'application/pdf');
            const mappedIssues = preflight.issues
              .filter((iss) => iss.severity !== 'pass')
              .map((iss, idx) => ({
                pageNumber1: Math.min(Math.max(1, preflight.pageCount), idx + 1),
                severity: iss.severity === 'fail' ? ('fail' as const) : ('warn' as const),
                label: iss.message,
              }));
            const markers = buildQualityIssueMap(preflight.pageCount, mappedIssues);
            return (
              <div className="quality-map-strip" role="group" aria-label={isAr ? 'خريطة جودة الصفحات' : 'Page quality map'}>
                {markers.slice(0, 32).map((mk) => (
                  <button
                    key={`qm-${String(mk.pageNumber1)}`}
                    type="button"
                    className={`quality-map-dot quality-map-dot--${mk.severity}`}
                    title={mk.summary}
                    onClick={() => {
                      if (firstPdf !== undefined) onOpenQuickViewer(firstPdf.fileName, firstPdf.buffer, mk.pageNumber1);
                    }}
                  >
                    {String(mk.pageNumber1)}
                  </button>
                ))}
              </div>
            );
          })()}
          <ul className="doc-list">
            {preflight.issues.map((issue) => {
              const bridge = issue.severity !== 'pass' ? getPreflightFixBridge(issue.code) : null;
              return (
                <li key={issue.code} className="doc-item">
                  <span>{issue.severity === 'pass' ? '✅' : issue.severity === 'warn' ? '⚠️' : '❌'} {issue.message}</span>
                  {bridge !== null && onJumpToFixTool !== undefined && (
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => { onJumpToFixTool(bridge.targetTool); }}
                    >
                      🔧 {isAr ? bridge.labelAr : bridge.labelEn}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {diff !== undefined && (
        <div className="preflight-box">
          <p><strong>{isAr ? `المقارنة البصرية: ${String(diff.changedPageCount)} صفحة مختلفة` : `Visual Diff: ${String(diff.changedPageCount)} changed page(s)`}</strong></p>
          {diff.referencesMissingAlert === true && (
            <div className="alert-banner alert-banner--danger" role="alert" style={{ marginBlock: '0.45rem' }}>
              <span>⚠ {isAr ? 'تنبيه حرج: صفحة المراجع (References / المراجع) كانت موجودة في المسودة السابقة واختفت من نسخة التسليم النهائية!' : (diff.referencesAlertNote ?? 'Warning: References section found in Draft A is missing from Draft B!')}</span>
            </div>
          )}
          <div className="diff-legend-bar" aria-label={isAr ? 'دليل ألوان المقارنة' : 'Visual diff legend'}>
            <span><span className="diff-dot" style={{ background: '#0072B2' }} />{isAr ? 'مضاف (أزرق)' : 'Added (Blue)'}</span>
            <span><span className="diff-dot" style={{ background: '#D55E00' }} />{isAr ? 'محذوف (برتقالي)' : 'Removed (Orange)'}</span>
            <span><span className="diff-dot" style={{ background: '#9ca3af' }} />{isAr ? 'مطابق (رمادي)' : 'Unchanged (Grey)'}</span>
          </div>
          <div className="diff-page-strip" role="list" aria-label={isAr ? 'شريط التغييرات بالصفحات' : 'Document changes page strip'}>
            {diff.pages.map((p) => {
              const shape = p.status === 'added' ? '● +' : p.status === 'removed' ? '◆ −' : p.status === 'changed' ? '▲ Δ' : '○';
              const tone = p.status === 'added' ? '#0072B2' : p.status === 'removed' ? '#D55E00' : p.status === 'changed' ? '#b45309' : 'var(--text-secondary)';
              const diffArtifact = result.artifacts[0];
              return (
                <button
                  key={p.pageNumber}
                  type="button"
                  className="diff-strip-pill"
                  style={{ borderColor: tone }}
                  onClick={() => {
                    if (diffArtifact !== undefined && diffArtifact.mimeType === 'application/pdf') {
                      onOpenQuickViewer(diffArtifact.fileName, diffArtifact.buffer, p.pageNumber);
                    }
                  }}
                >
                  <span style={{ color: tone, fontWeight: 700 }}>{shape}</span>
                  <span>{isAr ? `ص ${String(p.pageNumber)}` : `p.${String(p.pageNumber)}`}</span>
                  <small>({p.diffPercent}%)</small>
                </button>
              );
            })}
          </div>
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

      {diff !== undefined && (
        <div className="proof-strip-grid" role="region" aria-label={isAr ? 'شريط البروفة المتطابق القياس' : 'Identical-scale proof strip'}>
          {buildProofStripPanels(210, 297, 1).map((panel) => (
            <div key={panel.role} className="proof-strip-cell">
              <strong>{isAr ? panel.labelAr : panel.labelEn}</strong>
              <span className="tabular-num">{String(panel.widthMm)} × {String(panel.heightMm)} mm · {String(Math.round(panel.scaleRatio * 100))}%</span>
            </div>
          ))}
        </div>
      )}

      {result.artifacts.map((artifact, idx) => {
        const safeFinalName = sanitizeFileName(customNames[idx] ?? artifact.fileName, extensionForMime(artifact.mimeType));
        const isPdf = artifact.mimeType === 'application/pdf';
        const badges = getSendReadyBadges(artifact.byteLength, isAr);
        const variant = classifyExportVariantRole(safeFinalName, artifact.mimeType);

        return (
          <div key={`${artifact.fileName}-${String(idx)}`} className="artifact-row">
            {/* Design 5 (v5.9): picture of page 1, before → after size, and the common actions up front. */}
            <div className="result-hero-block">
              <div className="result-hero-meta">
                {isPdf ? (
                  <ResultThumbnail
                    buffer={artifact.buffer}
                    label={isAr ? 'معاينة النتيجة' : 'Preview the result'}
                    onOpen={() => { onOpenQuickViewer(safeFinalName, artifact.buffer); }}
                  />
                ) : (
                  <span className="result-hero-thumb" aria-hidden="true">📦</span>
                )}
                <div style={{ minInlineSize: 0 }}>
                  <strong className="result-hero-name" title={safeFinalName}><bdi>{safeFinalName}</bdi></strong>
                  <div className="field-hint tabular-num" style={{ margin: 0 }}>
                    <span className="badge-pill">{isAr ? variant.roleLabelAr : variant.roleLabelEn}</span>{' '}
                    {formatBytes(artifact.byteLength)} · {artifact.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ? 'DOCX' : (artifact.mimeType.split('/')[1]?.toUpperCase() ?? 'FILE')}
                  </div>
                  {isPdf && sourceBytes !== undefined && sourceBytes > 0 && result.artifacts.length === 1 && result.compressionReport === undefined && (
                    <div className="result-size-change tabular-num" data-testid="result-size-change">
                      {isAr ? 'قبل' : 'Before'} {formatBytes(sourceBytes)} → {isAr ? 'بعد' : 'after'} {formatBytes(artifact.byteLength)}{' '}
                      {(() => {
                        const pct = Math.round(((artifact.byteLength - sourceBytes) / sourceBytes) * 100);
                        if (pct === 0) return null;
                        return (
                          <span className={pct < 0 ? 'result-size-change__down' : 'result-size-change__up'}>
                            ({pct < 0 ? '−' : '+'}{String(Math.abs(pct))}%)
                          </span>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="result-primary-actions">
              <button
                type="button"
                className="btn btn--primary result-download-btn"
                disabled={(result.redactionReport?.missedTerms.length ?? 0) > 0 && !partialRedactionConfirmed}
                onClick={() => { triggerArtifactDownload({ ...artifact, fileName: safeFinalName }); setDownloadedItem({ index: idx, fileName: safeFinalName }); onArtifactDownloaded?.(safeFinalName); }}
              >
                ⬇ {dict.actions.download} ({formatBytes(artifact.byteLength)})
              </button>
              {shareSupportByIdx[idx] === true && (
                <button type="button" className="btn" onClick={() => { void handleShare(artifact, safeFinalName); }}>
                  📤 {isAr ? 'مشاركة' : 'Share'}
                </button>
              )}
              {isPdf && (
                <button type="button" className="btn" onClick={() => { onOpenQuickViewer(safeFinalName, artifact.buffer); }}>
                  👁 {isAr ? 'معاينة' : 'Preview'}
                </button>
              )}
              {isPdf && (
                <button type="button" className="btn" onClick={() => { onContinueWithArtifact(safeFinalName, artifact.buffer, 'replace'); }}>
                  ➜ {isAr ? 'متابعة بأداة أخرى' : 'Continue with another tool'}
                </button>
              )}
              {isPdf && canCompareBeforeAfter && (
                <button type="button" className="btn" onClick={() => { onOpenBeforeAfter(artifact.buffer); }}>
                  ◧ {isAr ? 'قبل ↔ بعد' : 'Before ↔ After'}
                </button>
              )}
            </div>
            {isPdf && (
              <div className="send-badges" style={{ marginBlockStart: '0.5rem' }}>
                {badges.map((b) => (
                  <span key={b.label} className={b.ok ? 'send-badge send-badge--ok' : 'send-badge send-badge--over'}>
                    {b.ok ? '✓' : '×'} {b.label}
                  </span>
                ))}
              </div>
            )}

            {isPdf && (
              <div className="next-best-step-bar" role="region" aria-label={isAr ? 'الخطوة التالية المقترحة' : 'Suggested next steps'}>
                <span className="field-hint" style={{ margin: 0, fontWeight: 700 }}>{isAr ? 'الخطوة التالية:' : 'Next best step:'}</span>
                {getNextBestStepChains(result.tool).map((step) => (
                  <button
                    key={`next-${step.targetTool}`}
                    type="button"
                    className="chip-pill"
                    onClick={() => { onContinueWithArtifact(safeFinalName, artifact.buffer, 'replace', step.targetTool); }}
                  >
                    ➜ {isAr ? step.labelAr : step.labelEn}
                  </button>
                ))}
              </div>
            )}
            <div className="chips-scroll-row" style={{ marginBlockStart: '0.35rem' }} aria-label={isAr ? 'وسوم تسمية سريعة' : 'Smart output naming chips'}>
              {(
                [
                  ['date', isAr ? '+ تاريخ اليوم' : '+ Date'],
                  ['signed', '+ _Signed'],
                  ['small', '+ _Small'],
                  ['ar', '+ _AR'],
                  ['print', '+ _Print'],
                ] as readonly (readonly [SmartNameChipKind, string])[]
              ).map(([chip, label]) => (
                <button
                  key={`nc-${chip}`}
                  type="button"
                  className="chip-pill"
                  onClick={() => {
                    const nextName = applySmartNameChip(safeFinalName, chip);
                    setCustomNames((prev) => ({ ...prev, [idx]: nextName }));
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <details className="result-more-menu">
              <summary>⋯ {isAr ? 'المزيد (إعادة تسمية، الاحتفاظ بالنسختين، عدسة، تكرار)' : 'More (rename, keep both, loupe, repeat)'}</summary>
              <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
                <label className="field">
                  <span>{isAr ? 'إعادة تسمية الملف قبل التنزيل' : 'Rename file before download'}</span>
                  <input type="text" className="text-input" value={customNames[idx] ?? artifact.fileName} onChange={(e) => { setCustomNames((prev) => ({ ...prev, [idx]: e.target.value })); }} />
                </label>
                <div className="actions-row" style={{ marginBlockStart: 0 }}>
                  {isPdf && (
                    <button type="button" className="btn btn--sm" onClick={() => { onContinueWithArtifact(safeFinalName, artifact.buffer, 'keep-both'); }}>
                      + {isAr ? 'إضافة بجانب الأصلي' : 'Keep both'}
                    </button>
                  )}
                  {isPdf && (
                    <button type="button" className="btn btn--sm" onClick={() => { setLoupeTarget({ fileName: safeFinalName, buffer: artifact.buffer }); }}>
                      🔎 {isAr ? 'عدسة الوضوح 1:1' : '1:1 Loupe'}
                    </button>
                  )}
                  {onRepeatOnAnotherFile !== undefined && (
                    <button type="button" className="btn btn--sm" onClick={onRepeatOnAnotherFile}>
                      ↻ {isAr ? 'كرّر على ملف آخر' : 'Do the same to another file'}
                    </button>
                  )}
                </div>
              </div>
            </details>

            {(() => {
              const sizeMetric = tagNumericProvenance('Measured', formatBytes(artifact.byteLength), 'Exact saved byte length from output ArrayBuffer', 'حجم البايت الفعلي المقاس من ملف النتيجة');
              return (
                <div className="job-receipt-bar" aria-label={isAr ? 'إيصال المعالجة المحلية' : 'Local job receipt'}>
                  <span>🔒 {isAr ? 'نُفّذ محلياً 100% على جهازك' : 'Processed 100% on your device'}</span>
                  <span>📄 <bdi>{safeFinalName}</bdi></span>
                  <span title={isAr ? sizeMetric.sourceDetailAr : sizeMetric.sourceDetailEn}>
                    <span className="badge-pill">{isAr ? sizeMetric.labelAr : sizeMetric.labelEn}</span> {sizeMetric.valueText}
                  </span>
                  <span>⏱ {String(result.durationMs)} ms</span>
                </div>
              );
            })()}
          </div>
        );
      })}

      {downloadedItem !== null && (
        <div className="alert-banner alert-banner--info" style={{ marginBlockStart: '0.85rem', flexDirection: 'column', alignItems: 'stretch' }} role="status">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span>
              ✓ {isAr
                ? `طُلب تنزيل "${downloadedItem.fileName}" من المتصفح. إذا ألغيت الحفظ أو لم تجده، تبقى النتيجة جاهزة أعلاه.`
                : `Download requested for "${downloadedItem.fileName}". If you cancelled saving, your output remains ready above.`}
            </span>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              {result.artifacts[downloadedItem.index] !== undefined && (
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  onClick={() => {
                    const exactArt = result.artifacts[downloadedItem.index];
                    if (exactArt !== undefined) triggerArtifactDownload({ ...exactArt, fileName: downloadedItem.fileName });
                  }}
                >
                  ⬇ {isAr ? 'حفظ مجدداً' : 'Save again'}
                </button>
              )}
              <button type="button" className="btn btn--sm" onClick={onStartOver}>
                {isAr ? 'البدء بملف جديد' : 'Start Over'}
              </button>
            </div>
          </div>
          {(() => {
            const locHint = getPostSaveLocationHint(
              downloadedItem.fileName,
              typeof navigator !== 'undefined' ? navigator.userAgent : '',
            );
            const expectedArt = result.artifacts[downloadedItem.index];
            return (
              <div style={{ marginBlockStart: '0.35rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <small className="field-hint" style={{ margin: 0 }}>
                  📁 {isAr ? locHint.hintAr : locHint.hintEn} — {isAr ? 'ملاحظة: إغلاق هذه الصفحة سيحذف النسخة المؤقتة من الذاكرة.' : 'Note: closing this tab discards the in-memory copy until saved.'}
                </small>
                {expectedArt !== undefined && expectedArt.mimeType === 'application/pdf' && (
                  <div className="actions-row" style={{ marginBlockStart: 0 }}>
                    <label className="btn btn--sm">
                      <span>🔍 {isAr ? 'إعادة فتح النسخة المحفوظة للتحقق قبل حذف الأصل' : 'Reopen Saved Copy to Verify Before Deleting Originals'}</span>
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f !== undefined) {
                            void f.arrayBuffer().then(async (buf) => {
                              const { PDFDocument } = await import('pdf-lib');
                              const [expDoc, actDoc] = await Promise.all([
                                PDFDocument.load(new Uint8Array(expectedArt.buffer), { updateMetadata: false, ignoreEncryption: true }),
                                PDFDocument.load(new Uint8Array(buf), { updateMetadata: false, ignoreEncryption: true }),
                              ]);
                              setReopenVerify(
                                compareReopenedExportCopy(
                                  expectedArt.byteLength,
                                  buf.byteLength,
                                  expDoc.getPageCount(),
                                  actDoc.getPageCount(),
                                ),
                              );
                            }).catch(() => { setReopenVerify(null); });
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                )}
                {reopenVerify !== null && (
                  <small className={reopenVerify.verifiedSafeToCleanOriginals ? 'text-safe' : 'text-warn'} role="status">
                    {reopenVerify.verifiedSafeToCleanOriginals ? '✓ ' : '⚠ '}{isAr ? reopenVerify.summaryAr : reopenVerify.summaryEn}
                  </small>
                )}
              </div>
            );
          })()}
        </div>
      )}

      <details className="result-more-menu" style={{ marginBlockStart: '0.65rem' }}>
        <summary>🧾 {isAr ? 'إيصال المهمة القابل للطباعة (يُخفي أسماء الملفات الخاصة افتراضياً)' : 'Printable Task Receipt (Omits Private Filenames by Default)'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.45rem' }}>
          <label className="checkbox-label" style={{ margin: 0 }}>
            <input type="checkbox" checked={receiptIncludeNames} onChange={(e) => { setReceiptIncludeNames(e.target.checked); }} />
            <span>{isAr ? 'تضمين أسماء الملفات الخاصة في الإيصال (اختياري)' : 'Opt-in: include private filenames in receipt'}</span>
          </label>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              const outstanding = preflight !== undefined
                ? preflight.issues.filter((iss) => iss.severity !== 'pass').map((iss) => iss.message)
                : [];
              const receiptMd = buildPrintableTaskReceipt({
                toolName: result.tool,
                inputFileCount: 1,
                outputCount: result.artifacts.length,
                durationMs: result.durationMs,
                outstandingChecks: outstanding,
                includePrivateFilenames: receiptIncludeNames,
                privateFileNames: result.artifacts.map((a) => a.fileName),
              });
              const blob = new Blob([`\uFEFF${receiptMd}`], { type: 'text/markdown;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `task-receipt-${result.tool}.md`;
              a.click();
              window.setTimeout(() => { URL.revokeObjectURL(url); }, 10_000);
            }}
          >
            ⬇ {isAr ? 'تنزيل إيصال المهمة القابل للطباعة (.md)' : 'Download Printable Task Receipt (.md)'}
          </button>
        </div>
      </details>

      {downloadedItem !== null && (
        <div className="feedback-row" aria-label={isAr ? 'تقييم النتيجة محلياً' : 'Local result feedback'}>
          <span>{isAr ? 'هل عملت النتيجة كما توقعت؟' : 'Did this work as expected?'}</span>
          {feedbackGiven === null ? (
            <>
              <button type="button" className="btn btn--sm" onClick={() => { recordLocalFeedback(result.tool, true); setFeedbackGiven('yes'); }}>
                👍 {isAr ? 'نعم' : 'Yes'}
              </button>
              <button type="button" className="btn btn--sm" onClick={() => { recordLocalFeedback(result.tool, false); setFeedbackGiven('no'); }}>
                👎 {isAr ? 'لا' : 'No'}
              </button>
            </>
          ) : (
            <span className="text-safe">
              ✓ {isAr ? 'تم حفظ ملاحظتك محلياً على جهازك فقط.' : 'Saved locally on your device only.'}
            </span>
          )}
        </div>
      )}
      <ReadabilityLoupeModal
        fileName={loupeTarget?.fileName ?? ''}
        buffer={loupeTarget?.buffer ?? null}
        onClose={() => { setLoupeTarget(null); }}
      />
    </section>
  );
}
