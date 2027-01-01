import { isIdHeader, isNameHeader, isScoreHeader, normalizeLocalizedDigits, parseCsvRows, parseLocalizedNumber, studentColumns } from './csvUtils';

export interface ParsedGradeRow {
  readonly rowNumber: number; // 1-based data row number
  readonly name: string;
  readonly studentId: string; // raw string preserving leading zeros (e.g. "012")
  readonly rawScoreText: string;
  readonly parsedScore: number | null;
  readonly status: 'scored' | 'missing' | 'invalid';
}

export interface GradeCsvPreview {
  readonly headers: readonly string[];
  readonly hasHeaderRow: boolean;
  readonly detectedScoreColumnIndex: number;
  readonly rows: readonly ParsedGradeRow[];
  readonly scoredCount: number;
  readonly missingCount: number;
  readonly invalidCount: number;
}


function parseScoreToken(raw: string, safeMax: number): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const norm = normalizeLocalizedDigits(trimmed);
  const fracMatch = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(norm);
  if (fracMatch !== null) {
    const num = Number.parseFloat(fracMatch[1] ?? '0');
    const den = Number.parseFloat(fracMatch[2] ?? '1');
    if (Number.isFinite(num) && den > 0) {
      return Number(((num / den) * safeMax).toFixed(4));
    }
    return null;
  }
  return parseLocalizedNumber(norm);
}

/**
 * Pure row-by-row grade CSV parser (F13 & F14):
 * - Maps the score column explicitly (header match, explicit override, or last column).
 * - Normalizes Arabic-Indic (٠-٩), Persian (۰-۹), and Arabic decimal separator (٫).
 * - Never falls back into the student ID column when a score cell is blank.
 * - Preserves raw student IDs with leading zeros verbatim.
 */
export function parseGradeReportRows(
  marksCsv: string,
  maxScore: number,
  scoreColumnIndexOverride?: number,
): GradeCsvPreview {
  const safeMax = Math.max(1, maxScore);
  const rawRows = parseCsvRows(marksCsv);
  if (rawRows.length === 0) {
    return { headers: [], hasHeaderRow: false, detectedScoreColumnIndex: 0, rows: [], scoredCount: 0, missingCount: 0, invalidCount: 0 };
  }

  const firstRow = rawRows[0] ?? [];
  const hasHeaderRow = firstRow.some((cell) => isNameHeader(cell) || isIdHeader(cell) || isScoreHeader(cell));
  const dataRows = hasHeaderRow ? rawRows.slice(1) : rawRows;
  const maxCols = Math.max(firstRow.length, ...dataRows.map((r) => r.length), 1);
  const headers = hasHeaderRow
    ? Array.from({ length: maxCols }, (_, idx) => (firstRow[idx] ?? '').trim() || `Column ${String(idx + 1)}`)
    : Array.from({ length: maxCols }, (_, idx) => `Column ${String(idx + 1)}`);

  let detectedScoreIdx = headers.findIndex(isScoreHeader);
  if (detectedScoreIdx < 0) {
    detectedScoreIdx = Math.max(0, maxCols - 1);
  }
  const scoreIdx =
    scoreColumnIndexOverride !== undefined && scoreColumnIndexOverride >= 0 && scoreColumnIndexOverride < maxCols
      ? scoreColumnIndexOverride
      : detectedScoreIdx;

  const columns = studentColumns(firstRow);
  const idIdx = maxCols >= 3 && columns.id !== scoreIdx ? columns.id : -1;

  const parsedRows: ParsedGradeRow[] = [];
  let scoredCount = 0;
  let missingCount = 0;
  let invalidCount = 0;

  dataRows.forEach((parts, idx) => {
    const name = (parts[columns.name] ?? '').trim() || `Row ${String(idx + 1)}`;
    const studentId = idIdx >= 0 ? (parts[idIdx] ?? '').trim() : '';
    const rawScoreText = (parts[scoreIdx] ?? '').trim();

    if (rawScoreText.length === 0) {
      missingCount += 1;
      parsedRows.push({ rowNumber: idx + 1, name, studentId, rawScoreText, parsedScore: null, status: 'missing' });
      return;
    }

    const parsed = parseScoreToken(rawScoreText, safeMax);
    if (parsed === null || parsed < 0 || parsed > safeMax * 1.15) {
      invalidCount += 1;
      parsedRows.push({ rowNumber: idx + 1, name, studentId, rawScoreText, parsedScore: null, status: 'invalid' });
      return;
    }

    scoredCount += 1;
    parsedRows.push({ rowNumber: idx + 1, name, studentId, rawScoreText, parsedScore: parsed, status: 'scored' });
  });

  return {
    headers,
    hasHeaderRow,
    detectedScoreColumnIndex: scoreIdx,
    rows: parsedRows,
    scoredCount,
    missingCount,
    invalidCount,
  };
}
