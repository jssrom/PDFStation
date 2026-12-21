/**
 * Suggestion 6 (v5.9): share a tool *with its settings* as a link, e.g. a teacher sends colleagues
 * `?tool=nup-handout&s=…` so everyone prints handouts the same way.
 *
 * Privacy rules:
 * - Only numbers, true/false and short option names (like "a4" or "right-to-left") are shared.
 * - Never free text: anything that can hold a password, a name, a title, an e-mail, a list or a
 *   note stays out, whatever its value.
 * - Never file data. Only values that differ from the defaults are written.
 * - When reading a link, every key must exist in the defaults with the same type, or it is ignored.
 */

// `object`, not Record<string, unknown>: option interfaces have no index signature.
export type SettingsGroup = object;
export type SettingsGroups = Readonly<Record<string, SettingsGroup>>;

const entriesOf = (o: object): [string, unknown][] => Object.entries(o) as [string, unknown][];
const valueOf = (o: object, key: string): unknown => (o as Record<string, unknown>)[key];

const PRIVATE_KEY_RX =
  /pass|pwd|secret|token|key|name|title|author|subject|keyword|email|mail|phone|text|note|comment|label|list|roster|csv|signature|sign|stamp|address|url|link|caption|message|body|header|footer|query|pattern|term|code|id$|ids$|seed/i;
const SAFE_STRING_RX = /^[A-Za-z0-9._+\- ]{1,40}$/;
const MAX_LINK_CHARS = 1500;

function isShareableValue(key: string, value: unknown, defaultValue: unknown): boolean {
  if (PRIVATE_KEY_RX.test(key)) return false;
  if (typeof value !== typeof defaultValue) return false;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  // Strings only where the default is a short option name too (an enum), never free text.
  if (typeof value === 'string') return SAFE_STRING_RX.test(value) && SAFE_STRING_RX.test(String(defaultValue));
  return false;
}

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** The changed, shareable settings of each group, or null when there is nothing to share. */
export function encodeSettingsForLink(current: SettingsGroups, defaults: SettingsGroups): string | null {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [group, values] of Object.entries(current)) {
    const defs = defaults[group];
    if (defs === undefined) continue;
    for (const [key, value] of entriesOf(values)) {
      if (!(key in defs) || Object.is(value, valueOf(defs, key))) continue;
      if (!isShareableValue(key, value, valueOf(defs, key))) continue;
      (out[group] ??= {})[key] = value;
    }
  }
  if (Object.keys(out).length === 0) return null;
  const encoded = toBase64Url(JSON.stringify(out));
  return encoded.length <= MAX_LINK_CHARS ? encoded : null;
}

/** Settings from a link, checked key by key against the defaults; anything doubtful is dropped. */
export function decodeSettingsFromLink(encoded: string | null, defaults: SettingsGroups): Readonly<Record<string, Record<string, unknown>>> {
  if (encoded === null || encoded.length === 0 || encoded.length > MAX_LINK_CHARS) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(encoded));
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const out: Record<string, Record<string, unknown>> = {};
  for (const [group, values] of Object.entries(parsed as Record<string, unknown>)) {
    const defs = defaults[group];
    if (defs === undefined || typeof values !== 'object' || values === null || Array.isArray(values)) continue;
    for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
      if (!Object.prototype.hasOwnProperty.call(defs, key)) continue;
      if (!isShareableValue(key, value, valueOf(defs, key))) continue;
      (out[group] ??= {})[key] = value;
    }
  }
  return out;
}

export function readSettingsParam(search: string): string | null {
  try {
    return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('s');
  } catch {
    return null;
  }
}

export function buildSettingsLink(baseUrl: string, tool: string, encoded: string | null): string {
  const url = new URL(baseUrl);
  url.search = '';
  url.hash = '';
  url.searchParams.set('tool', tool);
  if (encoded !== null) url.searchParams.set('s', encoded);
  return url.toString();
}
