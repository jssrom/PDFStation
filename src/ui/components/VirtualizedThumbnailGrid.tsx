import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import type { PageReference } from '@core/types';
import { makeThumbnailKey, type ThumbnailLruCache } from '@core/memory/thumbnailLruCache';
import type { SourceDocBadge } from '@core/utils/docIdentity';
import { computeFilteredSelectionSummary } from '@core/utils/workspacePowerUserUtils';
import { classifyPaperSizeBadge } from '@core/utils/catalogAndQualityBadgesUtils';
import { useI18n } from '@i18n/I18nProvider';
import { NumberInput } from './NumberInput';

export interface VirtualizedThumbnailGridProps {
  readonly pages: readonly PageReference[];
  readonly cache: ThumbnailLruCache;
  readonly renderThumbnail: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly selectedIndices?: ReadonlySet<number>;
  readonly onToggleSelect?: (index: number, shiftKey: boolean) => void;
  readonly onZoomPage?: (index: number) => void;
  readonly itemWidth?: number;
  readonly itemHeight?: number;
  readonly gap?: number;
  readonly onReorderPages?: (fromIndex: number, toIndex: number) => void;
  readonly onRotatePage?: (index: number) => void;
  readonly onDuplicatePage?: (index: number) => void;
  readonly onDeletePage?: (index: number) => void;
  readonly onExtractSinglePage?: (pageNumber1Based: number) => void;
  readonly onQuickShareSinglePage?: (pageRef: PageReference, pageNumber1Based: number, format: 'pdf' | 'png') => void;
  readonly sourceDocBadges?: Readonly<Record<string, SourceDocBadge>>;
  readonly pageSizeBadgeText?: string;
  readonly presentationMode?: boolean;
}

interface ThumbnailTileProps {
  readonly page: PageReference;
  readonly displayIndex: number;
  readonly totalPages: number;
  readonly cache: ThumbnailLruCache;
  readonly renderThumbnail: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly isSelected: boolean;
  readonly isFocused: boolean;
  readonly onFocusTile: () => void;
  readonly onArrowFocus: (delta: number) => void;
  readonly isAr: boolean;
  readonly sourceBadge?: SourceDocBadge;
  readonly paperSizeBadge?: string;
  readonly presentationMode?: boolean;
  readonly showRevisionBar?: boolean;
  readonly isDragTarget: boolean;
  readonly draggable: boolean;
  readonly onClickTile?: (e: MouseEvent<HTMLElement>) => void;
  readonly onDoubleClickTile?: () => void;
  readonly onDragStart: () => void;
  readonly onDragOver: (e: DragEvent<HTMLElement>) => void;
  readonly onDrop: () => void;
  readonly onDragEnd: () => void;
  readonly onMoveByOffset?: (offset: number) => void;
  readonly onRotate?: () => void;
  readonly onDuplicate?: () => void;
  readonly onDelete?: () => void;
  readonly onKeyboardSelect?: (shiftKey: boolean) => void;
  readonly onContextMenuTile?: (e: MouseEvent<HTMLElement>) => void;
  readonly showActions?: boolean;
}

