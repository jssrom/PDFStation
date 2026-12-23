import { useRef, useState, useSyncExternalStore } from 'react';
import { askToInstall, installWay, onInstallChange } from '@pwa/installPrompt';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';
import { Icon } from './Icon';

/** "Install the app": one tap on Android and computers, three written steps on iPhones. */
export function InstallButton({ className = 'btn btn--sm' }: { readonly className?: string }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const way = useSyncExternalStore(onInstallChange, installWay, () => 'none' as const);
  const [stepsOpen, setStepsOpen] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(stepsOpen, () => { setStepsOpen(false); }, cardRef);
  if (way === 'none') return null;
  const title = isAr ? 'ثبّت التطبيق' : 'Install the app';
  return (
    <>
      <button type="button" className={className} onClick={() => { if (way === 'prompt') void askToInstall(); else setStepsOpen(true); }}>
        <Icon name="download" size={16} /> {title}
      </button>
      {stepsOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={() => { setStepsOpen(false); }}>
          <div ref={cardRef} className="modal-card" onClick={(e) => { e.stopPropagation(); }}>
            <header className="modal-header">
              <strong>{isAr ? 'أضف محطة PDF إلى شاشتك' : 'Put PDF Station on your Home Screen'}</strong>
              <button type="button" className="icon-btn" aria-label={isAr ? 'إغلاق' : 'Close'} onClick={() => { setStepsOpen(false); }}><Icon name="close" size={18} /></button>
            </header>
            <ol className="install-steps">
              <li>{isAr ? <>اضغط زر <b>المشاركة</b> في المتصفح (مربع يخرج منه سهم إلى الأعلى).</> : <>Tap <b>Share</b> in the browser (a square with an arrow pointing up).</>}</li>
              <li>{isAr ? <>انزل في القائمة واختر <b>إضافة إلى الشاشة الرئيسية</b>.</> : <>Scroll down the list and choose <b>Add to Home Screen</b>.</>}</li>
              <li>{isAr ? <>اضغط <b>إضافة</b>. يعمل التطبيق بعدها دون إنترنت أيضاً.</> : <>Tap <b>Add</b>. After that the app also works without internet.</>}</li>
            </ol>
          </div>
        </div>
      )}
    </>
  );
}
