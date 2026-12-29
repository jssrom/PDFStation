/** Pictures are made straight and white before they are read, and the marks of Arabic are put right after it. */
import { describe, expect, it } from 'vitest';
import { makeReadable, pictureSize, readPicture } from '@core/engines/campus/readablePicture';
import { tidyOcrText } from '@core/engines/campus/tidyOcrText';
import { loadMuPdfWasm } from '@core/engines/wasm/wasmLoader';

interface Pixmap { getPixels(): Uint8ClampedArray; asPNG(): Uint8Array; asJPEG(q: number, i: boolean): Uint8Array; destroy(): void }
interface Runtime { readonly Pixmap: new (cs: unknown, box: readonly number[], alpha: boolean) => Pixmap; readonly ColorSpace: { readonly DeviceGray: unknown } }

/** Rows of short words on paper, falling by some degrees, with a shadow over one side. */
async function photo(falls: number, paper = 230, ink = 40): Promise<{ readonly png: Uint8Array; readonly jpg: Uint8Array }> {
  const mupdf = (await loadMuPdfWasm()) as unknown as Runtime;
  const [w, h] = [900, 1200];
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, w, h], false);
  const px = pixmap.getPixels();
  const slope = Math.tan((falls * Math.PI) / 180);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const row = y - x * slope;
    const word = row > 120 && row < 1000 && x > 90 && x < 810 && row % 40 < 14 && x % 60 < 48 && (x + Math.floor(row)) % 9 < 6;
    px[y * w + x] = (word ? ink : paper) * (1 - (0.4 * x) / w);
  }
  const out = { png: pixmap.asPNG().slice(), jpg: pixmap.asJPEG(85, false).slice() };
  pixmap.destroy();
  return out;
}

describe('a picture before it is read', () => {
  it('is turned straight and its paper made white', async () => {
    const { png, jpg } = await photo(2);
    expect([pictureSize(png), pictureSize(jpg), pictureSize(new Uint8Array(20))]).toEqual([1200, 1200, null]);
    for (const [bytes, type] of [[png, 'image/png'], [jpg, 'image/jpeg']] as const) {
      const ready = await makeReadable(bytes, type, { turn: false });
      expect(ready?.degrees).toBeCloseTo(2, 0);
      const again = await makeReadable(ready?.png ?? png, 'image/png', { turn: false });
      expect(Math.abs(again?.degrees ?? 9)).toBeLessThan(0.3);
    }
  });

  it('a dark slide and a file that cannot be opened are read as they are', async () => {
    const { png } = await photo(0, 25, 235);
    expect(await makeReadable(png, 'image/png', { turn: true })).toBeNull();
    expect(await makeReadable(new Uint8Array([1, 2, 3]), 'image/webp', { turn: true })).toBeNull();
  });

  it('the first picture is read too when the prepared one was not understood', async () => {
    const { png } = await photo(1);
    const answers = [{ text: 'x', confidence: 20 }, { text: 'النص', confidence: 90 }];
    let asked = 0;
    const { read, prepared } = await readPicture(png, 'image/png', () => Promise.resolve(answers[asked++] ?? { text: '', confidence: 0 }), { turn: true });
    expect(read.text).toBe('النص');
    expect(prepared).toBeNull();
    expect(asked).toBe(2);
  });
});

it('marks of Arabic text are put right, and English and numbers stay', () => {
  expect(tidyOcrText('في المؤسسة, وتشمل الجميع; هل قُبلت? نعم')).toBe('في المؤسسة، وتشمل الجميع؛ هل قُبلت؟ نعم');
  expect(tidyOcrText('بلغ %85 من 1,250 طلباً في 2026, والباقي 15%')).toBe('بلغ 85% من 1,250 طلباً في 2026، والباقي 15%');
  expect(tidyOcrText('الدائمين والمؤقتين» على «أن تقدم» الطلبات')).toBe('الدائمين والمؤقتين، على «أن تقدم» الطلبات');
  expect(tidyOcrText('Hello, is 50% enough?')).toBe('Hello, is 50% enough?');
});
