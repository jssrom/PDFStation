import type { CompressionPreset, OutputArtifact, PageReference, PdfInspectionReport } from '../types';
import { getLocalIsoDate, sanitizeFileName } from './securityUtils';
import { formatBytes } from '../state/workspaceDefaults';

/* ============================================================================
 * #30: Live Estimated Output Size Meter Before Running Compress
 * ============================================================================ */

export interface CompressionSizeEstimate {
  readonly estimatedBytes: number;
  readonly estimatedLabel: string;
  readonly fits2MbPortal: boolean;
  readonly fits5MbPortal: boolean;
  readonly fitsWhatsApp: boolean;
  readonly verdictEn: string;
  readonly verdictAr: string;
}

export function estimateCompressedOutputSize(
  originalBytes: number,
  preset: CompressionPreset,
): CompressionSizeEstimate {
  const ratio = preset === 'web' ? 0.32 : preset === 'balanced' ? 0.55 : 0.82;
  const est = Math.max(4_096, Math.round(Math.max(0, originalBytes) * ratio));
  const fits2MbPortal = est <= 2_000_000;
  const fits5MbPortal = est <= 5_000_000;
  const fitsWhatsApp = est <= 100_000_000;
  const label = `~${formatBytes(est)}`;
  const verdictEn = fits2MbPortal
    ? `${label} — Fits 2 MB portals & WhatsApp`
    : fits5MbPortal
      ? `${label} — Fits 5 MB portals & WhatsApp`
      : fitsWhatsApp
        ? `${label} — Fits WhatsApp (consider Target Size for 2 MB portals)`
        : `${label} — Large file (use Auto-Split by Size if needed)`;
  const verdictAr = fits2MbPortal
    ? `${label} — مناسب لبوابات 2 ميجابايت وواتساب`
    : fits5MbPortal
      ? `${label} — مناسب لبوابات 5 ميجابايت وواتساب`
      : fitsWhatsApp
        ? `${label} — مناسب لواتساب (استخدم الضغط لحجم محدد لبوابات 2 ميجا)`
        : `${label} — ملف كبير (يُنصح بالتقسيم حسب الحجم عند الحاجة)`;
  return {
    estimatedBytes: est,
    estimatedLabel: label,
    fits2MbPortal,
    fits5MbPortal,
    fitsWhatsApp,
    verdictEn,
    verdictAr,
  };
}

/* ============================================================================
 * #31: Proportional File-Stack Bars & Quick-Sort for Multi-File Jobs
 * ============================================================================ */

export type DocQuickSortMode = 'name-asc' | 'pages-desc' | 'reverse';

export function sortItemsByQuickMode<T extends { readonly fileName: string; readonly pageCount: number }>(
  items: readonly T[],
  mode: DocQuickSortMode,
): readonly T[] {
  const copy = [...items];
  if (mode === 'reverse') return copy.reverse();
  if (mode === 'pages-desc') return copy.sort((a, b) => b.pageCount - a.pageCount);
  return copy.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: 'base' }));
}

export function computeProportionalBarPercent(pageCount: number, maxPageCount: number): number {
  if (maxPageCount <= 0) return 10;
  return Math.max(8, Math.min(100, Math.round((pageCount / maxPageCount) * 100)));
}

/* ============================================================================
 * #32: Auto-Suggested Document Title & Filename From Page 1 Text
 * ============================================================================ */

export interface SuggestedTitleResult {
  readonly displayTitle: string;
  readonly safeFileName: string;
}

