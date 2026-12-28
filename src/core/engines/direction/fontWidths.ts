import { PDFArray, PDFDict, PDFName, PDFNumber } from 'pdf-lib';

/** How far the pen moves after a letter, as the file says it: 1 is the size of the font. */

const N = (name: string): PDFName => PDFName.of(name);
const numberIn = (value: unknown): number | null => (value instanceof PDFNumber ? value.asNumber() : null);
const known = new WeakMap<PDFDict, (code: string) => number | null>();

function readWidths(font: PDFDict): (code: string) => number | null {
  if (font.lookup(N('Subtype')) !== N('Type0')) {
    const first = numberIn(font.lookup(N('FirstChar'))) ?? 0;
    const widths = font.lookup(N('Widths'));
    const described = font.lookup(N('FontDescriptor'));
    const missing = described instanceof PDFDict ? numberIn(described.lookup(N('MissingWidth'))) ?? 0 : 0;
    // The letters of a drawn font have a scale of their own.
    const matrix = font.lookup(N('Subtype')) === N('Type3') ? font.lookup(N('FontMatrix')) : undefined;
    const scale = matrix instanceof PDFArray ? numberIn(matrix.lookup(0)) ?? 0.001 : 0.001;
    if (!(widths instanceof PDFArray)) return () => null;
    return (code) => (numberIn(widths.asArray()[parseInt(code, 16) - first]) ?? missing) * scale;
  }
  const inner = font.lookup(N('DescendantFonts'));
  const own = inner instanceof PDFArray ? inner.lookup(0) : undefined;
  // Only fonts whose codes are the numbers of their letters: that is how nearly all Arabic is written.
  if (!(own instanceof PDFDict) || font.lookup(N('Encoding')) !== N('Identity-H')) return () => null;
  const usual = numberIn(own.lookup(N('DW'))) ?? 1000;
  const list = own.lookup(N('W'));
  const widths = new Map<number, number>();
  if (list instanceof PDFArray) {
    for (let i = 0; i < list.size();) {
      const from = numberIn(list.lookup(i));
      const next = list.lookup(i + 1);
      if (from === null) break;
      if (next instanceof PDFArray) {
        next.asArray().forEach((w, k) => { const width = numberIn(w); if (width !== null) widths.set(from + k, width); });
        i += 2;
      } else {
        const [to, width] = [numberIn(next), numberIn(list.lookup(i + 2))];
        if (to !== null && width !== null) for (let k = from; k <= to && k - from < 70000; k += 1) widths.set(k, width);
        i += 3;
      }
    }
  }
  return (code) => (widths.get(parseInt(code, 16)) ?? usual) / 1000;
}

export function widthOfCode(font: PDFDict, code: string): number | null {
  const read = known.get(font) ?? readWidths(font);
  known.set(font, read);
  return read(code);
}
