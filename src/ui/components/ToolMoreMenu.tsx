import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@i18n/I18nProvider';
import { Icon, type IconName } from './Icon';

export interface ToolMenuItem {
  readonly id: string;
  readonly icon: IconName;
  readonly label: string;
  readonly danger?: boolean;
  readonly onSelect: () => void;
}

/** Everything about a tool that is not the tool itself, behind one "⋯" button. Shown on phones. */
export function ToolMoreMenu({ items }: { readonly items: readonly ToolMenuItem[] }) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    boxRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const closeOutside = (e: PointerEvent): void => { if (!(e.target instanceof Node) || boxRef.current?.contains(e.target) !== true) setOpen(false); };
    window.addEventListener('pointerdown', closeOutside);
    return () => { window.removeEventListener('pointerdown', closeOutside); };
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); buttonRef.current?.focus(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...(boxRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const at = all.findIndex((el) => el === document.activeElement);
    all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };

  return (
    <div className="tool-more" ref={boxRef} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        className="icon-btn tool-more-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={locale === 'ar' ? 'خيارات أخرى للأداة' : 'More for this tool'}
        onClick={() => { setOpen(!open); }}
      >
        <Icon name="more" size={20} />
      </button>
      {open && (
        <div className="tool-more-list" role="menu">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={item.danger === true ? 'tool-more-item tool-more-item--danger' : 'tool-more-item'}
              onClick={() => { setOpen(false); item.onSelect(); }}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
