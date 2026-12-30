import type { DirectionResult } from '@core/types.direction';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { leftAfter, leftLine } from '@core/utils/directionLeft';

/** After a repair: what is still as it was, and why. Nothing is left out in silence. */
export function LeftAsItWas({ direction, isAr, onJumpToFixTool }: { readonly direction: DirectionResult; readonly isAr: boolean; readonly onJumpToFixTool?: (tool: ActiveWorkspaceTool) => void }) {
  const left = leftAfter(direction.left, direction.unchangedPages);
  if (left.length === 0) return <p className="direction-left direction-left--none" data-testid="direction-left">{isAr ? '✓ لم يبقَ شيء مما وجدناه دون إصلاح.' : '✓ Nothing that we found is left.'}</p>;
  return (
    <details className="direction-left" data-testid="direction-left" open={left.length <= 4}>
      <summary>{isAr ? 'ما الذي بقي كما هو، ولماذا؟' : 'What stayed as it was, and why?'}</summary>
      <ul>
        {left.map((l) => {
          const { what, why, help } = leftLine(l, isAr);
          return (
            <li key={`${l.what}|${l.why}`}>
              <strong>{what}</strong>
              <span>{why}</span>
              {help !== null && onJumpToFixTool !== undefined && <button type="button" className="btn btn--sm" onClick={() => { onJumpToFixTool(help); }}>{isAr ? 'اقرأ نص الصور' : 'Read the text in the pictures'}</button>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
