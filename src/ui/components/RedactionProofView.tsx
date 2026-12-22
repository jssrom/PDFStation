import type { RedactionBox } from '@core/types.campus';
import { useI18n } from '@i18n/I18nProvider';

export interface RedactionProofViewProps {
  readonly boxes: readonly RedactionBox[];
  readonly opaquePreview: boolean;
  readonly onToggleOpaquePreview: () => void;
  readonly onRemoveBox: (index: number) => void;
}

export function RedactionProofView({
  boxes,
  opaquePreview,
  onToggleOpaquePreview,
  onRemoveBox,
}: RedactionProofViewProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  if (boxes.length === 0) return null;
  const uniquePages = Array.from(new Set(boxes.map((b) => b.pageIndex + 1))).sort((a, b) => a - b);

  return (
    <div className="redaction-proof-strip" role="region" aria-label={isAr ? 'مراجعة مناطق الطمس النهائية' : 'Redaction proof review'}>
      <div className="unified-frame-title-row">
        <strong>
          🛡 {isAr
            ? `معاينة الطمس: ${String(boxes.length)} منطقة في ${String(uniquePages.length)} صفحة (${uniquePages.join('، ')})`
            : `Redaction Proof: ${String(boxes.length)} area(s) on ${String(uniquePages.length)} page(s) (p. ${uniquePages.join(', ')})`}
        </strong>
        <button type="button" className="btn btn--sm" aria-pressed={opaquePreview} onClick={onToggleOpaquePreview}>
          {opaquePreview
            ? isAr ? 'عرض شبه شفاف للمراجعة' : 'Show translucent outlines'
            : isAr ? 'معاينة القناع الأسود النهائي على الصفحة' : 'Preview opaque export masks on page'}
        </button>
      </div>
      <div className="chips-scroll-row" style={{ marginBlockStart: '0.45rem' }}>
        {boxes.map((box, idx) => (
          <span
            key={`rp-${String(idx)}`}
            className="chip-pill"
            style={
              opaquePreview
                ? { background: '#000000', color: '#ffffff', borderColor: '#000000' }
                : { borderStyle: 'dashed', borderColor: 'var(--status-danger-border)' }
            }
          >
            {isAr ? `ص ${String(box.pageIndex + 1)} · منطقة ${String(idx + 1)}` : `p.${String(box.pageIndex + 1)} · Area #${String(idx + 1)}`}
            <button
              type="button"
              className="icon-btn"
              style={{ marginInlineStart: '0.25rem', inlineSize: '18px', blockSize: '18px', fontSize: 'var(--text-xs)' }}
              aria-label={isAr ? `إزالة منطقة الطمس ${String(idx + 1)}` : `Remove redaction area ${String(idx + 1)}`}
              onClick={() => { onRemoveBox(idx); }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}
