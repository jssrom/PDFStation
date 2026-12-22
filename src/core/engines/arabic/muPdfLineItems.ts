import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';

/**
 * Words from one line of MuPDF letters whose places are already known. The redaction check uses it
 * for the letters it found hidden, which are only a part of a page. Whole pages are read with
 * muPdfGlyphText.ts.
 */

const ARABIC_LETTER_RX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** One letter as MuPDF places it: x from the left, baseline from the top. */
export interface MuPdfCharBox {
  readonly c: string;
  readonly x0: number;
  readonly x1: number;
  readonly baseline: number;
  readonly size: number;
  readonly font: string;
}

const WEAK_LTR_RX = /[0-9\u0660-\u0669\u06F0-\u06F9A-Za-z@._\-+/:]/;

function runKind(c: string): 'space' | 'arabic' | 'ltr' | 'other' {
  if (/\s/.test(c)) return 'space';
  if (ARABIC_LETTER_RX.test(c) && !/[\u0660-\u0669\u06F0-\u06F9]/.test(c)) return 'arabic';
  if (WEAK_LTR_RX.test(c)) return 'ltr';
  return 'other';
}

/**
 * Cleans one MuPDF line:
 * - LibreOffice wraps each dotted letter (a dotless base plus a dot glyph) in an ActualText span;
 *   MuPDF repeats the span's letter for the second glyph as a zero-width copy inside the first
 *   letter's box. That copy is dropped. A real double letter has two boxes side by side.
 * - A letter drawn as a dotless base plus a dot (Chrome PDFs) gets a zero-width box at its left
 *   edge; its right edge is where the next character to its right starts (capped at 0.45 em).
 */
function cleanLineChars(line: readonly MuPdfCharBox[]): MuPdfCharBox[] {
  const deduped = line.filter((ch, i) => {
    if (ch.x1 - ch.x0 >= 0.5) return true;
    const neighbours = [line[i - 1], line[i + 1]];
    return !neighbours.some(
      (n) => n !== undefined && n.c === ch.c && n.x1 - n.x0 >= 0.5 && ch.x0 >= n.x0 - 0.5 && ch.x0 <= n.x1 + 0.5,
    );
  });
  const byX = [...deduped].sort((a, b) => a.x0 - b.x0);
  return deduped.map((ch) => {
    if (ch.x1 - ch.x0 >= 0.5) return ch;
    const cap = ch.x0 + ch.size * 0.45;
    const right = byX.find((o) => o !== ch && o.x0 > ch.x0 + 0.3);
    return { ...ch, x1: Math.min(cap, right?.x0 ?? cap) };
  });
}

/**
 * Splits one MuPDF line into word-sized items: at spaces, where the script changes, and where a
 * character is not next to the one before it (MuPDF sometimes puts a line's last Arabic letter at
 * the start of the line; as its own item it lands back in place when items are sorted by x).
 */
