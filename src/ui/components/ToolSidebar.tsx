import { useState, type ReactNode } from 'react';
import {
  getPrimaryToolFor,
  getVisibleSidebarTools,
  isForSpecialists,
  TOOL_JOB_GROUPS,
  type ToolAudienceFilter,
  type ToolJobGroupId,
  type ToolRegistryEntry,
} from '@core/registry/toolRegistry';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import type { PreferredDigitStyle, SidebarDensity } from '@core/utils/preferencesStore';
import { formatDisplayDigits, getToolIoFlowBadge } from '@core/utils/toolHintsUtils';
import { Icon } from './Icon';
import { useI18n } from '@i18n/I18nProvider';

export interface ToolSidebarProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly audienceFilter: ToolAudienceFilter;
  readonly onAudienceFilterChange: (next: ToolAudienceFilter) => void;
  readonly pinnedTools: readonly ActiveWorkspaceTool[];
  /** Recently used tools, newest first (shown at the top of the list). */
  readonly recentTools?: readonly ActiveWorkspaceTool[];
  /** Tool names for the favourites/recent shortcuts. */
  readonly toolLabel?: (tool: ActiveWorkspaceTool) => string;
  /** Phone sheet: shows a close button. */
  readonly onClose?: () => void;
  readonly onSelectTool: (tool: ActiveWorkspaceTool) => void;
  readonly onTogglePin: (tool: ActiveWorkspaceTool) => void;
  readonly isDesktopRuntime: boolean;
  readonly density: SidebarDensity;
  readonly digitStyle?: PreferredDigitStyle;
}

/** What most people come for. The rest waits in the groups below. */
const MOST_USED: readonly ActiveWorkspaceTool[] = [
  'merge', 'split', 'organize', 'compress', 'pdf-to-word', 'images-to-pdf', 'office-to-pdf', 'sign-handwritten',
  'edit-text', 'type-and-fill', 'mark-pdf', 'fix-arabic-direction', 'offline-ocr', 'fix-scan', 'encrypt', 'true-redaction',
];

/** When a role filter leaves this many tools or fewer, every group is shown open. */
const SHORT_LIST_SIZE = 20;

