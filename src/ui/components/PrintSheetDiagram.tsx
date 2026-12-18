import { useI18n } from '@i18n/I18nProvider';

export interface PrintSheetDiagramProps {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly marginMm?: number;
  readonly bleedMm?: number;
  readonly bindingEdge?: 'left' | 'right' | 'none';
  readonly label?: string;
}

export function PrintSheetDiagram({
  widthMm,
  heightMm,
  marginMm = 0,
  bleedMm = 0,
  bindingEdge = 'none',
  label,
}: PrintSheetDiagramProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const totalW = widthMm + bleedMm * 2;
  const totalH = heightMm + bleedMm * 2;
  const scale = Math.min(120 / Math.max(1, totalW), 92 / Math.max(1, totalH));
  const svgW = Math.round(totalW * scale);
  const svgH = Math.round(totalH * scale);
  const bleedPx = bleedMm * scale;
  const trimW = widthMm * scale;
  const trimH = heightMm * scale;
  const marginPx = marginMm * scale;
  const printableW = Math.max(0, Math.round(widthMm - marginMm * 2));
  const printableH = Math.max(0, Math.round(heightMm - marginMm * 2));

  return (
    <div className="print-sheet-diagram" aria-label={isAr ? 'مخطط مقاس الورقة والهوامش' : 'Scaled print sheet diagram'}>
      <svg width={svgW + 16} height={svgH + 16} viewBox={`0 0 ${String(svgW + 16)} ${String(svgH + 16)}`} aria-hidden="true">
        {bleedMm > 0 && (
          <rect x={8} y={8} width={svgW} height={svgH} fill="none" stroke="#d97706" strokeWidth="1" strokeDasharray="3 2" />
        )}
        <rect x={8 + bleedPx} y={8 + bleedPx} width={trimW} height={trimH} fill="#ffffff" stroke="#475569" strokeWidth="1.2" />
        {marginMm > 0 && (
          <rect
            x={8 + bleedPx + marginPx}
            y={8 + bleedPx + marginPx}
            width={Math.max(2, trimW - marginPx * 2)}
            height={Math.max(2, trimH - marginPx * 2)}
            fill="rgba(3, 105, 161, 0.1)"
            stroke="#0369a1"
            strokeWidth="0.9"
            strokeDasharray="2 2"
          />
        )}
        {bindingEdge === 'left' && (
          <rect x={8 + bleedPx} y={8 + bleedPx} width={5} height={trimH} fill="#0369a1" opacity="0.65" />
        )}
        {bindingEdge === 'right' && (
          <rect x={8 + bleedPx + trimW - 5} y={8 + bleedPx} width={5} height={trimH} fill="#0369a1" opacity="0.65" />
        )}
      </svg>
      <div className="print-sheet-meta">
        <strong>{label ?? `${String(Math.round(widthMm))} × ${String(Math.round(heightMm))} mm`}</strong>
        <span className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? `المساحة القابلة للطباعة: ${String(printableW)} × ${String(printableH)} مم`
            : `Printable area: ${String(printableW)} × ${String(printableH)} mm`}
        </span>
        {bleedMm > 0 && (
          <span className="field-hint" style={{ margin: 0 }}>
            {isAr ? `مع التجاوز (Bleed): ${String(Math.round(totalW))} × ${String(Math.round(totalH))} مم` : `With bleed: ${String(Math.round(totalW))} × ${String(Math.round(totalH))} mm`}
          </span>
        )}
        {bindingEdge !== 'none' && (
          <span className="field-hint" style={{ margin: 0 }}>
            {bindingEdge === 'right'
              ? isAr ? 'حافة التجليد: يمين (كتاب عربي RTL)' : 'Binding edge: Right (RTL)'
              : isAr ? 'حافة التجليد: يسار (LTR)' : 'Binding edge: Left (LTR)'}
          </span>
        )}
      </div>
    </div>
  );
}
