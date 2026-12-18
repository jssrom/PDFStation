import { useRef } from 'react';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';

export interface ShortcutsModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const cardRef = useRef<HTMLDivElement | null>(null);
  useModalA11y(open, onClose, cardRef);

  if (!open) return null;

  const rows: readonly { readonly keys: string; readonly ar: string; readonly en: string }[] = [
    { keys: 'Ctrl / ⌘ + K', ar: 'فتح البحث السريع عن الأدوات', en: 'Open quick tool search' },
    { keys: '?', ar: 'عرض قائمة اختصارات لوحة المفاتيح', en: 'Show keyboard shortcuts' },
    { keys: 'R', ar: 'تدوير الصفحة المحددة 90° في الشبكة', en: 'Rotate focused page 90° in page grid' },
    { keys: 'Delete / Backspace', ar: 'حذف الصفحة المحددة من الشبكة', en: 'Delete focused page from grid' },
    { keys: 'Alt + ← / →', ar: 'نقل الصفحة يميناً أو يساراً', en: 'Move focused page earlier or later' },
    { keys: 'Shift + Click', ar: 'تحديد نطاق متواصل من الصفحات', en: 'Select a contiguous range of pages' },
    { keys: 'Ctrl / ⌘ + Z', ar: 'التراجع عن آخر تعديل في ترتيب الصفحات', en: 'Undo last page grid change' },
    { keys: 'Right-Click', ar: 'فتح قائمة السياق على أي صفحة مصغّرة', en: 'Open context menu on any page thumbnail' },
  ];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={isAr ? 'اختصارات لوحة المفاتيح' : 'Keyboard shortcuts'} onClick={onClose}>
      <div ref={cardRef} className="modal-card" onClick={(e) => { e.stopPropagation(); }}>
        <header className="modal-header">
          <strong>⌨ {isAr ? 'اختصارات لوحة المفاتيح' : 'Keyboard shortcuts'}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </header>
        <ul className="doc-list">
          {rows.map((r) => (
            <li key={r.keys} className="doc-item">
              <span>{isAr ? r.ar : r.en}</span>
              <kbd className="kbd-hint">{r.keys}</kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
