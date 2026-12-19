import { useState } from 'react';
import { formatBilingualDateChip } from '@core/utils/uxPolishBatch2Utils';
import { useI18n } from '@i18n/I18nProvider';

export interface DateQuickPickerProps {
  readonly onPickDateText: (formattedDate: string) => void;
}

export function DateQuickPicker({ onPickDateText }: DateQuickPickerProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [numerals, setNumerals] = useState<'western' | 'arabic-indic'>(isAr ? 'arabic-indic' : 'western');

  const greg = formatBilingualDateChip('gregorian', numerals);
  const hijri = formatBilingualDateChip('hijri', numerals);

  return (
    <div className="actions-row" style={{ marginBlockStart: 0, alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="field-hint" style={{ margin: 0 }}>📅 {isAr ? 'إدراج تاريخ سريع:' : 'Quick date:'}</span>
      <button type="button" className="btn btn--sm" onClick={() => { onPickDateText(greg); }}>
        {isAr ? `ميلادي: ${greg}` : `Gregorian: ${greg}`}
      </button>
      <button type="button" className="btn btn--sm" onClick={() => { onPickDateText(hijri); }}>
        {isAr ? `هجري: ${hijri}` : `Hijri: ${hijri}`}
      </button>
      <button
        type="button"
        className="chip-pill"
        onClick={() => { setNumerals((n) => (n === 'western' ? 'arabic-indic' : 'western')); }}
      >
        {numerals === 'western' ? '123 → ١٢٣' : '١٢٣ → 123'}
      </button>
    </div>
  );
}
