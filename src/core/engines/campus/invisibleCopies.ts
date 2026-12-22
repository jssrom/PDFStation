import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, decodePDFRawStream, type PDFDocument, type PDFObject, type PDFPage } from 'pdf-lib';

/**
 * Many programs write a word twice: the shapes on the page, and beside them the plain letters for
 * search and copy ("ActualText"). When shapes are deleted, their plain letters have to go as well.
 */

const N = (name: string): PDFName => PDFName.of(name);

interface TextCopy {
  /** The plain letters, as they are stored. */
  readonly letters: string;
  /** How much text is drawn inside this piece, in bytes. */
  drawn: number;
  /** Takes the plain letters out of the file. */
  readonly remove: () => void;
}

/** One drawing program (a page or a reused part of it), with the pieces to cut out of it. */
class ContentStream {
  readonly cuts: { readonly from: number; readonly to: number }[] = [];
  constructor(readonly text: string, private readonly save: (text: string) => void) {}

  write(): void {
    if (this.cuts.length === 0) return;
    let out = '';
    let at = 0;
    for (const cut of [...this.cuts].sort((a, b) => a.from - b.from)) {
      if (cut.from < at) continue;
      out += this.text.slice(at, cut.from);
      at = cut.to;
    }
    this.save(out + this.text.slice(at));
  }
}

const latin1 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
};
const toBytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));

function streamsOf(doc: PDFDocument, contents: PDFObject | undefined): readonly PDFRawStream[] {
  const found = contents instanceof PDFRef ? doc.context.lookup(contents) : contents;
  if (found instanceof PDFRawStream) return [found];
  if (!(found instanceof PDFArray)) return [];
  return found.asArray().map((item) => doc.context.lookup(item)).filter((s) => s instanceof PDFRawStream);
}

interface Token { readonly kind: 'string' | 'name' | 'dict' | 'word' | 'other'; readonly from: number; readonly to: number; readonly bytes: number }

const SPACE = /[\0\t\n\f\r ]/;
const DELIMITER = /[\0\t\n\f\r ()<>[\]{}/%]/;

/** Reads the next token. Strings report how many bytes of text they hold. */
function nextToken(s: string, start: number): Token | null {
  let i = start;
  while (i < s.length) {
    if (SPACE.test(s.charAt(i))) i += 1;
    else if (s[i] === '%') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i += 1; }
    else break;
  }
  if (i >= s.length) return null;
  const from = i;
  const c = s.charAt(i);
  if (c === '(') {
    let depth = 0;
    let bytes = 0;
    for (; i < s.length; i += 1) {
      const ch = s.charAt(i);
      if (ch === '\\') { i += 1; const octal = /^[0-7]{1,3}/.exec(s.slice(i, i + 3)); if (octal !== null) i += octal[0].length - 1; bytes += 1; continue; }
      if (ch === '(') { depth += 1; if (depth > 1) bytes += 1; continue; }
      if (ch === ')') { depth -= 1; if (depth === 0) { i += 1; break; } bytes += 1; continue; }
      bytes += 1;
    }
    return { kind: 'string', from, to: i, bytes };
  }
  if (c === '<' && s[i + 1] !== '<') {
    const end = s.indexOf('>', i);
    const to = end < 0 ? s.length : end + 1;
    return { kind: 'string', from, to, bytes: Math.ceil(s.slice(from + 1, to - 1).replace(/[^0-9A-Fa-f]/g, '').length / 2) };
  }
  if (c === '<') {
    i += 2;
    while (i < s.length && !(s[i] === '>' && s[i + 1] === '>')) {
      const inner = nextToken(s, i);
      if (inner === null) return { kind: 'dict', from, to: s.length, bytes: 0 };
      if (inner.kind === 'other' && s[inner.from] === '>') return { kind: 'dict', from, to: Math.min(s.length, inner.from + 2), bytes: 0 };
      i = inner.to;
      while (i < s.length && SPACE.test(s.charAt(i))) i += 1;
    }
    return { kind: 'dict', from, to: Math.min(s.length, i + 2), bytes: 0 };
  }
  if (c === '/') {
    i += 1;
    while (i < s.length && !DELIMITER.test(s.charAt(i))) i += 1;
    return { kind: 'name', from, to: i, bytes: 0 };
  }
  if (DELIMITER.test(c)) return { kind: 'other', from, to: i + 1, bytes: 0 };
  while (i < s.length && !DELIMITER.test(s.charAt(i))) i += 1;
  return { kind: 'word', from, to: i, bytes: 0 };
}

