import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { getPrimaryToolFor, getToolEntry, TOOL_JOB_GROUPS } from '@core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { HONEST_TOOL_LIMITS } from '@core/utils/toolLimitsAndRecovery';
import { TOOL_MICRO_GUIDES } from '@core/utils/toolMicroGuides';
import { useI18n } from '@i18n/I18nProvider';

export interface UnifiedToolFrameProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly onSwitchToolMode: (tool: ActiveWorkspaceTool) => void;
  readonly activeDocName: string | null;
  readonly totalDocsCount: number;
  readonly isDesktopRuntime: boolean;
  readonly children: ReactNode;
}

export function UnifiedToolFrame({
  activeTool,
  onSwitchToolMode,
  activeDocName,
  totalDocsCount,
  isDesktopRuntime,
  children,
}: UnifiedToolFrameProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const [readingHelp, setReadingHelp] = useState(false);

  useEffect(() => {
    setReadingHelp(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [activeTool, locale]);

  const currentEntry = getToolEntry(activeTool);
  const primaryEntry = getPrimaryToolFor(activeTool);
  const groupSpec = TOOL_JOB_GROUPS.find((g) => g.id === primaryEntry.group);
  const honestLimit = HONEST_TOOL_LIMITS[activeTool];

  const handleToggleReadInstructions = (): void => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (readingHelp) {
      window.speechSynthesis.cancel();
      setReadingHelp(false);
      return;
    }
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
  const headerTintStyle = (groupSpec !== undefined
    ? { '--active-group-tint': `var(${groupSpec.tintToken})` }
    : {}) as CSSProperties;
  const modeTabs = (primaryEntry.modeTabs ?? []).filter(
    (tab) => tab.toolId !== 'desktop-batch' || isDesktopRuntime,
  );

  return (
    <div className="unified-tool-frame">
      <header className="unified-frame-header" style={headerTintStyle}>
        <div className="unified-frame-title-row">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
            <h2 className="unified-frame-title">
              {isAr ? primaryEntry.nameAr : primaryEntry.nameEn}
            </h2>
            <button
              type="button"
              className={readingHelp ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
              aria-label={isAr ? 'قراءة شرح الأداة بصوت عالٍ' : 'Read tool instructions aloud'}
              onClick={handleToggleReadInstructions}
            >
              {readingHelp ? '⏹' : '🔊'}
            </button>
          </div>
          {activeDocName !== null && currentEntry.isGenerator !== true && (
            <span className="working-on-chip">
              <span>{dict.workspace.workingOn}</span>
              <strong><bdi>{activeDocName}</bdi></strong>
              {totalDocsCount > 1 && <span className="badge-pill">+{String(totalDocsCount - 1)}</span>}
            </span>
          )}
        </div>

        <p className="field-hint" style={{ margin: 0 }}>
          {isAr ? currentEntry.purposeAr : currentEntry.purposeEn}
        </p>
        {honestLimit !== undefined && (
          <p className="field-hint" style={{ margin: 0, color: 'var(--status-warn)' }}>
            ℹ {isAr ? honestLimit.ar : honestLimit.en}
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
