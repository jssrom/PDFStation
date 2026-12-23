import { useState } from 'react';
import { PUBLIC_ADDRESS, inAndroidApp } from '@pwa/androidApp';
import { useI18n } from '@i18n/I18nProvider';
import { Icon } from './Icon';

/** Sends the address of the app, never a file. Computers without a share window copy the link. */
export function ShareAppButton({ className = 'btn btn--sm' }: { readonly className?: string }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [copied, setCopied] = useState(false);
  const share = async (): Promise<void> => {
    const url = `${inAndroidApp() ? PUBLIC_ADDRESS : `${window.location.origin}${import.meta.env.BASE_URL}`}${isAr ? 'ar/' : 'en/'}`;
    const text = isAr ? 'أدوات PDF مجانية تعمل على جهازك دون رفع ملفاتك' : 'Free PDF tools that work on your device, without uploading your files';
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title: 'PDF Station', text, url }); } catch { /* closed without sharing */ }
      return;
    }
    await navigator.clipboard.writeText(url);
    setCopied(true);
    window.setTimeout(() => { setCopied(false); }, 2500);
  };
  return (
    <button type="button" className={className} onClick={() => { void share(); }}>
      <Icon name={copied ? 'check' : 'share'} size={16} />{' '}
      <span aria-live="polite">{copied ? (isAr ? 'نُسخ الرابط' : 'Link copied') : (isAr ? 'أخبر صديقاً عن محطة PDF' : 'Tell a friend about PDF Station')}</span>
    </button>
  );
}