export function ToolSidebar({
  activeTool,
  audienceFilter,
  onAudienceFilterChange,
  pinnedTools,
  recentTools = [],
  toolLabel,
  onClose,
  onSelectTool,
  onTogglePin,
  isDesktopRuntime,
  density,
  digitStyle = 'western',
}: ToolSidebarProps) {
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  // Groups the user opened or closed by hand in this visit. Otherwise only the group of the
  // current tool is open, so the list stays short (suggestion 8).
  const [groupChoice, setGroupChoice] = useState<ReadonlyMap<ToolJobGroupId, boolean>>(new Map());

  const activePrimaryId = getPrimaryToolFor(activeTool).id;
  const allTools = getVisibleSidebarTools(audienceFilter, isDesktopRuntime);
  // Whoever chose a role wants to see all of its tools. Everyone else gets the short list first.
  const forEveryone = audienceFilter === 'all' || audienceFilter === 'everyday';
  const visibleTools = forEveryone ? allTools.filter((t) => !isForSpecialists(t.id)) : allTools;
  const specialist = forEveryone ? allTools.filter((t) => isForSpecialists(t.id)) : [];
  const [specialistChoice, setSpecialistChoice] = useState<boolean | null>(null);
  const specialistOpen = specialistChoice ?? specialist.some((t) => t.id === getPrimaryToolFor(activeTool).id);
  const shortList = visibleTools.length <= SHORT_LIST_SIZE;
  const mostUsed = forEveryone ? MOST_USED.flatMap((id) => visibleTools.filter((t) => t.id === id)) : [];

  const isGroupOpen = (groupId: ToolJobGroupId, hasActive: boolean): boolean => {
    const choice = groupChoice.get(groupId);
    if (choice !== undefined) return choice;
    // The Designer filter exists to show the print-shop tools, so never hide them there.
    if (audienceFilter === 'designer' && groupId === 'print-studio') return true;
    return (hasActive && !mostUsed.some((t) => t.id === activePrimaryId)) || shortList;
  };

  const toggleGroup = (groupId: ToolJobGroupId, open: boolean): void => {
    setGroupChoice((prev) => new Map(prev).set(groupId, !open));
  };

  const audiences: readonly { readonly id: ToolAudienceFilter; readonly label: string }[] = [
    { id: 'all', label: isAr ? 'الجميع' : 'Everyone' },
    { id: 'everyday', label: isAr ? 'الاستخدام اليومي' : 'Everyday use' },
    { id: 'student', label: isAr ? 'الطلاب' : 'Students' },
    { id: 'teacher', label: isAr ? 'المعلمين' : 'Teachers' },
    { id: 'designer', label: isAr ? 'المصممين' : 'Designers' },
  ];
  const label = (tool: ActiveWorkspaceTool): string => toolLabel?.(tool) ?? tool;
  const recentShortcuts = recentTools.filter((t) => !pinnedTools.includes(t)).slice(0, 4);

  const row = (item: ToolRegistryEntry): ReactNode => {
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
  };

  return (
    <aside className={density === "compact" ? "tool-sidebar tool-sidebar--compact" : "tool-sidebar"} aria-label={isAr ? 'قائمة الأدوات المصنّفة حسب المهمة' : 'Tools by Job'}>
      {onClose !== undefined && (
        <div className="sidebar-sheet-head">
          <strong>{isAr ? 'كل الأدوات' : 'All tools'}</strong>
          <button type="button" className="icon-btn" aria-label={isAr ? 'إغلاق' : 'Close'} onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
      )}
      {/* One choice for who the tools are for, and a plain count (suggestions 9 and 10). */}
      <div className="sidebar-active-category-bar">
        <label className="sidebar-audience">
          <span>{isAr ? 'الأدوات لـ' : 'Tools for'}</span>
          <select
            className="select-input"
            value={audienceFilter}
            aria-label={dict.workspace.filterByRole}
            onChange={(e) => { onAudienceFilterChange(e.target.value as ToolAudienceFilter); }}
          >
            {audiences.map((aud) => <option key={aud.id} value={aud.id}>{aud.label}</option>)}
          </select>
        </label>
        <span className="sidebar-count" role="status" aria-live="polite">
          {isAr ? `${formatDisplayDigits(visibleTools.length, digitStyle)} أداة` : `${formatDisplayDigits(visibleTools.length, digitStyle)} tools`}
        </span>
      </div>

      {/* Favourites and recent tools sit here on tool pages, instead of a full row above the page (suggestion 11). */}
      {(pinnedTools.length > 0 || recentShortcuts.length > 0) && (
        <div className="sidebar-shortcuts">
          {pinnedTools.length > 0 && (
            <div className="sidebar-shortcuts-row" role="group" aria-label={dict.workspace.pinnedTools}>
              <span className="sidebar-shortcuts-label">★ {dict.workspace.pinnedTools}</span>
              {pinnedTools.map((t) => (
                <button key={`pin-${t}`} type="button" className={getPrimaryToolFor(t).id === activePrimaryId ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { onSelectTool(t); }}>
                  {label(t)}
                </button>
              ))}
            </div>
          )}
          {recentShortcuts.length > 0 && (
            <div className="sidebar-shortcuts-row" role="group" aria-label={dict.workspace.recentTools}>
              <span className="sidebar-shortcuts-label">{dict.workspace.recentTools}</span>
              {recentShortcuts.map((t) => (
                <button key={`recent-${t}`} type="button" className={getPrimaryToolFor(t).id === activePrimaryId ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { onSelectTool(t); }}>
                  {label(t)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {mostUsed.length > 0 && (
        <div className="sidebar-group sidebar-most-used" role="group" aria-label={isAr ? 'الأكثر استخداماً' : 'Most used'}>
          <strong className="sidebar-heading">{isAr ? 'الأكثر استخداماً' : 'Most used'}</strong>
          {mostUsed.map(row)}
          <strong className="sidebar-heading">{isAr ? 'كل الأدوات حسب النوع' : 'All tools by kind'}</strong>
        </div>
      )}
      {TOOL_JOB_GROUPS.map((group) => {
        // Tools for everyday use come first in each group.
        const items = visibleTools.filter((t) => t.group === group.id).sort((a, b) => Number(b.audiences.includes('everyday')) - Number(a.audiences.includes('everyday')));
        if (items.length === 0) return null;
        const isCollapsed = !isGroupOpen(group.id, items.some((t) => t.id === activePrimaryId));

        return (
          <div key={group.id} className="sidebar-group">
            <button
              type="button"
              className="sidebar-group-toggle"
              aria-expanded={!isCollapsed}
              onClick={() => { toggleGroup(group.id, !isCollapsed); }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}><span className="group-hue-dot" style={{ background: `var(${group.tintToken})` }} aria-hidden="true" />{isAr ? group.titleAr : group.titleEn}</span>
              <span className="badge-pill">
                {formatDisplayDigits(items.length, digitStyle)} {isCollapsed ? '▸' : '▾'}
              </span>
            </button>

            {!isCollapsed &&
              items.map(row)}
          </div>
        );
      })}
      {specialist.length > 0 && (
        <div className="sidebar-group" data-testid="specialist-tools">
          <button type="button" className="sidebar-group-toggle" aria-expanded={specialistOpen} onClick={() => { setSpecialistChoice(!specialistOpen); }}>
            <span>{isAr ? 'أدوات أخرى للمتخصصين' : 'More tools for specialists'}</span>
            <span className="badge-pill">{formatDisplayDigits(specialist.length, digitStyle)} {specialistOpen ? '▾' : '▸'}</span>
          </button>
          {specialistOpen && specialist.map(row)}
        </div>
      )}
    </aside>
  );
}