function ThumbnailTile({
  page,
  displayIndex,
  totalPages,
  cache,
  renderThumbnail,
  isSelected,
  isFocused,
  onFocusTile,
  onArrowFocus,
  isAr,
  sourceBadge,
  paperSizeBadge,
  presentationMode = false,
  showRevisionBar = false,
  isDragTarget,
  draggable,
  onClickTile,
  onDoubleClickTile,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMoveByOffset,
  onRotate,
  onDuplicate,
  onDelete,
  onKeyboardSelect,
  onContextMenuTile,
  showActions = true,
}: ThumbnailTileProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const cacheKey = makeThumbnailKey({
    documentId: page.documentId,
    pageIndex: page.sourcePageIndex,
    rotation: page.rotation,
  });

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const drawBitmap = (bitmap: ImageBitmap): void => {
      const canvas = canvasRef.current;
      if (canvas === null) return;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx !== null) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0);
      }
      setStatus('ready');
    };

    const cached = cache.get(cacheKey);
    if (cached !== undefined) {
      drawBitmap(cached);
      return () => { active = false; controller.abort(); };
    }

    setStatus('loading');
    void renderThumbnail(page, controller.signal)
      .then((bitmap) => {
        if (!active) { bitmap.close(); return; }
        cache.set(cacheKey, bitmap);
        drawBitmap(bitmap);
      })
      .catch(() => { if (active && !controller.signal.aborted) setStatus('error'); });

    return () => { active = false; controller.abort(); };
  }, [cache, cacheKey, page, renderThumbnail]);

  // In Arabic the first page is on the right, so the next page is one step to the left.
  const earlierKey = isAr ? 'ArrowRight' : 'ArrowLeft';
  const laterKey = isAr ? 'ArrowLeft' : 'ArrowRight';
  const handleKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if ((e.key === ' ' || e.key === 'Enter') && e.target === e.currentTarget && onKeyboardSelect !== undefined) {
        e.preventDefault();
        onKeyboardSelect(e.shiftKey);
        return;
      }
      if ((e.key === 'r' || e.key === 'R') && onRotate !== undefined) {
        e.preventDefault();
        onRotate();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && onDelete !== undefined) {
        e.preventDefault();
        onDelete();
        return;
      }
    }
    if (e.altKey && onMoveByOffset !== undefined) {
      if (e.key === earlierKey || e.key === 'ArrowUp') { e.preventDefault(); if (displayIndex > 0) onMoveByOffset(-1); }
      else if (e.key === laterKey || e.key === 'ArrowDown') { e.preventDefault(); if (displayIndex < totalPages - 1) onMoveByOffset(1); }
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === earlierKey || e.key === 'ArrowUp') { e.preventDefault(); onArrowFocus(-1); }
      else if (e.key === laterKey || e.key === 'ArrowDown') { e.preventDefault(); onArrowFocus(1); }
    }
  };

  const tileClass = ['thumb-tile', isDragTarget ? 'thumb-tile--drag-target' : '', isSelected ? 'thumb-tile--selected' : ''].filter((c) => c.length > 0).join(' ');

  return (
    <article
      role="gridcell"
      aria-selected={isSelected}
      tabIndex={isFocused ? 0 : -1}
      data-tile-index={displayIndex}
      onFocus={onFocusTile}
      draggable={draggable}
      onClick={onClickTile}
      onDoubleClick={onDoubleClickTile}
      onContextMenu={onContextMenuTile}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onKeyDown={handleKeyDown}
      aria-label={isAr ? `صفحة ${String(displayIndex + 1)} من ${String(totalPages)}` : `Page ${String(displayIndex + 1)} of ${String(totalPages)}`}
      className={tileClass}
      style={sourceBadge !== undefined ? { borderColor: sourceBadge.colorHex, borderStyle: sourceBadge.edgePattern, borderWidth: '2px' } : undefined}
    >
      {isDragTarget && <span className="thumb-drop-ghost" aria-hidden="true">→ #{String(displayIndex + 1)}</span>}
      {page.rotation !== 0 && <span className="thumb-rot-badge" aria-label={`Rotated ${String(page.rotation)} degrees`}>{String(page.rotation)}°</span>}
      {sourceBadge !== undefined && (
        <span className="thumb-source-tab" style={{ background: sourceBadge.colorHex }} aria-label={`Source document ${sourceBadge.letter} (${sourceBadge.edgePattern})`}>
          {sourceBadge.letter}
        </span>
      )}
      {showRevisionBar && <span className="thumb-revision-bar" aria-label={isAr ? 'صفحة معدّلة' : 'Edited page'} />}
      {isSelected && <span className="thumb-selected-check" aria-hidden="true">✓</span>}
      <div className="thumb-canvas-wrap" style={{ aspectRatio: '210 / 297' }}>
        {presentationMode ? (
          <div className="presentation-placeholder" aria-label={isAr ? `صفحة مخفية #${String(displayIndex + 1)}` : `Masked page #${String(displayIndex + 1)}`}>
            <span>🔒 #{String(displayIndex + 1)}</span>
          </div>
        ) : (
          <>
            <canvas ref={canvasRef} style={{ maxWidth: '100%', maxHeight: '100%', display: status === 'ready' ? 'block' : 'none' }} />
            {status === 'loading' && <div className="thumb-skeleton" aria-busy="true" aria-label="Loading page" />}
            {status === 'error' && <span role="alert">!</span>}
          </>
        )}
      </div>
      <footer className="thumb-footer">
        <span className="thumb-caption">
          <span className="thumb-page-badge">{displayIndex + 1}</span>
          {paperSizeBadge !== undefined && paperSizeBadge.length > 0 && <span className="thumb-size-badge">{paperSizeBadge}</span>}
        </span>
        <div className="thumb-actions" hidden={!showActions}>
          {onMoveByOffset !== undefined && displayIndex > 0 && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onMoveByOffset(-1); }} aria-label={isAr ? `نقل صفحة ${String(displayIndex + 1)} للخلف` : `Move page ${String(displayIndex + 1)} earlier`}>{isAr ? '→' : '←'}</button>
          )}
          {onMoveByOffset !== undefined && displayIndex < totalPages - 1 && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onMoveByOffset(1); }} aria-label={isAr ? `نقل صفحة ${String(displayIndex + 1)} للأمام` : `Move page ${String(displayIndex + 1)} later`}>{isAr ? '←' : '→'}</button>
          )}
          {onDoubleClickTile !== undefined && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onDoubleClickTile(); }} aria-label={isAr ? `تكبير صفحة ${String(displayIndex + 1)}` : `Zoom page ${String(displayIndex + 1)}`}>🔍</button>
          )}
          {onRotate !== undefined && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onRotate(); }} aria-label={isAr ? `تدوير صفحة ${String(displayIndex + 1)}` : `Rotate page ${String(displayIndex + 1)}`}>↻</button>
          )}
          {onDuplicate !== undefined && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onDuplicate(); }} aria-label={isAr ? `تكرار صفحة ${String(displayIndex + 1)}` : `Duplicate page ${String(displayIndex + 1)}`}>⧉</button>
          )}
          {onDelete !== undefined && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onDelete(); }} aria-label={isAr ? `حذف صفحة ${String(displayIndex + 1)}` : `Delete page ${String(displayIndex + 1)}`}>×</button>
          )}
        </div>
      </footer>
    </article>
  );
}

