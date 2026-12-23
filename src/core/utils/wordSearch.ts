import type { RedactionCheckReport, RedactionLeak, VisiblePersonalData } from '../types.redaction';
import { findPersonalData, type PersonalDataKind } from './personalData';
import { comparable, containsWord } from './sameWords';

export interface PictureText {
  /** 1-based. */
  readonly page: number;
  readonly text: string;
}

export interface WordPlaces {
  readonly word: string;
  /** 1-based pages where it is ordinary text, … */
  readonly visible: readonly number[];
  /** … where it only stands in a picture, … */
  readonly inPictures: readonly number[];
  /** … and where it is under a cover or invisible. */
  readonly hidden: readonly number[];
  /** In a comment, the title, an attachment's name or an earlier version. */
  readonly inFile: boolean;
}

export const isFound = (w: WordPlaces): boolean => w.inFile || w.visible.length + w.inPictures.length + w.hidden.length > 0;

/** Names or words a person typed: one per line, or with commas between them. */
export const splitWords = (typed: string): readonly string[] =>
  [...new Set(typed.split(/[\n,،؛;]+/).map((w) => w.trim()).filter((w) => comparable(w).length >= 2))].slice(0, 40);

/** Looks for words everywhere the check has read. Capitals, vowel marks and digit styles make no difference. */
export function wordFinder(report: RedactionCheckReport, pictures: readonly PictureText[]): (words: readonly string[]) => readonly WordPlaces[] {
  const pages = report.pageTexts.map(containsWord);
  const inPicture = pictures.map((p) => ({ page: p.page, has: containsWord(p.text) }));
  const leaks = report.leaks.map((l) => ({ page: l.pageIndex, has: containsWord(l.text) }));
  return (words) => words.map((word) => {
    const visible = pages.flatMap((has, i) => (has(word) ? [i + 1] : []));
    return {
      word,
      visible,
      inPictures: inPicture.filter((p) => p.has(word) && !visible.includes(p.page)).map((p) => p.page),
      hidden: [...new Set(leaks.flatMap((l) => (l.page !== null && l.has(word) ? [l.page + 1] : [])))],
      inFile: leaks.some((l) => l.page === null && l.has(word)),
    };
  });
}

/** Personal numbers that only the text reader found, because they stand in a picture. */
export function personalDataInPictures(report: RedactionCheckReport, pictures: readonly PictureText[]): readonly VisiblePersonalData[] {
  const out = new Map<PersonalDataKind, { count: number; pages: Set<number> }>();
  for (const picture of pictures) {
    const written = comparable(report.pageTexts[picture.page - 1] ?? '');
    for (const hit of findPersonalData(picture.text)) {
      if (hit.kind === 'number' || written.includes(comparable(hit.value))) continue;
      const entry = out.get(hit.kind) ?? { count: 0, pages: new Set<number>() };
      entry.count += 1;
      entry.pages.add(picture.page);
      out.set(hit.kind, entry);
    }
  }
  return [...out].map(([kind, v]) => ({ kind, count: v.count, pages: [...v.pages] }));
}

/** Text that is covered in one place but can be read in a picture on these pages. */
export function leakSeenInPictures(leak: RedactionLeak, pictures: readonly PictureText[]): readonly number[] {
  const pieces = leak.text.split('\n').map(comparable).filter((p) => p.length >= 5 && p.length <= 60);
  if (leak.level !== 'danger' || pieces.length === 0) return [];
  return pictures.filter((p) => { const text = comparable(p.text); return pieces.some((piece) => text.includes(piece)); }).map((p) => p.page);
}
