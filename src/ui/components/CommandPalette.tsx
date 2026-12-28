import { useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { readSetup, type SearchSetup } from '@core/utils/searchSetup';
import { searchTools, suggestOtherKeyboard } from '@core/utils/toolSearch';
import { matchEverydayQuestions } from '@core/utils/uxIntelligence';
import { useI18n } from '@i18n/I18nProvider';
import { useModalA11y } from '@ui/hooks/useModalA11y';

export interface CommandPaletteItem {
  readonly id: string;
  readonly label: string;
  readonly pathHint?: string;
  readonly category: string;
  readonly keywords: string;
  readonly onSelect: () => void;
}

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly items: readonly CommandPaletteItem[];
  readonly onSelectToolById?: (toolId: ActiveWorkspaceTool) => void;
  readonly onSetup: (setup: SearchSetup) => void;
  readonly onClose: () => void;
}

const INSTEAD: readonly ActiveWorkspaceTool[] = ['merge', 'compress', 'pdf-to-word', 'sign-handwritten', 'fix-arabic-direction'];

export function CommandPalette({ open, items, onSelectToolById, onSetup, onClose }: CommandPaletteProps) {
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
    const found = (query.trim().length === 0 ? items : searchTools(items, query)).slice(0, 14);
    // "under 2 MB" opens the tool with that size filled in.
    const setup = readSetup(query);
    if (setup === null) return found;
    const ready: CommandPaletteItem = {
      id: 'setup', label: isAr ? setup.labelAr : setup.labelEn, category: isAr ? 'جاهز' : 'Ready to go', keywords: '', onSelect: () => { onSetup(setup); },
    };
    return [ready, ...found];
  }, [isAr, items, onSetup, query]);
  /** Nothing found: the tools most people need, so that the search never ends at a wall. */
  const instead = useMemo(() => (filtered.length > 0 ? [] : INSTEAD.flatMap((id) => items.filter((i) => i.id === `tool-${id}`))), [filtered, items]);
  const listed = filtered.length > 0 ? filtered : instead;
  // Enter never opens a tool that was not searched for.
  const isChosen = (index: number): boolean => filtered.length > 0 && index === activeIndex;
  /** Only for a tool the list below does not already show near the top. */
  const questionSuggestions = useMemo(() => {
    const top = new Set(filtered.slice(0, 5).map((item) => item.id));
    return matchEverydayQuestions(query).filter((q) => !top.has(`tool-${q.toolId}`));
  }, [filtered, query]);
  const otherKeyboard = useMemo(() => (query.trim().length >= 2 ? suggestOtherKeyboard(items, query) : null), [items, query]);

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
          aria-label={isAr ? 'ابحث عن أداة أو اسأل بلغتك اليومية' : 'Search tools or ask a plain question'}
          onChange={(e) => { setQuery(e.target.value); }}
          placeholder={isAr ? 'مثال: أقل من 2 ميجا، الصفحات 3-5، أوقّع ورقة' : 'For example: under 2 MB, pages 3-5, sign, Word'}
        />

        {questionSuggestions.length > 0 && onSelectToolById !== undefined && (
          <div className="question-match-box" role="region" aria-label={isAr ? 'إجراءات مقترحة لسؤالك' : 'Proposed actions for your question'}>
            <div className="field-hint" style={{ margin: '0 0 0.35rem', fontSize: 'var(--text-xs)' }}>
              💡 {isAr ? 'هل تقصد:' : 'Suggested workflow:'}
            </div>
            {questionSuggestions.map((qm) => (
              <button
                key={`q-${qm.toolId}`}
                type="button"
                className="command-item"
                onClick={() => { onSelectToolById(qm.toolId); onClose(); }}
              >
                <span>
                  <strong>{isAr ? qm.proposedActionAr : qm.proposedActionEn}</strong>
                  <br />
                  <small className="field-hint" style={{ margin: 0 }}>{isAr ? qm.questionAr : qm.questionEn}</small>
                </span>
                <span className="meta-chip">➜</span>
              </button>
            ))}
          </div>
        )}

        {otherKeyboard !== null && (
          <div className="alert-banner alert-banner--info" style={{ marginBlockEnd: '0.5rem' }} role="status">
            <span>⌨ {isAr ? 'يبدو أن لوحة المفاتيح على لغة أخرى.' : 'Your keyboard seems to be set to another language.'}</span>
            <button type="button" className="btn btn--sm btn--primary" onClick={() => { setQuery(otherKeyboard); }}>
              {isAr ? `ابحث عن: ${otherKeyboard}` : `Search for: ${otherKeyboard}`}
            </button>
          </div>
        )}
        {filtered.length === 0 && questionSuggestions.length === 0 && (
          <p className="field-hint" role="status" style={{ padding: '0.4rem 0.75rem', margin: 0 }}>
            {isAr ? `لا توجد أداة بهذه الكلمات. جرّب كلمة أقصر، أو اختر من الأكثر استخداماً:` : 'No tool with these words. Try a shorter word, or choose one of the most used:'}
          </p>
        )}
        <ul className="command-list" role="listbox">
          {listed.map((item, idx) => (
            <li key={item.id} role="option" aria-selected={isChosen(idx)}>
              <button
                type="button"
                className={isChosen(idx) ? 'command-item command-item--active' : 'command-item'}
                onMouseEnter={() => { setActiveIndex(idx); }}
                onClick={() => { item.onSelect(); onClose(); }}
              >
                <span>
                  {item.label}
                  {item.pathHint !== undefined && (
                    <small className="field-hint" style={{ display: 'block', margin: 0, fontSize: 'var(--text-xs)' }}>
                      {item.pathHint}
                    </small>
                  )}
                </span>
                <span className="meta-chip">{item.category}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
