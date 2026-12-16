import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@i18n/I18nProvider';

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
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => { inputRef.current?.focus(); }, 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return items.slice(0, 14);
    return items.filter((item) =>
      item.label.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      item.keywords.toLowerCase().includes(q),
    ).slice(0, 14);
  }, [items, query]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Command Palette" onClick={onClose}>
      <div className="modal-card command-palette" onClick={(e) => { e.stopPropagation(); }}>
        <input
          ref={inputRef}
          type="search"
          className="text-input command-input"
          value={query}
          onChange={(e) => { setQuery(e.target.value); }}
          placeholder={isAr ? 'ابحث عن أي أداة... (بطاقة، فاتورة، QR، ختم، موودل، OCR)' : 'Search any tool... (ID card, receipt, QR, stamp, Moodle, OCR)'}
        />
        <ul className="command-list">
          {filtered.map((item) => (
            <li key={item.id}>
              <button type="button" className="command-item" onClick={() => { item.onSelect(); onClose(); }}>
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
