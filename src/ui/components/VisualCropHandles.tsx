import { useState } from 'react';
import { computeRemainingCropAreaMm, type CropApplyScope } from '@core/utils/uxPolishBatch3Utils';
import { useI18n } from '@i18n/I18nProvider';

export interface VisualCropHandlesProps {
  readonly paddingPt: number;
  readonly onChangePaddingPt: (nextPt: number) => void;
  readonly onChangeUniformAll: (uniform: boolean) => void;
}

/**
 * Suggestion #62: Interactive visual 4-edge crop margin handles with live mm/pt readouts
 * and This Page / Odd / Even / All scope toggle.
 */
export function VisualCropHandles({
  paddingPt,
  onChangePaddingPt,
  onChangeUniformAll,
}: VisualCropHandlesProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [topMm, setTopMm] = useState(12);
  const [bottomMm, setBottomMm] = useState(12);
  const [leftMm, setLeftMm] = useState(10);
  const [rightMm, setRightMm] = useState(10);
  const [scope, setScope] = useState<CropApplyScope>('all');

  const rem = computeRemainingCropAreaMm(210, 297, { topMm, rightMm, bottomMm, leftMm, scope });
  const padMm = Number((paddingPt * (25.4 / 72)).toFixed(1));

  return (
    <div className="storage-explain-box" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
        <div
          className="visual-crop-stage"
          role="img"
          aria-label={isAr ? 'معاينة مقابض القص الأربع' : 'Visual 4-edge crop handles preview'}
        >
          <div
            className="visual-crop-window"
            style={{
              top: `${String(Math.min(42, Math.round((topMm / 297) * 100)))}%`,
              bottom: `${String(Math.min(42, Math.round((bottomMm / 297) * 100)))}%`,
              left: `${String(Math.min(42, Math.round((leftMm / 210) * 100)))}%`,
              right: `${String(Math.min(42, Math.round((rightMm / 210) * 100)))}%`,
            }}
          >
            <span className="crop-handle crop-handle--t" />
            <span className="crop-handle crop-handle--b" />
            <span className="crop-handle crop-handle--l" />
            <span className="crop-handle crop-handle--r" />
          </div>
        </div>
        <div className="form-grid" style={{ flex: 1, minInlineSize: '200px' }}>
          <label className="field"><span>{isAr ? `أعلى (${String(topMm)} مم)` : `Top (${String(topMm)} mm)`}</span><input type="range" min={0} max={80} value={topMm} onChange={(e) => { setTopMm(Number(e.target.value)); }} /></label>
          <label className="field"><span>{isAr ? `أسفل (${String(bottomMm)} مم)` : `Bottom (${String(bottomMm)} mm)`}</span><input type="range" min={0} max={80} value={bottomMm} onChange={(e) => { setBottomMm(Number(e.target.value)); }} /></label>
          <label className="field"><span>{isAr ? `يسار (${String(leftMm)} مم)` : `Left (${String(leftMm)} mm)`}</span><input type="range" min={0} max={60} value={leftMm} onChange={(e) => { setLeftMm(Number(e.target.value)); }} /></label>
          <label className="field"><span>{isAr ? `يمين (${String(rightMm)} مم)` : `Right (${String(rightMm)} mm)`}</span><input type="range" min={0} max={60} value={rightMm} onChange={(e) => { setRightMm(Number(e.target.value)); }} /></label>
        </div>
      </div>
      <div className="actions-row" style={{ marginBlockStart: 0, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <span className="meta-chip tabular-num">
          {isAr
            ? `المقاس المتبقي: ${String(rem.widthMm)} × ${String(rem.heightMm)} مم · هامش أمان: ${String(padMm)} مم (${String(paddingPt)} pt)`
            : `Remaining box: ${String(rem.widthMm)} × ${String(rem.heightMm)} mm · Pad: ${String(padMm)} mm (${String(paddingPt)} pt)`}
        </span>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          {(
            [
              ['all', isAr ? 'الكل' : 'All'],
              ['this-page', isAr ? 'هذه الصفحة' : 'This page'],
              ['odd', isAr ? 'الفردية' : 'Odd'],
              ['even', isAr ? 'الزوجية' : 'Even'],
            ] as const
          ).map(([sc, lbl]) => (
            <button
              key={sc}
              type="button"
              className={scope === sc ? 'chip-pill chip-pill--active' : 'chip-pill'}
              onClick={() => {
                setScope(sc);
                onChangeUniformAll(sc === 'all');
                onChangePaddingPt(Math.round((Math.min(topMm, bottomMm, leftMm, rightMm) * 72) / 25.4));
              }}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
