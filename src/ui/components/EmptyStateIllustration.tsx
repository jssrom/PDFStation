import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';

const TWO_FILES: ReadonlySet<ActiveWorkspaceTool> = new Set(['visual-diff', 'replace-page', 'collate-duplex', 'translated-layout-check']);

/** Sheets of paper in the colours of the logo. */
function Sheet({ x, y, turn = 0, tone, children }: { readonly x: number; readonly y: number; readonly turn?: number; readonly tone: 'front' | 'back' | 'middle'; readonly children?: React.ReactNode }) {
  return (
    <g transform={`translate(${String(x)} ${String(y)}) rotate(${String(turn)} 24 31)`} className={`art-sheet art-sheet--${tone}`}>
      <path d="M5 0h27l16 16v41a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5V5a5 5 0 0 1 5-5Z" />
      <path className="art-fold" d="M32 0v11a5 5 0 0 0 5 5h11Z" />
      {children}
    </g>
  );
}

const Lines = () => <path className="art-lines" d="M10 27h26M10 36h26M10 45h17" />;

export function EmptyStateIllustration({ activeTool }: { readonly activeTool: ActiveWorkspaceTool }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  if (TWO_FILES.has(activeTool)) {
    return (
      <div className="empty-illus" aria-hidden="true">
        <svg width="150" height="84" viewBox="0 0 150 84" fill="none">
          <Sheet x={14} y={12} turn={-5} tone="back"><Lines /></Sheet>
          <Sheet x={88} y={12} turn={5} tone="front"><Lines /></Sheet>
          <path className="art-mark" d="M68 38h14m-5-5 5 5-5 5M82 52H68m5-5-5 5 5 5" />
        </svg>
        <span className="field-hint" style={{ margin: 0 }}>{isAr ? 'تحتاج هذه الأداة إلى ملفين' : 'This tool needs two files'}</span>
      </div>
    );
  }

  if (activeTool === 'images-to-pdf') {
    return (
      <div className="empty-illus" aria-hidden="true">
        <svg width="130" height="84" viewBox="0 0 130 84" fill="none">
          <g transform="rotate(-6 40 44)">
            <rect className="art-photo" x="10" y="20" width="56" height="44" rx="6" />
            <circle className="art-sun" cx="25" cy="34" r="5" />
            <path className="art-hill" d="M12 58l15-14 10 9 9-8 18 15-1 2a5 5 0 0 1-3 1H16a6 6 0 0 1-4-5Z" />
          </g>
          <Sheet x={68} y={10} turn={5} tone="front"><Lines /></Sheet>
        </svg>
      </div>
    );
  }

  return (
    <div className="empty-illus" aria-hidden="true">
      <svg width="110" height="84" viewBox="0 0 110 84" fill="none">
        <Sheet x={16} y={14} turn={-11} tone="back" />
        <Sheet x={44} y={14} turn={10} tone="middle" />
        <Sheet x={31} y={9} tone="front"><Lines /></Sheet>
      </svg>
    </div>
  );
}

/** A torn sheet, for when something went wrong. */
export function ErrorIllustration() {
  return (
    <svg className="error-illus" width="54" height="60" viewBox="0 0 54 60" fill="none" aria-hidden="true">
      <path className="art-torn" d="M7 3h25l15 15v14l-8 5-7-6-8 7-8-6-13 8V7a4 4 0 0 1 4-4Z" />
      <path className="art-fold" d="M32 3v10a5 5 0 0 0 5 5h10Z" />
      <path className="art-torn" d="M3 46l13-8 8 6 8-7 7 6 8-5v13a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
      <path className="art-lines" d="M12 21h14M12 29h12" />
    </svg>
  );
}
