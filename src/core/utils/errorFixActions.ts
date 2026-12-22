import type { PdfToolboxErrorCode } from '../types';
import type { ActiveWorkspaceTool } from '../types.unified';
import { getFailureRecoveryActions, type ToolRecoveryAction } from './toolLimitsAndRecovery';
import { buildErrorRescueCard } from './uxPolishBatch1Utils';

/**
 * Suggestion 14 (v5.9): every error comes with a one-tap fix when there is one.
 *
 * The error's type (code) decides first, because it is reliable in both languages. Only when the
 * code says nothing useful do we fall back to reading the message, as before. Buttons are
 * de-duplicated, never point back to the tool that just failed, and stop at three.
 */

const MAX_FIXES = 3;

const UNLOCK: ToolRecoveryAction = { targetTool: 'unlock', labelAr: 'إزالة كلمة المرور', labelEn: 'Remove the password' };
const OCR: ToolRecoveryAction = { targetTool: 'offline-ocr', labelAr: 'تشغيل OCR لقراءة الملف الممسوح', labelEn: 'Run OCR to read the scan' };
const REPAIR: ToolRecoveryAction = { targetTool: 'repair-pdf', labelAr: 'إصلاح الملف', labelEn: 'Repair the file' };
const SPLIT: ToolRecoveryAction = { targetTool: 'split', labelAr: 'تقسيم الملف إلى أجزاء أصغر', labelEn: 'Split into smaller parts' };
const COMPRESS: ToolRecoveryAction = { targetTool: 'compress', labelAr: 'ضغط الملف أولاً', labelEn: 'Compress it first' };

function fixesForCode(code: PdfToolboxErrorCode, message: string): readonly ToolRecoveryAction[] {
  switch (code) {
    case 'ENCRYPTED_PDF_REQUIRES_PASSWORD':
      return [UNLOCK];
    case 'NO_TEXT_LAYER':
      return [OCR];
    case 'CORRUPTED_PDF_STRUCTURE':
      return [REPAIR];
    case 'MEMORY_LIMIT_EXCEEDED':
      return [SPLIT, COMPRESS];
    case 'EMPTY_PAGE_SELECTION': {
      const low = message.toLowerCase();
      // "0 matches" from search-based tools usually means a scanned page.
      return low.includes('0 matches') || low.includes('no matching') || message.includes('لم يُعثر') ? [OCR] : [];
    }
    default:
      return [];
  }
}

export function getErrorFixActions(
  activeTool: ActiveWorkspaceTool,
  message: string,
  code: PdfToolboxErrorCode | null,
): readonly ToolRecoveryAction[] {
  // A specific code is trusted alone (a cancelled job or a bad page range needs no other tool).
  const trustCode = code !== null && code !== 'UNKNOWN_PROCESSING_ERROR';
  const candidates: ToolRecoveryAction[] = [];
  if (trustCode) {
    candidates.push(...fixesForCode(code, message));
  } else {
    // No code, or "unknown": read the message, and only suggest a repair when nothing else fits.
    const rescue = buildErrorRescueCard(message);
    if (rescue.fixTool !== null) {
      candidates.push({ targetTool: rescue.fixTool, labelAr: rescue.fixLabelAr, labelEn: rescue.fixLabelEn });
    }
    candidates.push(...getFailureRecoveryActions(activeTool, message));
    if (candidates.length === 0 && code === 'UNKNOWN_PROCESSING_ERROR') candidates.push(REPAIR);
  }
  const seen = new Set<ActiveWorkspaceTool>();
  const out: ToolRecoveryAction[] = [];
  for (const action of candidates) {
    if (action.targetTool === activeTool || seen.has(action.targetTool)) continue;
    seen.add(action.targetTool);
    out.push(action);
    if (out.length === MAX_FIXES) break;
  }
  return out;
}
