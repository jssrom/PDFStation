import type { CompressionPreset, CompressionProfile, CompressionReport } from '../../types';

export const COMPRESSION_PRESETS: Readonly<Record<CompressionPreset, CompressionProfile>> = {
  web: {
    preset: 'web',
    targetDpi: 96,
    jpegQuality: 0.65,
    stripMetadata: true,
    keepOriginalIfLarger: true,
  },
  balanced: {
    preset: 'balanced',
    targetDpi: 150,
    jpegQuality: 0.78,
    stripMetadata: false,
    keepOriginalIfLarger: true,
  },
  print: {
    preset: 'print',
    targetDpi: 300,
    jpegQuality: 0.9,
    stripMetadata: false,
    keepOriginalIfLarger: true,
  },
};

const MIN_MEANINGFUL_SAVING_RATIO = 0.02;

export function buildCompressionReport(
  originalBytes: number,
  compressedBytes: number,
  keepOriginalIfLarger: boolean,
): CompressionReport {
  const savedBytes = originalBytes - compressedBytes;
  const savedRatio = originalBytes > 0 ? savedBytes / originalBytes : 0;
  const savedPercent = Number((savedRatio * 100).toFixed(2));

  if (compressedBytes >= originalBytes) {
    return {
      originalBytes,
      compressedBytes,
      savedBytes: 0,
      savedPercent: 0,
      keptOriginal: keepOriginalIfLarger,
      reason: 'COMPRESSED_WAS_LARGER',
    };
  }

  if (savedRatio < MIN_MEANINGFUL_SAVING_RATIO) {
    return {
      originalBytes,
      compressedBytes,
      savedBytes,
      savedPercent,
      keptOriginal: keepOriginalIfLarger,
      reason: 'NO_SIGNIFICANT_GAIN',
    };
  }

  return {
    originalBytes,
    compressedBytes,
    savedBytes,
    savedPercent,
    keptOriginal: false,
    reason: 'SAVED_SPACE',
  };
}
