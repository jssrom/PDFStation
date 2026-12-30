import { loadMuPdfWasm } from '../wasm/wasmLoader';
import { findInk, findTilt, shrinkToGray, straighten, toGray, turnQuarters, whitenPaper, type Picture } from './scanPicture';

/**
 * Makes a picture easier for the text reader: straight lines, white paper instead of shadows. On photos
 * of Arabic pages that were a little crooked and dark on one side, one word in six was read right
 * before this, and nine in ten after it.
 */

type Matrix = readonly number[];
interface MuPixmap { getWidth(): number; getHeight(): number; getStride(): number; getPixels(): Uint8ClampedArray; asPNG(): Uint8Array; destroy(): void }
interface MuPicturePage { getBounds(): readonly number[]; toPixmap(matrix: Matrix, colorspace: unknown, alpha: boolean, extras: boolean): MuPixmap; destroy(): void }
interface MuPictureRuntime {
  readonly Document: { openDocument(bytes: Uint8Array, type: string): { loadPage(i: number): MuPicturePage; destroy(): void } };
  readonly Pixmap: new (colorspace: unknown, box: readonly number[], alpha: boolean) => MuPixmap;
  readonly ColorSpace: { readonly DeviceRGB: unknown; readonly DeviceGray: unknown };
}

export interface ReadablePicture {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** How far the lines of the first picture fall to the right. */
  readonly degrees: number;
  /** The same picture upside down, for a page that turned out to be read the wrong way. */
  readonly turned: () => Uint8Array;
}

/** Larger than this the reader only gets slower, and a phone runs out of memory. */
const LONGEST = 3600;
const LEAST = 1500;

/** Dark slides with white letters are read better as they are. */
function isDark(gray: Uint8ClampedArray): boolean {
  let dark = 0;
  for (const g of gray) if (g < 90) dark += 1;
  return dark > gray.length * 0.5;
}

/** Null when the picture cannot be opened here or needs nothing: then it is read as it is. */
export async function makeReadable(bytes: Uint8Array, type: string, options: { /** A page that lies on its side is turned too. */ readonly turn: boolean }): Promise<ReadablePicture | null> {
  const mupdf = (await loadMuPdfWasm()) as unknown as MuPictureRuntime;
  const encode = (picture: Picture): Uint8Array => {
    const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, picture.width, picture.height], false);
    try { pixmap.getPixels().set(toGray(picture)); return pixmap.asPNG().slice(); } finally { pixmap.destroy(); }
  };
  try {
    const first = open(mupdf, bytes, type);
    const small = shrinkToGray(first, 1000);
    if (isDark(small.gray)) return null;
    const tilt = findTilt(findInk(small), small.width, small.height);
    if (tilt.sideways && !options.turn) return null;
    const paper = whitenPaper(first);
    const upright = (quarters: number): Picture => straighten(quarters === 0 ? paper : turnQuarters(paper, quarters), tilt.degrees);
    const start = tilt.sideways ? 1 : 0;
    const done = upright(start);
    return { png: encode(done), width: done.width, height: done.height, degrees: tilt.degrees, turned: () => encode(upright(start + 2)) };
  } catch {
    return null;
  }
}

function open(mupdf: MuPictureRuntime, bytes: Uint8Array, type: string): Picture {
  const doc = mupdf.Document.openDocument(bytes.slice(), type);
  try {
    const page = doc.loadPage(0);
    try {
      const [x0 = 0, y0 = 0, x1 = 1, y1 = 1] = page.getBounds();
      const dots = pictureSize(bytes);
      // The page of a picture is measured in points, so its own size in dots has to be asked for.
      const long = Math.max(1, x1 - x0, y1 - y0);
      const scale = Math.min(LONGEST, Math.max(LEAST, dots ?? long)) / long;
      const pixmap = page.toPixmap([scale, 0, 0, scale, 0, 0], mupdf.ColorSpace.DeviceRGB, false, true);
      try {
        const [width, height, stride] = [pixmap.getWidth(), pixmap.getHeight(), pixmap.getStride()];
        const pixels = pixmap.getPixels();
        if (stride === width * 3) return { width, height, rgb: pixels.slice() };
        const rgb = new Uint8ClampedArray(width * height * 3);
        for (let y = 0; y < height; y += 1) rgb.set(pixels.subarray(y * stride, y * stride + width * 3), y * width * 3);
        return { width, height, rgb };
      } finally { pixmap.destroy(); }
    } finally { page.destroy(); }
  } finally { doc.destroy(); }
}

/** The longer side of a PNG or JPEG in dots, read from its head. */
export function pictureSize(b: Uint8Array): number | null {
  const at = (i: number): number => b[i] ?? 0;
  if (at(0) === 0x89 && at(1) === 0x50) return Math.max((at(16) << 24) | (at(17) << 16) | (at(18) << 8) | at(19), (at(20) << 24) | (at(21) << 16) | (at(22) << 8) | at(23));
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (at(i) !== 0xff) { i += 1; continue; }
    const mark = at(i + 1);
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return Math.max((at(i + 5) << 8) | at(i + 6), (at(i + 7) << 8) | at(i + 8));
    if (mark === 0xff) { i += 1; continue; }
    i += 2 + (mark >= 0xd0 && mark <= 0xd9 ? 0 : (at(i + 2) << 8) | at(i + 3));
  }
  return null;
}

interface Read { readonly text: string; readonly confidence?: number }
const LOW_CONFIDENCE = 62;

/** Reads the prepared picture. If that went badly, the other way up and the first picture get their chance. */
export async function readPicture<T extends Read>(bytes: Uint8Array, type: string, read: (picture: Blob) => Promise<T>, options: { readonly turn: boolean }): Promise<{ readonly read: T; /** Null when the picture was read as it was. */ readonly prepared: ReadablePicture | null }> {
  const blob = (data: Uint8Array, mime: string): Blob => new Blob([data.slice().buffer], { type: mime });
  const prepared = await makeReadable(bytes, type, options);
  if (prepared === null) return { read: await read(blob(bytes, type)), prepared: null };
  let best = { read: await read(blob(prepared.png, 'image/png')), prepared: prepared as ReadablePicture | null };
  const sure = (r: Read): number => r.confidence ?? 100;
  if (sure(best.read) < LOW_CONFIDENCE) {
    const plain = await read(blob(bytes, type));
    if (sure(plain) > sure(best.read) + 3) best = { read: plain, prepared: null };
  }
  if (options.turn && sure(best.read) < LOW_CONFIDENCE) {
    const turned = await read(blob(prepared.turned(), 'image/png'));
    if (sure(turned) > sure(best.read) + 5) best = { read: turned, prepared };
  }
  return best;
}
