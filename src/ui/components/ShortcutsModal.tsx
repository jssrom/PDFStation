import { useRef, useState } from 'react';
import { filterKeyboardShortcuts } from '@core/utils/workspaceUxUtils';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';

export interface ShortcutsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [query, setQuery] = useState('');
  const cardRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(open, onClose, cardRef);

  if (!open) return null;

  const rows = filterKeyboardShortcuts(query);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={isAr ? 'اختصارات لوحة المفاتيح' : 'Keyboard shortcuts'} onClick={onClose}>
      <div ref={cardRef} className="modal-card" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>⌨ {isAr ? 'اختصارات لوحة المفاتيح' : 'Keyboard shortcuts'}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </header>
        <label className="field" style={{ marginBlockEnd: '0.6rem' }}>
          <input
            type="search"
            className="text-input"
            value={query}
            onChange={(e) => { setQuery(e.target.value); }}
            placeholder={isAr ? 'ابحث باسم المهمة (مثل: تدوير، حذف، تراجع، بحث)...' : 'Search shortcuts by task (e.g. rotate, delete, undo)...'}
            aria-label={isAr ? 'بحث في الاختصارات' : 'Search shortcuts'}
          />
        </label>
        <ul className="doc-list">
          {rows.length === 0 ? (
            <li className="doc-item">
              <span className="field-hint">{isAr ? 'لا توجد اختصارات مطابقة.' : 'No matching shortcuts.'}</span>
            </li>
          ) : (
            rows.map((r) => (
              <li key={r.keys} className="doc-item">
                <span>{isAr ? r.ar : r.en}</span>
                <kbd className="kbd-hint">{r.keys}</kbd>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
