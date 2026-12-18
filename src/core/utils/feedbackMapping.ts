import { parseCsvRows } from './csvUtils';
import { sanitizeZipEntryName } from './securityUtils';

export interface ParsedFeedbackMapping {
  readonly codeToRecipient: ReadonlyMap<string, string>;
  readonly duplicateCodes: readonly string[];
  readonly malformedRows: readonly number[];
}

/**
 * Shared quoting-aware parser for anonymous-code -> student-recipient CSV maps.
 * Preserves commas, quotes, and Arabic punctuation in names, and detects duplicate codes (F05/F06).
 */
export function parseFeedbackMappingCsv(csvText: string): ParsedFeedbackMapping {
  const rows = parseCsvRows(csvText);
  const codeToRecipient = new Map<string, string>();
  const duplicateSet = new Set<string>();
  const malformedRows: number[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const parts = rows[i] ?? [];
    const rawCode = (parts[0] ?? '').trim();
    const rawRecipient = (parts[1] ?? '').trim();
    if (i === 0 && /^(?:code|anon.?code|blind.?code|الرمز)$/i.test(rawCode)) continue;
    if (rawCode.length === 0 && rawRecipient.length === 0) continue;
    if (rawCode.length === 0 || rawRecipient.length === 0) {
      malformedRows.push(i + 1);
      continue;
    }
    const key = rawCode.toUpperCase();
    if (codeToRecipient.has(key)) {
      duplicateSet.add(key);
    } else {
      codeToRecipient.set(key, rawRecipient);
    }
  }

  return {
    codeToRecipient,
    duplicateCodes: Array.from(duplicateSet).sort(),
    malformedRows,
  };
}

/**
 * Computes a unique ZIP entry filename incorporating both sanitized recipient name
 * and unique blind code so two students sharing a display name never overwrite each other (F03).
 */
export function buildUniqueFeedbackZipName(
  recipient: string,
  codeKey: string,
  reservedNames: Set<string>,
): string {
  const safeRecipient =
    recipient
      .replace(/\.pdf$/i, '')
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'Student';
  const safeCode =
    codeKey
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'CODE';

  let candidate = sanitizeZipEntryName(`${safeRecipient}__${safeCode}_feedback.pdf`);
  let suffix = 2;
  while (reservedNames.has(candidate.toLowerCase())) {
    candidate = sanitizeZipEntryName(`${safeRecipient}__${safeCode}_${String(suffix)}_feedback.pdf`);
    suffix += 1;
  }
  reservedNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Deterministic fingerprint binding recipient confirmation strictly to the loaded files,
 * mapping CSV, excluded codes, and instructor cover note (F04).
 */
export function computeFeedbackApprovalKey(
  docsMeta: readonly { readonly id: string; readonly fileName: string }[],
  mappingCsvText: string,
  excludedCodes: readonly string[],
  feedbackNote: string,
): string {
  if (docsMeta.length === 0) return '';
  const docsPart = docsMeta.map((d) => `${d.id}:${d.fileName.trim()}`).join('|');
  const exclPart = [...excludedCodes].map((c) => c.trim().toUpperCase()).sort().join(',');
  return `${docsPart}#${mappingCsvText.trim()}#${exclPart}#${feedbackNote.trim()}`;
}
