import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import type { PageReference } from '@core/types';
import { makeThumbnailKey, type ThumbnailLruCache } from '@core/memory/thumbnailLruCache';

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
  readonly onDeletePage?: (index: number) => void;
}

interface ThumbnailTileProps {
  readonly page: PageReference;
  readonly displayIndex: number;
  readonly totalPages: number;
  readonly cache: ThumbnailLruCache;
  readonly renderThumbnail: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly isSelected: boolean;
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
  readonly onDelete?: () => void;
}

function ThumbnailTile({
  page,
  displayIndex,
  totalPages,
  cache,
  renderThumbnail,
  isSelected,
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
  onDelete,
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

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (onMoveByOffset === undefined || !e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); if (displayIndex > 0) onMoveByOffset(-1); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); if (displayIndex < totalPages - 1) onMoveByOffset(1); }
  };

  const tileClass = ['thumb-tile', isDragTarget ? 'thumb-tile--drag-target' : '', isSelected ? 'thumb-tile--selected' : ''].filter((c) => c.length > 0).join(' ');

  return (
    <article
      role="gridcell"
      aria-selected={isSelected}
      tabIndex={0}
      draggable={draggable}
      onClick={onClickTile}
      onDoubleClick={onDoubleClickTile}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onKeyDown={handleKeyDown}
      aria-label={`Page ${String(displayIndex + 1)} of ${String(totalPages)}`}
      className={tileClass}
    >
      <div className="thumb-canvas-wrap">
        <canvas ref={canvasRef} style={{ maxWidth: '100%', maxHeight: '100%', display: status === 'ready' ? 'block' : 'none' }} />
        {status === 'loading' && <div className="thumb-skeleton" aria-busy="true" aria-label="Loading page" />}
        {status === 'error' && <span role="alert">!</span>}
      </div>
      <footer className="thumb-footer">
        <span>{displayIndex + 1}</span>
        <div className="thumb-actions">
          {onDoubleClickTile !== undefined && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onDoubleClickTile(); }} aria-label={`Zoom page ${String(displayIndex + 1)}`}>🔍</button>
          )}
          {onRotate !== undefined && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onRotate(); }} aria-label={`Rotate page ${String(displayIndex + 1)}`}>↻</button>
          )}
          {onDelete !== undefined && (
            <button type="button" className="icon-btn" onClick={(e) => { e.stopPropagation(); onDelete(); }} aria-label={`Delete page ${String(displayIndex + 1)}`}>×</button>
          )}
        </div>
      </footer>
    </article>
  );
}

export function VirtualizedThumbnailGrid({
  pages,
  cache,
  renderThumbnail,
  selectedIndices,
  onToggleSelect,
  onZoomPage,
  itemWidth = 170,
  itemHeight = 235,
  gap = 12,
  onReorderPages,
  onRotatePage,
  onDeletePage,
}: VirtualizedThumbnailGridProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(800);
  const [viewportHeight, setViewportHeight] = useState(500);
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (el === null) return;
    const updateSize = (): void => { setViewportWidth(el.clientWidth); setViewportHeight(el.clientHeight); };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, []);

  const columns = Math.max(1, Math.floor((viewportWidth + gap) / (itemWidth + gap)));
  const rowHeight = itemHeight + gap;
  const totalRows = Math.ceil(pages.length / columns);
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

  const visibleIndices = useMemo(() => {
    const indices: number[] = [];
    if (pages.length === 0) return indices;
    const startIdx = startRow * columns;
    const endIdx = Math.min(pages.length - 1, (endRow + 1) * columns - 1);
    for (let i = startIdx; i <= endIdx; i += 1) indices.push(i);
    return indices;
  }, [columns, endRow, pages.length, startRow]);

  return (
    <div ref={containerRef} role="grid" aria-rowcount={totalRows} aria-colcount={columns} onScroll={(e) => { setScrollTop(e.currentTarget.scrollTop); }} className="virtual-grid-viewport">
      <div role="rowgroup" style={{ position: 'relative', height: `${String(totalHeight)}px`, width: '100%' }}>
        {visibleIndices.map((index) => {
          const page = pages[index];
          if (page === undefined) return null;
          const row = Math.floor(index / columns);
          const col = index % columns;
          return (
            <div
              key={`${page.documentId}-${String(page.sourcePageIndex)}-${String(index)}`}
              role="row"
              style={{ position: 'absolute', insetBlockStart: `${String(row * rowHeight)}px`, insetInlineStart: `${String(col * (itemWidth + gap))}px`, width: `${String(itemWidth)}px`, height: `${String(itemHeight)}px` }}
            >
              <ThumbnailTile
                page={page}
                displayIndex={index}
                totalPages={pages.length}
                cache={cache}
                renderThumbnail={renderThumbnail}
                isSelected={selectedIndices?.has(index) ?? false}
                draggable={onReorderPages !== undefined}
                isDragTarget={dragOverIndex === index && dragFromIndex !== index}
                {...(onToggleSelect !== undefined ? { onClickTile: (e: MouseEvent<HTMLElement>) => { onToggleSelect(index, e.shiftKey); } } : {})}
                {...(onZoomPage !== undefined ? { onDoubleClickTile: () => { onZoomPage(index); } } : {})}
                onDragStart={() => { setDragFromIndex(index); }}
                onDragOver={(e) => { e.preventDefault(); if (dragOverIndex !== index) setDragOverIndex(index); }}
                onDrop={() => {
                  if (onReorderPages !== undefined && dragFromIndex !== null && dragFromIndex !== index) onReorderPages(dragFromIndex, index);
                  setDragFromIndex(null); setDragOverIndex(null);
                }}
                onDragEnd={() => { setDragFromIndex(null); setDragOverIndex(null); }}
                {...(onReorderPages !== undefined ? { onMoveByOffset: (offset: number) => { onReorderPages(index, index + offset); } } : {})}
                {...(onRotatePage !== undefined ? { onRotate: () => { onRotatePage(index); } } : {})}
                {...(onDeletePage !== undefined ? { onDelete: () => { onDeletePage(index); } } : {})}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
