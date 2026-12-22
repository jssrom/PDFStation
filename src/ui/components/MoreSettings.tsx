import type { ReactNode } from 'react';
import { useI18n } from '@i18n/I18nProvider';

/** Settings most people never change, folded so the usual ones stand out. */
export function MoreSettings({ children }: { readonly children: ReactNode }) {
  const { locale } = useI18n();
  return (
    <details className="more-settings">
      <summary>{locale === 'ar' ? 'خيارات أخرى' : 'More options'}</summary>
      <div className="more-settings-body">{children}</div>
    </details>
  );
}
