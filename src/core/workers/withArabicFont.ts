import { PdfToolboxDomainError } from '../errors';
import { resolveDefaultArabicFontBytes } from '../utils/localArabicFontLoader';

/**
 * Tools that write Arabic need a font for it. When a person has not chosen one, the app's own font is
 * used. This is done here for all tools, so that no tool can forget it.
 */
export async function withArabicFont<Operation extends object, Result>(operation: Operation, run: (operation: Operation) => Promise<Result>): Promise<Result> {
  try {
    return await run(operation);
  } catch (error) {
    const chosen = (operation as { readonly arabicFontBytes?: ArrayBuffer }).arabicFontBytes;
    if (!(error instanceof PdfToolboxDomainError) || error.code !== 'ARABIC_FONT_REQUIRED' || (chosen !== undefined && chosen.byteLength > 0)) throw error;
    const arabicFontBytes = await resolveDefaultArabicFontBytes(undefined);
    if (arabicFontBytes === null) throw error;
    return run({ ...operation, arabicFontBytes });
  }
}