export function suggestDocumentTitleFromPageText(page1Text: string): SuggestedTitleResult | null {
  const lines = page1Text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 4 && l.length <= 90 && !/^\d+$/.test(l));
  const best = lines[0];
  if (best === undefined) return null;
  const cleanTitle = best.replace(/[<>:"/\\|?*]+/g, '').trim();
  if (cleanTitle.length < 3) return null;
  const stem = cleanTitle.replace(/\s+/g, '_').slice(0, 48);
  return {
    displayTitle: cleanTitle.slice(0, 64),
    safeFileName: sanitizeFileName(stem, '.pdf'),
  };
}

/* ============================================================================
 * #33: Per-Page Progress Counter ("Page X of Y")
 * ============================================================================ */

export function computePerPageProgressCounter(
  progressPercent: number,
  totalPages: number,
): { readonly currentPage1: number; readonly totalPages: number; readonly labelEn: string; readonly labelAr: string } | null {
  if (totalPages <= 1) return null;
  const clamped = Math.max(0, Math.min(100, progressPercent));
  const current = Math.max(1, Math.min(totalPages, Math.ceil((clamped / 100) * totalPages)));
  return {
    currentPage1: current,
    totalPages,
    labelEn: `Page ${String(current)} of ${String(totalPages)}`,
    labelAr: `صفحة ${String(current)} من ${String(totalPages)}`,
  };
}

/* ============================================================================
 * #35: Smart Duplicate & Blank-Back Cleanup Prompt on Load
 * ============================================================================ */

export interface LoadedBatchCleanupPrompt {
  readonly duplicateFileCount: number;
  readonly suspectedScannedBatch: boolean;
  readonly messageEn: string;
  readonly messageAr: string;
}

export function detectBatchCleanupOpportunity(
  docs: readonly { readonly fileName: string; readonly pageCount: number; readonly fileSizeBytes: number; readonly estimatedHasTextLayer?: boolean }[],
): LoadedBatchCleanupPrompt | null {
  const seenKey = new Set<string>();
  let duplicateFileCount = 0;
  let scannedPages = 0;

  for (const d of docs) {
    const key = `${String(d.pageCount)}:${String(d.fileSizeBytes)}`;
    if (seenKey.has(key)) duplicateFileCount += 1;
    else seenKey.add(key);
    if (d.estimatedHasTextLayer === false && d.pageCount >= 4) scannedPages += d.pageCount;
  }

  const suspectedScannedBatch = scannedPages >= 4;
  if (duplicateFileCount === 0 && !suspectedScannedBatch) return null;

  const partsEn: string[] = [];
  const partsAr: string[] = [];
  if (duplicateFileCount > 0) {
    partsEn.push(`${String(duplicateFileCount)} potential duplicate PDF(s) detected`);
    partsAr.push(`تم رصد ${String(duplicateFileCount)} ملف مكرر محتمل`);
  }
  if (suspectedScannedBatch) {
    partsEn.push('scanned multi-page packet may contain blank reverse sides');
    partsAr.push('الحزمة الممسوحة قد تحتوي على صفحات خلفية فارغة');
  }

  return {
    duplicateFileCount,
    suspectedScannedBatch,
    messageEn: `${partsEn.join(' · ')} — review & clean before merging or printing.`,
    messageAr: `${partsAr.join(' · ')} — يمكنك فحصها وتنظيفها قبل الدمج أو الطباعة.`,
  };
}

/* ============================================================================
 * #60: Digital Signature Integrity Guard (Pre-Edit Warning)
 * ============================================================================ */

export interface DigitalSignatureGuardInfo {
  readonly hasSignedDocs: boolean;
  readonly signedFileNames: readonly string[];
  readonly warningEn: string;
  readonly warningAr: string;
}

export function evaluateDigitalSignatureGuard(
  reports: readonly PdfInspectionReport[],
): DigitalSignatureGuardInfo {
  const signedFileNames = reports.filter((r) => r.hasDigitalSignature).map((r) => r.fileName);
  return {
    hasSignedDocs: signedFileNames.length > 0,
    signedFileNames,
    warningEn: `Digital signature detected in ${signedFileNames.join(', ')}. Editing or re-saving invalidates cryptographic signatures — continue on a separate unsigned copy only if intended.`,
    warningAr: `تم رصد توقيع رقمي مشفّر داخل (${signedFileNames.join('، ')}). أي تعديل أو إعادة حفظ سيُبطل صلاحية التوقيع الرقمي — تابع على نسخة منفصلة غير موقّعة فقط عند الحاجة.`,
  };
}

/* ============================================================================
 * #61: Desktop Folder-Save Mode (File System Access API)
 * ============================================================================ */

export interface DirectoryFileWriterLike {
  write(data: ArrayBuffer): Promise<void>;
  close(): Promise<void>;
}

export interface DirectoryFileHandleLike {
  createWritable(): Promise<DirectoryFileWriterLike>;
}

export interface DirectoryHandleLike {
  readonly name: string;
  getFileHandle(name: string, options?: { readonly create?: boolean }): Promise<DirectoryFileHandleLike>;
}

export function isDesktopFolderSaveSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function pickDesktopDestinationFolder(): Promise<DirectoryHandleLike | null> {
  if (!isDesktopFolderSaveSupported()) return null;
  const picker = (window as unknown as { showDirectoryPicker?: () => Promise<DirectoryHandleLike> }).showDirectoryPicker;
  if (typeof picker !== 'function') return null;
  try {
    return await picker();
  } catch {
    return null;
  }
}

export async function saveArtifactsToDesktopFolder(
  dirHandle: DirectoryHandleLike,
  artifacts: readonly OutputArtifact[],
): Promise<number> {
  let written = 0;
  for (const art of artifacts) {
    const safeName = sanitizeFileName(art.fileName);
    const fileHandle = await dirHandle.getFileHandle(safeName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(art.buffer);
    await writable.close();
    written += 1;
  }
  return written;
}

/* ============================================================================
 * #62: Live Draggable Crop Margin Geometry Helper
 * ============================================================================ */

export type CropApplyScope = 'all' | 'this-page' | 'odd' | 'even';

export interface CropMarginBoxMm {
  readonly topMm: number;
  readonly rightMm: number;
  readonly bottomMm: number;
  readonly leftMm: number;
  readonly scope: CropApplyScope;
}

export function computeRemainingCropAreaMm(
  pageWidthMm: number,
  pageHeightMm: number,
  margins: CropMarginBoxMm,
): { readonly widthMm: number; readonly heightMm: number; readonly valid: boolean } {
  const w = Number((pageWidthMm - margins.leftMm - margins.rightMm).toFixed(1));
  const h = Number((pageHeightMm - margins.topMm - margins.bottomMm).toFixed(1));
  return { widthMm: Math.max(0, w), heightMm: Math.max(0, h), valid: w >= 20 && h >= 20 };
}

/* ============================================================================
 * #63: Selective Storage & Cache Manager (Wipe Session While Keeping OCR Pack)
 * ============================================================================ */

export interface SelectiveStorageSnapshot {
  readonly totalEstimatedBytes: number;
  readonly ocrCacheCount: number;
  readonly sessionCacheCount: number;
  readonly localStorageKeyCount: number;
}

export async function inspectSelectiveStorageUsage(): Promise<SelectiveStorageSnapshot> {
  let totalEstimatedBytes = 0;
  let ocrCacheCount = 0;
  let sessionCacheCount = 0;
  let localStorageKeyCount = 0;

  try {
    if (typeof navigator !== 'undefined' && 'storage' in navigator && typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      totalEstimatedBytes = est.usage ?? 0;
    }
  } catch {
    // Ignore storage estimate failure
  }

  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      for (const n of names) {
        const low = n.toLowerCase();
        if (low.includes('ocr') || low.includes('tess')) ocrCacheCount += 1;
        else if (low.includes('pdfstation') || low.includes('pdftoolbox')) sessionCacheCount += 1;
      }
    }
  } catch {
    // Ignore cache API error
  }

  try {
    if (typeof window !== 'undefined') {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k !== null && (k.startsWith('pdfstation.') || k.startsWith('pdftoolbox.'))) {
          localStorageKeyCount += 1;
        }
      }
    }
  } catch {
    // Ignore localStorage read error
  }

  return { totalEstimatedBytes, ocrCacheCount, sessionCacheCount, localStorageKeyCount };
}

