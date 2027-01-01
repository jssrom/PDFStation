import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, type PDFDocument } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { Rect } from '../../inspection/pageCoverScan';
import type { DocumentId, OutputArtifact } from '../../types';
import type { PageBox } from '../../types.pageWork';
import type { EditOutcome, EditProblem, EditTextOperation, EditTextResult, PageParagraph, ParagraphEdit, ParagraphLock } from '../../types.paragraph';
import { chooseArabicFontFor } from '../../utils/localArabicFontLoader';
import { savePdfClean } from '../../utils/pdfCleanSave';
import type { AppLetters } from '../direction/appLetters';
import type { ChangePlan } from '../direction/changeWords';
import { isAsWritten, loadPdf, lookOf, looksRight, openSession, PagePlaces, pictureOf, UseCount, withPage, type Session } from '../direction/fileSession';
import { fontFamily, LetterCollector, lettersOfSign, refOfFont, writtenLetters, type WrittenLetter } from '../direction/fileLetters';
import { widthOfCode } from '../direction/fontWidths';
import { canMoveDrawings, canMoveText, canWrite, moveOnPage, partsToChange, PartCopies, readProgram, type NewSign, type NewWord, type PageProgram } from '../direction/moveInFile';
import { readPageLetters, type Matrix6, type Shape } from '../direction/pageLetters';
import { boxOf, lookAt, type PageLook, type SeenLine } from '../direction/pageLook';
import type { ProgressCallback } from '../structural/structuralEngine';
import { FileSigns, spellPiece, type Letters, type Spelling } from './glyphs';
import { pushDown, type Shifts } from './pushDown';
import { readParagraphs, type OldPiece, type Paragraph } from './readParagraphs';
import { mirrored, piecesOf, type Piece } from './readingOrder';
import { roomOf, setLines, type SetPiece } from './setLines';

/**
 * Edit Text: a paragraph is typed anew, and the page gets it back in its own font, colour and place. Words that
 * stay keep their very letters. Every page is read again afterwards, and one that is not as planned is put back.
 */

const lookAtPage = (session: Session, index: number): PageLook => withPage(session, index, (page) => lookAt(index, readPageLetters(session.mupdf, page, session.brackets), [], []));
const lettersIn = (p: Paragraph): readonly number[] => p.lines.flatMap((s) => [...s.line.clusters, ...s.line.loose].flatMap((c) => c.letters));

/** Which letters of a page can be changed: not those in a part that is drawn twice on it. */
function openLetters(program: PageProgram, uses: UseCount): readonly boolean[] {
  return program.texts.flatMap(({ form, strings }) => {
    const mine = form === null || uses.of(form) <= 1 || (program.ownForms.includes(form) && program.forms.filter((o) => o === form).length === 1);
    return strings.flatMap((s) => s.codes.map(() => mine));
  });
}

function lockOf(look: PageLook, p: Paragraph, program: PageProgram | null, open: readonly boolean[]): ParagraphLock | null {
  if (!p.readable) return 'unreadable';
  const letters = lettersIn(p);
  if (program === null || !canMoveText(program, look.page) || !canWrite(program, look.page, letters)) return 'closed';
  if (letters.some((i) => { const l = look.page.letters[i]; return l === undefined || l.outline !== null || l.unit <= 0; })) return 'closed';
  return letters.every((i) => open[i] === true) ? null : 'repeated';
}

const areaOf = (p: Paragraph): Rect => {
  const boxes = p.lines.map((s) => boxOf(s.line));
  return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
};
const lowered = ([x0, y0, x1, y1]: Rect, by: number): Rect => [x0, y0 + by, x1, y1 + by];
const boxOnPage = ({ page: { width, height } }: PageLook, [x0, y0, x1, y1]: Rect): PageBox => ({ x: x0 / width, y: y0 / height, w: (x1 - x0) / width, h: (y1 - y0) / height });

function listed(look: PageLook, list: readonly Paragraph[], pdf: PDFDocument, uses: UseCount): readonly PageParagraph[] {
  const program = readProgram(pdf, look.pageIndex);
  const open = program === null ? [] : openLetters(program, uses);
  return list.map((p, i): PageParagraph => {
    const font = look.page.letters[p.lines[0]?.line.clusters[0]?.letters[0] ?? -1]?.font ?? '';
    return { id: String(i), text: p.text, rtl: p.rtl, lines: p.lines.length, font: fontFamily(font), locked: lockOf(look, p, program, open), box: boxOnPage(look, areaOf(p)) };
  });
}

// --- What changed ------------------------------------------------------------------------------------------------

const sameText = (a: Piece, b: Piece): boolean => a.kind === b.kind && a.text === b.text;

