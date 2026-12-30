import { PDFName, type PDFDocument, type PDFRawStream } from 'pdf-lib';
import fontkit from '../../utils/arabicFontkit';
import { resolveDefaultArabicFontBytes } from '../../utils/localArabicFontLoader';
import type { Spelled } from './fileLetters';

/**
 * The marks ، ؛ ؟ for files that have only English ones. A whole font would make a small file many times as
 * large, so these three are drawn as a little font of their own.
 */

interface DrawnFont { readonly unitsPerEm: number; layout(text: string): { readonly glyphs: readonly { readonly advanceWidth: number; readonly path: { readonly commands: readonly { readonly command: string; readonly args: readonly number[] }[] } }[] } }

const MARKS = ['\u060C', '\u061B', '\u061F'] as const;
const short = (n: number): string => String(Math.round(n * 10) / 10);

/** The outline of a glyph in the words of a PDF, for letters of size 1000. */
function outlineOf(commands: readonly { readonly command: string; readonly args: readonly number[] }[], scale: number): string {
  let [x, y] = [0, 0];
  const out = commands.map(({ command, args }) => {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = args.map((n) => n * scale);
    const [fromX, fromY] = [x, y];
    if (command === 'closePath') return 'h';
    [x, y] = command === 'bezierCurveTo' ? [e, f] : command === 'quadraticCurveTo' ? [c, d] : [a, b];
    if (command === 'moveTo') return `${short(a)} ${short(b)} m`;
    if (command === 'lineTo') return `${short(a)} ${short(b)} l`;
    if (command === 'bezierCurveTo') return `${[a, b, c, d, e, f].map(short).join(' ')} c`;
    return `${[fromX + (2 / 3) * (a - fromX), fromY + (2 / 3) * (b - fromY), c + (2 / 3) * (a - c), d + (2 / 3) * (b - d), c, d].map(short).join(' ')} c`;
  });
  return `${out.join(' ')} f`;
}

/** Puts the three marks into a file and tells how to write each of them. */
export async function addMarks(pdf: PDFDocument): Promise<((mark: string) => Spelled | null) | null> {
  const bytes = await resolveDefaultArabicFontBytes();
  if (bytes === null) return null;
  const font = fontkit.create(new Uint8Array(bytes)) as unknown as DrawnFont;
  const scale = 1000 / font.unitsPerEm;
  const { context } = pdf;
  const drawn = MARKS.map((mark) => {
    const [glyph] = font.layout(mark).glyphs;
    const width = Math.round((glyph?.advanceWidth ?? 0) * scale);
    return { mark, width, program: `${String(width)} 0 0 -400 ${String(width)} 1000 d1 ${outlineOf(glyph?.path.commands ?? [], scale)}` };
  });
  const stream = (text: string): PDFRawStream => context.stream(text);
  const names = ['comma', 'semicolon', 'question'];
  const hex = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');
  const readAs = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Marks def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 3 beginbfchar ${MARKS.map((m, i) => `<0${String(i + 1)}> <${hex(m.charCodeAt(0))}>`).join(' ')} endbfchar endcmap end end`;
  const ref = context.register(context.obj({
    Type: 'Font', Subtype: 'Type3', Name: 'ArabicMarks', FontBBox: [0, -400, 1000, 1000], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], FirstChar: 1, LastChar: 3, Widths: drawn.map((d) => d.width), Resources: {},
    Encoding: { Type: 'Encoding', Differences: [1, ...names.map((n) => PDFName.of(n))] },
    CharProcs: Object.fromEntries(drawn.map((d, i) => [names[i] ?? '', context.register(stream(d.program))])),
    ToUnicode: context.register(stream(readAs)),
  }));
  return (mark) => {
    const at = drawn.findIndex((d) => d.mark === mark);
    const width = (drawn[at]?.width ?? 0) / 1000;
    return at < 0 || width === 0 ? null : { signs: [{ font: ref.toString(), code: `0${String(at + 1)}`, text: mark, x: 0, y: 0, width }], width };
  };
}