export async function clearSessionFilesKeepOcrPacks(): Promise<{ readonly clearedCaches: number; readonly keptOcrCaches: number }> {
  let clearedCaches = 0;
  let keptOcrCaches = 0;
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      for (const n of names) {
        const low = n.toLowerCase();
        if (low.includes('ocr') || low.includes('tess')) {
          keptOcrCaches += 1;
        } else if (low.includes('pdfstation') || low.includes('pdftoolbox')) {
          await caches.delete(n);
          clearedCaches += 1;
        }
      }
    }
  } catch {
    // Ignore cache error
  }
  return { clearedCaches, keptOcrCaches };
}

/* ============================================================================
 * #65: Side-by-Side Two-Document Page Composer Helper
 * ============================================================================ */

export function insertPageAtSlot(
  pages: readonly PageReference[],
  pageToInsert: PageReference,
  insertIndex0: number,
): readonly PageReference[] {
  const clamped = Math.max(0, Math.min(pages.length, Math.round(insertIndex0)));
  const next = [...pages];
  next.splice(clamped, 0, { ...pageToInsert });
  return next;
}

/* ============================================================================
 * #66: Power Keyboard Shortcuts Resolver
 * ============================================================================ */

export type PowerShortcutAction = 'rotate-selected' | 'delete-selected' | 'quick-view' | 'run-tool' | 'undo' | null;

