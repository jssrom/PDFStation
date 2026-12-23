import type { TourStep } from '@core/utils/uxPolishBatch2Utils';
import { useI18n } from '@i18n/I18nProvider';

interface TourBarProps {
  readonly step: TourStep;
  readonly onClose: () => void;
}

/** The first-visit tour. It moves on by itself: file added, then Run pressed, then the result. */
export function TourBar({ step, onClose }: TourBarProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const last = step.stepNumber === 3;
  return (
    <div className="spotlight-bar" role="region" aria-label={isAr ? 'جولة سريعة' : 'Quick intro spotlight'}>
      <div aria-live="polite">
        <strong>{isAr ? step.titleAr : step.titleEn}</strong>
        <p className="field-hint" style={{ margin: '0.15rem 0 0' }}>{isAr ? step.bodyAr : step.bodyEn}</p>
      </div>
      <div className="spotlight-foot">
        <span className="spotlight-dots" aria-hidden="true">
          {[1, 2, 3].map((n) => <i key={n} data-on={n <= step.stepNumber} />)}
        </span>
        <button type="button" className={last ? 'btn btn--sm btn--primary' : 'btn btn--sm'} onClick={onClose}>
          {last ? (isAr ? 'فهمت' : 'Got it') : (isAr ? 'تخطَّ الجولة' : 'Skip the tour')}
        </button>
      </div>
    </div>
  );
}
