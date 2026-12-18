function escapeCsvCellLocal(raw: string): string {
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[,\n"]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Restores real student names/filenames to an anonymous coded marks CSV
 * using the private mapping CSV produced during Anonymous Marking.
 */
export function restoreNamesToAnonymousMarksCsv(
  mappingCsv: string,
  codedMarksCsv: string,
): string {
  const mapLines = mappingCsv
    .replace(/\uFEFF/g, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const codeToOriginal = new Map<string, string>();
  for (let i = 0; i < mapLines.length; i += 1) {
    const parts = (mapLines[i] ?? '').split(',').map((p) => p.replace(/^"|"$/g, '').trim());
    const code = parts[0] ?? '';
    const orig = parts[1] ?? '';
    if (i === 0 && /^code$/i.test(code)) continue;
    if (code.length > 0 && orig.length > 0) codeToOriginal.set(code.toUpperCase(), orig);
  }

  const markLines = codedMarksCsv
    .replace(/\uFEFF/g, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const outRows: string[] = ['Code,Original Student / File,Score'];
  for (let i = 0; i < markLines.length; i += 1) {
    const parts = (markLines[i] ?? '').split(',').map((p) => p.replace(/^"|"$/g, '').trim());
    const code = parts[0] ?? '';
    const score = parts[1] ?? '';
    if (i === 0 && /^code$/i.test(code)) continue;
    const realName = codeToOriginal.get(code.toUpperCase()) ?? 'UNMATCHED';
    outRows.push([escapeCsvCellLocal(code), escapeCsvCellLocal(realName), escapeCsvCellLocal(score)].join(','));
  }
  return outRows.join('\n');
}
