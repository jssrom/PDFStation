import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { normalizeLocalizedDigits } from '@core/utils/csvUtils';
import { convertMeasurementUnit, type MeasurementUnit } from '@core/utils/workspaceUxUtils';
import { useI18n } from '@i18n/I18nProvider';

export interface NumericUnitFieldProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly unit: string;
  readonly integerOnly?: boolean;
  readonly dwellProtectionMs?: number;
  readonly allowPtConversion?: boolean;
  readonly onCommit: (next: number) => void;
}

export interface NumericDraftValidation {
  readonly valid: boolean;
  readonly numericValue?: number;
  readonly reason?: 'invalid-format' | 'integer-required' | 'out-of-range';
}

export function validateLocalizedNumericDraft(
  rawDraft: string,
  min: number,
  max: number,
  integerOnly: boolean,
): NumericDraftValidation {
  const normalized = normalizeLocalizedDigits(rawDraft.trim());
  if (normalized.length === 0) return { valid: false, reason: 'invalid-format' };
  if (integerOnly) {
    if (/^\d+\.\d+$/.test(normalized)) return { valid: false, reason: 'integer-required' };
    if (!/^\d+$/.test(normalized)) return { valid: false, reason: 'invalid-format' };
  } else if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) {
    return { valid: false, reason: 'invalid-format' };
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return { valid: false, reason: 'invalid-format' };
  if (parsed < min || parsed > max) {
    return { valid: false, numericValue: parsed, reason: 'out-of-range' };
  }
  return { valid: true, numericValue: parsed };
}

/**
 * Suggestion 34 + Stage 2 Audit Fixes:
 * - Normalizes Arabic (٠–٩) & Persian (۰–۹) digits before validation.
 * - Rejects partial garbage ("3abc") and decimals when `integerOnly` is enabled, keeping the
 *   user's draft visible with a localized error hint instead of silently reverting.
 * - Localizes Decrease/Increase stepper aria-labels in Arabic and English.
 */
