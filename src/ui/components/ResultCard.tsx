import { useEffect, useMemo, useState } from 'react';
import type { OperationResult, OutputArtifact } from '@core/types';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { recordLocalFeedback } from '@core/utils/feedbackStore';
import { formatBytes } from '@core/utils/formatBytes';
import { describeLeak, describePlace, pageList } from '@core/utils/redactionReportText';
import { sanitizeFileName } from '@core/utils/securityUtils';
import { buildQualityIssueMap } from '@core/utils/catalogAndQualityBadgesUtils';
import { compareReopenedExportCopy, type ExportVerificationResult } from '@core/utils/workspacePowerUserUtils';
import {
  buildPrintableTaskReceipt,
  buildProofStripPanels,
} from '@core/utils/deviceAndExportUtils';
import { getPreflightFixBridge } from '@core/utils/top10UpgradesUtils';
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
import { ArabicScoreAfter } from './ArabicScore';
import { Icon } from './Icon';
import { EditTextSummary } from './EditTextSummary';
import { LeftAsItWas } from './LeftAsItWas';
import { ReadabilityLoupeModal } from './ReadabilityLoupeModal';
import { ResultThumbnail } from './ResultThumbnail';
import { getPostSaveLocationHint } from '@core/utils/workspaceUxUtils';
import { useI18n } from '@i18n/I18nProvider';
import { inAndroidApp, shareInAndroid } from '@pwa/androidApp';
import { canChoosePlace, downloadBlob, extensionForMime, saveArtifactAs, triggerArtifactDownload } from '@ui/utils/safeDownload';
import { ShareAppButton } from './ShareAppButton';
import { SizeLimitBar } from './SizeLimitBar';

function getSendReadyBadges(bytes: number, isAr: boolean): readonly { readonly label: string; readonly ok: boolean }[] {
  const mb = bytes / 1_000_000;
  return [
    { label: isAr ? 'بوابات حكومية (≤ 2 MB)' : 'Gov Portal (≤ 2 MB)', ok: mb <= 2 },
    { label: isAr ? 'Moodle (≤ 5 MB)' : 'Moodle (≤ 5 MB)', ok: mb <= 5 },
    { label: isAr ? 'البريد (≤ 20 MB)' : 'Email (≤ 20 MB)', ok: mb <= 20 },
    { label: isAr ? 'واتساب (≤ 100 MB)' : 'WhatsApp (≤ 100 MB)', ok: mb <= 100 },
  ];
}

/** One line instead of four badges: the strictest limit the file is under. */
function describeWhereItFits(bytes: number, isAr: boolean): string | null {
  if (bytes <= 2_000_000) return isAr ? 'يناسب البوابات (2 MB) والبريد وواتساب' : 'Small enough for portals (2 MB), e-mail and WhatsApp';
  if (bytes <= 20_000_000) return isAr ? 'يناسب البريد وواتساب' : 'Small enough for e-mail and WhatsApp';
  if (bytes <= 100_000_000) return isAr ? 'يناسب واتساب' : 'Small enough for WhatsApp';
  return null;
}

function probeNativeFileShare(mimeType: OutputArtifact['mimeType']): boolean {
  if (inAndroidApp()) return true;
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    const probe = new File([new Uint8Array([0])], `probe${extensionForMime(mimeType)}`, { type: mimeType });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/** On a phone, sending the file on is what most people do next. */
const IS_PHONE = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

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
  readonly onReportProblem: () => void;
  /** Size of the input file, to show "before → after" on PDF results. */
  readonly sourceBytes?: number;
}

