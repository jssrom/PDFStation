import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';

export interface EmptyStateIllustrationProps {
  readonly activeTool: ActiveWorkspaceTool;
}

export function EmptyStateIllustration({ activeTool }: EmptyStateIllustrationProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const needsTwo = activeTool === 'visual-diff' || activeTool === 'replace-page' || activeTool === 'collate-duplex';
  const isImages = activeTool === 'images-to-pdf';

  if (needsTwo) {
    return (
      <div className="empty-illus" aria-hidden="true">
        <svg width="88" height="44" viewBox="0 0 88 44" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="6" y="4" width="28" height="36" rx="3" />
          <line x1="12" y1="14" x2="28" y2="14" />
          <line x1="12" y1="22" x2="26" y2="22" />
          <path d="M39 22h10m-3-3 3 3-3 3" />
          <rect x="54" y="4" width="28" height="36" rx="3" strokeDasharray="3 2" />
          <line x1="60" y1="14" x2="76" y2="14" />
          <line x1="60" y1="22" x2="74" y2="22" />
        </svg>
        <span className="field-hint" style={{ margin: 0 }}>
          {isAr ? 'ارفع ملفي PDF للمقارنة أو الاستبدال أو التجميع' : 'Add two PDF files (Document A and Document B)'}
        </span>
      </div>
    );
  }

  if (isImages) {
    return (
      <div className="empty-illus" aria-hidden="true">
        <svg width="64" height="44" viewBox="0 0 64 44" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="8" y="8" width="38" height="28" rx="3" />
          <circle cx="19" cy="18" r="3" />
          <path d="M10 32l10-9 7 6 6-5 11 8" />
          <rect x="18" y="4" width="38" height="28" rx="3" strokeDasharray="3 2" opacity="0.6" />
        </svg>
        <span className="field-hint" style={{ margin: 0 }}>
          {isAr ? 'اختر صوراً بصيغة JPG أو PNG أو WebP' : 'Add JPG, PNG, or WebP photos to build a PDF'}
        </span>
      </div>
    );
  }

  return (
    <div className="empty-illus" aria-hidden="true">
      <svg width="52" height="44" viewBox="0 0 52 44" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M12 4h19l9 9v27a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
        <path d="M31 4v9h9" />
        <line x1="16" y1="21" x2="34" y2="21" />
        <line x1="16" y1="28" x2="30" y2="28" />
      </svg>
    </div>
  );
}
