import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { getPrimaryToolFor, getToolEntry, TOOL_JOB_GROUPS } from '@core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { HONEST_TOOL_LIMITS } from '@core/utils/toolLimitsAndRecovery';
import { TOOL_MICRO_GUIDES } from '@core/utils/toolMicroGuides';
import {
  applyPlainLanguageText,
  computeWorkspaceProgressStep,
  shouldShowOriginalSafeNote,
} from '@core/utils/uxPolishBatch1Utils';
import type { PreferredDigitStyle } from '@core/utils/preferencesStore';
import {
  formatDisplayDigits,
  getToolCapabilityFacts,
  getToolIoFlowBadge,
} from '@core/utils/uiFriendlinessPhase4Utils';
import { useI18n } from '@i18n/I18nProvider';
import { Icon } from './Icon';

export interface UnifiedToolFrameProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly onSwitchToolMode: (tool: ActiveWorkspaceTool) => void;
  readonly activeDocName: string | null;
  readonly totalDocsCount: number;
  readonly isDesktopRuntime: boolean;
  readonly hasRequiredFiles?: boolean;
  readonly canRun?: boolean;
  readonly hasResult?: boolean;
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
  hasRequiredFiles = false,
  canRun = false,
  hasResult = false,
  plainLanguageMode = false,
  digitStyle = 'western',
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
  const progressSteps = computeWorkspaceProgressStep({
    isGenerator: currentEntry.isGenerator === true,
    hasRequiredFiles: hasRequiredFiles || totalDocsCount > 0,
    canRun,
    hasResult,
  });
  const purposeText = applyPlainLanguageText(isAr ? currentEntry.purposeAr : currentEntry.purposeEn, plainLanguageMode, isAr);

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
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <h2 className="unified-frame-title">
              {isAr ? primaryEntry.nameAr : primaryEntry.nameEn}
            </h2>
            <span className="tool-io-badge">{getToolIoFlowBadge(activeTool, isAr)}</span>
            <button
              type="button"
              className={readingHelp ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
              aria-label={isAr ? 'قراءة شرح الأداة بصوت عالٍ' : 'Read tool instructions aloud'}
              onClick={handleToggleReadInstructions}
            >
              <Icon name={readingHelp ? 'close' : 'help'} size={14} />
            </button>
          </div>
          {activeDocName !== null && currentEntry.isGenerator !== true && (
            <span className="working-on-chip">
              <span>{dict.workspace.workingOn}</span>
              <strong><bdi>{activeDocName}</bdi></strong>
              {totalDocsCount > 1 && <span className="badge-pill">+{formatDisplayDigits(totalDocsCount - 1, digitStyle)}</span>}
            </span>
          )}
        </div>

        <div className="tool-facts-row" role="list" aria-label={isAr ? 'خصائص الأداة' : 'Tool facts'}>
          {getToolCapabilityFacts(activeTool).map((fact) => (
            <span
              key={fact.id}
              role="listitem"
              className={fact.tone === 'safe' ? 'badge-pill send-badge--ok' : fact.tone === 'warn' ? 'badge-pill send-badge--over' : 'badge-pill'}
            >
              {isAr ? fact.labelAr : fact.labelEn}
            </span>
          ))}
        </div>

        <ol className="progress-step-rail" aria-label={isAr ? 'مراحل المهمة' : 'Workflow steps'}>
          {progressSteps.steps.map((st) => (
            <li key={st.num} className={`progress-step-item progress-step-item--${st.state}`} {...(st.state === 'active' ? { 'aria-current': 'step' as const } : {})}>
              <span className="progress-step-num" aria-hidden="true">
                {st.state === 'done' ? <Icon name="check" size={12} /> : formatDisplayDigits(st.num, digitStyle)}
              </span>
              <span>{isAr ? st.labelAr : st.labelEn}</span>
            </li>
          ))}
        </ol>

        <p className="field-hint" style={{ margin: 0 }}>
          {purposeText}
        </p>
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
