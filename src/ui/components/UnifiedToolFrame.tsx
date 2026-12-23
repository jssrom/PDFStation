import { useEffect, useRef, useState, type ReactNode } from 'react';
import { inAndroidApp } from '@pwa/androidApp';
import { getPrimaryToolFor, getToolEntry } from '@core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { HONEST_TOOL_LIMITS } from '@core/utils/toolLimitsAndRecovery';
import { TOOL_MICRO_GUIDES } from '@core/utils/toolMicroGuides';
import {
  applyPlainLanguageText,
  shouldShowOriginalSafeNote,
} from '@core/utils/uxPolishBatch1Utils';
import { getToolCapabilityFacts } from '@core/utils/toolHintsUtils';
import { useI18n } from '@i18n/I18nProvider';
import { Icon } from './Icon';

export interface UnifiedToolFrameProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly onSwitchToolMode: (tool: ActiveWorkspaceTool) => void;
  readonly isDesktopRuntime: boolean;
  readonly plainLanguageMode?: boolean;
  readonly children: ReactNode;
}

export function UnifiedToolFrame({
  activeTool,
  onSwitchToolMode,
  isDesktopRuntime,
  plainLanguageMode = false,
  children,
}: UnifiedToolFrameProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const primaryEntry = getPrimaryToolFor(activeTool);
  const honestLimit = HONEST_TOOL_LIMITS[activeTool];
  // Only warnings need a line here (e.g. the one-time OCR download); "works offline" is the default.
  const warnFacts = getToolCapabilityFacts(activeTool, inAndroidApp()).filter((fact) => fact.tone === 'warn');

  const modeTabs = (primaryEntry.modeTabs ?? []).filter(
    (tab) => tab.toolId !== 'desktop-batch' || isDesktopRuntime,
  );

  // On phones the modes are one row that slides, so the chosen one is brought into view.
  const tabsRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const row = tabsRef.current;
    const chosen = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row === null || chosen === null || chosen === undefined || row.scrollWidth <= row.clientWidth) return;
    const middle = chosen.offsetLeft + chosen.offsetWidth / 2 - row.clientWidth / 2;
    row.scrollTo({ left: middle });
  }, [activeTool, locale]);

  return (
    <div className="unified-tool-frame">
      {/* The tool name and description are shown once, in the card above the drop area. */}
      <header className="unified-frame-header">
        {warnFacts.map((fact) => (
          <p key={fact.id} className="field-hint" style={{ margin: 0, color: 'var(--status-warn)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <Icon name="alert" size={14} />
            <span>{isAr ? fact.labelAr : fact.labelEn}</span>
          </p>
        ))}
        {shouldShowOriginalSafeNote(activeTool) && (
          <p className="field-hint text-safe" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <Icon name="shield" size={14} />
            <span>{isAr ? 'ملفك الأصلي يبقى آمناً دون تعديل — هذه الأداة تنشئ نسخة جديدة.' : 'Your original file is never modified — this creates a new copy.'}</span>
          </p>
        )}
        {honestLimit !== undefined && (
          <p className="field-hint" style={{ margin: 0, color: 'var(--status-warn)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <Icon name="alert" size={14} />
            <span>{applyPlainLanguageText(isAr ? honestLimit.ar : honestLimit.en, plainLanguageMode, isAr)}</span>
          </p>
        )}

        {modeTabs.length > 1 && (
          <div className="unified-mode-tabs" role="tablist" ref={tabsRef} aria-label={dict.workspace.modeSwitchLabel}>
            {modeTabs.map((tab) => {
              const selected = activeTool === tab.toolId;
              return (
                <button
                  key={tab.toolId}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={selected ? 'unified-mode-tab unified-mode-tab--active' : 'unified-mode-tab'}
                  onClick={() => { onSwitchToolMode(tab.toolId); }}
                >
                  {isAr ? tab.labelAr : tab.labelEn}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {children}
    </div>
  );
}

export const canReadAloud = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window;

/** Reads the tool name, purpose and short guide aloud. */
export function readToolAloud(activeTool: ActiveWorkspaceTool, isAr: boolean, onEnd?: () => void): void {
  const primaryEntry = getPrimaryToolFor(activeTool);
  const currentEntry = getToolEntry(activeTool);
  const guide = TOOL_MICRO_GUIDES[activeTool];
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(isAr
    ? `${primaryEntry.nameAr}. ${currentEntry.purposeAr} ${guide.ar}`
    : `${primaryEntry.nameEn}. ${currentEntry.purposeEn} ${guide.en}`);
  utter.lang = isAr ? 'ar-SA' : 'en-US';
  utter.onend = () => { onEnd?.(); };
  utter.onerror = () => { onEnd?.(); };
  window.speechSynthesis.speak(utter);
}

/** The same as a button next to the tool name; pressing it again stops the voice. */
export function ReadToolAloudButton({ activeTool }: { readonly activeTool: ActiveWorkspaceTool }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [readingHelp, setReadingHelp] = useState(false);

  useEffect(() => {
    setReadingHelp(false);
    if (canReadAloud()) window.speechSynthesis.cancel();
  }, [activeTool, locale]);

  if (!canReadAloud()) return null;

  const handleToggle = (): void => {
    if (readingHelp) { window.speechSynthesis.cancel(); setReadingHelp(false); return; }
    setReadingHelp(true);
    readToolAloud(activeTool, isAr, () => { setReadingHelp(false); });
  };

  return (
    <button
      type="button"
      className={readingHelp ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
      aria-label={isAr ? 'قراءة شرح الأداة بصوت عالٍ' : 'Read tool instructions aloud'}
      onClick={handleToggle}
    >
      <Icon name={readingHelp ? 'close' : 'help'} size={14} />
    </button>
  );
}