export function NumericUnitField({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  integerOnly = false,
  dwellProtectionMs = 450,
  allowPtConversion = false,
  onCommit,
}: NumericUnitFieldProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const canConvert = allowPtConversion && (unit === 'mm' || unit === 'pt');
  const baseUnit: MeasurementUnit = unit === 'pt' ? 'pt' : 'mm';
  const [displayUnit, setDisplayUnit] = useState<MeasurementUnit>(baseUnit);

  const displayedNumeric = canConvert ? convertMeasurementUnit(value, baseUnit, displayUnit) : value;
  const displayedMin = canConvert ? convertMeasurementUnit(min, baseUnit, displayUnit) : min;
  const displayedMax = canConvert ? convertMeasurementUnit(max, baseUnit, displayUnit) : max;

  const [draft, setDraft] = useState(String(displayedNumeric));
  const [errorReason, setErrorReason] = useState<NumericDraftValidation['reason'] | null>(null);
  const holdTimeoutRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);
  const didHoldRepeatRef = useRef(false);
  const latestValRef = useRef(value);
  useLayoutEffect(() => { latestValRef.current = value; }, [value]);

  const stopHoldRepeat = (): void => {
    if (holdTimeoutRef.current !== null) { window.clearTimeout(holdTimeoutRef.current); holdTimeoutRef.current = null; }
    if (holdIntervalRef.current !== null) { window.clearInterval(holdIntervalRef.current); holdIntervalRef.current = null; }
  };

  useEffect(() => stopHoldRepeat, []);

  const startHoldRepeat = (dir: -1 | 1): void => {
    stopHoldRepeat();
    didHoldRepeatRef.current = false;
    if (dwellProtectionMs <= 0) return;
    holdTimeoutRef.current = window.setTimeout(() => {
      holdIntervalRef.current = window.setInterval(() => {
        didHoldRepeatRef.current = true;
        const rawNext = latestValRef.current + dir * step;
        const next = Math.min(max, Math.max(min, integerOnly ? Math.round(rawNext) : Number(rawNext.toFixed(2))));
        onCommit(next);
      }, 120);
    }, dwellProtectionMs);
  };

  useEffect(() => {
    setDraft(String(displayedNumeric));
    setErrorReason(null);
  }, [displayedNumeric]);

  const commitValue = (): void => {
    const check = validateLocalizedNumericDraft(draft, displayedMin, displayedMax, integerOnly);
    if (!check.valid || check.numericValue === undefined) {
      setErrorReason(check.reason ?? 'invalid-format');
      return;
    }
    const inBase = canConvert ? convertMeasurementUnit(check.numericValue, displayUnit, baseUnit) : check.numericValue;
    const finalVal = integerOnly ? Math.round(inBase) : Number(inBase.toFixed(2));
    const clamped = Math.min(max, Math.max(min, finalVal));
    setErrorReason(null);
    const nextDisplayed = canConvert ? convertMeasurementUnit(clamped, baseUnit, displayUnit) : clamped;
    setDraft(String(nextDisplayed));
    onCommit(clamped);
  };

  const adjustByStep = (dir: -1 | 1): void => {
    const rawNext = value + dir * step;
    const next = Math.min(max, Math.max(min, integerOnly ? Math.round(rawNext) : Number(rawNext.toFixed(2))));
    setErrorReason(null);
    onCommit(next);
  };

  const activeUnit = canConvert ? displayUnit : unit;
  const errorText =
    errorReason === 'integer-required'
      ? isAr ? `أدخل عدداً صحيحاً بين ${String(displayedMin)} و${String(displayedMax)} ${activeUnit}` : `Enter a whole number between ${String(displayedMin)} and ${String(displayedMax)} ${activeUnit}`
      : errorReason === 'out-of-range'
        ? isAr ? `القيمة خارج النطاق المسموح (${String(displayedMin)}–${String(displayedMax)} ${activeUnit})` : `Value must be between ${String(displayedMin)} and ${String(displayedMax)} ${activeUnit}`
        : errorReason === 'invalid-format'
          ? isAr ? 'أدخل رقماً صالحاً بدون حروف' : 'Enter a valid number without letters'
          : null;

  return (
    <label className="field">
      <span>{label}</span>
      <div className="numeric-unit-row" dir="ltr">
        <button
          type="button"
          className="btn btn--sm"
          aria-label={isAr ? `إنقاص ${label}` : `Decrease ${label}`}
          disabled={value <= min}
          onPointerDown={() => { startHoldRepeat(-1); }}
          onPointerUp={stopHoldRepeat}
          onPointerLeave={stopHoldRepeat}
          onPointerCancel={stopHoldRepeat}
          onClick={() => { if (didHoldRepeatRef.current) { didHoldRepeatRef.current = false; return; } adjustByStep(-1); }}
        >
          −
        </button>
        <input
          type="text"
          inputMode={integerOnly ? 'numeric' : 'decimal'}
          dir="ltr"
          className="text-input"
          value={draft}
          aria-invalid={errorReason !== null}
          aria-label={`${label} (${activeUnit}, ${String(displayedMin)}-${String(displayedMax)})`}
          onChange={(e) => {
            setDraft(e.target.value);
            if (errorReason !== null) setErrorReason(null);
          }}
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
          aria-label={isAr ? `زيادة ${label}` : `Increase ${label}`}
          disabled={value >= max}
          onPointerDown={() => { startHoldRepeat(1); }}
          onPointerUp={stopHoldRepeat}
          onPointerLeave={stopHoldRepeat}
          onPointerCancel={stopHoldRepeat}
          onClick={() => { if (didHoldRepeatRef.current) { didHoldRepeatRef.current = false; return; } adjustByStep(1); }}
        >
          +
        </button>
        {canConvert ? (
          <select
            className="select-input"
            dir="ltr"
            style={{ maxInlineSize: '72px' }}
            aria-label={isAr ? `وحدة ${label}` : `${label} unit`}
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
      <small className={errorText !== null ? 'text-warn' : 'field-hint'} style={{ margin: 0 }} {...(errorText !== null ? { role: 'alert' } : {})}>
        {errorText ?? `${String(displayedMin)}–${String(displayedMax)} ${activeUnit}`}
      </small>
    </label>
  );
}
