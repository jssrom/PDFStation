import { useState } from 'react';
import {
  getPrimaryToolFor,
  getVisibleSidebarTools,
  TOOL_JOB_GROUPS,
  type ToolAudienceFilter,
  type ToolJobGroupId,
} from '@core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { isUniversityLabModeActive, type PreferredDigitStyle, type SidebarDensity } from '@core/utils/preferencesStore';
import { formatDisplayDigits, getToolIoFlowBadge } from '@core/utils/toolHintsUtils';
import { Icon } from './Icon';
import { getToolCatalogCounts } from '@core/utils/catalogAndQualityBadgesUtils';
import { useI18n } from '@i18n/I18nProvider';

export interface ToolSidebarProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly audienceFilter: ToolAudienceFilter;
  readonly onAudienceFilterChange: (next: ToolAudienceFilter) => void;
  readonly pinnedTools: readonly ActiveWorkspaceTool[];
  readonly onSelectTool: (tool: ActiveWorkspaceTool) => void;
  readonly onTogglePin: (tool: ActiveWorkspaceTool) => void;
  readonly isDesktopRuntime: boolean;
  readonly density: SidebarDensity;
  readonly digitStyle?: PreferredDigitStyle;
  readonly onToggleDensity: () => void;
}

const COLLAPSED_GROUPS_KEY = 'pdftoolbox.sidebar.collapsed.v1';

const DEFAULT_COLLAPSED_GROUPS: ReadonlySet<ToolJobGroupId> = new Set<ToolJobGroupId>(['print-studio']);

function loadCollapsedGroups(): ReadonlySet<ToolJobGroupId> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_GROUPS_KEY);
    if (raw === null) return new Set(DEFAULT_COLLAPSED_GROUPS);
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is ToolJobGroupId => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

function saveCollapsedGroups(groups: ReadonlySet<ToolJobGroupId>): void {
  try {
    if (!isUniversityLabModeActive()) window.localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(Array.from(groups)));
  } catch {
    // Ignore restricted storage
  }
}

export function ToolSidebar({
  activeTool,
  audienceFilter,
  onAudienceFilterChange,
  pinnedTools,
  onSelectTool,
  onTogglePin,
  isDesktopRuntime,
  density,
  digitStyle = 'western',
  onToggleDensity,
}: ToolSidebarProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  const [collapsed, setCollapsed] = useState<ReadonlySet<ToolJobGroupId>>(loadCollapsedGroups);

  const activePrimaryId = getPrimaryToolFor(activeTool).id;
  const visibleTools = getVisibleSidebarTools(audienceFilter, isDesktopRuntime);

  const toggleGroup = (groupId: ToolJobGroupId): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      saveCollapsedGroups(next);
      return next;
    });
  };

  const audiences: readonly { readonly id: ToolAudienceFilter; readonly label: string }[] = [
    { id: 'all', label: dict.audiences.all },
    { id: 'everyday', label: dict.audiences.everyday },
    { id: 'student', label: dict.audiences.student },
    { id: 'teacher', label: dict.audiences.teacher },
    { id: 'designer', label: dict.audiences.designer },
  ];

  return (
    <aside className={density === "compact" ? "tool-sidebar tool-sidebar--compact" : "tool-sidebar"} aria-label={isAr ? 'قائمة الأدوات المصنّفة حسب المهمة' : 'Tools by Job'}>
      {(() => {
        const counts = getToolCatalogCounts(isDesktopRuntime);
        const activeAudLabel = audiences.find((a) => a.id === audienceFilter)?.label ?? dict.audiences.all;
        const shownCount = formatDisplayDigits(visibleTools.length, digitStyle);
        const totalCount = formatDisplayDigits(counts.totalRegisteredCount, digitStyle);
        return (
          <div className="sidebar-active-category-bar" role="status" aria-live="polite" style={{ marginBlockEnd: '0.4rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>
              {isAr ? `${activeAudLabel} (${shownCount} من ${totalCount})` : `${activeAudLabel} (${shownCount} / ${totalCount})`}
            </span>
            <button type="button" className="btn btn--sm" onClick={onToggleDensity} title={isAr ? 'تبديل كثافة القائمة' : 'Toggle sidebar density'}>
              {density === 'compact' ? (isAr ? 'مريح' : 'Comfort') : (isAr ? 'مضغوط' : 'Compact')}
            </button>
          </div>
        );
      })()}
      <div className="audience-filter-bar" role="tablist" aria-label={dict.workspace.filterByRole}>
        {audiences.map((aud) => (
          <button
            key={aud.id}
            type="button"
            role="tab"
            aria-selected={audienceFilter === aud.id}
            className={audienceFilter === aud.id ? 'audience-pill audience-pill--active' : 'audience-pill'}
            onClick={() => { onAudienceFilterChange(aud.id); }}
          >
            {aud.label}
          </button>
        ))}
      </div>

      {TOOL_JOB_GROUPS.map((group) => {
        const items = visibleTools.filter((t) => t.group === group.id);
        if (items.length === 0) return null;
        // The Designer filter exists to show the print-shop tools, so never hide them behind a collapsed group there.
        const forcedOpen = audienceFilter === 'designer' && group.id === 'print-studio';
        const isCollapsed = !forcedOpen && collapsed.has(group.id) && !items.some((t) => t.id === activePrimaryId);

        return (
          <div key={group.id} className="sidebar-group">
            <button
              type="button"
              className="sidebar-group-toggle"
              aria-expanded={!isCollapsed}
              onClick={() => { toggleGroup(group.id); }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}><span className="group-hue-dot" style={{ background: `var(${group.tintToken})` }} aria-hidden="true" />{isAr ? group.titleAr : group.titleEn}</span>
              <span className="badge-pill">
                {formatDisplayDigits(items.length, digitStyle)} {isCollapsed ? '▸' : '▾'}
              </span>
            </button>

            {!isCollapsed &&
              items.map((item) => {
                const isPinned = pinnedTools.includes(item.id);
                const isActive = activePrimaryId === item.id;
                return (
                  <div key={item.id} className="sidebar-item-row">
                    <button
                      type="button"
                      className={isActive ? 'tool-tab tool-tab--active' : 'tool-tab'}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => { onSelectTool(item.id); }}
                    >
                      <span className="tool-tab-name" title={isAr ? item.nameAr : item.nameEn}>{isAr ? item.nameAr : item.nameEn}</span>
                      {/* The badge only when the result is not a PDF (Word, Excel, images, a report): nearly every tool is PDF → PDF. */}
                      {getToolIoFlowBadge(item.id, isAr) !== 'PDF → PDF' && (
                        <span className="tool-io-badge" aria-hidden="true">{getToolIoFlowBadge(item.id, isAr)}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className={isPinned ? 'pin-btn pin-btn--active' : 'pin-btn'}
                      aria-label={
                        isAr
                          ? isPinned ? `إلغاء تثبيت ${item.nameAr}` : `تثبيت ${item.nameAr}`
                          : isPinned ? `Unpin ${item.nameEn}` : `Pin ${item.nameEn}`
                      }
                      onClick={() => { onTogglePin(item.id); }}
                    >
                      <Icon name={isPinned ? 'star-filled' : 'star'} size={14} />
                    </button>
                  </div>
                );
              })}
          </div>
        );
      })}
    </aside>
  );
}
