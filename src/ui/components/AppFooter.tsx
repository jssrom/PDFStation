import { useEffect, useRef, useState } from 'react';
import { buildPrivateProblemReportDraft } from '@core/utils/issueReportUrl';
import { getLocalIsoDate } from '@core/utils/securityUtils';
import { loadUsabilityTrials, saveUsabilityTrials, summarizeUsabilityTrials, type FirstUseTrialRecord } from '@core/utils/workspaceUxUtils';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';
import { BrandLogo } from './BrandLogo';
import { InstallButton } from './InstallButton';
import { ShareAppButton } from './ShareAppButton';
import { NumberInput } from './NumberInput';

export interface AppFooterProps {
  readonly appVersion: string;
  readonly activeTool: string;
  readonly lastError: string | null;
  readonly lastStage?: string | null;
  readonly approxFileBytes?: number;
  /** Goes up when another part of the page asks for the report window. */
  readonly reportRequests?: number;
}

export function AppFooter({
  appVersion,
  activeTool,
  lastError,
  lastStage = null,
  approxFileBytes = 0,
  reportRequests = 0,
}: AppFooterProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [aboutOpen, setAboutOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  useEffect(() => { if (reportRequests > 0) setReportOpen(true); }, [reportRequests]);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(false);
  const [includeLocalFeedback, setIncludeLocalFeedback] = useState(false);
  const [diagCopied, setDiagCopied] = useState(false);
  const [usabilityTrials, setUsabilityTrials] = useState<readonly FirstUseTrialRecord[]>(loadUsabilityTrials);
  const [trialNote, setTrialNote] = useState('');
  const [trialFirstTry, setTrialFirstTry] = useState(true);
  const [trialFoundOutput, setTrialFoundOutput] = useState(true);
  const [trialBacktracks, setTrialBacktracks] = useState(0);
  const aboutRef = useRef<HTMLDivElement | null>(null);
  const reportRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(aboutOpen, () => { setAboutOpen(false); }, aboutRef);
  useModalA11y(reportOpen, () => { setReportOpen(false); }, reportRef);

  const reportDraft = buildPrivateProblemReportDraft({
    appVersion,
    toolId: activeTool,
    locale,
    ...(lastError !== null ? { errorSummary: lastError } : {}),
    ...(lastStage !== null ? { failureStage: lastStage } : {}),
    ...(approxFileBytes > 0 ? { approxFileBytes } : {}),
    includeDiagnostics,
    includeLocalFeedback,
  });

  return (
    <>
      <footer className="app-footer">
        <div className="brand-lockup">
          <BrandLogo size={22} />
          <span>
            <strong>{isAr ? 'محطة PDF' : 'PDF Station'}</strong> · v{appVersion}
          </span>
        </div>

        <nav className="app-footer-links" aria-label={isAr ? 'روابط التطبيق' : 'App links'}>
          <button type="button" className="btn btn--sm" onClick={() => { setAboutOpen(true); }}>
            {isAr ? 'عن التطبيق والخصوصية' : 'About & Privacy'}
          </button>
          <InstallButton />
          <ShareAppButton />
          <button type="button" className="btn btn--sm" onClick={() => { setReportOpen(true); }}>
            {isAr ? 'الإبلاغ عن مشكلة (بخصوصية)' : 'Report a Problem'}
          </button>
          <a href="https://github.com/jssrom/PDFStation" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          <a href="https://github.com/jssrom/PDFStation/blob/main/SECURITY.md" target="_blank" rel="noopener noreferrer">
            {isAr ? 'الأمان' : 'Security'}
          </a>
        </nav>
      </footer>

      {aboutOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'عن محطة PDF' : 'About PDF Station'}
          onClick={() => { setAboutOpen(false); }}
        >
          <div ref={aboutRef} className="modal-card" onClick={(e) => { e.stopPropagation(); }}>
            <header className="modal-header">
              <div className="brand-lockup">
                <BrandLogo size={26} />
                <strong>{isAr ? 'كيف تبقى ملفاتك على جهازك؟' : 'How Your Files Stay on Your Device'}</strong>
              </div>
              <button type="button" className="icon-btn" onClick={() => { setAboutOpen(false); }} aria-label="Close">×</button>
            </header>

            <div className="tool-panel">
              <p style={{ margin: 0 }}>
                {isAr
                  ? 'تعمل محطة PDF (PDF Station) بالكامل داخل ذاكرة متصفحك باستخدام WebAssembly (MuPDF) وـ pdf-lib وـ PDF.js. لا يوجد خادم خلفي ولا قاعدة بيانات ولا رفع لأي ملف.'
                  : 'PDF Station runs entirely inside your browser using WebAssembly (MuPDF), pdf-lib, and PDF.js. There is no backend server, no database, and zero file uploads.'}
              </p>
              <ul style={{ margin: 0, paddingInlineStart: '1.25rem' }}>
                <li>{isAr ? 'يعمل في وضع الطيران بعد الزيارة الأولى عبر ذاكرة التطبيق (PWA).' : 'Works in airplane mode after your first visit via the local PWA cache.'}</li>
                <li>{isAr ? 'تخزين المسودات معطّل افتراضياً لحماية الأجهزة المشتركة، وتُمسح الملفات المؤقتة تلقائياً.' : 'Draft backup is off by default for shared computers, and temporary files purge automatically.'}</li>
                <li>{isAr ? <>مفتوح المصدر: شفرتنا بترخيص MIT، ومكتبة MuPDF بداخله بترخيص AGPL-3.0. <a href="https://github.com/jssrom/PDFStation" target="_blank" rel="noopener noreferrer">الشفرة كاملة على GitHub</a>.</> : <>Open source: our code is under the MIT licence, and MuPDF inside it is under the AGPL-3.0. <a href="https://github.com/jssrom/PDFStation" target="_blank" rel="noopener noreferrer">All of the code is on GitHub</a>.</>}</li>
              </ul>
              <details className="result-more-menu">
                <summary>{isAr ? `🧪 سجل اختبار أول استخدام المحلي (${String(usabilityTrials.length)}/5 مستخدمين — دون أي محتوى ملفات)` : `🧪 Local First-Use Usability Log (${String(usabilityTrials.length)}/5 trials — zero file data)`}</summary>
                <div className="tool-panel" style={{ marginBlockStart: '0.45rem' }}>
                  {(() => {
                    const summary = summarizeUsabilityTrials(usabilityTrials);
                    return summary.trialCount > 0 ? (
                      <p className="field-hint text-safe" style={{ margin: 0 }}>
                        {isAr
                          ? `النجاح من أول محاولة: ${String(summary.firstTrySuccessRatePct)}% · متوسط الرجوع لأداة أخرى: ${String(summary.avgBacktracks)} · العثور على النتيجة: ${String(summary.foundOutputRatePct)}%`
                          : `1st-try completion: ${String(summary.firstTrySuccessRatePct)}% · Avg tool backtracks: ${String(summary.avgBacktracks)} · Found saved file: ${String(summary.foundOutputRatePct)}%`}
                      </p>
                    ) : null;
                  })()}
                  <div className="form-grid">
                    <label className="checkbox-label"><input type="checkbox" checked={trialFirstTry} onChange={(e) => { setTrialFirstTry(e.target.checked); }} /><span>{isAr ? 'أنهى المهمة من أول محاولة' : 'Completed on 1st try'}</span></label>
                    <label className="checkbox-label"><input type="checkbox" checked={trialFoundOutput} onChange={(e) => { setTrialFoundOutput(e.target.checked); }} /><span>{isAr ? 'عثر على النسخة المحفوظة' : 'Found saved file'}</span></label>
                    <label className="field"><span>{isAr ? 'عدد مرات الرجوع' : 'Tool backtracks'}</span><NumberInput min={0} max={20} className="text-input" value={trialBacktracks} onChange={(e) => { setTrialBacktracks(Math.max(0, Number(e.target.value) || 0)); }} /></label>
                  </div>
                  <div className="actions-row" style={{ marginBlockStart: 0 }}>
                    <input type="text" className="text-input" style={{ flex: 1 }} value={trialNote} onChange={(e) => { setTrialNote(e.target.value); }} placeholder={isAr ? 'أين توقف المستخدم؟ (اختياري)' : 'Where did user pause? (optional)'} />
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => {
                        const next = [
                          ...usabilityTrials,
                          {
                            participantLabel: `User ${String(usabilityTrials.length + 1)}`,
                            completedFirstTry: trialFirstTry,
                            toolBacktrackCount: trialBacktracks,
                            foundSavedOutput: trialFoundOutput,
                            stopPointNote: trialNote.trim(),
                            recordedAtIso: getLocalIsoDate(),
                          },
                        ];
                        saveUsabilityTrials(next);
                        setUsabilityTrials(next);
                        setTrialNote('');
                      }}
                    >
                      + {isAr ? 'تسجيل ملاحظة' : 'Log Trial'}
                    </button>
                  </div>
                </div>
              </details>
              <div className="actions-row" style={{ marginBlockStart: '0.5rem' }}>
                <button type="button" className="btn btn--sm" onClick={() => { setAboutOpen(false); setReportOpen(true); }}>
                  {isAr ? 'مراجعة مسودة الإبلاغ عن مشكلة' : 'Review Problem Report Draft'}
                </button>
                <button type="button" className="btn btn--primary btn--sm" onClick={() => { setAboutOpen(false); }}>
                  {isAr ? 'إغلاق' : 'Close'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {reportOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'مسودة الإبلاغ عن مشكلة' : 'Private Problem Report Draft'}
          onClick={() => { setReportOpen(false); }}
        >
          <div ref={reportRef} className="modal-card" onClick={(e) => { e.stopPropagation(); }}>
            <header className="modal-header">
              <strong>🛡 {isAr ? 'مراجعة مسودة الإبلاغ قبل الفتح في GitHub' : 'Review Private Report Draft Before Opening GitHub'}</strong>
              <button type="button" className="icon-btn" onClick={() => { setReportOpen(false); }} aria-label="Close">×</button>
            </header>
            <div className="tool-panel">
              <p className="field-hint" style={{ margin: 0 }}>
                {isAr
                  ? 'لا يتم إرسال أي ملفات أو أسماء ملفات افتراضياً — يقتصر البلاغ على الإصدار واسم الأداة ورمز الخطأ العام فقط.'
                  : 'Zero files or filenames are included by default — only app version, active tool ID, locale, and a generic error code.'}
              </p>
              <label className="checkbox-label">
                <input type="checkbox" checked={includeDiagnostics} onChange={(e) => { setIncludeDiagnostics(e.target.checked); }} />
                <span>{isAr ? 'تضمين اسم المتصفح وملخص الخطأ بعد تنقيح أسماء الملفات (اختياري)' : 'Opt in: include browser user-agent & filename-scrubbed error summary'}</span>
              </label>
              <label className="checkbox-label">
                <input type="checkbox" checked={includeLocalFeedback} onChange={(e) => { setIncludeLocalFeedback(e.target.checked); }} />
                <span>{isAr ? 'تضمين عدّاد التقييم المحلي لهذه الأداة (اختياري)' : 'Opt in: include local thumbs-up/down rating counts for this tool'}</span>
              </label>
              <label className="field">
                <span>{isAr ? 'المسودة الكاملة التي ستُفتح في GitHub:' : 'Exact draft that will open in GitHub:'}</span>
                <textarea readOnly dir="ltr" className="text-input" rows={8} value={`${reportDraft.title}\n\n${reportDraft.body}`} />
              </label>
              <div className="actions-row" style={{ marginBlockStart: 0 }}>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(`${reportDraft.title}

${reportDraft.body}`).then(() => {
                      setDiagCopied(true);
                      window.setTimeout(() => { setDiagCopied(false); }, 2500);
                    });
                  }}
                >
                  📋 {diagCopied ? (isAr ? '✓ تم نسخ التقرير محلياً' : '✓ Copied locally') : (isAr ? 'نسخ التقرير محلياً (دون فتح رابط خارجي)' : 'Copy Diagnostic Locally')}
                </button>
                <a href={reportDraft.url} target="_blank" rel="noopener noreferrer" className="btn btn--sm">
                  {isAr ? 'فتح المسودة في GitHub' : 'Open Draft in GitHub'}
                </a>
                <button type="button" className="btn btn--sm" onClick={() => { setReportOpen(false); }}>
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
