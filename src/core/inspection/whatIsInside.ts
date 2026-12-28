import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFDocument } from 'pdf-lib';
import type { PictureInFile } from '../types';
import { safeUnzlibSync } from '../utils/safeInflate';

/** Two quick looks into a file while it opens: is there Arabic in it, and which pictures make it big? */

const FONTS_TO_READ = 60;
const LIST_LIMIT_BYTES = 2_000_000;
/** Fewer letters than this is a comma or a sample in a font menu, not Arabic text. */
const ENOUGH_LETTERS = 4;

const isArabicLetter = (code: number): boolean =>
  (code >= 0x0620 && code <= 0x064a) || (code >= 0x066e && code <= 0x06d3) || (code >= 0xfb50 && code <= 0xfdff) || (code >= 0xfe70 && code <= 0xfefc);

/** The Arabic letters in a font's own list of "this sign is that letter". */
export function arabicLettersInList(list: string): number {
  const found = new Set<number>();
  const note = (hex: string | undefined, more = 0): void => {
    if (hex === undefined) return;
    const first = Number.parseInt(hex.slice(0, 4), 16);
    for (let i = 0; i <= more; i += 1) if (isArabicLetter(first + i)) found.add(first + i);
  };
  for (const [, block = ''] of list.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, hex] of block.matchAll(/<[0-9a-f\s]+>\s*<([0-9a-f]{4,})>/gi)) note(hex);
  }
  for (const [, block = ''] of list.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, from = '', to = '', one, many] of block.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]{4,})>|\[([^\]]*)\])/gi)) {
      if (many !== undefined) for (const [, hex] of many.matchAll(/<([0-9a-f]{4,})>/gi)) note(hex);
      else note(one, Math.min(255, Math.max(0, Number.parseInt(to, 16) - Number.parseInt(from, 16))));
    }
  }
  return found.size;
}

export function hasArabicText(doc: PDFDocument): boolean {
  let read = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || !obj.has(PDFName.of('ToUnicode'))) continue;
    if (read >= FONTS_TO_READ) return false;
    read += 1;
    try {
      const stream = doc.context.lookup(obj.get(PDFName.of('ToUnicode')));
      if (!(stream instanceof PDFRawStream)) continue;
      const plain = stream.dict.has(PDFName.of('Filter')) ? safeUnzlibSync(stream.contents, LIST_LIMIT_BYTES) : stream.contents;
      if (arabicLettersInList(new TextDecoder('latin1').decode(plain)) >= ENOUGH_LETTERS) return true;
    } catch {
      // A list that cannot be read says nothing about the text.
    }
  }
  return false;
}

/** Compress leaves smaller pictures, and pictures with a see-through part, as they are (imageDownsampler.ts). */
const SMALLEST_PICTURE_BYTES = 16 * 1024;
const PICTURES_TO_LIST = 200;

export function picturesInside(doc: PDFDocument): readonly PictureInFile[] {
  const out: PictureInFile[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    const { dict } = obj;
    if (dict.has(PDFName.of('SMask')) || dict.has(PDFName.of('Mask')) || obj.contents.byteLength < SMALLEST_PICTURE_BYTES) continue;
    const filterRaw = doc.context.lookup(dict.get(PDFName.of('Filter')));
    const filter = filterRaw instanceof PDFArray && filterRaw.size() === 1 ? filterRaw.get(0) : filterRaw;
    const plainColours = [PDFName.of('DeviceGray'), PDFName.of('DeviceRGB')].some((c) => c === dict.get(PDFName.of('ColorSpace')));
    if (filter !== PDFName.of('DCTDecode') && !(filter === PDFName.of('FlateDecode') && plainColours)) continue;
    const [width, height] = ['Width', 'Height'].map((key) => { const n = doc.context.lookup(dict.get(PDFName.of(key))); return n instanceof PDFNumber ? n.asNumber() : 0; });
    if (width !== undefined && height !== undefined && width > 0 && height > 0) out.push({ bytes: obj.contents.byteLength, width, height });
  }
  return out.sort((a, b) => b.bytes - a.bytes).slice(0, PICTURES_TO_LIST);
}
