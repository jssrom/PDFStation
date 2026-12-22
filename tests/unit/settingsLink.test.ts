/** Suggestion 6 (v5.9): share a tool with its settings — never personal text or file data. */
import { describe, expect, it } from 'vitest';
import { INITIAL_CAMPUS, INITIAL_EVERYDAY, INITIAL_OPTIONS } from '@core/state/workspaceDefaults';
import { buildSettingsLink, decodeSettingsFromLink, encodeSettingsForLink, readSettingsParam } from '@core/utils/settingsLink';

const DEFAULTS = { o: INITIAL_OPTIONS, c: INITIAL_CAMPUS, e: INITIAL_EVERYDAY };

describe('settings links', () => {
  it('round-trips changed numbers, switches and option names', () => {
    const current = {
      o: { ...INITIAL_OPTIONS, marginMm: 7, splitAsZip: !INITIAL_OPTIONS.splitAsZip, paperSize: 'LETTER' as const },
      c: { ...INITIAL_CAMPUS, ocrDpi: 200 as const },
      e: INITIAL_EVERYDAY,
    };
    const encoded = encodeSettingsForLink(current, DEFAULTS);
    expect(encoded).not.toBeNull();
    const back = decodeSettingsFromLink(encoded, DEFAULTS);
    expect(back.o).toEqual({ marginMm: 7, splitAsZip: !INITIAL_OPTIONS.splitAsZip, paperSize: 'LETTER' });
    expect(back.c).toEqual({ ocrDpi: 200 });
    expect(back.e).toBeUndefined();
  });

  it('never puts passwords, names, titles or other free text into the link', () => {
    const current = {
      o: { ...INITIAL_OPTIONS, userPassword: 'secret123', metaAuthor: 'Ahmed Al Balushi', metaTitle: 'Private', watermarkText: 'CONFIDENTIAL' },
      c: INITIAL_CAMPUS,
      e: INITIAL_EVERYDAY,
    };
    expect(encodeSettingsForLink(current, DEFAULTS)).toBeNull();
  });

  it('ignores unknown keys, wrong types and free text in a link it receives', () => {
    const hostile = btoa(JSON.stringify({ o: { marginMm: 'DROP', userPassword: 'x', unknownKey: 1, paperSize: '<script>' }, zz: { a: 1 } }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeSettingsFromLink(hostile, DEFAULTS)).toEqual({});
    expect(decodeSettingsFromLink('not base64 !!', DEFAULTS)).toEqual({});
  });

  it('builds a link for the tool and reads it back', () => {
    const link = buildSettingsLink('https://jssrom.github.io/PDFStation/?tool=merge#x', 'nup-handout', 'abc');
    expect(link).toBe('https://jssrom.github.io/PDFStation/?tool=nup-handout&s=abc');
    expect(readSettingsParam(new URL(link).search)).toBe('abc');
  });
});