/** For every new piece the old one that it is, or -1. The longest row of pieces that both texts have in common. */
export function matchPieces(old: readonly Piece[], now: readonly Piece[]): readonly number[] {
  let from = 0;
  while (from < old.length && from < now.length && sameText(old[from] as Piece, now[from] as Piece)) from += 1;
  let end = 0;
  while (end < old.length - from && end < now.length - from && sameText(old[old.length - 1 - end] as Piece, now[now.length - 1 - end] as Piece)) end += 1;
  const [a, b] = [old.slice(from, old.length - end), now.slice(from, now.length - end)];
  const out = now.map((_, i) => (i < from ? i : i >= now.length - end ? old.length - (now.length - i) : -1));
  if (a.length * b.length > 4_000_000) return out;
  const width = b.length + 1;
  const best = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) for (let k = b.length - 1; k >= 0; k -= 1) best[i * width + k] = sameText(a[i] as Piece, b[k] as Piece) ? (best[(i + 1) * width + k + 1] ?? 0) + 1 : Math.max(best[(i + 1) * width + k] ?? 0, best[i * width + k + 1] ?? 0);
  for (let i = 0, k = 0; i < a.length && k < b.length;) {
    if (sameText(a[i] as Piece, b[k] as Piece)) { out[from + k] = from + i; i += 1; k += 1; } else if ((best[(i + 1) * width + k] ?? 0) >= (best[i * width + k + 1] ?? 0)) i += 1; else k += 1;
  }
  return out;
}

/** Spaces at the ends, and more than one of them, are never meant. A line break is. */
const tidy = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n+/g, '\n').trim();

// --- The plan for one paragraph ----------------------------------------------------------------------------------

/** Where a word of the page is by now. A new word counts as the one it took the place of. */
interface WordNow { readonly was: OldPiece; readonly lineY: number; readonly x0: number; readonly x1: number; readonly y: number; readonly scale: number }
interface Work { readonly writes: Map<number, NewWord>; readonly removed: Set<number>; readonly reshaped: Map<number, Matrix6>; readonly areas: ChangePlan['areas'][number][]; readonly words: WordNow[]; readonly gone: OldPiece[] }

const fontRef = (text: string): PDFRef => { const [object = 0, generation = 0] = text.split(' ').map(Number); return PDFRef.of(object, generation); };

const addSign = (work: Work, at: number, sign: NewSign, scale: number): void => {
  const word = work.writes.get(at);
  work.writes.set(at, word === undefined ? { signs: [sign], scale, stretch: 1 } : { ...word, signs: [...word.signs, sign] });
};

/**
 * The same letters at another place. A file says how a stretch of letters is drawn, so they are written in
 * stretches of one kind. Gives each stretch under its first letter, or null when a letter cannot be written.
 */
