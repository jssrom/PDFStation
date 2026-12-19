import { useI18n } from '@i18n/I18nProvider';

export interface LiveLayoutDiagramProps {
  readonly kind: 'nup' | 'id-card' | 'stamp' | 'step-repeat';
  readonly slidesPerPage?: 2 | 4 | 6;
  readonly orientation?: 'portrait' | 'landscape';
  readonly includeNotes?: boolean;
  readonly rtlOrder?: boolean;
  readonly stampXRatio?: number;
  readonly stampYRatio?: number;
  readonly stampLabel?: string;
  readonly cutGuides?: boolean;
}

/**
 * Suggestion #13: Live updating SVG output preview card for layout & stamping tools.
 */
export function LiveLayoutDiagram({
  kind,
  slidesPerPage = 4,
  orientation = 'portrait',
  includeNotes = false,
  rtlOrder = false,
  stampXRatio = 0.82,
  stampYRatio = 0.84,
  stampLabel = 'STAMP',
  cutGuides = true,
}: LiveLayoutDiagramProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const isLand = orientation === 'landscape';
  const vbW = isLand ? 180 : 130;
  const vbH = isLand ? 124 : 176;

  return (
    <div className="live-diagram-card" role="img" aria-label={isAr ? 'معاينة فورية لتخطيط الصفحة' : 'Live page layout preview'}>
      <svg viewBox={`0 0 ${String(vbW)} ${String(vbH)}`} width={isLand ? 170 : 120} height={isLand ? 116 : 162} style={{ borderRadius: '6px', background: '#ffffff', border: '1px solid var(--border-strong)' }}>
        <rect x="4" y="4" width={vbW - 8} height={vbH - 8} rx="4" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />

        {kind === 'nup' && (() => {
          const cols = includeNotes ? 1 : slidesPerPage === 2 ? (isLand ? 2 : 1) : 2;
          const rows = Math.ceil(slidesPerPage / cols);
          const pad = 10;
          const gap = 6;
          const cellW = (vbW - pad * 2 - gap * (cols - 1)) / cols;
          const cellH = (vbH - pad * 2 - gap * (rows - 1)) / rows;
          return Array.from({ length: slidesPerPage }, (_, idx) => {
            const r = Math.floor(idx / cols);
            const rawC = idx % cols;
            const c = rtlOrder ? cols - 1 - rawC : rawC;
            const x = pad + c * (cellW + gap);
            const y = pad + r * (cellH + gap);
            const slideW = includeNotes ? cellW * 0.56 : cellW;
            const slideX = includeNotes && rtlOrder ? x + cellW - slideW : x;
            const notesX = includeNotes && rtlOrder ? x : x + slideW + 4;
            return (
              <g key={`n-${String(idx)}`}>
                <rect x={slideX} y={y} width={slideW} height={cellH} rx="2" fill="#e6eeff" stroke="#274adf" strokeWidth="1" />
                <text x={slideX + slideW / 2} y={y + cellH / 2 + 3} textAnchor="middle" fontSize="9" fontWeight="700" fill="#191b39">{String(idx + 1)}</text>
                {includeNotes && (
                  <>
                    <line x1={notesX} y1={y + cellH * 0.3} x2={notesX + cellW * 0.38} y2={y + cellH * 0.3} stroke="#94a3b8" strokeWidth="1" />
                    <line x1={notesX} y1={y + cellH * 0.55} x2={notesX + cellW * 0.38} y2={y + cellH * 0.55} stroke="#94a3b8" strokeWidth="1" />
                    <line x1={notesX} y1={y + cellH * 0.8} x2={notesX + cellW * 0.38} y2={y + cellH * 0.8} stroke="#94a3b8" strokeWidth="1" />
                  </>
                )}
              </g>
            );
          });
        })()}

        {kind === 'id-card' && (
          <>
            <rect x="20" y="22" width="90" height="54" rx="4" fill="#e6eeff" stroke="#274adf" strokeWidth="1.2" strokeDasharray={cutGuides ? '3 2' : ''} />
            <text x="65" y="52" textAnchor="middle" fontSize="9" fontWeight="700" fill="#191b39">{isAr ? 'الوجه الأمامي' : 'FRONT'}</text>
            <rect x="20" y="96" width="90" height="54" rx="4" fill="#f3e8ff" stroke="#6835df" strokeWidth="1.2" strokeDasharray={cutGuides ? '3 2' : ''} />
            <text x="65" y="126" textAnchor="middle" fontSize="9" fontWeight="700" fill="#191b39">{isAr ? 'الوجه الخلفي' : 'BACK'}</text>
          </>
        )}

        {kind === 'stamp' && (
          <>
            <line x1="18" y1="26" x2="112" y2="26" stroke="#e2e8f0" strokeWidth="4" />
            <line x1="18" y1="42" x2="96" y2="42" stroke="#e2e8f0" strokeWidth="3" />
            <line x1="18" y1="56" x2="108" y2="56" stroke="#e2e8f0" strokeWidth="3" />
            <g transform={`translate(${String(Math.round(14 + stampXRatio * (vbW - 28)))}, ${String(Math.round(14 + stampYRatio * (vbH - 28)))})`}>
              <circle cx="0" cy="0" r="14" fill="rgba(255, 100, 28, 0.16)" stroke="#ff641c" strokeWidth="1.5" />
              <text x="0" y="3" textAnchor="middle" fontSize="6" fontWeight="700" fill="#b45309">{stampLabel.slice(0, 7)}</text>
            </g>
          </>
        )}

        {kind === 'step-repeat' && (() => {
          const tiles = [0, 1, 2, 3, 4, 5];
          return tiles.map((idx) => {
            const c = idx % 2;
            const r = Math.floor(idx / 2);
            return (
              <rect
                key={`sr-${String(idx)}`}
                x={14 + c * 54}
                y={14 + r * 50}
                width="46"
                height="42"
                rx="2"
                fill="#e6eeff"
                stroke="#6835df"
                strokeWidth="1"
                strokeDasharray={cutGuides ? '2 2' : ''}
              />
            );
          });
        })()}
      </svg>
      <div className="live-diagram-caption">
        <strong>{isAr ? 'معاينة التخطيط قبل التنفيذ' : 'Live Output Preview'}</strong>
        <small className="field-hint" style={{ margin: 0 }}>
          {kind === 'nup'
            ? (isAr
                ? `${String(slidesPerPage)} شرائح · ${rtlOrder ? 'ترتيب عربي RTL ←' : 'ترتيب LTR →'}${includeNotes ? ' · مع أسطر ملاحظات' : ''}`
                : `${String(slidesPerPage)}-Up · ${rtlOrder ? 'RTL order ←' : 'LTR order →'}${includeNotes ? ' · With note lines' : ''}`)
            : kind === 'id-card'
              ? (isAr ? 'الوجهان على صفحة A4 واحدة بمقاس بطاقة حقيقي' : 'Front + Back aligned on one A4 sheet')
              : kind === 'stamp'
                ? (isAr ? `موضع العلامة: (${String(Math.round(stampXRatio * 100))}%، ${String(Math.round(stampYRatio * 100))}%)` : `Stamp anchor: (${String(Math.round(stampXRatio * 100))}%, ${String(Math.round(stampYRatio * 100))}%)`)
                : (isAr ? 'تكرار متساوٍ للبطاقات مع علامات قص' : 'Tiled press sheet layout with cut marks')}
        </small>
      </div>
    </div>
  );
}
