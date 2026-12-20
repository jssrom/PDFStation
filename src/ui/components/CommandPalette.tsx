import { useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { normalizeForSearch } from '@core/utils/i18nHelpers';
import { remapKeyboardLayoutQuery } from '@core/utils/workspacePowerUserUtils';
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
  readonly onClose: () => void;
}

export function CommandPalette({ open, items, onSelectToolById, onClose }: CommandPaletteProps) {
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

  const questionSuggestions = useMemo(() => matchEverydayQuestions(query), [query]);

  const filtered = useMemo(() => {
    const q = normalizeForSearch(query);
    if (q.length === 0) return items.slice(0, 14);
    return items
      .filter((item) => {
        const hay = normalizeForSearch(`${item.label} ${item.pathHint ?? ''} ${item.category} ${item.keywords}`);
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
          aria-label={isAr ? 'ابحث عن أداة أو اسأل بلغتك اليومية' : 'Search tools or ask a plain question'}
          onChange={(e) => { setQuery(e.target.value); }}
          placeholder={isAr ? 'اسأل مثلاً: الملف كبير ما ينرفع، أدمج الهوية، أوقع ورقة...' : 'Ask or search... e.g. "My file is too big", ID card, sign, Word'}
        />

        {questionSuggestions.length > 0 && onSelectToolById !== undefined && (
          <div className="question-match-box" role="region" aria-label={isAr ? 'إجراءات مقترحة لسؤالك' : 'Proposed actions for your question'}>
            <div className="field-hint" style={{ margin: '0 0 0.35rem', fontSize: '0.78rem' }}>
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

        {(() => {
          const subModesCount = items.filter((i) => i.pathHint !== undefined).length;
          const primaryCount = items.length - subModesCount;
          return (
            <div className="field-hint" style={{ margin: '0 0 0.35rem', fontSize: '0.76rem' }}>
              {isAr
                ? `يشمل البحث ${String(primaryCount)} أداة رئيسية + ${String(subModesCount)} وضعاً فرعياً (موسومة باسم الأداة الأم).`
                : `Searching ${String(primaryCount)} primary tools + ${String(subModesCount)} sub-modes (tagged with parent tool).`}
            </div>
          );
        })()}
        {filtered.length === 0 && query.trim().length >= 2 && (() => {
          const remap = remapKeyboardLayoutQuery(query);
          if (remap.direction === 'none' || remap.remapped.length === 0) return null;
          return (
            <div className="alert-banner alert-banner--info" style={{ marginBlockEnd: '0.5rem' }} role="status">
              <span>
                ⌨ {isAr
                  ? `لم نجد نتائج لـ «${query.trim()}» — هل كتبت بلوحة مفاتيح مختلفة؟`
                  : `No results for "${query.trim()}" — possible keyboard layout mismatch?`}
              </span>
              <button type="button" className="btn btn--sm btn--primary" onClick={() => { setQuery(remap.remapped); }}>
                {isAr ? `جرّب: ${remap.remapped}` : `Try: ${remap.remapped}`}
              </button>
            </div>
          );
        })()}
        <ul className="command-list" role="listbox">
          {filtered.map((item, idx) => (
            <li key={item.id} role="option" aria-selected={idx === activeIndex}>
              <button
                type="button"
                className={idx === activeIndex ? 'command-item command-item--active' : 'command-item'}
                onMouseEnter={() => { setActiveIndex(idx); }}
                onClick={() => { item.onSelect(); onClose(); }}
              >
                <span>
                  {item.label}
                  {item.pathHint !== undefined && (
                    <small className="field-hint" style={{ display: 'block', margin: 0, fontSize: '0.76rem' }}>
                      {item.pathHint}
                    </small>
                  )}
                </span>
                <span className="meta-chip">{item.category}</span>
              </button>
            </li>
          ))}
          {filtered.length === 0 && questionSuggestions.length === 0 && (
            <li className="field-hint" style={{ padding: '0.75rem' }}>
              {isAr ? 'لا توجد نتائج مطابقة.' : 'No matching tools found.'}
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
