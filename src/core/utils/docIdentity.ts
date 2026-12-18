export interface SourceDocBadge {
  readonly letter: string;
  readonly colorHex: string;
}

const SOURCE_PALETTE = ['#0369a1', '#047857', '#6d28d9', '#b45309', '#b91c1c', '#0f766e'] as const;

export function getSourceDocBadge(index0Based: number): SourceDocBadge {
  const letterIdx = index0Based % 26;
  const letter = String.fromCharCode(65 + letterIdx);
  const colorHex = SOURCE_PALETTE[index0Based % SOURCE_PALETTE.length] ?? '#0369a1';
  return { letter, colorHex };
}

export function truncateFilenamePreserveExt(fileName: string, maxLen = 34): string {
  if (fileName.length <= maxLen) return fileName;
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx > 0 && fileName.length - dotIdx <= 6 ? fileName.slice(dotIdx) : '';
  const stem = ext.length > 0 ? fileName.slice(0, dotIdx) : fileName;
  const keep = Math.max(8, maxLen - ext.length - 1);
  return `${stem.slice(0, keep)}…${ext}`;
}

export type ProgressPhase = 'reading' | 'processing' | 'writing';

export function mapWorkerStageToPhase(stage: string, percent: number): {
  readonly phase: ProgressPhase;
  readonly labelEn: string;
  readonly labelAr: string;
} {
  const s = stage.toLowerCase();
  if (percent >= 88 || s.includes('saving') || s.includes('archiving') || s.includes('packaging') || s.includes('writing') || s.includes('done')) {
    return { phase: 'writing', labelEn: 'Writing output', labelAr: 'جارٍ كتابة الملف الناتج' };
  }
  if (percent <= 20 || s.includes('loading') || s.includes('opening') || s.includes('reading') || s.includes('extracting')) {
    return { phase: 'reading', labelEn: 'Reading pages', labelAr: 'جارٍ قراءة الصفحات' };
  }
  return { phase: 'processing', labelEn: 'Processing locally', labelAr: 'جارٍ المعالجة محلياً' };
}
