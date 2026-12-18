import { useEffect, useState } from 'react';

export interface NumericUnitFieldProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly unit: string;
  readonly onCommit: (next: number) => void;
}

/**
 * UI 35: Unified numeric input pattern displaying units beside the input and the allowed interval.
 * Allows clearing/editing freely without jumping back to defaults until blur or Enter.
 */
export function NumericUnitField({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onCommit,
}: NumericUnitFieldProps) {
  const [draft, setDraft] = useState(String(value));
  const [outOfRange, setOutOfRange] = useState(false);

  useEffect(() => {
    setDraft(String(value));
    setOutOfRange(false);
  }, [value]);

  const commitValue = (): void => {
    const parsed = Number.parseFloat(draft.trim());
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      setOutOfRange(false);
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    setOutOfRange(clamped !== parsed);
    setDraft(String(clamped));
    onCommit(clamped);
  };

  return (
    <label className="field">
      <span>{label}</span>
      <div className="numeric-unit-row">
        <input
          type="text"
          inputMode="decimal"
          dir="ltr"
          className="text-input"
          value={draft}
          aria-label={`${label} (${unit}, ${String(min)}-${String(max)})`}
          onChange={(e) => { setDraft(e.target.value); }}
          onBlur={commitValue}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitValue();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              const next = Math.min(max, Number((value + step).toFixed(2)));
              onCommit(next);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const next = Math.max(min, Number((value - step).toFixed(2)));
              onCommit(next);
            }
          }}
        />
        <span className="numeric-unit-badge" aria-hidden="true">{unit}</span>
      </div>
      <small className={outOfRange ? 'text-warn' : 'field-hint'} style={{ margin: 0 }}>
        {String(min)}–{String(max)} {unit}
      </small>
    </label>
  );
}
