import { useRef } from 'react';
import { useI18n } from '@i18n/I18nProvider';

export type MenuTab = 'look' | 'privacy' | 'about';
const TABS: readonly { readonly id: MenuTab; readonly ar: string; readonly en: string }[] = [
  { id: 'look', ar: 'المظهر', en: 'Appearance' },
  { id: 'privacy', ar: 'الخصوصية', en: 'Privacy' },
  { id: 'about', ar: 'حول', en: 'About' },
];

export interface MenuTabsProps {
  readonly tab: MenuTab;
  readonly onChange: (tab: MenuTab) => void;
  /** Shows a dot on "About", where the news is. */
  readonly hasNews: boolean;
}

/** The three parts of the main menu. The left and right arrow keys move between them. */
export function MenuTabs({ tab, onChange, hasNews }: MenuTabsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const listRef = useRef<HTMLDivElement | null>(null);

  return (
    <div
      ref={listRef}
      className="menu-tabs"
      role="tablist"
      aria-label={isAr ? 'أقسام القائمة' : 'Menu sections'}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (step === 0) return;
        e.preventDefault();
        const at = TABS.findIndex((t) => t.id === tab);
        const next = TABS[(at + (isAr ? -step : step) + TABS.length) % TABS.length];
        if (next === undefined) return;
        onChange(next.id);
        listRef.current?.querySelector<HTMLElement>(`#menu-tab-${next.id}`)?.focus();
      }}
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          id={`menu-tab-${t.id}`}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          aria-controls="menu-panel"
          tabIndex={tab === t.id ? 0 : -1}
          className={tab === t.id ? 'unified-mode-tab unified-mode-tab--active' : 'unified-mode-tab'}
          onClick={() => { onChange(t.id); }}
        >
          {isAr ? t.ar : t.en}
          {t.id === 'about' && hasNews && <span className="menu-tab-dot" role="img" aria-label={isAr ? '(جديد)' : '(new)'} />}
        </button>
      ))}
    </div>
  );
}
