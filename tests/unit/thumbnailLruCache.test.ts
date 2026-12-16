import { describe, expect, it, vi } from 'vitest';
import { ThumbnailLruCache } from '@core/memory/thumbnailLruCache';

function createMockBitmap(): {
  readonly bitmap: ImageBitmap;
  readonly closeSpy: ReturnType<typeof vi.fn>;
} {
  const closeSpy = vi.fn();
  const bitmap = {
    width: 100,
    height: 140,
    close: closeSpy,
  } as unknown as ImageBitmap;
  return { bitmap, closeSpy };
}

describe('ThumbnailLruCache GPU Memory Safety', () => {
  it('calls ImageBitmap.close() immediately on LRU eviction', () => {
    const cache = new ThumbnailLruCache(4);
    const items = Array.from({ length: 5 }, () => createMockBitmap());

    items.slice(0, 4).forEach((item, idx) => {
      cache.set(`doc:${String(idx)}:0`, item.bitmap);
    });
    expect(cache.get('doc:0:0')).toBe(items[0]?.bitmap);

    const fifth = items[4];
    if (fifth !== undefined) {
      cache.set('doc:4:0', fifth.bitmap);
    }

    expect(cache.size).toBe(4);
    expect(items[0]?.closeSpy).not.toHaveBeenCalled();
    expect(items[1]?.closeSpy).toHaveBeenCalledTimes(1);
  });

  it('closes all bitmaps belonging to a closed document', () => {
    const cache = new ThumbnailLruCache(6);
    const a1 = createMockBitmap();
    const a2 = createMockBitmap();
    const b1 = createMockBitmap();

    cache.set('docA:0:0', a1.bitmap);
    cache.set('docA:1:0', a2.bitmap);
    cache.set('docB:0:0', b1.bitmap);

    cache.clearDocument('docA');

    expect(a1.closeSpy).toHaveBeenCalledTimes(1);
    expect(a2.closeSpy).toHaveBeenCalledTimes(1);
    expect(b1.closeSpy).not.toHaveBeenCalled();
    expect(cache.size).toBe(1);
  });
});
