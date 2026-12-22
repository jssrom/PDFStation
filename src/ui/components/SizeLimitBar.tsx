import { describeExactSizeDelta } from '@core/utils/catalogAndQualityBadgesUtils';
import { formatBytes } from '@core/utils/formatBytes';
import { useI18n } from '@i18n/I18nProvider';

export interface SizeLimitBarProps {
  readonly originalBytes: number;
  readonly resultBytes: number;
  readonly limitBytes: number;
}

export function SizeLimitBar({ originalBytes, resultBytes, limitBytes }: SizeLimitBarProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const safeLimit = Math.max(100_000, limitBytes);
  const scaleMax = Math.max(originalBytes, resultBytes, safeLimit) * 1.08;
  const origPct = Math.min(100, (originalBytes / scaleMax) * 100);
  const resPct = Math.min(100, (resultBytes / scaleMax) * 100);
  const limitPct = Math.min(98, (safeLimit / scaleMax) * 100);
  const excess = resultBytes - safeLimit;
  const fits = excess <= 0;

  return (
    <div className="size-limit-viz" role="region" aria-label={isAr ? 'مقارنة الحجم مقابل الحد المسموح' : 'File size against portal limit'}>
      <div className="size-limit-header">
        <span>{isAr ? 'الحد المستهدف:' : 'Limit:'} <strong>{formatBytes(safeLimit)}</strong></span>
        <span className={fits ? 'text-safe' : 'text-warn'}>
          {fits
            ? isAr ? `✓ أقل من الحد بـ ${formatBytes(Math.abs(excess))}` : `✓ ${formatBytes(Math.abs(excess))} under limit`
            : isAr ? `⚠ يتجاوز الحد بـ ${formatBytes(excess)} (${excess.toLocaleString('en-US')} B)` : `⚠ ${formatBytes(excess)} (${excess.toLocaleString('en-US')} bytes) over limit`}
        </span>
      </div>
      <div className="size-limit-track" dir="ltr">
        <div className="size-limit-bar-orig" style={{ width: `${origPct.toFixed(1)}%` }} title={`Original: ${formatBytes(originalBytes)}`} />
        <div
          className={fits ? 'size-limit-bar-res size-limit-bar-res--ok' : 'size-limit-bar-res size-limit-bar-res--over'}
          style={{ width: `${resPct.toFixed(1)}%` }}
          title={`Result: ${formatBytes(resultBytes)}`}
        />
        <div className="size-limit-marker" style={{ left: `${limitPct.toFixed(1)}%` }} aria-hidden="true" />
      </div>
      {(() => {
        const delta = describeExactSizeDelta(originalBytes, resultBytes);
        return (
          <div className="size-limit-legend">
            <span>{isAr ? 'الأصل:' : 'Original:'} {formatBytes(originalBytes)}</span>
            <span className={delta.hasSavings ? 'text-safe' : 'field-hint'}>{isAr ? delta.labelAr : delta.labelEn}</span>
            <span>{isAr ? 'الناتج:' : 'Result:'} <strong>{formatBytes(resultBytes)}</strong></span>
          </div>
        );
      })()}
    </div>
  );
}
