import { PDFDict, PDFName, type PDFDocument, type PDFPage } from 'pdf-lib';
import { nextToken, readPageProgram, storedLetters, type ContentStream, type Token } from './pageProgram';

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
  const open: (TextCopy | null)[] = [];
  // Pieces opened in a reused part end with it.
  const bases = [0];
  const streams = readPageProgram(doc, page, {
    enterForm: () => { bases.push(open.length); },
    leaveForm: () => { open.length = bases.pop() ?? 0; },
    step: ({ op, operands, stream, resources }) => {
      if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
        const drawn = operands.reduce((sum, o) => sum + (o.kind === 'string' ? o.bytes : 0), 0);
        for (const piece of open) if (piece !== null) piece.drawn += drawn;
      } else if (op === 'BMC') open.push(null);
      else if (op === 'BDC') {
        const last = operands.at(-1);
        let piece: TextCopy | null = null;
        if (last?.kind === 'dict') {
          const found = findCopyIn(stream.text, last);
          if (found !== null) piece = { letters: found.letters, drawn: 0, remove: () => { stream.changes.push({ from: found.from, to: found.to }); } };
        } else if (last?.kind === 'name') {
          const named = resources?.lookup(N('Properties'));
          const props = named instanceof PDFDict ? named.lookup(N(stream.text.slice(last.from + 1, last.to))) : undefined;
          if (props instanceof PDFDict && props.has(N('ActualText'))) piece = { letters: storedLetters(props.get(N('ActualText'))?.toString() ?? ''), drawn: 0, remove: () => { props.delete(N('ActualText')); } };
        }
        if (piece !== null) copies.push(piece);
        open.push(piece);
      } else if (op === 'EMC' && open.length > (bases.at(-1) ?? 0)) open.pop();
    },
  });
  return { copies, streams };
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
