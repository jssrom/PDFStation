import { useI18n } from '@i18n/I18nProvider';
import { NumberInput } from './NumberInput';

export interface VisualBookmarkRow {
  readonly id: string;
  readonly title: string;
  readonly pageNumber: number;
  readonly level?: 0 | 1;
}

export interface BookmarkVisualEditorProps {
  readonly bookmarks: readonly VisualBookmarkRow[];
  readonly maxPage: number;
  readonly onChangeBookmarks: (next: readonly VisualBookmarkRow[]) => void;
}

/**
 * Suggestion #59: Interactive visual bookmark & outline editor supporting
 * Arabic RTL titles, nesting indent, move up/down, retargeting page numbers, and add/remove.
 */
export function BookmarkVisualEditor({
  bookmarks,
  maxPage,
  onChangeBookmarks,
}: BookmarkVisualEditorProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const safeMax = Math.max(1, maxPage);

  const moveRow = (idx: number, delta: -1 | 1): void => {
    const dest = idx + delta;
    if (dest < 0 || dest >= bookmarks.length) return;
    const copy = [...bookmarks];
    const a = copy[idx];
    const b = copy[dest];
    if (a === undefined || b === undefined) return;
    copy[idx] = b;
    copy[dest] = a;
    onChangeBookmarks(copy);
  };

  return (
    <div className="tool-panel" style={{ gap: '0.5rem' }}>
      <div className="actions-row" style={{ marginBlockStart: 0 }}>
        <button
          type="button"
          className="btn btn--sm btn--primary"
          onClick={() => {
            onChangeBookmarks([
              ...bookmarks,
              {
                id: `bm-${String(Date.now())}`,
                title: isAr ? `فصل ${String(bookmarks.length + 1)}` : `Chapter ${String(bookmarks.length + 1)}`,
                pageNumber: Math.min(safeMax, bookmarks.length + 1),
                level: 0,
              },
            ]);
          }}
        >
          + {isAr ? 'إضافة عنوان فهرس' : 'Add Bookmark'}
        </button>
        <span className="meta-chip">{isAr ? `${String(bookmarks.length)} بند` : `${String(bookmarks.length)} item(s)`}</span>
      </div>
      <ul className="doc-list">
        {bookmarks.map((bm, idx) => {
          const isChild = bm.level === 1;
          return (
            <li
              key={bm.id}
              className="doc-item"
              style={{ paddingInlineStart: isChild ? '1.8rem' : undefined, gap: '0.35rem', flexWrap: 'wrap' }}
            >
              <button
                type="button"
                className="icon-btn"
                title={isAr ? 'تبديل مستوى التداخل (رئيسي / فرعي)' : 'Toggle nesting level (chapter / sub-section)'}
                onClick={() => {
                  onChangeBookmarks(
                    bookmarks.map((it, i) => (i === idx ? { ...it, level: it.level === 1 ? 0 : 1 } : it)),
                  );
                }}
              >
                {isChild ? '↳' : '■'}
              </button>
              <input
                type="text"
                className="text-input"
                style={{ flex: 1, minInlineSize: '150px' }}
                value={bm.title}
                onChange={(e) => {
                  onChangeBookmarks(bookmarks.map((it, i) => (i === idx ? { ...it, title: e.target.value } : it)));
                }}
              />
              <NumberInput
                min={1}
                max={safeMax}
                className="text-input"
                style={{ inlineSize: '78px' }}
                value={bm.pageNumber}
                aria-label={isAr ? 'رقم الصفحة' : 'Target page'}
                onChange={(e) => {
                  const p = Math.min(safeMax, Math.max(1, Number(e.target.value) || 1));
                  onChangeBookmarks(bookmarks.map((it, i) => (i === idx ? { ...it, pageNumber: p } : it)));
                }}
              />
              <button type="button" className="icon-btn" disabled={idx === 0} aria-label={isAr ? 'تحريك لأعلى' : 'Move up'} onClick={() => { moveRow(idx, -1); }}>↑</button>
              <button type="button" className="icon-btn" disabled={idx === bookmarks.length - 1} aria-label={isAr ? 'تحريك لأسفل' : 'Move down'} onClick={() => { moveRow(idx, 1); }}>↓</button>
              <button type="button" className="icon-btn" aria-label={isAr ? 'حذف' : 'Delete'} onClick={() => { onChangeBookmarks(bookmarks.filter((_, i) => i !== idx)); }}>×</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
