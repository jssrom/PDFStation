import { useRef, useState } from 'react';
import { buildPrivateProblemReportDraft } from '@core/utils/issueReportUrl';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';
import { BrandLogo } from './BrandLogo';

export interface AppFooterProps {
  readonly appVersion: string;
  readonly activeTool: string;
  readonly lastError: string | null;
}

export function AppFooter({
  appVersion,
  activeTool,
  lastError,
}: AppFooterProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [aboutOpen, setAboutOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(false);
  const [includeLocalFeedback, setIncludeLocalFeedback] = useState(false);
  const aboutRef = useRef<HTMLDivElement | null>(null);
  const reportRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(aboutOpen, () => { setAboutOpen(false); }, aboutRef);
  useModalA11y(reportOpen, () => { setReportOpen(false); }, reportRef);

  const reportDraft = buildPrivateProblemReportDraft({
    appVersion,
    toolId: activeTool,
    locale,
    ...(lastError !== null ? { errorSummary: lastError } : {}),
    includeDiagnostics,
    includeLocalFeedback,
  });

  return (
    <>
      <footer className="app-footer">
        <div className="brand-lockup">
          <BrandLogo size={22} />
          <span>
            <strong>{isAr ? 'استوديو PDF' : 'PDF Studio'}</strong> · v{appVersion} · MIT (App) + AGPL-3.0 (MuPDF WASM)
          </span>
        </div>

        <nav className="app-footer-links" aria-label={isAr ? 'روابط التطبيق' : 'App links'}>
          <button type="button" className="btn btn--sm" onClick={() => { setAboutOpen(true); }}>
            {isAr ? 'عن التطبيق والخصوصية' : 'About & Privacy'}
          </button>
          <button type="button" className="btn btn--sm" onClick={() => { setReportOpen(true); }}>
            {isAr ? 'الإبلاغ عن مشكلة (بخصوصية)' : 'Report a Problem'}
          </button>
          <a href="https://github.com/jssrom/PDFToolbox-WASM" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          <a href="https://github.com/jssrom/PDFToolbox-WASM/blob/main/SECURITY.md" target="_blank" rel="noopener noreferrer">
            {isAr ? 'الأمان' : 'Security'}
          </a>
        </nav>
      </footer>

      {aboutOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'عن استوديو PDF' : 'About PDF Studio'}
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
                  ? 'يعمل استوديو PDF (PDFToolbox-WASM) بالكامل داخل ذاكرة متصفحك باستخدام WebAssembly (MuPDF) وـ pdf-lib وـ PDF.js. لا يوجد خادم خلفي ولا قاعدة بيانات ولا رفع لأي ملف.'
                  : 'PDF Studio (PDFToolbox-WASM) runs entirely inside your browser using WebAssembly (MuPDF), pdf-lib, and PDF.js. There is no backend server, no database, and zero file uploads.'}
              </p>
              <ul style={{ margin: 0, paddingInlineStart: '1.25rem' }}>
                <li>{isAr ? 'يعمل في وضع الطيران بعد الزيارة الأولى عبر ذاكرة التطبيق (PWA).' : 'Works in airplane mode after your first visit via the local PWA cache.'}</li>
                <li>{isAr ? 'تخزين المسودات معطّل افتراضياً لحماية الأجهزة المشتركة، وتُمسح الملفات المؤقتة تلقائياً.' : 'Draft backup is off by default for shared computers, and temporary files purge automatically.'}</li>
                <li>{isAr ? 'مفتوح المصدر بالكامل بترخيص MIT وقابل للمراجعة على GitHub.' : '100% open source under the MIT License and auditable on GitHub.'}</li>
              </ul>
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
                <a href={reportDraft.url} target="_blank" rel="noopener noreferrer" className="btn btn--primary btn--sm">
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
