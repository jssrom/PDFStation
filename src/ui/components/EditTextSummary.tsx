import type { EditTextResult } from '@core/types.paragraph';
import { outcomeNotes } from '@core/utils/editTextWords';

/** What was changed in the new file, and what could not be. */
export function EditTextSummary({ result, isAr }: { readonly result: EditTextResult; readonly isAr: boolean }) {
  const done = result.outcomes.filter((o) => o.problem === null);
  const pages = new Set(done.map((o) => o.pageIndex)).size;
  return (
    <ul className="scan-summary">
      {done.length > 0 && <li>{isAr ? `فقرات معدّلة: ${String(done.length)}، في صفحات: ${String(pages)}` : `Paragraphs changed: ${String(done.length)}, on ${String(pages)} ${pages === 1 ? 'page' : 'pages'}`}</li>}
      {result.outcomes.flatMap((o) => outcomeNotes(o, isAr).map((n) => <li key={`${String(o.pageIndex)}-${o.id}-${n}`}>{isAr ? `ص ${String(o.pageIndex + 1)}: ${n}` : `Page ${String(o.pageIndex + 1)}: ${n}`}</li>))}
    </ul>
  );
}
