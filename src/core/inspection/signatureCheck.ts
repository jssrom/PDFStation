/**
 * Suggestion 5 (v5.9): check the digital signatures in a PDF, offline.
 *
 * For each signature this reports who signed (as written in the file), when, and two facts that can
 * be checked without the internet:
 * 1. Integrity: the bytes the signature covers still match the signature, checked with the public key
 *    in the signer's certificate (see cmsSignature.ts). If not, the signed content was altered.
 * 2. Coverage: whether the signature covers the whole file, or the file was changed (more bytes
 *    appended) after signing. Later signatures and form filling also append, so this is reported
 *    plainly, not as an error.
 *
 * It does NOT check that the certificate is trusted (issued by a recognised authority, not revoked):
 * that needs the authority's certificate list and an online check. The UI says so.
 */

import { checkCmsSignature, type CmsCheck } from './cmsSignature';

export type SignatureIntegrity = 'intact' | 'altered' | 'not-checked';

export interface PdfSignatureCheck {
  readonly index: number;
  readonly signerName: string | null;
  readonly signingTime: string | null;
  readonly reason: string | null;
  readonly location: string | null;
  readonly subFilter: string | null;
  readonly integrity: SignatureIntegrity;
  readonly digestAlgorithm: string | null;
  /** The signer made the certificate themselves, so it proves nothing about who they are. */
  readonly selfIssued: boolean | null;
  /** True when the signature covers the file up to its last byte. */
  readonly coversWholeFile: boolean;
  /** Bytes added after the end of what this signature covers. */
  readonly bytesAddedAfter: number;
}

// DER: OID 2.5.4.3 (commonName)
const COMMON_NAME_OID = [0x06, 0x03, 0x55, 0x04, 0x03];

