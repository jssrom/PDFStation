import { expect, it, vi } from 'vitest';
import { PdfToolboxDomainError } from '@core/errors';
import { setBundledArabicFontBytesForTesting } from '@core/utils/localArabicFontLoader';
import { withArabicFont } from '@core/workers/withArabicFont';

/** "Official letters" failed on the first press, because it asked for a font instead of using the app's own. */
const needsFont = (op: { readonly arabicFontBytes?: ArrayBuffer }): Promise<number> =>
  op.arabicFontBytes === undefined ? Promise.reject(new PdfToolboxDomainError('ARABIC_FONT_REQUIRED', 'needs a font')) : Promise.resolve(op.arabicFontBytes.byteLength);

it('uses the app’s own font when a tool asks for one and the person chose none', async () => {
  setBundledArabicFontBytesForTesting(new ArrayBuffer(7));
  await expect(withArabicFont({}, needsFont)).resolves.toBe(7);
  setBundledArabicFontBytesForTesting(null);
});

it('keeps the font a person chose, and passes other errors on unchanged', async () => {
  await expect(withArabicFont({ arabicFontBytes: new ArrayBuffer(3) }, needsFont)).resolves.toBe(3);
  const run = vi.fn(() => Promise.reject(new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'broken')));
  await expect(withArabicFont({}, run)).rejects.toMatchObject({ code: 'CORRUPTED_PDF_STRUCTURE' });
  expect(run).toHaveBeenCalledTimes(1);
});
