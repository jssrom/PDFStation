import { useRef, useState } from 'react';
import { buildPrivateProblemReportUrl } from '@core/utils/issueReportUrl';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';
import { BrandLogo } from './BrandLogo';

export interface AppFooterProps {
  readonly appVersion: string;
  readonly activeTool: string;
  readonly lastError: string | null;
  readonly onOpenStyleGuide: () => void;
}

export function AppFooter({
  appVersion,
  activeTool,
  lastError,
  onOpenStyleGuide,
}: AppFooterProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [aboutOpen, setAboutOpen] = useState(false);
  const modalRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(aboutOpen, () => { setAboutOpen(false); }, modalRef);

  const reportUrl = buildPrivateProblemReportUrl({
    appVersion,
    toolId: activeTool,
    locale,
    ...(lastError !== null ? { errorSummary: lastError } : {}),
  });

  return (
    <>
      <footer className="app-footer">
        <div className="brand-lockup">
          <BrandLogo size={22} />
          <span>
            <strong>{isAr ? 'استوديو PDF' : 'PDF Studio'}</strong> · v{appVersion} · MIT License
          </span>
        </div>

        <nav className="app-footer-links" aria-label={isAr ? 'روابط التطبيق' : 'App links'}>
          <button type="button" className="btn btn--sm" onClick={() => { setAboutOpen(true); }}>
            {isAr ? 'عن التطبيق والخصوصية' : 'About & Privacy'}
          </button>
          <a href={reportUrl} target="_blank" rel="noopener noreferrer" className="btn btn--sm">
            {isAr ? 'الإبلاغ عن مشكلة (بخصوصية)' : 'Report a Problem'}
          </a>
          <a
            href="https://github.com/jssrom/PDFToolbox-WASM"
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub
          </a>
          <a
            href="https://github.com/jssrom/PDFToolbox-WASM/blob/main/SECURITY.md"
            target="_blank"
            rel="noopener noreferrer"
          >
            {isAr ? 'الأمان' : 'Security'}
          </a>
          <button type="button" className="btn btn--sm" onClick={onOpenStyleGuide}>
            {isAr ? 'دليل التصميم' : 'Style Guide'}
          </button>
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
          <div ref={modalRef} className="modal-card" onClick={(e) => { e.stopPropagation(); }}>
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
                <li>{isAr ? 'تخزين المسودات معطّل افتراضياً لحماية الأجهزة المشتركة، ويمكن مسح كل شيء بزر المسح الفوري.' : 'Draft backup is off by default for shared computers, with 2-step Panic Clear.'}</li>
                <li>{isAr ? 'مفتوح المصدر بالكامل بترخيص MIT وقابل للمراجعة على GitHub.' : '100% open source under the MIT License and auditable on GitHub.'}</li>
              </ul>
              <div className="actions-row" style={{ marginBlockStart: '0.5rem' }}>
                <a href={reportUrl} target="_blank" rel="noopener noreferrer" className="btn btn--sm">
                  {isAr ? 'الإبلاغ عن مشكلة (دون إرسال أي ملف)' : 'Report a Problem (No Files Sent)'}
                </a>
                <button type="button" className="btn btn--primary btn--sm" onClick={() => { setAboutOpen(false); }}>
                  {isAr ? 'إغلاق' : 'Close'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