/** Finger-sized page buttons take two rows; with a mouse all six fit in one (see .thumb-actions). */
const IS_TOUCH = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

export function VirtualizedThumbnailGrid({
  pages,
  cache,
  renderThumbnail,
  selectedIndices,
  onToggleSelect,
  onZoomPage,
  itemWidth = IS_TOUCH ? 170 : 196,
  itemHeight = IS_TOUCH ? 312 : 262,
  gap = 12,
  onReorderPages,
  onRotatePage,
  onDuplicatePage,
  onDeletePage,
  onExtractSinglePage,
  onQuickShareSinglePage,
  sourceDocBadges,
  pageSizeBadgeText,
  presentationMode = false,
}: VirtualizedThumbnailGridProps) {
  const [pageFilterMode, setPageFilterMode] = useState<'all' | 'selected' | 'rotated'>('all');
  const [baselineRotations, setBaselineRotations] = useState<Readonly<Record<string, number>>>({});
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [tappedIndex, setTappedIndex] = useState<number | null>(null);
  const [contextMenu, setContextMenu] = useState<{ readonly index: number; readonly x: number; readonly y: number } | null>(null);
  const [moveTargetInput, setMoveTargetInput] = useState('1');
  const [moveAnnouncement, setMoveAnnouncement] = useState('');

  useEffect(() => {
    if (contextMenu === null) return;
    const close = (): void => { setContextMenu(null); };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(800);
  const [viewportHeight, setViewportHeight] = useState(500);
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // Measured before the first drawing: measuring after it showed the wide layout for a moment on phones.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (el === null) return;
    const updateSize = (): void => { setViewportWidth(el.clientWidth); setViewportHeight(el.clientHeight); };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, []);

  const filteredIndexList = useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i < pages.length; i += 1) {
      const p = pages[i];
      if (p === undefined) continue;
      if (pageFilterMode === 'selected' && !(selectedIndices?.has(i) ?? false)) continue;
      if (pageFilterMode === 'rotated' && p.rotation === 0) continue;
      out.push(i);
    }
    return out;
  }, [pageFilterMode, pages, selectedIndices]);

  const selectionSummary = useMemo(
    () => computeFilteredSelectionSummary(pages.length, filteredIndexList, selectedIndices ?? new Set<number>()),
    [filteredIndexList, pages.length, selectedIndices],
  );

  // Phones: two pages in a row, filling the width; the buttons show on the page you tapped.
  const isPhone = IS_TOUCH && viewportWidth < 480;
  const columns = isPhone ? 2 : Math.max(1, Math.floor((viewportWidth + gap) / (itemWidth + gap)));
  // 8 px: the grid's own padding. 44 px: the page number under the picture.
  const cardWidth = isPhone ? Math.floor((viewportWidth - gap - 8) / 2) : itemWidth;
  const cardHeight = isPhone ? Math.round(cardWidth * 1.42) + 44 : itemHeight;
  const rowHeight = cardHeight + gap;
  const totalRows = Math.ceil(filteredIndexList.length / columns);
  const totalHeight = Math.max(0, totalRows * rowHeight - gap);

  useEffect(() => {
    const el = containerRef.current;
    if (el !== null && el.scrollTop > totalHeight) {
      el.scrollTop = Math.max(0, totalHeight - viewportHeight);
      setScrollTop(el.scrollTop);
    }
  }, [totalHeight, viewportHeight]);

  const overscanRows = 2;
  const startRow = Math.max(0, Math.floor(scrollTop / rowHeight) - overscanRows);
  const endRow = Math.min(totalRows - 1, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscanRows);

  const visibleSlots = useMemo(() => {
    const slots: { readonly pos: number; readonly pageIndex: number }[] = [];
    if (filteredIndexList.length === 0) return slots;
    const startIdx = startRow * columns;
    const endIdx = Math.min(filteredIndexList.length - 1, (endRow + 1) * columns - 1);
    for (let pos = startIdx; pos <= endIdx; pos += 1) {
      const pageIndex = filteredIndexList[pos];
      if (pageIndex !== undefined) slots.push({ pos, pageIndex });
    }
    return slots;
  }, [columns, endRow, filteredIndexList, startRow]);

  return (
    <div className="virtual-grid-shell">
      {pages.length > 0 && (
        <div className="selection-anchor-bar" role="toolbar" aria-label={isAr ? 'شريط عداد الصفحات المحددة' : 'Persistent selection count toolbar'}>
          <span className="meta-chip" aria-live="polite">
            {isAr ? selectionSummary.labelAr : selectionSummary.labelEn}
          </span>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className={pageFilterMode === 'all' ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setPageFilterMode('all'); }}>
              {isAr ? `الكل (${String(pages.length)})` : `All (${String(pages.length)})`}
            </button>
            <button type="button" className={pageFilterMode === 'selected' ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setPageFilterMode('selected'); }}>
              {isAr ? `المحددة (${String(selectedIndices?.size ?? 0)})` : `Selected (${String(selectedIndices?.size ?? 0)})`}
            </button>
            <button type="button" className={pageFilterMode === 'rotated' ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setPageFilterMode('rotated'); }}>
              {isAr ? 'المدوّرة' : 'Rotated'}
            </button>
            {pages.some((p) => p.rotation !== (baselineRotations[`${p.documentId}:${String(p.sourcePageIndex)}`] ?? 0)) && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const snap: Record<string, number> = {};
                  for (const p of pages) snap[`${p.documentId}:${String(p.sourcePageIndex)}`] = p.rotation;
                  setBaselineRotations(snap);
                }}
              >
                <span className="revision-legend-dot" aria-hidden="true" /> {isAr ? 'اعتماد خط الأساس (مسح شريط التعديل)' : 'Accept baseline (clear edit bar)'}
              </button>
            )}
          </div>
        </div>
      )}
      <div ref={containerRef} data-compact={isPhone} role="grid" aria-rowcount={totalRows} aria-colcount={columns} onScroll={(e) => { setScrollTop(e.currentTarget.scrollTop); }} className="virtual-grid-viewport" style={{ blockSize: `min(60vh, ${String(totalHeight + 8)}px)` }}>
      <div role="rowgroup" style={{ position: 'relative', height: `${String(totalHeight)}px`, width: '100%' }}>
        {visibleSlots.map(({ pos, pageIndex: index }) => {
          const page = pages[index];
          if (page === undefined) return null;
          const row = Math.floor(pos / columns);
          const col = pos % columns;
          return (
            <div
              key={`${page.documentId}-${String(page.sourcePageIndex)}-${String(index)}`}
              role="row"
              style={{ position: 'absolute', insetBlockStart: `${String(row * rowHeight)}px`, insetInlineStart: `${String(col * (cardWidth + gap))}px`, width: `${String(cardWidth)}px`, height: `${String(cardHeight)}px` }}
            >
              <ThumbnailTile
                page={page}
                displayIndex={index}
                totalPages={pages.length}
                cache={cache}
                renderThumbnail={renderThumbnail}
                isSelected={selectedIndices?.has(index) ?? false}
                isFocused={index === Math.min(focusedIndex, Math.max(0, pages.length - 1))}
                isAr={isAr}
                onFocusTile={() => { setFocusedIndex(index); }}
                onArrowFocus={(delta) => {
                  const nextIdx = Math.max(0, Math.min(pages.length - 1, index + delta));
                  setFocusedIndex(nextIdx);
                  const target = containerRef.current?.querySelector<HTMLElement>(`[data-tile-index="${String(nextIdx)}"]`);
                  target?.focus();
                }}
                {...(sourceDocBadges?.[page.documentId] !== undefined ? { sourceBadge: sourceDocBadges[page.documentId] } : {})}
                paperSizeBadge={pageSizeBadgeText ?? (isAr ? classifyPaperSizeBadge(210, 297).badgeAr : classifyPaperSizeBadge(210, 297).badgeEn)}
                presentationMode={presentationMode}
                showRevisionBar={page.rotation !== (baselineRotations[`${page.documentId}:${String(page.sourcePageIndex)}`] ?? 0)}
                {...(onToggleSelect !== undefined ? { onKeyboardSelect: (shift: boolean) => { onToggleSelect(index, shift); } } : {})}
                draggable={onReorderPages !== undefined}
                isDragTarget={dragOverIndex === index && dragFromIndex !== index}
                {...(onToggleSelect !== undefined ? { onClickTile: (e: MouseEvent<HTMLElement>) => { setTappedIndex(tappedIndex === index ? null : index); onToggleSelect(index, e.shiftKey); } } : {})}
                showActions={!isPhone || tappedIndex === index}
                {...(onZoomPage !== undefined ? { onDoubleClickTile: () => { onZoomPage(index); } } : {})}
                onDragStart={() => { setDragFromIndex(index); }}
                onDragOver={(e) => { e.preventDefault(); if (dragOverIndex !== index) setDragOverIndex(index); }}
                onDrop={() => {
                  if (onReorderPages !== undefined && dragFromIndex !== null && dragFromIndex !== index) onReorderPages(dragFromIndex, index);
                  setDragFromIndex(null); setDragOverIndex(null);
                }}
                onDragEnd={() => { setDragFromIndex(null); setDragOverIndex(null); }}
                {...(onReorderPages !== undefined ? { onMoveByOffset: (offset: number) => { onReorderPages(index, index + offset); setTappedIndex((t) => (t === index ? index + offset : t)); } } : {})}
                {...(onRotatePage !== undefined ? { onRotate: () => { onRotatePage(index); } } : {})}
                {...(onDuplicatePage !== undefined ? { onDuplicate: () => { onDuplicatePage(index); } } : {})}
                {...(onDeletePage !== undefined ? { onDelete: () => { onDeletePage(index); setTappedIndex(null); } } : {})}
              />
            </div>
          );
        })}
      </div>
      {contextMenu !== null && (
        <div
          className="thumb-context-menu"
          role="menu"
          style={{ left: `${String(contextMenu.x)}px`, top: `${String(contextMenu.y)}px` }}
          onClick={(e) => { e.stopPropagation(); }}
        >
          {onZoomPage !== undefined && (
            <button type="button" role="menuitem" className="thumb-context-item" onClick={() => { onZoomPage(contextMenu.index); setContextMenu(null); }}>
              🔍 Zoom page {String(contextMenu.index + 1)}
            </button>
          )}
          {onRotatePage !== undefined && (
            <button type="button" role="menuitem" className="thumb-context-item" onClick={() => { onRotatePage(contextMenu.index); setContextMenu(null); }}>
              ↻ Rotate 90° (R)
            </button>
          )}
          {onExtractSinglePage !== undefined && (
            <button type="button" role="menuitem" className="thumb-context-item" onClick={() => { onExtractSinglePage(contextMenu.index + 1); setContextMenu(null); }}>
              ✂ {isAr ? `استخراج صفحة ${String(contextMenu.index + 1)}` : `Extract page ${String(contextMenu.index + 1)}`}
            </button>
          )}
          {onQuickShareSinglePage !== undefined && (() => {
            const pageRef = pages[contextMenu.index];
            if (pageRef === undefined) return null;
            return (
              <>
                <button type="button" role="menuitem" className="thumb-context-item" onClick={() => { onQuickShareSinglePage(pageRef, contextMenu.index + 1, 'png'); setContextMenu(null); }}>
                  🖼 {isAr ? `مشاركة عاجلة لصفحة ${String(contextMenu.index + 1)} كصورة PNG` : `Quick-share page ${String(contextMenu.index + 1)} as PNG`}
                </button>
                <button type="button" role="menuitem" className="thumb-context-item" onClick={() => { onQuickShareSinglePage(pageRef, contextMenu.index + 1, 'pdf'); setContextMenu(null); }}>
                  📄 {isAr ? `مشاركة عاجلة لصفحة ${String(contextMenu.index + 1)} كملف PDF` : `Quick-share page ${String(contextMenu.index + 1)} as PDF`}
                </button>
              </>
            );
          })()}
          {onReorderPages !== undefined && pages.length > 1 && (
            <div className="thumb-context-move-row" style={{ display: 'flex', gap: '0.25rem', alignItems: 'center', padding: '0.3rem 0.45rem' }}>
              <label style={{ fontSize: 'var(--text-xs)' }}>{isAr ? 'انقل للموضع:' : 'Move to #:'}</label>
              <NumberInput
                min={1}
                max={pages.length}
                dir="ltr"
                className="text-input"
                style={{ maxInlineSize: '64px', padding: '0.2rem 0.35rem' }}
                value={moveTargetInput}
                onChange={(e) => { setMoveTargetInput(e.target.value); }}
              />
              <button
                type="button"
                className="btn btn--sm btn--primary"
                onClick={() => {
                  const dest1 = Math.min(pages.length, Math.max(1, Number.parseInt(moveTargetInput, 10) || 1));
                  onReorderPages(contextMenu.index, dest1 - 1);
                  setMoveAnnouncement(
                    isAr
                      ? `تم نقل الصفحة ${String(contextMenu.index + 1)} إلى الموضع ${String(dest1)}`
                      : `Moved page ${String(contextMenu.index + 1)} to position ${String(dest1)}`,
                  );
                  setContextMenu(null);
                }}
              >
                ✓
              </button>
            </div>
          )}
          {onDeletePage !== undefined && (
            <button type="button" role="menuitem" className="thumb-context-item" onClick={() => { onDeletePage(contextMenu.index); setContextMenu(null); }}>
              × {isAr ? 'حذف الصفحة (Del)' : 'Delete page (Del)'}
            </button>
          )}
        </div>
      )}
      </div>
      <span className="sr-only" aria-live="polite" role="status">{moveAnnouncement}</span>
    </div>
  );
}
