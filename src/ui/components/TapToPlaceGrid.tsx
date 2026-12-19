import { nudgeRatioByMm, TAP_PLACE_ZONES_3X3 } from '@core/utils/uxPolishBatch2Utils';
import { useI18n } from '@i18n/I18nProvider';

export interface TapToPlaceGridProps {
  readonly xRatio: number;
  readonly yRatio: number;
  readonly onChangePoint: (nextXRatio: number, nextYRatio: number) => void;
}

/**
 * Suggestion #28: Phone-friendly 3×3 page-zone grid plus 2 mm directional nudge buttons.
 */
export function TapToPlaceGrid({ xRatio, yRatio, onChangePoint }: TapToPlaceGridProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const applyNudge = (dxMm: number, dyMm: number): void => {
    const next = nudgeRatioByMm(xRatio, yRatio, dxMm, dyMm);
    onChangePoint(next.xRatio, next.yRatio);
  };

  return (
    <div className="tap-place-box" role="group" aria-label={isAr ? 'شبكة تحديد الموضع السريع 3×3' : '3x3 tap-to-place grid'}>
      <div className="tap-place-grid">
        {TAP_PLACE_ZONES_3X3.map((z) => {
          const active = Math.abs(z.xRatio - xRatio) < 0.12 && Math.abs(z.yRatio - yRatio) < 0.12;
          return (
            <button
              key={z.id}
              type="button"
              className={active ? 'tap-zone-btn tap-zone-btn--active' : 'tap-zone-btn'}
              onClick={() => { onChangePoint(z.xRatio, z.yRatio); }}
            >
              {isAr ? z.labelAr : z.labelEn}
            </button>
          );
        })}
      </div>
      <div className="actions-row" style={{ marginBlockStart: '0.4rem', alignItems: 'center' }}>
        <span className="field-hint" style={{ margin: 0 }}>{isAr ? 'تحريك دقيق (2 مم):' : 'Fine nudge (2 mm):'}</span>
        <button type="button" className="btn btn--sm" aria-label={isAr ? 'تحريك للأعلى 2 مم' : 'Nudge up 2 mm'} onClick={() => { applyNudge(0, -2); }}>↑</button>
        <button type="button" className="btn btn--sm" aria-label={isAr ? 'تحريك للأسفل 2 مم' : 'Nudge down 2 mm'} onClick={() => { applyNudge(0, 2); }}>↓</button>
        <button type="button" className="btn btn--sm" aria-label={isAr ? 'تحريك لليسار 2 مم' : 'Nudge left 2 mm'} onClick={() => { applyNudge(-2, 0); }}>←</button>
        <button type="button" className="btn btn--sm" aria-label={isAr ? 'تحريك لليمين 2 مم' : 'Nudge right 2 mm'} onClick={() => { applyNudge(2, 0); }}>→</button>
      </div>
    </div>
  );
}