/** Skips a picture written straight into the drawing program. */
function skipInlineImage(s: string, from: number): number {
  const data = /\bID[\s\0]/g;
  data.lastIndex = from;
  const start = data.exec(s);
  if (start === null) return s.length;
  const end = /[\s\0]EI(?=[\s\0]|$)/g;
  end.lastIndex = start.index + 3;
  const found = end.exec(s);
  return found === null ? s.length : found.index + 3;
}

/** One form for "<FEFF0641>", "<feff 0641>" and the same letters in round brackets. */
function storedLetters(raw: string): string {
  if (raw.startsWith('<')) return raw.slice(1, -1).replace(/\s/g, '').toUpperCase();
  const plain = raw.slice(1, -1).replace(/\\([0-7]{1,3}|[\s\S])/g, (_, c: string) => {
    if (/^[0-7]/.test(c)) return String.fromCharCode(parseInt(c, 8) & 255);
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\n': '' } as Readonly<Record<string, string>>)[c] ?? c;
  });
  return Array.from(plain, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** The entry "/ActualText (…)" inside a dictionary's text. */
function findCopyIn(s: string, dict: Token): { readonly from: number; readonly to: number; readonly letters: string } | null {
  let i = dict.from + 2;
  while (i < dict.to - 2) {
    const t = nextToken(s, i);
    if (t === null || t.from >= dict.to - 2) return null;
    if (t.kind === 'name' && s.slice(t.from, t.to) === '/ActualText') {
      const value = nextToken(s, t.to);
      return value === null ? null : { from: t.from, to: value.to, letters: storedLetters(s.slice(value.from, value.to)) };
    }
    i = t.to;
  }
  return null;
}

/** Every piece of a page that carries plain letters, in the order the page is drawn. */
function collectCopies(doc: PDFDocument, page: PDFPage): { readonly copies: readonly TextCopy[]; readonly streams: readonly ContentStream[] } {
  const copies: TextCopy[] = [];
  const streams: ContentStream[] = [];

  const read = (parts: readonly PDFRawStream[], resources: PDFDict | undefined, save: (text: string) => void, open: (TextCopy | null)[], depth: number): void => {
    let text: string;
    try { text = parts.map((p) => latin1(decodePDFRawStream(p).decode())).join('\n'); } catch { return; }
    const stream = new ContentStream(text, save);
    streams.push(stream);
    const base = open.length;
    let operands: Token[] = [];
    let at = 0;
    for (;;) {
      const t = nextToken(text, at);
      if (t === null) break;
      at = t.to;
      if (t.kind !== 'word' || /^[+\-.\d]/.test(text.charAt(t.from)) || /^(?:true|false|null)$/.test(text.slice(t.from, t.to))) { operands.push(t); continue; }
      const op = text.slice(t.from, t.to);
      if (op === 'BI') at = skipInlineImage(text, t.to);
      else if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
        const drawn = operands.reduce((sum, o) => sum + (o.kind === 'string' ? o.bytes : 0), 0);
        for (const piece of open) if (piece !== null) piece.drawn += drawn;
      } else if (op === 'BMC') open.push(null);
      else if (op === 'BDC') {
        const last = operands.at(-1);
        let piece: TextCopy | null = null;
        if (last?.kind === 'dict') {
          const found = findCopyIn(text, last);
          if (found !== null) piece = { letters: found.letters, drawn: 0, remove: () => { stream.cuts.push(found); } };
        } else if (last?.kind === 'name') {
          const named = resources?.lookup(N('Properties'));
          const props = named instanceof PDFDict ? named.lookup(N(text.slice(last.from + 1, last.to))) : undefined;
          if (props instanceof PDFDict && props.has(N('ActualText'))) piece = { letters: storedLetters(props.get(N('ActualText'))?.toString() ?? ''), drawn: 0, remove: () => { props.delete(N('ActualText')); } };
        }
        if (piece !== null) copies.push(piece);
        open.push(piece);
      } else if (op === 'EMC') { if (open.length > base) open.pop(); }
      else if (op === 'Do' && depth < 8) {
        const name = operands.at(-1);
        const forms = resources?.lookup(N('XObject'));
        const ref = name?.kind === 'name' && forms instanceof PDFDict ? forms.get(N(text.slice(name.from + 1, name.to))) : undefined;
        const form = ref instanceof PDFRef ? doc.context.lookup(ref) : undefined;
        if (ref instanceof PDFRef && form instanceof PDFRawStream && form.dict.get(N('Subtype')) === N('Form')) {
          const own = form.dict.lookup(N('Resources'));
          read([form], own instanceof PDFDict ? own : resources, (changed) => { replaceStream(doc, ref, form, changed); }, open, depth + 1);
        }
      }
      operands = [];
    }
    open.length = base;
  };

  const contents = page.node.get(N('Contents'));
  read(streamsOf(doc, contents), page.node.Resources(), (changed) => {
    page.node.set(N('Contents'), doc.context.register(doc.context.flateStream(toBytes(changed))));
  }, [], 0);
  return { copies, streams };
}

function replaceStream(doc: PDFDocument, ref: PDFRef, old: PDFRawStream, text: string): void {
  const fresh = doc.context.flateStream(toBytes(text));
  for (const [key, value] of old.dict.entries()) {
    if (!['/Length', '/Filter', '/DecodeParms'].includes(key.toString())) fresh.dict.set(key, value);
  }
  doc.context.assign(ref, fresh);
}

/**
 * Deletes the plain letters of every piece that lost some of its text. "before" is the same page as
 * it was. Pieces that lost everything are already gone; one that draws less than any piece with the
 * same letters did before has been cut, so its letters go. When in doubt they go too.
 */
export function removeOrphanedCopies(after: PDFDocument, before: PDFDocument, pageIndex: number): number {
  const now = collectCopies(after, after.getPage(pageIndex));
  if (now.copies.length === 0) return 0;
  const group = (copies: readonly TextCopy[]): ReadonlyMap<string, readonly TextCopy[]> => {
    const out = new Map<string, TextCopy[]>();
    for (const c of copies) out.set(c.letters, [...(out.get(c.letters) ?? []), c]);
    return out;
  };
  const then = group(collectCopies(before, before.getPage(pageIndex)).copies);
  let removed = 0;
  for (const [letters, copies] of group(now.copies)) {
    const old = then.get(letters) ?? [];
    const count = (list: readonly TextCopy[], drawn: number): number => list.filter((c) => c.drawn === drawn).length;
    const lostSizes = [...new Set(old.map((c) => c.drawn))].filter((d) => count(copies, d) < count(old, d));
    for (const copy of copies) {
      const known = count(old, copy.drawn) >= count(copies, copy.drawn);
      const maybeCut = lostSizes.some((d) => d > copy.drawn);
      if (known && !maybeCut) continue;
      copy.remove();
      removed += 1;
    }
  }
  for (const stream of now.streams) stream.write();
  return removed;
}

/** Descriptions kept for screen readers can repeat the same words. */
export function removeFromDescriptions(doc: PDFDocument, holdsRemovedText: (text: string) => boolean): void {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || !obj.has(N('S')) || !obj.has(N('P'))) continue;
    for (const key of ['ActualText', 'Alt', 'E', 'T']) {
      const value = obj.lookup(N(key));
      const text = value !== undefined && 'decodeText' in value ? (value as { decodeText(): string }).decodeText() : '';
      if (text.length > 0 && holdsRemovedText(text)) obj.delete(N(key));
    }
  }
}
