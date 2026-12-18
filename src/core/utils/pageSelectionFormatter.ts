export function formatSelectedIndicesToRange(indices: ReadonlySet<number>): string {
  const sorted = Array.from(indices)
    .filter((n) => Number.isInteger(n) && n >= 0)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return '';

  const ranges: string[] = [];
  let start = sorted[0] ?? 0;
  let end = start;

  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i] ?? start;
    if (cur === end + 1) {
      end = cur;
    } else {
      ranges.push(start === end ? String(start + 1) : `${String(start + 1)}-${String(end + 1)}`);
      start = cur;
      end = cur;
    }
  }
  ranges.push(start === end ? String(start + 1) : `${String(start + 1)}-${String(end + 1)}`);
  return ranges.join(', ');
}