export function ResultCard({ result, canCompareBeforeAfter, onOpenBeforeAfter, onOpenQuickViewer, onJumpToFixTool, onContinueWithArtifact, onArtifactDownloaded, onRepeatOnAnotherFile, onStartOver, onReportProblem, sourceBytes }: ResultCardProps) {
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
      if (inAndroidApp()) { await shareInAndroid(file, safeName); return; }
      await navigator.share({ files: [file], title: safeName });
    } catch {
      // User dismissed share sheet
    }
  };

  const cardExtras = (
    <>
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
      <div className="actions-row" style={{ marginBlockStart: 0, alignItems: 'center' }}>
          <label className="checkbox-label" style={{ margin: 0 }}>
            <input type="checkbox" checked={receiptIncludeNames} onChange={(e) => { setReceiptIncludeNames(e.target.checked); }} />
            <span>{isAr ? 'اكتب أسماء الملفات في الإيصال' : 'Write the file names in the receipt'}</span>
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
              downloadBlob(blob, `task-receipt-${result.tool}.md`);
            }}
          >
            🧾 {isAr ? 'تنزيل إيصال المهمة للطباعة' : 'Download a printable receipt'}
          </button>
      </div>
    </>
  );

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
      </header>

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

      {result.redactionPages !== undefined && (
        <div className="alert-banner alert-banner--safe redaction-after" role="status" data-testid="redaction-pages">
          {result.redactionPages.textPages.length > 0 && (
            <span>
              {isAr
                ? `✓ حُذف ما تحت المربعات نهائياً، وبقي باقي النص قابلاً للبحث: الصفحة ${pageList(result.redactionPages.textPages, isAr)}.`
                : `✓ What was under the boxes is deleted for good, and the rest is still searchable: page ${pageList(result.redactionPages.textPages, isAr)}.`}
            </span>
          )}
          {result.redactionPages.picturePages.length > 0 && (
            <span>
              {isAr
                ? `أصبحت صورة، وفيها مربعات سوداء ثابتة: الصفحة ${pageList(result.redactionPages.picturePages, isAr)}.`
                : `Now a picture with the black boxes burned in: page ${pageList(result.redactionPages.picturePages, isAr)}.`}
            </span>
          )}
          {result.redactionPages.removedBookmarks > 0 && (
            <small>
              {isAr
                ? `حُذفت أيضاً إشارات مرجعية قد تكشف النص (${String(result.redactionPages.removedBookmarks)}).`
                : `Bookmarks that could give the text away were removed too (${String(result.redactionPages.removedBookmarks)}).`}
            </small>
          )}
        </div>
      )}

      {result.redactionCheck?.mode === 'remove' && (() => {
        const { report: after, removedCount, picturePages, textPages, stillVisibleOnPages } = result.redactionCheck;
        const pages = pageList(picturePages, isAr);
        return (
          <div className={`alert-banner ${after.leaks.length === 0 && stillVisibleOnPages.length === 0 ? 'alert-banner--safe' : 'alert-banner--notice'} redaction-after`} role="status" data-testid="redaction-after">
            <strong>
              {removedCount === 0
                ? (isAr ? '✓ فُحص الملف: لا نص مخفي تحت المربعات أو في الطبقات' : '✓ Checked: no text hidden under boxes or on layers')
                : after.leaks.length === 0
                  ? (isAr ? `✓ حُذف ${String(removedCount)}، وأُعيد فحص الملف الجديد: لا شيء مخفي فيه` : `✓ ${String(removedCount)} removed. The new file was checked again: nothing hidden in it`)
                  : (isAr ? `✓ حُذف ${String(removedCount)}. وما زال في الملف الجديد:` : `✓ ${String(removedCount)} removed. Still in the new file:`)}
            </strong>
            {after.leaks.map((l) => <span key={l.id}>{describePlace(l, isAr)}: {describeLeak(l, isAr)}</span>)}
            {stillVisibleOnPages.length > 0 && (
              <span>
                {isAr
                  ? `⚠ لكن بعض ما حُذف مكتوب أيضاً دون غطاء في الصفحة ${pageList(stillVisibleOnPages, isAr)}. اطمسه بأداة البحث.`
                  : `⚠ But some of the removed text is also written without a cover on page ${pageList(stillVisibleOnPages, isAr)}. Black it out with “Redact by Search”.`}
              </span>
            )}
            {textPages.length > 0 && (
              <small>
                {isAr
                  ? `حُذف النص المخفي وحده، وباقي الصفحة ما زال نصاً: الصفحة ${pageList(textPages, isAr)}.`
                  : `Only the hidden text was deleted, the rest is still text: page ${pageList(textPages, isAr)}.`}
              </small>
            )}
            {picturePages.length > 0 && (
              <small>
                {isAr
                  ? `أصبحت صورة: الصفحة ${pages}. إن أردت البحث في نصها فاستعمل أداة استخراج النص (OCR).`
                  : `${picturePages.length === 1 ? `Now a picture: page ${pages}. To search its text` : `Now pictures: pages ${pages}. To search their text`} again, use the OCR tool.`}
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
          {report.keptOriginal && <p className="alert-body">{dict.compression.noSavingsNotice}</p>}
        </div>
      )}

      {result.removedPages !== undefined && (
        <p className="alert-body">
          {result.removedPages.length === 0
            ? (isAr ? 'لم يتم العثور على صفحات فارغة.' : 'No blank pages were detected.')
            : (isAr ? `تم حذف ${String(result.removedPages.length)} صفحة فارغة: ${result.removedPages.join(', ')}` : `Removed ${String(result.removedPages.length)} blank page(s): ${result.removedPages.join(', ')}`)}
        </p>
      )}

      {result.pageWork?.scan !== undefined && (
        <ul className="scan-summary">
          {result.pageWork.scan.straightened.length > 0 && <li>{isAr ? 'عُدّل ميل الصفحات: ' : 'Straightened: page '}{result.pageWork.scan.straightened.join(isAr ? '، ' : ', ')}</li>}
          {result.pageWork.scan.turned.length > 0 && <li>{isAr ? 'أُديرت إلى وضعها الصحيح: ' : 'Turned the right way up: page '}{result.pageWork.scan.turned.join(isAr ? '، ' : ', ')}</li>}
          {result.pageWork.scan.untouched.length > 0 && <li>{isAr ? 'بقيت كما هي لأنها ليست صوراً ممسوحة: ' : 'Left as they were, because they are not scans: page '}{result.pageWork.scan.untouched.join(isAr ? '، ' : ', ')}</li>}
        </ul>
      )}

      {result.editText?.mode === 'write' && <EditTextSummary result={result.editText} isAr={isAr} />}
      {result.direction?.mode === 'fix' && (
        <ul className="scan-summary">
          {result.direction.fixedCount > 0 && <li>{isAr ? `أُعيد إلى مكانه: ${String(result.direction.fixedCount)}. الحروف والخطوط كما هي.` : `Put back in place: ${String(result.direction.fixedCount)}. Letters and fonts are the same.`}</li>}
          {result.direction.newWords > 0 && <li>{isAr ? `كلمات أو سطور كُتبت من جديد: ${String(result.direction.newWords)}` : `Words or lines written again: ${String(result.direction.newWords)}`}</li>}
          {result.direction.fixedCount + result.direction.newWords > 0 && <li>{isAr ? 'يبقى النص قابلاً للبحث والنسخ.' : 'The text can still be searched and copied.'}</li>}
        </ul>
      )}
      {result.direction?.mode === 'fix' && <LeftAsItWas direction={result.direction} isAr={isAr} {...(onJumpToFixTool !== undefined ? { onJumpToFixTool } : {})} />}
      {result.direction?.mode === 'fix' && result.artifacts[0] !== undefined && <ArabicScoreAfter before={result.direction.scoreBefore} buffer={result.artifacts[0].buffer} />}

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
          {diff.pages.some((p) => (p.changedTextSnippets?.length ?? 0) > 0) && (
            <div className="storage-explain-box" style={{ marginBlockStart: '0.5rem' }}>
              <strong>📝 {isAr ? 'الفروقات النصية المكتشفة:' : 'Detected Text Changes:'}</strong>
              <ul className="doc-list" style={{ marginBlockStart: '0.3rem' }}>
                {diff.pages
                  .filter((p) => (p.changedTextSnippets?.length ?? 0) > 0)
                  .slice(0, 8)
                  .map((p) => (
                    <li key={`tdiff-${String(p.pageNumber)}`} style={{ fontSize: 'var(--text-xs)' }}>
                      <strong>{isAr ? `ص ${String(p.pageNumber)}:` : `Page ${String(p.pageNumber)}:`}</strong>{' '}
                      {(p.changedTextSnippets ?? []).join(' · ')}
                    </li>
                  ))}
              </ul>
            </div>
          )}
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

      {result.artifacts.length > 1 && result.artifacts.length <= 20 && shareSupportByIdx.every(Boolean) && !inAndroidApp() && (
        <button
          type="button"
          className="btn btn--primary result-share-all"
          disabled={(result.redactionReport?.missedTerms.length ?? 0) > 0 && !partialRedactionConfirmed}
          onClick={() => {
            const files = result.artifacts.map((a, i) => new File([a.buffer], sanitizeFileName(customNames[i] ?? a.fileName, extensionForMime(a.mimeType)), { type: a.mimeType }));
            navigator.share({ files }).catch(() => { /* closed without sharing */ });
          }}
        >
          <Icon name="share" size={18} /> {isAr ? `أرسل الملفات كلها (${String(result.artifacts.length)})` : `Send all files (${String(result.artifacts.length)})`}
        </button>
      )}
      {result.artifacts.map((artifact, idx) => {
        const safeFinalName = sanitizeFileName(customNames[idx] ?? artifact.fileName, extensionForMime(artifact.mimeType));
        const isPdf = artifact.mimeType === 'application/pdf';
        const badges = getSendReadyBadges(artifact.byteLength, isAr);
        // The size before, when one file went in and one PDF came out.
        const before = result.artifacts.length === 1 ? (report?.originalBytes ?? (isPdf && sourceBytes !== undefined && sourceBytes > 0 ? sourceBytes : undefined)) : undefined;
        const changePct = before === undefined ? 0 : Math.round(((artifact.byteLength - before) / before) * 100);
        const fits = describeWhereItFits(artifact.byteLength, isAr);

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
                  <strong className="result-hero-name" title={safeFinalName} dir="auto">{safeFinalName}</strong>
                  <div className="result-size-change tabular-num" data-testid="result-size-change">
                    {before !== undefined && before !== artifact.byteLength ? (
                      <>
                        <bdi>{formatBytes(before)}</bdi> <span aria-label={isAr ? 'أصبح' : 'became'}>{isAr ? '←' : '→'}</span> <strong><bdi>{formatBytes(artifact.byteLength)}</bdi></strong>{' '}
                        <span className={changePct <= 0 ? 'result-size-change__down' : 'result-size-change__up'} dir="ltr">({changePct <= 0 ? '−' : '+'}{String(Math.abs(changePct))}%)</span>
                      </>
                    ) : (
                      <bdi>{formatBytes(artifact.byteLength)}</bdi>
                    )}
                    {!isPdf && <> · {extensionForMime(artifact.mimeType).slice(1).toUpperCase()}</>}
                  </div>
                  {report !== undefined && fits !== null && <div className="field-hint" style={{ margin: 0 }}>✓ {fits}</div>}
                </div>
              </div>
            </div>
            {/* Three choices. Everything else waits under "More options". */}
            <div className="result-primary-actions">
              {IS_PHONE && shareSupportByIdx[idx] === true && (
                <button type="button" className="btn btn--primary result-share-btn" disabled={(result.redactionReport?.missedTerms.length ?? 0) > 0 && !partialRedactionConfirmed} onClick={() => { void handleShare(artifact, safeFinalName); }}>
                  <Icon name="share" size={20} /> {isAr ? 'أرسل عبر واتساب أو البريد…' : 'Send by WhatsApp or email…'}
                </button>
              )}
              <button
                type="button"
                className={`btn ${IS_PHONE && shareSupportByIdx[idx] === true ? '' : 'btn--primary '}result-download-btn`}
                disabled={(result.redactionReport?.missedTerms.length ?? 0) > 0 && !partialRedactionConfirmed}
                onClick={() => { triggerArtifactDownload({ ...artifact, fileName: safeFinalName }); setDownloadedItem({ index: idx, fileName: safeFinalName }); onArtifactDownloaded?.(safeFinalName); }}
              >
                <Icon name="download" size={18} /> {dict.actions.download}
              </button>
              {!IS_PHONE && shareSupportByIdx[idx] === true && (
                <button type="button" className="btn" disabled={(result.redactionReport?.missedTerms.length ?? 0) > 0 && !partialRedactionConfirmed} onClick={() => { void handleShare(artifact, safeFinalName); }}>
                  <Icon name="share" size={17} /> {isAr ? 'مشاركة' : 'Share'}
                </button>
              )}
              {isPdf && (
                <button type="button" className="btn" onClick={() => { onContinueWithArtifact(safeFinalName, artifact.buffer, 'replace'); }}>
                  {isAr ? '←' : '→'} {isAr ? 'متابعة بأداة أخرى' : 'Continue with another tool'}
                </button>
              )}
            </div>

            <details className="result-more-menu">
              <summary>{isAr ? 'خيارات أخرى' : 'More options'}</summary>
              <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
                <div className="actions-row" style={{ marginBlockStart: 0 }}>
                  {canChoosePlace() && (
                    <button
                      type="button"
                      className="btn btn--sm"
                      disabled={(result.redactionReport?.missedTerms.length ?? 0) > 0 && !partialRedactionConfirmed}
                      onClick={() => {
                        void saveArtifactAs({ ...artifact, fileName: safeFinalName })
                          .then((name) => { if (name !== null) { setDownloadedItem({ index: idx, fileName: name }); onArtifactDownloaded?.(name); } })
                          .catch(() => { triggerArtifactDownload({ ...artifact, fileName: safeFinalName }); });
                      }}
                    >
                      <Icon name="download" size={15} /> {isAr ? 'حفظ باسم…' : 'Save as…'}
                    </button>
                  )}
                  {isPdf && (
                    <button type="button" className="btn btn--sm" onClick={() => { onOpenQuickViewer(safeFinalName, artifact.buffer); }}>
                      <Icon name="eye" size={15} /> {isAr ? 'معاينة' : 'Preview'}
                    </button>
                  )}
                  {isPdf && canCompareBeforeAfter && (
                    <button type="button" className="btn btn--sm" onClick={() => { onOpenBeforeAfter(artifact.buffer); }}>
                      ◧ {isAr ? 'قبل ↔ بعد' : 'Before ↔ After'}
                    </button>
                  )}
                  {onRepeatOnAnotherFile !== undefined && (
                    <button type="button" className="btn btn--sm" onClick={onRepeatOnAnotherFile}>
                      ↻ {isAr ? 'كرّر على ملف آخر' : 'Do the same to another file'}
                    </button>
                  )}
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
                </div>
                {isPdf && (
                  <div className="next-best-step-bar" role="region" aria-label={isAr ? 'الخطوة التالية المقترحة' : 'Suggested next steps'}>
                    <span className="field-hint" style={{ margin: 0, fontWeight: 700 }}>{isAr ? 'الخطوة التالية:' : 'Next step:'}</span>
                    {getNextBestStepChains(result.tool).map((step) => (
                      <button
                        key={`next-${step.targetTool}`}
                        type="button"
                        className="chip-pill"
                        onClick={() => { onContinueWithArtifact(safeFinalName, artifact.buffer, 'replace', step.targetTool); }}
                      >
                        {isAr ? step.labelAr : step.labelEn}
                      </button>
                    ))}
                  </div>
                )}
                <label className="field">
                  <span>{isAr ? 'إعادة تسمية الملف قبل التنزيل' : 'Rename file before download'}</span>
                  <input type="text" className="text-input" value={customNames[idx] ?? artifact.fileName} onChange={(e) => { setCustomNames((prev) => ({ ...prev, [idx]: e.target.value })); }} />
                </label>
                <div className="chips-scroll-row" aria-label={isAr ? 'إضافات سريعة لاسم الملف' : 'Quick additions to the file name'}>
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
                {report !== undefined && !report.keptOriginal && (
                  <SizeLimitBar originalBytes={report.originalBytes} resultBytes={report.compressedBytes} limitBytes={report.targetBytes ?? 5_000_000} />
                )}
                {isPdf && (
                  <div className="send-badges">
                    {badges.map((b) => (
                      <span key={b.label} className={b.ok ? 'send-badge send-badge--ok' : 'send-badge send-badge--over'}>
                        {b.ok ? '✓' : '×'} {b.label}
                      </span>
                    ))}
                  </div>
                )}
                {result.artifacts.length === 1 && cardExtras}
                <p className="field-hint" style={{ margin: 0 }}>
                  🔒 {isAr ? `نُفّذ على جهازك خلال ${(result.durationMs / 1000).toFixed(1)} ثانية` : `Done on your device in ${(result.durationMs / 1000).toFixed(1)} s`}
                </p>
              </div>
            </details>
          </div>
        );
      })}

      {downloadedItem !== null && (
        <div className="alert-banner alert-banner--info" style={{ marginBlockStart: '0.85rem', flexDirection: 'column', alignItems: 'stretch' }} role="status">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span>
              ✓ {inAndroidApp()
                ? (isAr ? `يُحفظ «${downloadedItem.fileName}» في مجلد التنزيلات على هاتفك.` : `“${downloadedItem.fileName}” goes to the Downloads folder on your phone.`)
                : isAr
                ? `طُلب تنزيل "${downloadedItem.fileName}" من المتصفح. إذا ألغيت الحفظ أو لم تجده، تبقى النتيجة جاهزة أعلاه.`
                : `Download requested for "${downloadedItem.fileName}". If you cancelled saving, your output remains ready above.`}
            </span>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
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
                {!inAndroidApp() && (
                  <small className="field-hint" style={{ margin: 0 }}>
                    📁 {isAr ? locHint.hintAr : locHint.hintEn} — {isAr ? 'ملاحظة: إغلاق هذه الصفحة سيحذف النسخة المؤقتة من الذاكرة.' : 'Note: closing this tab discards the in-memory copy until saved.'}
                  </small>
                )}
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

      {result.artifacts.length !== 1 && (
        <details className="result-more-menu" style={{ marginBlockStart: '0.65rem' }}>
          <summary>{isAr ? 'خيارات أخرى للنتيجة كلها' : 'More options for the whole result'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.45rem' }}>{cardExtras}</div>
        </details>
      )}

      {downloadedItem !== null && (
        <div className="feedback-row" role="group" aria-label={isAr ? 'هل نجحت النتيجة؟' : 'Did it work?'}>
          {feedbackGiven === null && (
            <>
              <span>{isAr ? 'هل خرج الملف كما تريد؟' : 'Did the file come out right?'}</span>
              <button type="button" className="btn btn--sm" onClick={() => { recordLocalFeedback(result.tool, true); setFeedbackGiven('yes'); }}>{isAr ? 'نعم' : 'Yes'}</button>
              <button type="button" className="btn btn--sm" onClick={() => { recordLocalFeedback(result.tool, false); setFeedbackGiven('no'); }}>{isAr ? 'لا' : 'No'}</button>
              <small className="field-hint">{isAr ? 'لا تُرسل إجابتك إلى أي مكان.' : 'Your answer is not sent anywhere.'}</small>
            </>
          )}
          {feedbackGiven === 'yes' && (
            <>
              <span>{isAr ? 'سعيدون بذلك. نحن لا نتتبع أحداً، فلا يعرف الناس عنا إلا منك.' : 'Good to hear. We track nobody, so people only find us through you.'}</span>
              <ShareAppButton />
            </>
          )}
          {feedbackGiven === 'no' && (
            <>
              <span>{isAr ? 'نأسف لذلك. أخبرنا بما حدث، وسترى كل كلمة قبل إرسالها.' : 'Sorry about that. Tell us what went wrong: you see every word before it is sent.'}</span>
              <button type="button" className="btn btn--sm" onClick={onReportProblem}>{isAr ? 'اكتب لنا' : 'Tell us'}</button>
            </>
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
