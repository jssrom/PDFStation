import type { OfficeParagraph } from './textLines';

/**
 * Points that were typed as "• text" or "3. text" become real lists, so that Word goes on counting.
 * A number is only taken for one when the next point goes on from it: "1. January" alone stays as it is.
 */

const BULLET_RX = /^(?:[•●○◦▪■□▫◆►▶➢➤✓✔❖\uF0B7\uF0A7\uF0D8]\s*|[-–*]\s+)/;
const NUMBER_RX = /^\(?(\d{1,2}|[\u0660-\u0669]{1,2})[.)-]\s+/;
const valueOf = (digits: string): number => Number(digits.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)));

const without = (p: OfficeParagraph, length: number): OfficeParagraph => {
  const { runs, ...rest } = p;
  let cut = length;
  const left = runs?.flatMap((r) => {
    const text = r.text.slice(Math.min(cut, r.text.length));
    cut -= r.text.length - text.length;
    return text.length === 0 ? [] : [{ ...r, text }];
  });
  return { ...rest, text: p.text.slice(length), ...(left === undefined ? {} : { runs: left }) };
};

export function findLists(paragraphs: readonly OfficeParagraph[]): readonly OfficeParagraph[] {
  let lists = 0;
  let count: { readonly id: number; readonly next: number } | null = null;
  const dash = (p: OfficeParagraph | undefined): boolean => p !== undefined && /^[-–*]\s/.test(p.text);
  return paragraphs.map((p, i) => {
    if (p.heading > 0) { return p; }
    const bullet = BULLET_RX.exec(p.text);
    if (bullet !== null && bullet[0].length < p.text.length) {
      if (dash(p) && !dash(paragraphs[i - 1]) && !dash(paragraphs[i + 1])) return p;
      return { ...without(p, bullet[0].length), list: { kind: 'bullet', id: 0, start: 1 } };
    }
    const number = NUMBER_RX.exec(p.text);
    const digits = number?.[1];
    if (number === null || digits === undefined || number[0].length >= p.text.length) return p;
    const value = valueOf(digits);
    const after = NUMBER_RX.exec(paragraphs.slice(i + 1, i + 4).find((q) => NUMBER_RX.test(q.text))?.text ?? '')?.[1];
    if (count?.next !== value) {
      if (after === undefined || valueOf(after) !== value + 1) return p;
      lists += 1;
      count = { id: lists, next: value };
    }
    count = { id: count.id, next: value + 1 };
    return { ...without(p, number[0].length), list: { kind: /\d/.test(digits) ? '123' : '١٢٣', id: count.id, start: value } };
  });
}
