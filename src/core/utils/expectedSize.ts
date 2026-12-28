import type { CompressionPreset, PictureInFile } from '../types';

/**
 * About how big a file will be after Compress. Pictures with more dots than the choice needs get smaller;
 * smaller ones stay as they are, and a file of plain text hardly changes. Tried on real files: the
 * result is usually this size or less.
 */

/** The longest side a picture keeps (compressionProfiles.ts), and how much more room each remaining dot takes. */
const PRESETS: Readonly<Record<CompressionPreset, { readonly longestSide: number; readonly fuller: number }>> = {
  web: { longestSide: 11.69 * 96, fuller: 1.15 },
  balanced: { longestSide: 11.69 * 150, fuller: 1.25 },
  print: { longestSide: 11.69 * 300, fuller: 1.3 },
};

export function expectedSize(fileBytes: number, pictures: readonly PictureInFile[], preset: CompressionPreset): number {
  const { longestSide, fuller } = PRESETS[preset];
  const saved = pictures.reduce((sum, p) => {
    const scale = Math.min(1, longestSide / Math.max(p.width, p.height));
    return scale === 1 ? sum : sum + Math.max(0, p.bytes * (1 - scale * scale * fuller));
  }, 0);
  return Math.max(0, Math.round(fileBytes - saved));
}

/** Less than this is not worth a promise. */
export const hardlyShrinks = (fileBytes: number, expected: number): boolean => fileBytes > 0 && expected > fileBytes * 0.9;
