import type { ReactNode } from 'react';
import { getPrimaryToolFor, getToolEntry } from '@core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '@core/types.unified';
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

  const currentEntry = getToolEntry(activeTool);
  const primaryEntry = getPrimaryToolFor(activeTool);
  const modeTabs = (primaryEntry.modeTabs ?? []).filter(
    (tab) => tab.toolId !== 'desktop-batch' || isDesktopRuntime,
  );

  return (
    <div className="unified-tool-frame">
      <header className="unified-frame-header">
        <div className="unified-frame-title-row">
          <h2 className="unified-frame-title">
            {isAr ? primaryEntry.nameAr : primaryEntry.nameEn}
          </h2>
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
