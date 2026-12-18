import { parseCsvRows } from './csvUtils';

function escapeCsvCellLocal(raw: string): string {
  const safe = /^[=+@-]/.test(raw) ? `'${raw}` : raw;
  return /[,\n"]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Restores real student names/filenames to an anonymous coded marks CSV
 * using the private mapping CSV produced during Anonymous Marking (F05 quoting-aware).
 */
export function restoreNamesToAnonymousMarksCsv(
  mappingCsv: string,
  codedMarksCsv: string,
): string {
  const mapRows = parseCsvRows(mappingCsv);
  const codeToOriginal = new Map<string, string>();
  for (let i = 0; i < mapRows.length; i += 1) {
    const parts = mapRows[i] ?? [];
    const code = parts[0] ?? '';
    const orig = parts[1] ?? '';
    if (i === 0 && /^code$/i.test(code)) continue;
    if (code.length > 0 && orig.length > 0) codeToOriginal.set(code.toUpperCase(), orig);
  }

  const markRows = parseCsvRows(codedMarksCsv);
  const outRows: string[] = ['Code,Original Student / File,Score'];
  for (let i = 0; i < markRows.length; i += 1) {
    const parts = markRows[i] ?? [];
    const code = parts[0] ?? '';
    const score = parts[1] ?? '';
    if (i === 0 && /^code$/i.test(code)) continue;
    const realName = codeToOriginal.get(code.toUpperCase()) ?? 'UNMATCHED';
    outRows.push([escapeCsvCellLocal(code), escapeCsvCellLocal(realName), escapeCsvCellLocal(score)].join(','));
  }
  return outRows.join('\n');
}