function lineToItems(chars: readonly MuPdfCharBox[], pageH: number, cropX0: number): PdfJsTextItem[] {
  const out: PdfJsTextItem[] = [];
  // Separate dot glyphs report their own, shifted origins; one baseline per line keeps every
  // word of the line on the same row for the table and line builders.
  const baselines = chars.filter((c) => !/\s/.test(c.c)).map((c) => c.baseline).sort((a, b) => a - b);
  const baseline = baselines[Math.floor(baselines.length / 2)] ?? 0;
  let run: MuPdfCharBox[] = [];
  let kind: ReturnType<typeof runKind> | null = null;

  const flush = (): void => {
    if (run.length === 0) return;
    const x0 = Math.min(...run.map((r) => r.x0));
    const x1 = Math.max(...run.map((r) => r.x1));
    const size = Math.max(...run.map((r) => r.size));
    // MuPDF's own order is unreliable in short Arabic runs (table cells came out reversed), so
    // every run is read by position: left to right for digits and Latin, right to left for Arabic.
    // The sort is stable, so a vowel mark stays after the letter it shares a position with.
    // A mark drawn over the middle of its letter counts as standing where the letter starts.
    const letters = run.filter((r) => !/\p{M}/u.test(r.c));
    const placeOf = (r: MuPdfCharBox): number =>
      /\p{M}/u.test(r.c) ? (letters.find((l) => r.x0 >= l.x0 - 0.1 && r.x0 < l.x1 - 0.1)?.x0 ?? r.x0) : r.x0;
    const isMark = (r: MuPdfCharBox): number => (/\p{M}/u.test(r.c) ? 1 : 0);
    const indexed = run.map((r, i) => ({ r, i, x: placeOf(r) }));
    const ordered = (
      kind === 'arabic'
        ? indexed.sort((a, b) => b.x - a.x || isMark(a.r) - isMark(b.r) || a.i - b.i)
        : indexed.sort((a, b) => a.r.x0 - b.r.x0 || a.i - b.i)
    ).map((e) => e.r);
    out.push({
      str: ordered.map((r) => r.c).join(''),
      transform: [size, 0, 0, size, x0 + cropX0, pageH - baseline],
      width: Math.max(0.5, x1 - x0),
      fontName: run[0]?.font ?? '',
      logicalOrder: true,
    });
    run = [];
    kind = null;
  };

  for (const ch of chars) {
    const k = runKind(ch.c);
    if (k === 'space') {
      flush();
      continue;
    }
    const prev = run.at(-1);
    if (prev !== undefined) {
      // With 'inhibit-spaces' the only spaces left are real ones, so a word is split only where
      // the script changes or a letter jumps far away (letters made of a dotless base and a dot
      // have zero-width boxes, so small gaps inside a word are normal).
      const far = Math.min(Math.abs(ch.x0 - prev.x1), Math.abs(prev.x0 - ch.x1)) > ch.size * 1.5;
      const sameKind = kind === k || (kind === 'other' && k !== 'arabic') || (k === 'other' && kind !== 'arabic');
      if (far || !sameKind) flush();
    }
    if (kind === null || kind === 'other') kind = k;
    run.push(ch);
  }
  flush();
  return rejoinLoneLetters(out, chars.filter((c) => runKind(c.c) === 'space'));
}

/** The words of one MuPDF line, with Arabic letters in reading order. */
export function muPdfLineItems(chars: readonly MuPdfCharBox[], pageHeight: number): readonly PdfJsTextItem[] {
  return lineToItems(cleanLineChars(chars), pageHeight, 0);
}

/**
 * Puts a word's last letter back on it: "ف" + "ي" is "في". MuPDF hands that letter over apart from
 * its word, and in some fonts a small gap is left between the two. A letter is only a word of its
 * own when the file has a space there, so without one it belongs to the word on its right.
 */
function rejoinLoneLetters(items: readonly PdfJsTextItem[], spaces: readonly MuPdfCharBox[]): PdfJsTextItem[] {
  if (spaces.length === 0) return [...items];
  const out = [...items];
  for (const lone of items) {
    if (!/^\p{Script=Arabic}\p{M}*$/u.test(lone.str ?? '')) continue;
    const size = lone.transform?.[0] ?? 0;
    const x0 = lone.transform?.[4] ?? 0;
    const end = x0 + (lone.width ?? 0);
    const word = out.find((w) => {
      const gap = (w.transform?.[4] ?? 0) - end;
      return w !== lone && /\p{Script=Arabic}\p{M}*$/u.test(w.str ?? '') && gap > -size * 0.2 && gap <= size * 0.3;
    });
    const wordX = word?.transform?.[4];
    if (word === undefined || wordX === undefined) continue;
    const middle = (end + wordX) / 2;
    if (spaces.some((s) => (s.x0 + s.x1) / 2 >= x0 && (s.x0 + s.x1) / 2 <= Math.max(wordX, middle) + size * 0.1)) continue;
    out[out.indexOf(word)] = {
      ...word,
      str: `${word.str ?? ''}${lone.str ?? ''}`,
      width: wordX + (word.width ?? 0) - x0,
      transform: [...(word.transform ?? []).slice(0, 4), x0, word.transform?.[5] ?? 0],
    };
    out.splice(out.indexOf(lone), 1);
  }
  return out;
}
