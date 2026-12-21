/** Suggestion 7 (v5.9): kept files expire after 24 hours. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadRecoverableSession, SESSION_BACKUP_MAX_AGE_MS } from '@core/memory/sessionRecovery';

const KEY = 'pdftoolbox.recovery.session.v1';

describe('session backup expiry', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    store.clear();
  });

  it('offers files kept less than 24 hours ago and drops older ones', () => {
    const now = Date.now();
    store.set(
      KEY,
      JSON.stringify([
        { id: 'doc-new', fileName: 'new.pdf', fileSizeBytes: 10, savedAt: now - 60_000 },
        { id: 'doc-old', fileName: 'old.pdf', fileSizeBytes: 10, savedAt: now - SESSION_BACKUP_MAX_AGE_MS - 1 },
      ]),
    );
    expect(loadRecoverableSession().map((m) => m.fileName)).toEqual(['new.pdf']);
  });
});