export function resolveWorkspacePowerShortcut(input: {
  readonly key: string;
  readonly ctrlOrMeta: boolean;
  readonly isTypingInField: boolean;
  readonly hasSelectedPages: boolean;
}): PowerShortcutAction {
  if (input.ctrlOrMeta && input.key === 'Enter') return 'run-tool';
  if (input.isTypingInField) return null;
  if (input.ctrlOrMeta && input.key.toLowerCase() === 'z') return 'undo';
  if (!input.ctrlOrMeta && input.key.toLowerCase() === 'r' && input.hasSelectedPages) return 'rotate-selected';
  if (!input.ctrlOrMeta && (input.key === 'Delete' || input.key === 'Backspace') && input.hasSelectedPages) return 'delete-selected';
  if (!input.ctrlOrMeta && input.key === ' ') return 'quick-view';
  return null;
}

/* ============================================================================
 * #67: Live Zero-Network Proof Resource Log Entry Classifier
 * ============================================================================ */

export interface LiveNetworkLogEntry {
  readonly url: string;
  readonly initiatorType: string;
  readonly isExternal: boolean;
  readonly transferSize: number;
}

export function classifyResourceLogEntries(
  entries: readonly { readonly name: string; readonly initiatorType?: string; readonly transferSize?: number }[],
  currentOrigin: string,
): {
  readonly total: number;
  readonly externalEntries: readonly LiveNetworkLogEntry[];
  readonly localEntries: readonly LiveNetworkLogEntry[];
  readonly dateIso: string;
} {
  const externalEntries: LiveNetworkLogEntry[] = [];
  const localEntries: LiveNetworkLogEntry[] = [];

  for (const e of entries) {
    const isLocal =
      e.name.startsWith(currentOrigin) ||
      e.name.startsWith('blob:') ||
      e.name.startsWith('data:') ||
      e.name.startsWith('chrome-extension:');
    const item: LiveNetworkLogEntry = {
      url: e.name,
      initiatorType: e.initiatorType ?? 'other',
      isExternal: !isLocal,
      transferSize: e.transferSize ?? 0,
    };
    if (item.isExternal) externalEntries.push(item);
    else localEntries.push(item);
  }

  return { total: entries.length, externalEntries, localEntries, dateIso: getLocalIsoDate() };
}
