import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, decodePDFRawStream, type PDFDocument, type PDFObject, type PDFPage } from 'pdf-lib';

/** Reads the drawing program of a page step by step, and writes small changes back into it. */

const N = (name: string): PDFName => PDFName.of(name);

interface Change { readonly from: number; readonly to: number; readonly put?: string }

/** One drawing program (a page or a reused part of it), with the changes to make in it. */
export class ContentStream {
  readonly changes: Change[] = [];
  constructor(readonly text: string, private readonly save: (text: string) => void) {}

  write(): void {
    if (this.changes.length === 0) return;
    const out: string[] = [];
    let at = 0;
    for (const change of [...this.changes].sort((a, b) => a.from - b.from)) {
      if (change.from < at) continue;
      out.push(this.text.slice(at, change.from), change.put ?? '');
      at = change.to;
    }
    this.save(out.join('') + this.text.slice(at));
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

export interface Token { readonly kind: 'string' | 'name' | 'dict' | 'word' | 'other'; readonly from: number; readonly to: number; readonly bytes: number }

const SPACE = /[\0\t\n\f\r ]/;
const DELIMITER = /[\0\t\n\f\r ()<>[\]{}/%]/;

/** Reads the next token. Strings report how many bytes of text they hold. */
export function nextToken(s: string, start: number): Token | null {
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
export function storedLetters(raw: string): string {
  if (raw.startsWith('<')) return raw.slice(1, -1).replace(/\s/g, '').toUpperCase();
  const plain = raw.slice(1, -1).replace(/\\([0-7]{1,3}|[\s\S])/g, (_, c: string) => {
    if (/^[0-7]/.test(c)) return String.fromCharCode(parseInt(c, 8) & 255);
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\n': '' } as Readonly<Record<string, string>>)[c] ?? c;
  });
  return Array.from(plain, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** One step of the program: what it does, with what, and where that is written. */
export interface Step {
  readonly op: string;
  readonly at: Token;
  readonly operands: readonly Token[];
  readonly stream: ContentStream;
  readonly resources: PDFDict | undefined;
}

export interface PageReader {
  readonly step: (step: Step) => void;
  /** Before and after a reused part of the page, which is read where it is used. */
  readonly enterForm?: (ref: PDFRef, step: Step) => void;
  readonly leaveForm?: () => void;
  /** A picture is drawn here, from the file or written into the program itself. */
  readonly picture?: (step: Step) => void;
}

/** Goes through everything a page draws, in order. Changes are kept in the streams until they are written. */
export function readPageProgram(doc: PDFDocument, page: PDFPage, reader: PageReader): readonly ContentStream[] {
  const streams: ContentStream[] = [];

  const read = (parts: readonly PDFRawStream[], resources: PDFDict | undefined, save: (text: string) => void, depth: number): void => {
    let text: string;
    try { text = parts.map((p) => latin1(decodePDFRawStream(p).decode())).join('\n'); } catch { return; }
    const stream = new ContentStream(text, save);
    streams.push(stream);
    let operands: Token[] = [];
    let at = 0;
    for (;;) {
      const t = nextToken(text, at);
      if (t === null) break;
      at = t.to;
      if (t.kind !== 'word' || /^[+\-.\d]/.test(text.charAt(t.from)) || /^(?:true|false|null)$/.test(text.slice(t.from, t.to))) { operands.push(t); continue; }
      const op = text.slice(t.from, t.to);
      if (op === 'BI') {
        at = skipInlineImage(text, t.to);
        reader.picture?.({ op, at: { ...t, to: at }, operands: [], stream, resources });
      }
      else if (op === 'Do' && depth < 8) {
        const name = operands.at(-1);
        const forms = resources?.lookup(N('XObject'));
        const ref = name?.kind === 'name' && forms instanceof PDFDict ? forms.get(N(text.slice(name.from + 1, name.to))) : undefined;
        const form = ref instanceof PDFRef ? doc.context.lookup(ref) : undefined;
        if (ref instanceof PDFRef && form instanceof PDFRawStream && form.dict.get(N('Subtype')) === N('Form')) {
          const own = form.dict.lookup(N('Resources'));
          reader.enterForm?.(ref, { op, at: t, operands, stream, resources });
          read([form], own instanceof PDFDict ? own : resources, (changed) => { replaceStream(doc, ref, form, changed); }, depth + 1);
          reader.leaveForm?.();
        } else reader.picture?.({ op, at: t, operands, stream, resources });
      } else reader.step({ op, at: t, operands, stream, resources });
      operands = [];
    }
  };

  const contents = page.node.get(N('Contents'));
  read(streamsOf(doc, contents), page.node.Resources(), (changed) => {
    page.node.set(N('Contents'), doc.context.register(doc.context.flateStream(toBytes(changed))));
  }, 0);
  return streams;
}

function replaceStream(doc: PDFDocument, ref: PDFRef, old: PDFRawStream, text: string): void {
  const fresh = doc.context.flateStream(toBytes(text));
  for (const [key, value] of old.dict.entries()) {
    if (!['/Length', '/Filter', '/DecodeParms'].includes(key.toString())) fresh.dict.set(key, value);
  }
  doc.context.assign(ref, fresh);
}
