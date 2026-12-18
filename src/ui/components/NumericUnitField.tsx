import { useEffect, useState } from 'react';
import { convertMeasurementUnit, type MeasurementUnit } from '@core/utils/uxStage5Utils';

export interface NumericUnitFieldProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly unit: string;
  readonly allowPtConversion?: boolean;
  readonly onCommit: (next: number) => void;
}

/**
 * Suggestion 34: Unified numeric measurement input combining value, unit badge (or mm/pt toggle),
 * and − / + stepper buttons in one field with fixed LTR numeric direction.
 */
export function NumericUnitField({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  allowPtConversion = false,
  onCommit,
}: NumericUnitFieldProps) {
  const canConvert = allowPtConversion && (unit === 'mm' || unit === 'pt');
  const baseUnit: MeasurementUnit = unit === 'pt' ? 'pt' : 'mm';
  const [displayUnit, setDisplayUnit] = useState<MeasurementUnit>(baseUnit);

  const displayedNumeric = canConvert ? convertMeasurementUnit(value, baseUnit, displayUnit) : value;
  const displayedMin = canConvert ? convertMeasurementUnit(min, baseUnit, displayUnit) : min;
  const displayedMax = canConvert ? convertMeasurementUnit(max, baseUnit, displayUnit) : max;

  const [draft, setDraft] = useState(String(displayedNumeric));
  const [outOfRange, setOutOfRange] = useState(false);

  useEffect(() => {
    setDraft(String(displayedNumeric));
    setOutOfRange(false);
  }, [displayedNumeric]);

  const commitRaw = (rawNum: number): void => {
    const inBase = canConvert ? convertMeasurementUnit(rawNum, displayUnit, baseUnit) : rawNum;
    const clamped = Math.min(max, Math.max(min, Number(inBase.toFixed(2))));
    setOutOfRange(Math.abs(clamped - inBase) > 0.01);
    const nextDisplayed = canConvert ? convertMeasurementUnit(clamped, baseUnit, displayUnit) : clamped;
    setDraft(String(nextDisplayed));
    onCommit(clamped);
  };

  const commitValue = (): void => {
    const parsed = Number.parseFloat(draft.trim());
    if (!Number.isFinite(parsed)) {
      setDraft(String(displayedNumeric));
      setOutOfRange(false);
      return;
    }
    commitRaw(parsed);
  };

  const adjustByStep = (dir: -1 | 1): void => {
    const next = Math.min(max, Math.max(min, Number((value + dir * step).toFixed(2))));
    onCommit(next);
  };

  return (
    <label className="field">
      <span>{label}</span>
      <div className="numeric-unit-row" dir="ltr">
        <button
          type="button"
          className="btn btn--sm"
          aria-label={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => { adjustByStep(-1); }}
        >
          −
        </button>
        <input
          type="text"
          inputMode="decimal"
          dir="ltr"
          className="text-input"
          value={draft}
          aria-label={`${label} (${canConvert ? displayUnit : unit}, ${String(displayedMin)}-${String(displayedMax)})`}
          onChange={(e) => { setDraft(e.target.value); }}
          onBlur={commitValue}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitValue();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              adjustByStep(1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              adjustByStep(-1);
            }
          }}
        />
        <button
          type="button"
          className="btn btn--sm"
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => { adjustByStep(1); }}
        >
          +
        </button>
        {canConvert ? (
          <select
            className="select-input"
            dir="ltr"
            style={{ maxInlineSize: '72px' }}
            aria-label={`${label} unit`}
            value={displayUnit}
            onChange={(e) => { setDisplayUnit(e.target.value as MeasurementUnit); }}
          >
            <option value="mm">mm</option>
            <option value="pt">pt</option>
          </select>
        ) : (
          <span className="numeric-unit-badge" aria-hidden="true">{unit}</span>
        )}
      </div>
      <small className={outOfRange ? 'text-warn' : 'field-hint'} style={{ margin: 0 }} dir="ltr">
        {String(displayedMin)}–{String(displayedMax)} {canConvert ? displayUnit : unit}
      </small>
    </label>
  );
}