function writeAgain(look: PageLook, letters: readonly number[], pdf: PDFDocument, written: readonly (WrittenLetter | null)[], scale: number, xOf: (x: number) => number, yOf: (y: number) => number, work: Work): ReadonlyMap<number, number[]> | null {
  const groups = new Map<string, number[]>();
  const signs = new Map<number, NewSign>();
  for (const l of [...letters].sort((a, b) => a - b)) {
    const [letter, w] = [look.page.letters[l], written[l]];
    const ref = w === null || w === undefined ? null : refOfFont(pdf, w.font);
    if (letter === undefined || w === null || w === undefined || ref === null) return null;
    const key = `${String(letter.painted)}|${String(Math.round(letter.size * 100))}|${String(Math.round(letter.unit * 100))}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
    const plain = lettersOfSign(letter);
    signs.set(l, { font: fontRef(ref), code: w.code, text: letter.char, plain: plain.length > 0 && plain !== letter.text ? plain : null, x: xOf(letter.x), y: yOf(letter.y), width: widthOfCode(w.font, w.code) ?? letter.width / letter.unit });
  }
  const out = new Map<number, number[]>();
  for (const list of groups.values()) {
    const [at = -1] = list;
    out.set(at, list);
    for (const l of list) { const sign = signs.get(l); if (sign !== undefined) addSign(work, at, sign, scale); }
  }
  return out;
}

/** Moves a drawn line or box down, and from one stretch of the page to another one across. */
function reshape(look: PageLook, strip: Shape, [a0, a1]: readonly [number, number], [b0, b1]: readonly [number, number], fall: number, canDraw: boolean, work: Work): boolean {
  if (!canDraw || a1 - a0 < 0.01) return false;
  const wide = Math.abs(b1 - b0 - (a1 - a0)) < 0.05 ? 1 : (b1 - b0) / (a1 - a0);
  // One step of the page can draw more than this line.
  if (look.page.shapes.filter((s) => s.step === strip.step).length > 1) return false;
  const by: Matrix6 = [wide, 0, 0, 1, b0 - a0 * wide, fall];
  work.reshaped.set(strip.step, by);
  const [x0, y0, x1, y1] = strip.rect;
  work.areas.push({ from: [x0, y0 - 1, x1, y1 + 1], to: [x0 * wide + by[4], y0 + fall - 1, x1 * wide + by[4], y1 + fall + 1], words: false });
  return true;
}

function planParagraph(look: PageLook, p: Paragraph, text: string, pdf: PDFDocument, written: readonly (WrittenLetter | null)[], letters: Letters, work: Work, shifts: Shifts, canMove: (s: SeenLine) => boolean, canDraw: boolean): { readonly shifts?: Shifts; readonly problem: EditProblem | null; readonly otherFont: readonly string[]; readonly scale: number } {
  const { page } = look;
  const clean = tidy(text);
  // The pieces only know spaces. Which of them are new lines is counted in the text.
  const spaces = Array.from(clean.matchAll(/\s/g), (m) => m[0] === '\n');
  let space = -1;
  const typed = piecesOf(clean).map((piece) => { if (piece.kind === 'space') space += 1; return { piece, breaks: piece.kind === 'space' && spaces[space] === true }; });
  const matched = matchPieces(p.pieces, typed.map((t) => t.piece));
  const letterOf = (o: OldPiece): number => o.clusters.flatMap((c) => c.letters).filter((l) => (page.letters[l]?.width ?? 0) > 0).reduce((a, b) => ((page.letters[b]?.x ?? 0) < (page.letters[a]?.x ?? Infinity) ? b : a), o.clusters[0]?.letters[0] ?? -1);

  // A new word looks like the one it takes the place of, or else like its neighbour.
  const solid = p.pieces.map((o, i) => ({ o, i })).filter(({ o }) => o.kind !== 'space' && o.clusters.length > 0);
  if (solid.length === 0) return { problem: 'unreadable', otherFont: [], scale: 1 };
  const kept = new Set(matched.filter((m) => m >= 0));
  const model = (n: number): number => {
    const before = matched.slice(0, n).findLast((m) => m >= 0) ?? -1;
    const after = matched.slice(n + 1).find((m) => m >= 0) ?? p.pieces.length;
    const [from, to] = [before + 1, after];
    const replaced = solid.filter(({ i }) => i >= from && i < to && !kept.has(i));
    const kind = typed[n]?.piece.kind;
    const inRow = typed.slice(0, n).filter((t, k) => matched[k] === -1 && k > matched.slice(0, n).findLastIndex((m) => m >= 0) && t.piece.kind !== 'space').length;
    const alike = replaced.filter(({ o }) => o.kind === kind);
    const list = alike.length > 0 ? alike : replaced;
    const own = list[Math.min(inRow, list.length - 1)];
    if (own !== undefined) return own.i;
    const beside = solid.filter(({ i }) => i <= before).at(-1) ?? solid.find(({ i }) => i >= after);
    return beside?.i ?? solid[0]?.i ?? 0;
  };
  const fonts = [...new Set(solid.flatMap(({ o }) => written[letterOf(o)]?.font ?? []))];
  const spelled = new Map<number, { readonly like: number; readonly anchor: number; spelling: Spelling }>();
  const otherFont: string[] = [];
  const spellAt = (n: number, fromRight: boolean): Spelling | null => {
    const like = spelled.get(n)?.like ?? model(n);
    const anchor = letterOf(p.pieces[like] as OldPiece);
    const font = written[anchor]?.font;
    const piece = typed[n]?.piece;
    if (font === undefined || piece === undefined) return null;
    const spelling = spellPiece(piece, fromRight, font, fonts, letters);
    if (spelling !== null) spelled.set(n, { like, anchor, spelling });
    return spelling;
  };
  const set: SetPiece[] = [];
  for (const [n, { piece, breaks }] of typed.entries()) {
    const old = matched[n] ?? -1;
    const own = p.pieces[old];
    if (piece.kind === 'space') { set.push({ ...piece, width: 0, old, breaks }); continue; }
    if (own !== undefined) { set.push({ ...piece, width: own.x1 - own.x0, old, breaks: false }); continue; }
    const spelling = spellAt(n, p.rtl);
    if (spelling === null) return { problem: 'unreadable', otherFont: [piece.text], scale: 1 };
    if (spelling.otherFont) otherFont.push(piece.text);
    set.push({ ...piece, width: spelling.put.width * (page.letters[spelled.get(n)?.anchor ?? -1]?.unit ?? 1), old: -1, breaks: false });
  }

  const firstChange = Math.min(...solid.filter(({ i }) => !kept.has(i)).map(({ o }) => o.line), ...typed.flatMap((t, n) => (matched[n] === -1 || t.breaks !== (p.pieces[matched[n] ?? -1]?.breaks ?? false) ? [p.pieces[matched.slice(0, n).findLast((m) => m >= 0) ?? 0]?.line ?? 0] : [])));
  const shift = (s: SeenLine): number => shifts.get(s) ?? 0;
  const down = shift(p.lines[0] as SeenLine);
  const room = roomOf(look, p, shift);
  const range = [Math.min(room.start, room.end), Math.max(room.start, room.end)] as const;
  const below: { shifts: Shifts | null } = { shifts: null };
  // A shorter word can make room at the end of the line before it.
  const setting = set.length === 0 ? { placed: [], scale: 1, lines: 0, push: 0 } : setLines(p, set, room, p.certain ? firstChange : 0, (by) => { below.shifts = pushDown(look, p.lines, range, by, shifts, canMove); return below.shifts !== null; });
  if (setting === null) return { problem: 'too-long', otherFont, scale: 1 };

  const { scale } = setting;
  const placed = setting.placed.map((o) => ({ ...o, y: o.y + down }));
  // A bracket that has to face the other way now is written anew.
  for (const { index, fromRight } of placed) {
    const old = set[index]?.old ?? -1;
    const own = p.pieces[old];
    if (own === undefined || own.face === null || own.face === (fromRight ? mirrored(own.text) : own.text)) continue;
    spelled.set(index, { like: old, anchor: letterOf(own), spelling: { put: { signs: [], width: 0 }, otherFont: false } });
    kept.delete(old);
  }
  const moved = new Set<number>();
  const needed = new Set<number>();
  for (const { index } of placed) { const own = spelled.get(index); if (own !== undefined) needed.add(own.like); }
  const still = new Set<number>();
  const rewrite: { readonly o: OldPiece; readonly x: number; readonly by: number }[] = [];
  const letterSets = new Map<number, number[]>();
  for (const { index, x, y } of placed) {
    const old = p.pieces[set[index]?.old ?? -1];
    if (old === undefined || spelled.has(index)) continue;
    const from = p.lines[old.line]?.line.y ?? y;
    const isStill = scale === 1 && Math.abs(x - old.x0) < 0.3 && Math.abs(y - from) < 0.05;
    if (isStill) {
      still.add(set[index]?.old ?? -1);
      if (!needed.has(set[index]?.old ?? -1)) continue;
    }
    if (!isStill) moved.add(old.line);
    rewrite.push({ o: old, x: isStill ? old.x0 : x, by: isStill ? 0 : y - from });
  }
  for (const { o, x, by } of rewrite) {
    const base = p.lines[o.line]?.line.y ?? 0;
    const groups = writeAgain(look, o.clusters.flatMap((c) => c.letters), pdf, written, scale, (lx) => x + (lx - o.x0) * scale, (ly) => base + by + (ly - base) * scale, work);
    if (groups === null) return { problem: 'closed', otherFont, scale };
    for (const [at, list] of groups) letterSets.set(at, list);
  }
  for (const { index, x, y, fromRight } of placed) {
    if (!spelled.has(index)) continue;
    // Only now it is known which way a bracket faces.
    const spelling = typed[index]?.piece.kind === 'mark' ? spellAt(index, fromRight) : spelled.get(index)?.spelling ?? null;
    const own = spelled.get(index);
    const anchor = page.letters[own?.anchor ?? -1];
    if (spelling === null || own === undefined || anchor === undefined) return { problem: 'unreadable', otherFont, scale };
    // The anchor may be written with a group of its own word: it then goes to the first letter of that group.
    const at = [...letterSets].find(([, list]) => list.includes(own.anchor))?.[0] ?? own.anchor;
    for (const s of spelling.put.signs) addSign(work, at, { font: fontRef(s.font), code: s.code, text: s.text, plain: s.plain ?? null, x: x + s.x * anchor.unit * scale, y: y - s.y * anchor.size * scale, width: s.width }, scale);
  }

  // A line under some words, or a colour behind them, goes where they go and gets as wide as they are now.
  const goneNow = solid.filter(({ i }) => !kept.has(i)).map(({ o }) => o);
  const newPlace = new Map(placed.map((o) => [o.index, o] as const));
  for (const [n, s] of p.lines.entries()) {
    const onLine = solid.filter(({ o }) => o.line === n);
    for (const strip of s.strips) {
      const over = onLine.filter(({ o }) => o.x1 > strip.rect[0] + 0.5 && o.x0 < strip.rect[2] - 0.5);
      const behind = strip.rect[3] - strip.rect[1] > s.line.size * 0.5;
      // A colour behind the whole line fits other words as well.
      if (over.length === 0 || (behind && down === 0 && over.length === onLine.length)) continue;
      const ids = new Set(over.map(({ i }) => i));
      const now = typed.flatMap((_, k) => (ids.has(matched[k] ?? -1) || (matched[k] === -1 && ids.has(spelled.get(k)?.like ?? -1)) ? [k] : []));
      const there = Array.from({ length: Math.max(0, (now.at(-1) ?? -1) - (now[0] ?? 0) + 1) }, (_, k) => newPlace.get((now[0] ?? 0) + k)).filter((o) => o !== undefined);
      if (new Set(there.map((o) => o.line)).size > 1) return { problem: 'underlined', otherFont, scale };
      const [was0, was1] = [Math.min(...over.map(({ o }) => o.x0)), Math.max(...over.map(({ o }) => o.x1))];
      const [is0, is1] = there.length === 0 ? [was0, was0 + 0.001] : [Math.min(...there.map((o) => o.x)), Math.max(...there.map((o) => o.x + (set[o.index]?.width ?? 0) * scale))];
      const fall = (there[0]?.y ?? s.line.y) - s.line.y;
      if (Math.abs(is0 - was0) < 0.05 && Math.abs(is1 - was1) < 0.05 && Math.abs(fall) < 0.02) continue;
      if (!reshape(look, strip, [was0, was1], [is0, is1], fall, canDraw, work)) return { problem: 'underlined', otherFont, scale };
    }
  }

  const stays = new Set([...still].filter((i) => !needed.has(i)).flatMap((i) => p.pieces[i]?.clusters.flatMap((c) => c.letters) ?? []));
  const changedLines = new Set([...moved, ...goneNow.map((o) => o.line), ...[...needed].map((i) => p.pieces[i]?.line ?? 0)]);
  p.lines.forEach((s, line) => {
    for (const c of [...s.line.clusters, ...s.line.loose]) for (const l of c.letters) if (!stays.has(l) && !work.writes.has(l) && (c.kind !== 'space' || changedLines.has(line))) work.removed.add(l);
  });
  for (const { index, x, y } of placed) {
    const at = spelled.get(index)?.like ?? set[index]?.old ?? -1;
    const was = p.pieces[at];
    // A word that was added beside another one belongs to no link of its own.
    if (was !== undefined && !(spelled.has(index) && kept.has(at))) work.words.push({ was, lineY: p.lines[was.line]?.line.y ?? y, x0: x, x1: x + (set[index]?.width ?? 0) * scale, y, scale });
  }
  work.gone.push(...goneNow);
  const from = areaOf(p);
  const to = placed.map(({ index, x, y }) => [x, y - room.size * 0.8, x + (set[index]?.width ?? 0) * scale, y + room.size * 0.25] as const);
  if (to.length > 0) work.areas.push({ from, to: [Math.min(...to.map((b) => b[0])), Math.min(...to.map((b) => b[1])), Math.max(...to.map((b) => b[2])), Math.max(...to.map((b) => b[3]))], words: true });
  else work.areas.push({ from, to: from, words: false });
  return { problem: null, otherFont, scale, ...(setting.push > 0 && below.shifts !== null ? { shifts: below.shifts } : {}) };
}

/** A whole line goes down as it is. */
function moveLineDown(look: PageLook, s: SeenLine, by: number, pdf: PDFDocument, written: readonly (WrittenLetter | null)[], work: Work): void {
  const letters = [...s.line.clusters, ...s.line.loose].flatMap((c) => c.letters);
  const groups = writeAgain(look, letters, pdf, written, 1, (x) => x, (y) => y + by, work);
  if (groups === null) return;
  for (const l of letters) if (!groups.has(l)) work.removed.add(l);
  const [x0, y0, x1, y1] = boxOf(s.line);
  work.areas.push({ from: [x0, y0, x1, y1], to: [x0, y0 + by, x1, y1 + by], words: true });
  for (const strip of s.strips) reshape(look, strip, [0, 1], [0, 1], by, true, work);
  const piece = (c: (typeof s.line.clusters)[number]): OldPiece => ({ kind: 'mark', text: c.char, clusters: [c], line: 0, breaks: false, face: null, x0: c.x0, x1: c.x1 });
  for (const c of s.line.clusters) if (c.kind !== 'space') work.words.push({ was: piece(c), lineY: s.line.y, x0: c.x0, x1: c.x1, y: s.line.y + by, scale: 1 });
}

// --- Links -------------------------------------------------------------------------------------------------------

type Box = readonly [number, number, number, number];
const around = (boxes: readonly Box[]): Box => [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
const covers = (box: Box, x0: number, x1: number, y: number, size: number): boolean => { const [x, middle] = [(x0 + x1) / 2, y - size * 0.3]; return x > box[0] && x < box[2] && middle > box[1] && middle < box[3]; };

/** Where a marked box has to go so that it is over its words again: a box for every line they are on. Null when it stays. */
function follow(look: PageLook, box: Box, work: Work, known: ReadonlySet<unknown>): readonly Box[] | null {
  const sizeOf = (o: OldPiece): number => o.clusters[0]?.size ?? 10;
  const now = work.words.filter((w) => covers(box, w.was.x0, w.was.x1, w.lineY, sizeOf(w.was)));
  const isGone = work.gone.some((o) => covers(box, o.x0, o.x1, o.clusters[0]?.y ?? 0, sizeOf(o)));
  if (now.length === 0 && !isGone) return null;
  const rows = new Map<number, WordNow[]>();
  for (const w of now) { const y = Math.round(w.y * 2); rows.set(y, [...(rows.get(y) ?? []), w]); }
  const lineBoxes = [...rows.values()].map((list): Box => {
    const [first] = list;
    const [top, bottom] = new Set(now.map((w) => w.lineY)).size === 1 && first !== undefined
      ? [first.y + (box[1] - first.lineY) * first.scale, first.y + (box[3] - first.lineY) * first.scale]
      : [Math.min(...list.map((w) => w.y - sizeOf(w.was) * w.scale * 0.95)), Math.max(...list.map((w) => w.y + sizeOf(w.was) * w.scale * 0.3))];
    return [Math.min(...list.map((w) => w.x0)) - 1, top, Math.max(...list.map((w) => w.x1)) + 1, bottom];
  });
  // A card that is one large link holds other texts as well, and keeps them.
  const holdsMore = look.lines.some((s) => s.line.clusters.some((c) => c.kind !== 'space' && !known.has(c) && covers(box, c.x0, c.x1, c.y, c.size)));
  if (holdsMore) return [around([box, ...lineBoxes])];
  const [first] = now;
  if (first === undefined) return [];
  const [dx, dy] = [first.x0 - first.was.x0, first.y - first.lineY];
  const isWhole = !isGone && now.every((w) => w.scale === 1 && Math.abs(w.x0 - w.was.x0 - dx) < 0.3 && Math.abs(w.x1 - w.was.x1 - dx) < 0.3 && Math.abs(w.y - w.lineY - dy) < 0.05);
  if (!isWhole) return lineBoxes;
  return Math.abs(dx) < 0.3 && Math.abs(dy) < 0.05 ? null : [[box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy]];
}

/** Links and highlights go to where their words are now. One whose words are gone goes too. */
function moveLinks(pdf: PDFDocument, look: PageLook, places: PagePlaces, work: Work): void {
  const { node } = pdf.getPage(look.pageIndex);
  const list = node.lookup(PDFName.of('Annots'));
  if (!(list instanceof PDFArray)) return;
  const known = new Set<unknown>([...work.words.map((w) => w.was), ...work.gone].flatMap((o) => o.clusters));
  const numbers = (array: unknown): readonly number[] => (array instanceof PDFArray ? array.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)) : []);
  const seen = (n: readonly number[]): Box => {
    const points = Array.from({ length: n.length / 2 }, (_, i) => places.seen(n[i * 2] ?? 0, n[i * 2 + 1] ?? 0));
    return around(points.map(([x, y]): Box => [x, y, x, y]));
  };
  for (let i = list.size() - 1; i >= 0; i -= 1) {
    const own = list.lookup(i);
    if (!(own instanceof PDFDict) || !/^\/(?:Link|Highlight|Underline|StrikeOut|Squiggly)$/.test(own.get(PDFName.of('Subtype'))?.toString() ?? '')) continue;
    const rect = numbers(own.lookup(PDFName.of('Rect')));
    if (rect.length !== 4) continue;
    const quads = numbers(own.lookup(PDFName.of('QuadPoints')));
    const hasQuads = quads.length >= 8 && quads.length % 8 === 0;
    // A mark over several lines has a box for each of them.
    const boxes = hasQuads ? Array.from({ length: quads.length / 8 }, (_, k) => seen(quads.slice(k * 8, k * 8 + 8))) : [seen(rect)];
    const next = boxes.map((box) => follow(look, box, work, known));
    if (next.every((o) => o === null)) continue;
    const there = next.flatMap((o, k) => o ?? boxes.slice(k, k + 1));
    if (there.length === 0) { list.remove(i); continue; }
    const put = (dict: PDFDict, key: string, values: readonly number[]): void => { const array = PDFArray.withContext(dict.context); for (const v of values) array.push(PDFNumber.of(Math.round(v * 1000) / 1000)); dict.set(PDFName.of(key), array); };
    const stored = (box: Box): readonly number[] => places.storedArea([box[0], box[1], box[2], box[3]]);
    if (hasQuads) {
      put(own, 'Rect', stored(around(there)));
      put(own, 'QuadPoints', there.flatMap((box) => { const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = stored(box); return [x0, y1, x1, y1, x0, y0, x1, y0]; }));
      own.delete(PDFName.of('AP'));
      continue;
    }
    // A link that is on two lines now becomes two links to the same place.
    there.forEach((box, k) => {
      const link = k === 0 ? own : own.clone(own.context);
      put(link, 'Rect', stored(box));
      if (k === 0) return;
      for (const key of ['NM', 'StructParent']) link.delete(PDFName.of(key));
      list.push(own.context.register(link));
    });
  }
}

// --- The letters of the file ---------------------------------------------------------------------------------------

const MOST_PAGES = 40;

/** Collects letters from the page itself first, and from the others only while something is missing. */
function studyFile(session: Session, pdf: PDFDocument, looks: readonly PageLook[], edits: readonly ParagraphEdit[], marks: Letters['marks']): { readonly letters: Letters; readonly isShort: boolean } {
  const collector = new LetterCollector(pdf);
  const signs = new FileSigns(pdf);
  const seen = new Set<number>();
  const study = (look: PageLook): void => {
    seen.add(look.pageIndex);
    const program = readProgram(pdf, look.pageIndex);
    if (!canMoveText(program, look.page)) return;
    const written = writtenLetters(program);
    signs.add(look.page, written);
    withPage(session, look.pageIndex, (page) => readPageLetters(session.mupdf, page, session.brackets, (letters, draw) => { collector.add({ ...look, page: letters }, written, draw); }));
  };
  for (const look of looks) study(look);
  const letters = (): Letters => ({ signs, app: null, marks, arabic: [...collector.faces.values()].map((f) => collector.lettersOf(f)) });
  // Only words that were not there before have to be written, each in the fonts of its paragraph.
  const needs = looks.flatMap((look) => {
    const program = readProgram(pdf, look.pageIndex);
    if (!canMoveText(program, look.page)) return [];
    const written = writtenLetters(program);
    const paragraphs = readParagraphs(look);
    return edits.filter((e) => e.pageIndex === look.pageIndex).flatMap((e) => {
      const p = paragraphs[Number(e.id)];
      if (p === undefined) return [];
      const old = new Set(p.pieces.map((o) => o.text));
      const fonts = [...new Set(lettersIn(p).flatMap((l) => written[l]?.font ?? []))];
      return piecesOf(tidy(e.text)).filter((o) => o.kind !== 'space' && !old.has(o.text)).map((piece) => ({ piece, fonts }));
    });
  });
  const isShort = (now: Letters): boolean => needs.some(({ piece, fonts }) => fonts.some((font) => { const s = spellPiece(piece, false, font, fonts, now); return s === null || s.otherFont; }));
  const [middle = 0] = looks.map((l) => l.pageIndex);
  const rest = Array.from({ length: session.doc.countPages() }, (_, i) => i).filter((i) => !seen.has(i)).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle)).slice(0, MOST_PAGES);
  for (const [n, index] of rest.entries()) {
    if (n % 5 === 0) { const now = letters(); if (!isShort(now)) return { letters: now, isShort: false }; }
    study(lookAtPage(session, index));
  }
  const now = letters();
  return { letters: now, isShort: isShort(now) };
}

// --- Writing -----------------------------------------------------------------------------------------------------

interface Written { readonly bytes: Uint8Array; readonly outcomes: readonly EditOutcome[]; readonly places: ReadonlyMap<number, Readonly<Record<string, PageBox>>> }

async function writeEdits(session: Session, source: Uint8Array, edits: readonly ParagraphEdit[], onProgress: (share: number) => void): Promise<Written> {
  const pages = [...new Set(edits.map((e) => e.pageIndex))].sort((a, b) => a - b).filter((i) => i >= 0 && i < session.doc.countPages());
  const looks = pages.map((index) => lookAtPage(session, index));
  const failed = new Set<number>();
  let needsApp = false;
  onProgress(0.2);
  for (;;) {
    const pdf = await loadPdf(source);
    const uses = new UseCount(pdf);
    const copies = new PartCopies(pdf);
    chooseArabicFontFor([...edits.map((e) => e.text), ...looks.map((l) => l.page.letters.map((o) => o.text).join(''))].join(''));
    const marks = edits.some((e) => /[\u060C\u061B\u061F]/.test(e.text)) ? await (await import('../direction/appMarks')).addMarks(pdf) : null;
    const found = studyFile(session, pdf, looks, edits, marks);
    // The app's own font only goes into a file that needs it.
    const app: AppLetters | null = found.isShort || needsApp ? await (await import('../direction/appLetters')).AppLetters.forFile(pdf) : null;
    const letters: Letters = { ...found.letters, app };
    onProgress(0.5);
    const outcomes: EditOutcome[] = [];
    const plans = new Map<PageLook, ChangePlan>();
    const places = new Map<number, Record<string, PageBox>>();
    for (const look of looks) {
      const own = edits.filter((e) => e.pageIndex === look.pageIndex);
      if (failed.has(look.pageIndex)) { outcomes.push(...own.map((e) => ({ pageIndex: e.pageIndex, id: e.id, problem: 'not-certain', otherFont: [], scale: 1 } as const))); continue; }
      let program = readProgram(pdf, look.pageIndex);
      const paragraphs = readParagraphs(look);
      const open = program === null ? [] : openLetters(program, uses);
      const all: Work = { writes: new Map(), removed: new Set(), reshaped: new Map(), areas: [], words: [], gone: [] };
      const written = program === null ? [] : writtenLetters(program);
      const lines = new Set(own.flatMap((e) => paragraphs[Number(e.id)]?.lines ?? []));
      let shifts: Shifts = new Map();
      const edited = new Map<Paragraph, Rect>();
      const canDraw = program !== null && canMoveDrawings(program, look.page);
      const canMove = (s: SeenLine): boolean => { const list = [...s.line.clusters, ...s.line.loose].flatMap((c) => c.letters); return program !== null && canMoveText(program, look.page) && canWrite(program, look.page, list) && s.strips.every((o) => canDraw && look.page.shapes.filter((k) => k.step === o.step).length === 1) && list.every((i) => open[i] === true && look.page.letters[i]?.outline === null && look.page.letters[i].unit > 0); };
      // From the top down: what a paragraph pushes away is where it is by then for the next one.
      for (const e of [...own].sort((a, b) => (paragraphs[Number(a.id)]?.lines[0]?.line.y ?? 0) - (paragraphs[Number(b.id)]?.lines[0]?.line.y ?? 0))) {
        const p = paragraphs[Number(e.id)];
        const lock = p === undefined ? 'closed' : lockOf(look, p, program, open);
        if (p === undefined || lock !== null || program === null) { outcomes.push({ pageIndex: e.pageIndex, id: e.id, problem: lock ?? 'closed', otherFont: [], scale: 1 }); continue; }
        if (tidy(e.text) === p.text) { outcomes.push({ pageIndex: e.pageIndex, id: e.id, problem: null, otherFont: [], scale: 1 }); continue; }
        // A paragraph that cannot be set leaves nothing behind.
        const work: Work = { writes: new Map(), removed: new Set(), reshaped: new Map(), areas: [], words: [], gone: [] };
        const result = planParagraph(look, p, e.text, pdf, written, letters, work, shifts, canMove, canDraw);
        outcomes.push({ pageIndex: e.pageIndex, id: e.id, problem: result.problem, otherFont: result.otherFont, scale: result.scale });
        if (result.problem !== null) continue;
        if (result.shifts !== undefined) shifts = new Map([...shifts, ...result.shifts]);
        for (const [k, v] of work.writes) all.writes.set(k, v);
        for (const [k, v] of work.reshaped) all.reshaped.set(k, v);
        for (const l of work.removed) all.removed.add(l);
        all.areas.push(...work.areas);
        const [area] = work.areas.slice(-1);
        if (area !== undefined) edited.set(p, area.to);
        all.words.push(...work.words);
        all.gone.push(...work.gone);
      }
      places.set(look.pageIndex, Object.fromEntries(paragraphs.map((p, i) => [String(i), boxOnPage(look, edited.get(p) ?? lowered(areaOf(p), shifts.get(p.lines[0] as SeenLine) ?? 0))])));
      for (const [s, by] of shifts) if (!lines.has(s) && by > 0.05) moveLineDown(look, s, by, pdf, written, all);
      if (all.writes.size === 0 && all.removed.size === 0) continue;
      const plan: ChangePlan = { letters: new Map(), carried: new Map(), drawings: new Map(), reshaped: all.reshaped, mirrored: new Map(), pictures: new Map(), shadows: new Map(), flipped: new Set(), earlier: new Map(), writes: all.writes, removed: all.removed, areas: all.areas, full: new Set() };
      if (program === null) continue;
      const shared = new Set([...partsToChange(program, look.page, plan)].filter((part) => uses.of(part) > 1));
      if (shared.size > 0) {
        copies.giveOwn(look.pageIndex, shared);
        program = readProgram(pdf, look.pageIndex);
        if (!canMoveText(program, look.page)) { failed.add(look.pageIndex); continue; }
      }
      const onPage = withPage(session, look.pageIndex, (page) => new PagePlaces(page));
      moveOnPage(program, look.page, plan, (area) => onPage.storedArea(area));
      moveLinks(pdf, look, onPage, all);
      plans.set(look, plan);
    }
    // A bracket can turn out to face the way that the file has no sign for.
    if (app === null && !needsApp && outcomes.some((o) => o.problem === 'unreadable' && o.otherFont.length > 0)) { needsApp = true; continue; }
    if (plans.size === 0) return { bytes: source, outcomes, places };
    copies.joinEqual();
    const bytes = await savePdfClean(pdf);
    onProgress(0.75);
    const result = await openSession(bytes);
    let clean = true;
    try {
      for (const [look, plan] of plans) {
        const after = withPage(result, look.pageIndex, (page) => readPageLetters(result.mupdf, page, session.brackets));
        const scale = Math.min(1.5, 2000 / Math.max(look.page.width, look.page.height));
        if (isAsWritten(look, after, plan) && looksRight(lookOf(session, look.pageIndex, scale), lookOf(result, look.pageIndex, scale), scale, { ...plan, shapes: [] }, [])) continue;
        failed.add(look.pageIndex);
        clean = false;
      }
    } finally {
      result.doc.destroy();
    }
    onProgress(1);
    if (clean) return { bytes, outcomes, places };
  }
}

export async function executeEditText(op: EditTextOperation, sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, onProgress: ProgressCallback): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly editText: EditTextResult }> {
  const buffer = sourceBuffers[op.documentId];
  if (buffer === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  const source = new Uint8Array(buffer);
  onProgress(5, 'opening');
  const session = await openSession(source);
  try {
    const pageCount = session.doc.countPages();
    const empty: EditTextResult = { mode: op.mode, pageCount, paragraphs: [], outcomes: [], places: {}, picture: null, isPicture: false };
    if (op.mode === 'read') {
      const index = Math.max(0, Math.min(pageCount - 1, op.pageIndex));
      const look = lookAtPage(session, index);
      const pdf = await loadPdf(source);
      const paragraphs = listed(look, readParagraphs(look), pdf, new UseCount(pdf));
      const { width, height } = look.page;
      const isPicture = paragraphs.length === 0 && look.page.pictures.some(({ rect: p }) => (p[2] - p[0]) * (p[3] - p[1]) > width * height * 0.4);
      return { artifacts: [], editText: { ...empty, paragraphs, isPicture, picture: pictureOf(session, index) } };
    }
    if (op.edits.length === 0) throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Nothing was changed yet.');
    const { bytes, outcomes, places } = await writeEdits(session, source, op.edits, (share) => { onProgress(10 + Math.round(share * 85), 'writing-text'); });
    if (op.mode === 'preview') {
      const result = await openSession(bytes);
      try { return { artifacts: [], editText: { ...empty, outcomes, places: places.get(op.pageIndex) ?? {}, picture: pictureOf(result, op.pageIndex) } }; } finally { result.doc.destroy(); }
    }
    const out = bytes.slice();
    onProgress(100, 'done');
    return { artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: out.byteLength, buffer: out.buffer }], editText: { ...empty, outcomes } };
  } finally {
    session.doc.destroy();
  }
}