function indexOfBytes(hay: Uint8Array, needle: readonly number[], from = 0): number {
  outer: for (let i = from; i <= hay.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** DER length at `pos`; returns [length, bytes used by the length]. */
function derLength(der: Uint8Array, pos: number): readonly [number, number] {
  const first = der[pos] ?? 0;
  if (first < 0x80) return [first, 1];
  const n = first & 0x7f;
  let len = 0;
  for (let k = 0; k < n; k += 1) len = len * 256 + (der[pos + 1 + k] ?? 0);
  return [len, 1 + n];
}

/** Common names in the signature's certificates; the signer's is usually the last subject. */
export function extractCommonNames(der: Uint8Array): readonly string[] {
  const names: string[] = [];
  let from = 0;
  for (;;) {
    const at = indexOfBytes(der, COMMON_NAME_OID, from);
    if (at < 0) break;
    const tag = der[at + COMMON_NAME_OID.length] ?? 0;
    const [len, used] = derLength(der, at + COMMON_NAME_OID.length + 1);
    const start = at + COMMON_NAME_OID.length + 1 + used;
    const bytes = der.slice(start, start + len);
    let text = '';
    if (tag === 0x1e) {
      for (let k = 0; k + 1 < bytes.length; k += 2) text += String.fromCharCode(((bytes[k] ?? 0) << 8) | (bytes[k + 1] ?? 0));
    } else {
      text = new TextDecoder(tag === 0x0c ? 'utf-8' : 'latin1').decode(bytes);
    }
    if (text.trim().length > 0) names.push(text.trim());
    from = start + len;
  }
  return names;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** A PDF text string, literal `( … )` or hex `< … >`, UTF-16BE (with BOM) or PDFDocEncoding. */
export function decodePdfTextString(raw: string): string {
  let bytes: number[];
  if (raw.startsWith('<')) {
    bytes = Array.from(hexToBytes(raw.slice(1, -1)));
  } else {
    const body = raw.slice(1, -1);
    bytes = [];
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i] ?? '';
      if (ch !== '\\') {
        bytes.push(ch.charCodeAt(0) & 0xff);
        continue;
      }
      const nx = body[i + 1] ?? '';
      const esc: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
      if (nx in esc) {
        bytes.push(esc[nx] ?? 0);
        i += 1;
      } else if (/[0-7]/.test(nx)) {
        const oct = /^[0-7]{1,3}/.exec(body.slice(i + 1))?.[0] ?? '0';
        bytes.push(parseInt(oct, 8) & 0xff);
        i += oct.length;
      } else if (nx === '\n' || nx === '\r') {
        i += 1;
      }
    }
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = '';
    for (let k = 2; k + 1 < bytes.length; k += 2) s += String.fromCharCode(((bytes[k] ?? 0) << 8) | (bytes[k + 1] ?? 0));
    return s;
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(new Uint8Array(bytes.slice(3)));
  return String.fromCharCode(...bytes);
}

/** "D:20261201083000+04'00'" → "2026-12-01 08:30 (+04:00)" */
export function formatPdfDate(raw: string): string | null {
  const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?/.exec(raw);
  if (m === null) return null;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', , tz, tzh, tzm] = m;
  const zone = tz === undefined ? '' : tz.toUpperCase() === 'Z' ? ' (UTC)' : ` (${tz}${tzh ?? '00'}:${tzm ?? '00'})`;
  return `${String(y)}-${mo}-${d} ${h}:${mi}${zone}`;
}

function readEntry(dict: string, key: string): string | null {
  const m = new RegExp(`/${key}\\s*(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>|/[^\\s/<>\\[\\]()]+)`).exec(dict);
  if (m === null) return null;
  const v = m[1] ?? '';
  return v.startsWith('/') ? v.slice(1) : decodePdfTextString(v);
}

/** One character per byte. TextDecoder('latin1') is really windows-1252 and changes bytes 0x80-0x9F. */
function bytesToBinaryString(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

export async function checkPdfSignatures(buffer: ArrayBuffer): Promise<readonly PdfSignatureCheck[]> {
  const bytes = new Uint8Array(buffer);
  const raw = bytesToBinaryString(bytes);
  const results: PdfSignatureCheck[] = [];
  const rangeRx = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let m = rangeRx.exec(raw);
  while (m !== null) {
    const [a, b, c, d] = [m[1], m[2], m[3], m[4]].map((x) => Number(x)) as [number, number, number, number];
    // The signature dictionary around this /ByteRange (the /Contents hex can be large).
    const dictStart = raw.lastIndexOf('obj', m.index);
    const endObj = raw.indexOf('endobj', m.index);
    const dict = raw.slice(dictStart < 0 ? Math.max(0, m.index - 4000) : dictStart, endObj < 0 ? m.index + 70000 : endObj);
    // The signature must be exactly what the covered ranges leave out: `<hex>`. Anything else would let
    // someone place unsigned content in the gap or point to a signature from elsewhere.
    const inBounds = a === 0 && b > 0 && c > b && c + d <= bytes.length;
    const gap = inBounds ? raw.slice(b, c) : '';
    const validRange = inBounds && /^<[0-9A-Fa-f\s]*>$/.test(gap);
    const der = hexToBytes(validRange ? gap : (/\/Contents\s*<([0-9A-Fa-f\s]+)>/.exec(dict)?.[1] ?? ''));

    let integrity: SignatureIntegrity = 'not-checked';
    let cms: CmsCheck | null = null;
    if (validRange && der.length > 0) {
      const covered = new Uint8Array(b + d);
      covered.set(bytes.subarray(0, b));
      covered.set(bytes.subarray(c, c + d), b);
      cms = await checkCmsSignature(der, covered);
      integrity = cms.verdict === 'valid' ? 'intact' : cms.verdict === 'invalid' ? 'altered' : 'not-checked';
    }

    const nameInDict = readEntry(dict, 'Name');
    const certNames = der.length > 0 ? extractCommonNames(der) : [];
    const time = readEntry(dict, 'M');
    const end = c + d;
    results.push({
      index: results.length + 1,
      // The certificate's name comes first: /Name is a free text anyone can write.
      signerName: cms?.signerName ?? nameInDict ?? certNames[certNames.length > 1 ? 1 : 0] ?? null,
      signingTime: time !== null ? formatPdfDate(time) : null,
      reason: readEntry(dict, 'Reason'),
      location: readEntry(dict, 'Location'),
      subFilter: readEntry(dict, 'SubFilter'),
      integrity: validRange ? integrity : 'altered',
      digestAlgorithm: cms?.digestAlgorithm ?? null,
      selfIssued: cms?.selfIssued ?? null,
      coversWholeFile: validRange && trailingIsWhitespace(bytes, end),
      bytesAddedAfter: validRange ? countMeaningfulBytesAfter(bytes, end) : 0,
    });
    m = rangeRx.exec(raw);
  }
  return results;
}

function trailingIsWhitespace(bytes: Uint8Array, from: number): boolean {
  return countMeaningfulBytesAfter(bytes, from) === 0;
}

function countMeaningfulBytesAfter(bytes: Uint8Array, from: number): number {
  let n = 0;
  for (let i = from; i < bytes.length; i += 1) {
    const v = bytes[i] ?? 0;
    if (v !== 0x0a && v !== 0x0d && v !== 0x20 && v !== 0x00) n += 1;
  }
  return n;
}
