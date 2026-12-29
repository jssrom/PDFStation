import { zipSync } from 'fflate';
import type { DirectionLeft, DirectionReport } from '../types.direction';
import { arabicScore } from './arabicScore';
import { leftLine } from './directionLeft';

/** One file of a run over many files. */
export interface BatchRow {
  readonly name: string;
  readonly state: 'waiting' | 'working' | 'fixed' | 'clean' | 'no-arabic' | 'failed';
  readonly before: number | null;
  readonly after: number | null;
  /** How many things were put right. */
  readonly fixed: number;
  readonly left: readonly DirectionLeft[];
  readonly message?: string;
}

export const waiting = (name: string): BatchRow => ({ name, state: 'waiting', before: null, after: null, fixed: 0, left: [] });

/** What a file is before anything is written: without Arabic, in order, or with work to do. */
export function firstLook(report: DirectionReport, toFix: readonly string[]): 'no-arabic' | 'clean' | 'work' {
  if (toFix.length > 0 || (report.needsMarking && arabicScore(report) !== null)) return 'work';
  return arabicScore(report) === null ? 'no-arabic' : 'clean';
}

export function stateText(row: BatchRow, isAr: boolean): string {
  switch (row.state) {
    case 'waiting': return isAr ? 'في الانتظار' : 'Waiting';
    case 'working': return isAr ? 'يعمل عليه الآن…' : 'Working on it…';
    case 'fixed': return isAr ? `أُصلح (${String(row.fixed)})` : `Repaired (${String(row.fixed)})`;
    case 'clean': return isAr ? 'سليم، لم يتغير' : 'Fine, not changed';
    case 'no-arabic': return row.left.some((l) => l.what === 'picture') ? (isAr ? 'صور بلا نص' : 'Pictures without text') : (isAr ? 'لا نص عربي فيه' : 'No Arabic text in it');
    case 'failed': return row.message ?? (isAr ? 'تعذّر العمل عليه' : 'Could not be worked on');
  }
}

/** A table for Excel. A cell that starts like a formula is kept as text. */
export function batchReportCsv(rows: readonly BatchRow[], isAr: boolean): string {
  const cell = (value: string): string => `"${(/^[=+\-@\t]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
  const head = isAr ? ['الملف', 'النتيجة', 'الدرجة قبل', 'الدرجة بعد', 'ما أُصلح', 'ما بقي ولماذا'] : ['File', 'Result', 'Score before', 'Score after', 'Repaired', 'What stayed and why'];
  const lines = rows.map((r) => [
    r.name, stateText(r, isAr), r.before === null ? '' : String(r.before), r.after === null ? '' : String(r.after), String(r.fixed),
    r.left.map((l) => leftLine(l, isAr)).map((l) => `${l.what}: ${l.why}`).join('\n'),
  ]);
  return `\uFEFF${[head, ...lines].map((l) => l.map(cell).join(',')).join('\r\n')}`;
}

/** All new files and the report in one ZIP. Two files with one name keep both. */
export function zipBatch(files: readonly { readonly name: string; readonly buffer: ArrayBuffer }[], report: string, reportName: string): Uint8Array {
  const out: Record<string, Uint8Array> = {};
  for (const { name, buffer } of files) {
    let free = name;
    for (let n = 2; out[free] !== undefined; n += 1) free = name.replace(/(\.pdf)?$/i, `-${String(n)}.pdf`);
    out[free] = new Uint8Array(buffer);
  }
  out[reportName] = new TextEncoder().encode(report);
  return zipSync(out, { level: 0 });
}
