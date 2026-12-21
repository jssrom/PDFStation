import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { getPrimaryToolFor, getToolEntry, TOOL_JOB_GROUPS } from '@core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { HONEST_TOOL_LIMITS } from '@core/utils/toolLimitsAndRecovery';
import { TOOL_MICRO_GUIDES } from '@core/utils/toolMicroGuides';
import {
  applyPlainLanguageText,
  shouldShowOriginalSafeNote,
} from '@core/utils/uxPolishBatch1Utils';
import type { PreferredDigitStyle } from '@core/utils/preferencesStore';
import { formatDisplayDigits, getToolCapabilityFacts } from '@core/utils/toolHintsUtils';
import { useI18n } from '@i18n/I18nProvider';
import { Icon } from './Icon';

export interface UnifiedToolFrameProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly onSwitchToolMode: (tool: ActiveWorkspaceTool) => void;
  readonly activeDocName: string | null;
  readonly totalDocsCount: number;
  readonly isDesktopRuntime: boolean;
  readonly plainLanguageMode?: boolean;
  readonly digitStyle?: PreferredDigitStyle;
  readonly children: ReactNode;
}

export function UnifiedToolFrame({
  activeTool,
  onSwitchToolMode,
  activeDocName,
  totalDocsCount,
  isDesktopRuntime,
  plainLanguageMode = false,
  digitStyle = 'western',
  children,
}: UnifiedToolFrameProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const currentEntry = getToolEntry(activeTool);
  const primaryEntry = getPrimaryToolFor(activeTool);
  const groupSpec = TOOL_JOB_GROUPS.find((g) => g.id === primaryEntry.group);
  const honestLimit = HONEST_TOOL_LIMITS[activeTool];
  // Only warnings need a line here (e.g. the one-time OCR download); "works offline" is the default.
  const warnFacts = getToolCapabilityFacts(activeTool).filter((fact) => fact.tone === 'warn');

  const headerTintStyle = (groupSpec !== undefined
    ? { '--active-group-tint': `var(${groupSpec.tintToken})` }
    : {}) as CSSProperties;
  const modeTabs = (primaryEntry.modeTabs ?? []).filter(
    (tab) => tab.toolId !== 'desktop-batch' || isDesktopRuntime,
  );

  return (
    <div className="unified-tool-frame">
      {/* The tool name and description are shown once, in the card above the drop area. */}
      <header className="unified-frame-header" style={headerTintStyle}>
        {activeDocName !== null && currentEntry.isGenerator !== true && (
          <span className="working-on-chip">
            <span>{dict.workspace.workingOn}</span>
            <strong><bdi>{activeDocName}</bdi></strong>
            {totalDocsCount > 1 && <span className="badge-pill">+{formatDisplayDigits(totalDocsCount - 1, digitStyle)}</span>}
          </span>
        )}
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
          <div className="unified-mode-tabs" role="tablist" aria-label={dict.workspace.modeSwitchLabel}>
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

/** Reads the tool name, purpose and short guide aloud (shown next to the tool name). */
export function ReadToolAloudButton({ activeTool }: { readonly activeTool: ActiveWorkspaceTool }) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [readingHelp, setReadingHelp] = useState(false);

  useEffect(() => {
    setReadingHelp(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [activeTool, locale]);

  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;

  const handleToggle = (): void => {
    if (readingHelp) {
      window.speechSynthesis.cancel();
      setReadingHelp(false);
      return;
    }
    const primaryEntry = getPrimaryToolFor(activeTool);
    const currentEntry = getToolEntry(activeTool);
    const guide = TOOL_MICRO_GUIDES[activeTool];
    const spoken = isAr
      ? `${primaryEntry.nameAr}. ${currentEntry.purposeAr} ${guide.ar}`
      : `${primaryEntry.nameEn}. ${currentEntry.purposeEn} ${guide.en}`;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(spoken);
    utter.lang = isAr ? 'ar-SA' : 'en-US';
    utter.onend = () => { setReadingHelp(false); };
    utter.onerror = () => { setReadingHelp(false); };
    setReadingHelp(true);
    window.speechSynthesis.speak(utter);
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
