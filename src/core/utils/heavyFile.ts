/** Whether a file is so big that the device may not manage it, and into how many parts it should go. */
export interface HeavyFile { readonly phone: boolean; readonly parts: number }

const MB = 1_000_000;

export function heavyFile(pageCount: number, bytes: number, phone: boolean, memoryGb: number | undefined): HeavyFile | null {
  const small = phone || (memoryGb ?? 8) <= 4;
  const [mostBytes, mostPages] = small ? [35 * MB, 250] : [120 * MB, 1000];
  if (bytes < mostBytes && pageCount < mostPages) return null;
  // Half of the limit for each part leaves room to work in.
  const parts = Math.max(2, Math.ceil(Math.max(bytes / mostBytes, pageCount / mostPages) * 1.5));
  return pageCount < 2 ? null : { phone, parts: Math.min(parts, pageCount) };
}

export const partsInArabic = (n: number): string => (n === 2 ? 'جزأين' : n <= 10 ? `${String(n)} أجزاء` : `${String(n)} جزءاً`);
