import type { ReactNode } from 'react';
import { useI18n } from '@i18n/I18nProvider';

export interface SecondaryToolsGroupProps {
  readonly count: number;
  readonly children: ReactNode;
}

/**
 * Suggestion #4: Folds secondary sub-workflows behind one compact expander so the default
 * screen shows only the 2–4 controls needed for the main task.
 */
export function SecondaryToolsGroup({ count, children }: SecondaryToolsGroupProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  return (
    <details className="secondary-tools-group">
      <summary>
        <span>🧰 {isAr ? `أدوات إضافية لهذه المهمة (${String(count)})` : `More tools for this task (${String(count)})`}</span>
      </summary>
      <div className="secondary-tools-body">
        {children}
      </div>
    </details>
  );
}
