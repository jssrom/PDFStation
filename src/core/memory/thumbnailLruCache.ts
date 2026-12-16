export interface ThumbnailKeyParts {
  readonly documentId: string;
  readonly pageIndex: number;
  readonly rotation: number;
}

export function makeThumbnailKey(parts: ThumbnailKeyParts): string {
  return `${parts.documentId}:${String(parts.pageIndex)}:${String(parts.rotation)}`;
}

export class ThumbnailLruCache {
  private readonly cache = new Map<string, ImageBitmap>();
  private readonly maxEntries: number;

  public constructor(maxEntries: number) {
    if (maxEntries < 4) {
      throw new RangeError('ThumbnailLruCache maxEntries must be at least 4');
    }
    this.maxEntries = maxEntries;
  }

  public get(key: string): ImageBitmap | undefined {
    const existing = this.cache.get(key);
    if (existing === undefined) return undefined;
    this.cache.delete(key);
    this.cache.set(key, existing);
    return existing;
  }

  public set(key: string, bitmap: ImageBitmap): void {
    const previous = this.cache.get(key);
    if (previous !== undefined) {
      if (previous !== bitmap) previous.close();
      this.cache.delete(key);
    }
    this.cache.set(key, bitmap);
    this.evictIfNeeded();
  }

  public delete(key: string): void {
    const existing = this.cache.get(key);
    if (existing !== undefined) {
      existing.close();
      this.cache.delete(key);
    }
  }

  public clearDocument(documentId: string): void {
    const prefix = `${documentId}:`;
    for (const [key, bitmap] of this.cache.entries()) {
      if (key.startsWith(prefix)) {
        bitmap.close();
        this.cache.delete(key);
      }
    }
  }

  public clearAll(): void {
    for (const bitmap of this.cache.values()) {
      bitmap.close();
    }
    this.cache.clear();
  }

  public get size(): number {
    return this.cache.size;
  }

  private evictIfNeeded(): void {
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestBitmap = this.cache.get(oldestKey);
      if (oldestBitmap !== undefined) oldestBitmap.close();
      this.cache.delete(oldestKey);
    }
  }
}
