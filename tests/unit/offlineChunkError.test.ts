import { describe, expect, it } from 'vitest';
import { localizeToolboxError } from '@core/utils/errorLocalizer';

// When the device goes offline before the service worker finishes precaching, a tool's lazily
// loaded code file cannot be fetched. Each browser words that failure differently.
const BROWSER_MESSAGES = [
  'Failed to fetch dynamically imported module: http://127.0.0.1:4173/assets/structuralEngine-DdKyjsHR.js', // Chrome
  'Importing a module script failed.', // Safari
  'error loading dynamically imported module: http://127.0.0.1:4173/assets/x.js', // Firefox
];

describe('offline chunk-load errors get a plain message', () => {
  it.each(BROWSER_MESSAGES)('explains "%s" in Arabic and English without the raw URL', (message) => {
    const ar = localizeToolboxError({ code: 'UNKNOWN', message }, 'ar');
    const en = localizeToolboxError({ code: 'UNKNOWN', message }, 'en');
    expect(ar).toContain('بدون إنترنت');
    expect(en).toContain('offline use');
    expect(ar).not.toContain('http');
    expect(en).not.toContain('http');
  });
});
