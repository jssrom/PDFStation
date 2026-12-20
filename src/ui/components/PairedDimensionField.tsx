import { useEffect, useState } from 'react';
import { previewPairedDimensions } from '@core/utils/workspacePowerUserUtils';
import { useI18n } from '@i18n/I18nProvider';

export interface PairedDimensionFieldProps {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly unit: string;
  readonly onApply: (nextWidth: number, nextHeight: number) => void;
}

export function PairedDimensionField({
  label,
  width,
  height,
  unit,
  onApply,
}: PairedDimensionFieldProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [ratioLocked, setRatioLocked] = useState(true);
  const [draftAxis, setDraftAxis] = useState<'width' | 'height'>('width');
  const [draftVal, setDraftVal] = useState(width);

  useEffect(() => {
    setDraftVal(draftAxis === 'width' ? width : height);
  }, [draftAxis, height, width]);

  const preview = previewPairedDimensions(width, height, draftAxis, draftVal, ratioLocked);

  return (
    <div className="storage-explain-box" role="group" aria-label={label}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBlockEnd: '0.4rem' }}>
        <strong>{label}</strong>
        <button
          type="button"
          className={ratioLocked ? 'chip-pill chip-pill--active' : 'chip-pill'}
          aria-pressed={ratioLocked}
          aria-label={ratioLocked ? (isAr ? 'نسبة الأبعاد مقفلة' : 'Aspect ratio locked') : (isAr ? 'نسبة الأبعاد حرة' : 'Aspect ratio unlocked')}
          onClick={() => { setRatioLocked((v) => !v); }}
        >
          {ratioLocked ? (isAr ? '🔒 نسبة مقفلة' : '🔒 Ratio locked') : (isAr ? '🔓 نسبة حرة' : '🔓 Ratio unlocked')}
        </button>
      </div>
      <div className="form-grid">
        <label className="field">
          <span>{isAr ? `العرض (${unit})` : `Width (${unit})`}</span>
          <input
            type="number"
            min={1}
            dir="ltr"
            className="text-input"
            value={draftAxis === 'width' ? draftVal : preview.width}
            onChange={(e) => {
              setDraftAxis('width');
              setDraftVal(Math.max(1, Number(e.target.value) || 1));
            }}
          />
        </label>
        <label className="field">
          <span>{isAr ? `الارتفاع (${unit})` : `Height (${unit})`}</span>
          <input
            type="number"
            min={1}
            dir="ltr"
            className="text-input"
            value={draftAxis === 'height' ? draftVal : preview.height}
            onChange={(e) => {
              setDraftAxis('height');
              setDraftVal(Math.max(1, Number(e.target.value) || 1));
            }}
          />
        </label>
      </div>
      <div className="actions-row" style={{ marginBlockStart: '0.4rem' }}>
        <span className="field-hint" style={{ margin: 0 }} role="status">
          {isAr
            ? `معاينة قبل التطبيق: ${String(preview.width)} × ${String(preview.height)} ${unit}`
            : `Preview before applying: ${String(preview.width)} × ${String(preview.height)} ${unit}`}
        </span>
        <button
          type="button"
          className="btn btn--sm btn--primary"
          onClick={() => { onApply(preview.width, preview.height); }}
        >
          ✓ {isAr ? 'تطبيق الأبعاد' : 'Apply dimensions'}
        </button>
      </div>
    </div>
  );
}
