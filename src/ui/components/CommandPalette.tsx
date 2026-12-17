import { useEffect, useMemo, useRef, useState } from 'react';
import { normalizeForSearch } from '@core/utils/i18nHelpers';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';

export interface CommandPaletteItem {
  readonly id: string;
  readonly label: string;
  readonly category: string;
  readonly keywords: string;
  readonly onSelect: () => void;
}

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly items: readonly CommandPaletteItem[];
  readonly onClose: () => void;
}

export function CommandPalette({ open, items, onClose }: CommandPaletteProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useModalA11y(open, onClose, dialogRef);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => { inputRef.current?.focus(); }, 20);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = normalizeForSearch(query);
    if (q.length === 0) return items.slice(0, 14);
    return items
      .filter((item) => {
        const hay = normalizeForSearch(`${item.label} ${item.category} ${item.keywords}`);
        return hay.includes(q);
      })
      .slice(0, 14);
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={isAr ? 'البحث السريع عن الأدوات' : 'Quick Command Search'} onClick={onClose}>
      <div
        ref={dialogRef}
        className="modal-card command-palette"
        onClick={(e) => { e.stopPropagation(); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length));
          } else if (e.key === 'Enter') {
            const chosen = filtered[activeIndex];
            if (chosen !== undefined) {
              e.preventDefault();
              chosen.onSelect();
              onClose();
            }
          }
        }}
      >
        <input
          ref={inputRef}
          type="search"
          className="text-input command-input"
          value={query}
          aria-label={isAr ? 'ابحث عن أداة' : 'Search tools'}
          onChange={(e) => { setQuery(e.target.value); }}
          placeholder={isAr ? 'ابحث عن أي أداة... (بطاقة، فاتورة، QR، ختم، أداة، ضغط)' : 'Search any tool... (ID card, receipt, QR, stamp, compress)'}
        />
        <ul className="command-list" role="listbox">
          {filtered.map((item, idx) => (
            <li key={item.id} role="option" aria-selected={idx === activeIndex}>
              <button
                type="button"
                className={idx === activeIndex ? 'command-item command-item--active' : 'command-item'}
                onMouseEnter={() => { setActiveIndex(idx); }}
                onClick={() => { item.onSelect(); onClose(); }}
              >
                <span>{item.label}</span>
                <span className="badge-pill">{item.category}</span>
              </button>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="field-hint" style={{ padding: '0.75rem' }}>{isAr ? 'لا توجد نتائج مطابقة.' : 'No matching commands found.'}</li>
          )}
        </ul>
      </div>
    </div>
  );
}
