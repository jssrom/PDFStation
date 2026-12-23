import type { ActiveWorkspaceTool } from '@core/types.unified';
import { formatPageCount } from '@core/utils/i18nHelpers';
import { useI18n } from '@i18n/I18nProvider';

export interface PairedSlotDoc {
  readonly id: string;
  readonly fileName: string;
  readonly pageCount: number;
  readonly fileSizeLabel: string;
}

export interface PairedDocSlotsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly docA: PairedSlotDoc | null;
  readonly docB: PairedSlotDoc | null;
  readonly onSwap: () => void;
  readonly onAddFiles: () => void;
}

export function PairedDocSlots({ activeTool, docA, docB, onSwap, onAddFiles }: PairedDocSlotsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const labels =
    activeTool === 'visual-diff'
      ? { aEn: 'Slot A — Original Draft', aAr: 'الملف أ — المسودة الأصلية', bEn: 'Slot B — Revised Draft', bAr: 'الملف ب — المسودة المعدّلة' }
      : activeTool === 'replace-page'
        ? { aEn: 'Slot A — Base Document', aAr: 'الملف أ — المستند الأساسي', bEn: 'Slot B — Replacement Source', bAr: 'الملف ب — مصدر الصفحة البديلة' }
        : { aEn: 'Slot A — Odd Front Pages (1, 3, 5…)', aAr: 'الملف أ — الصفحات الفردية (الأمامية)', bEn: 'Slot B — Even Back Pages (2, 4, 6…)', bAr: 'الملف ب — الصفحات الزوجية (الخلفية)' };

  return (
    <div className="paired-slots-grid" role="region" aria-label={isAr ? 'خانات الملفين المقترنين' : 'Paired document slots'}>
      <div className="paired-slot-card">
        <span className="source-doc-tab" style={{ background: '#0369a1' }}>A</span>
        <div style={{ flex: 1, minInlineSize: 0 }}>
          <div className="field-hint" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>{isAr ? labels.aAr : labels.aEn}</div>
          {docA !== null ? (
            <strong><bdi>{docA.fileName}</bdi> <small>({formatPageCount(docA.pageCount, locale)} · {docA.fileSizeLabel})</small></strong>
          ) : (
            <button type="button" className="btn btn--sm" style={{ marginBlockStart: '0.25rem' }} onClick={onAddFiles}>
              + {isAr ? 'اختر الملف الأول' : 'Add File A'}
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        className="btn btn--sm"
        disabled={docA === null || docB === null}
        aria-label={isAr ? 'تبديل الملف أ مع الملف ب' : 'Swap File A and File B'}
        onClick={onSwap}
      >
        ⇄ {isAr ? 'تبديل' : 'Swap'}
      </button>

      <div className="paired-slot-card">
        <span className="source-doc-tab" style={{ background: '#047857' }}>B</span>
        <div style={{ flex: 1, minInlineSize: 0 }}>
          <div className="field-hint" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>{isAr ? labels.bAr : labels.bEn}</div>
          {docB !== null ? (
            <strong><bdi>{docB.fileName}</bdi> <small>({formatPageCount(docB.pageCount, locale)} · {docB.fileSizeLabel})</small></strong>
          ) : (
            <button type="button" className="btn btn--sm btn--primary" style={{ marginBlockStart: '0.25rem' }} onClick={onAddFiles}>
              + {isAr ? 'أضف الملف الثاني' : 'Add File B'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
