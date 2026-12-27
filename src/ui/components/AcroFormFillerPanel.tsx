import { useEffect, useRef, useState } from 'react';
import type { AcroFormFieldValue } from '@core/types.everyday';
import { useI18n } from '@i18n/I18nProvider';
import { SegmentedControl } from './SegmentedControl';

export interface DiscoveredAcroField {
  readonly name: string;
  readonly kind: 'text' | 'checkbox' | 'dropdown' | 'radio';
  readonly options: readonly string[];
  readonly required: boolean;
  /** The most letters that the box takes, if the form says so. */
  readonly longest?: number | undefined;
}

export interface AcroFormFillerPanelProps {
  readonly docKey: string | null;
  readonly loadPdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly values: readonly AcroFormFieldValue[];
  readonly exportMode: 'editable' | 'flattened' | 'both-zip';
  readonly onChangeValues: (next: readonly AcroFormFieldValue[]) => void;
  readonly onChangeExportMode: (mode: 'editable' | 'flattened' | 'both-zip') => void;
}

export function AcroFormFillerPanel({
  docKey,
  loadPdfBuffer,
  values,
  exportMode,
  onChangeValues,
  onChangeExportMode,
}: AcroFormFillerPanelProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [fields, setFields] = useState<readonly DiscoveredAcroField[]>([]);
  const [loading, setLoading] = useState(false);
  // Both are new functions on every render. Reading the form again each time would undo what was typed.
  const latest = useRef({ loadPdfBuffer, onChangeValues });
  useEffect(() => { latest.current = { loadPdfBuffer, onChangeValues }; });

  useEffect(() => {
    if (docKey === null) {
      setFields([]);
      return;
    }
    let active = true;
    const isActive = (): boolean => active;
    setLoading(true);
    void latest.current.loadPdfBuffer()
      .then(async (buf) => {
        if (!isActive() || buf === null) return;
        // Dynamic import keeps pdf-lib strictly out of the initial entry bundle!
        const { PDFCheckBox, PDFDocument, PDFDropdown, PDFRadioGroup, PDFTextField } = await import('pdf-lib');
        const doc = await PDFDocument.load(new Uint8Array(buf), { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
        const form = doc.getForm();
        const rawFields = form.getFields();
        const discovered: DiscoveredAcroField[] = [];
        const initialValues: AcroFormFieldValue[] = [];

        for (const f of rawFields) {
          const name = f.getName();
          const required = f.isRequired();
          if (f instanceof PDFTextField) {
            discovered.push({ name, kind: 'text', options: [], required, longest: f.getMaxLength() });
            initialValues.push({ name, kind: 'text', value: f.getText() ?? '' });
          } else if (f instanceof PDFCheckBox) {
            discovered.push({ name, kind: 'checkbox', options: [], required });
            initialValues.push({ name, kind: 'checkbox', value: f.isChecked() });
          } else if (f instanceof PDFDropdown) {
            const opts = f.getOptions();
            discovered.push({ name, kind: 'dropdown', options: opts, required });
            initialValues.push({ name, kind: 'dropdown', value: f.getSelected()[0] ?? '' });
          } else if (f instanceof PDFRadioGroup) {
            const opts = f.getOptions();
            discovered.push({ name, kind: 'radio', options: opts, required });
            initialValues.push({ name, kind: 'radio', value: f.getSelected() ?? '' });
          }
        }
        if (!isActive()) return;
        setFields(discovered);
        latest.current.onChangeValues(initialValues);
      })
      .catch(() => {
        if (isActive()) setFields([]);
      })
      .finally(() => {
        if (isActive()) setLoading(false);
      });
    return () => { active = false; };
  }, [docKey]);

  const valueMap = new Map(values.map((v) => [v.name, v.value]));
  const incompleteRequired = fields.filter((f) => {
    if (!f.required) return false;
    const v = valueMap.get(f.name);
    return typeof v === 'string' ? v.trim().length === 0 : v !== true;
  });

  const setFieldVal = (f: DiscoveredAcroField, nextVal: string | boolean): void => {
    const exists = values.some((v) => v.name === f.name);
    if (exists) {
      onChangeValues(values.map((v) => (v.name === f.name ? { ...v, value: nextVal } : v)));
    } else {
      onChangeValues([...values, { name: f.name, kind: f.kind, value: nextVal }]);
    }
  };

  return (
    <div className="tool-panel">
      <SegmentedControl
        label={isAr ? 'خيار التصدير' : 'Form export format'}
        value={exportMode}
        onChange={onChangeExportMode}
        options={[
          { value: 'editable', label: isAr ? 'نسخة قابلة للتعديل' : 'Editable copy' },
          { value: 'flattened', label: isAr ? 'نسخة مقفلة (مُسطّحة)' : 'Flattened (read-only)' },
          { value: 'both-zip', label: isAr ? 'النسختان معاً (ZIP)' : 'Both copies (ZIP)' },
        ]}
      />

      {loading ? (
        <p className="field-hint">{isAr ? 'جارٍ قراءة حقول النموذج التفاعلي...' : 'Reading AcroForm fields...'}</p>
      ) : docKey === null ? (
        <p className="field-hint">{isAr ? 'ارفع نموذج PDF يحتوي على حقول تفاعلية لقراءتها وتعبئتها.' : 'Load an interactive PDF form above to read and fill its real AcroForm fields.'}</p>
      ) : fields.length === 0 ? (
        <p className="field-hint text-warn">
          {isAr
            ? 'لا يحتوي هذا الملف على حقول AcroForm تفاعلية — استخدم تبويب "الكتابة فوق استمارة" للكتابة على الصفحات الممسوحة.'
            : 'No interactive AcroForm fields detected in this PDF — use the "Type & Fill Overlay" tab for flat/scanned forms.'}
        </p>
      ) : (
        <>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <span className="meta-chip">{isAr ? `الحقول المكتشفة: ${String(fields.length)}` : `Fields found: ${String(fields.length)}`}</span>
            {incompleteRequired.length > 0 && (
              <span className="badge-pill size-check-fail">
                ⚠ {isAr ? `${String(incompleteRequired.length)} حقل إلزامي فارغ` : `${String(incompleteRequired.length)} required field(s) incomplete`}
              </span>
            )}
          </div>
          <div className="form-grid">
            {fields.map((f) => {
              const cur = valueMap.get(f.name);
              if (f.kind === 'checkbox') {
                return (
                  <label key={f.name} className="checkbox-label">
                    <input type="checkbox" checked={cur === true} onChange={(e) => { setFieldVal(f, e.target.checked); }} />
                    <span>{f.name}{f.required ? ' *' : ''}</span>
                  </label>
                );
              }
              if (f.kind === 'dropdown' || f.kind === 'radio') {
                return (
                  <label key={f.name} className="field">
                    <span>{f.name}{f.required ? ' *' : ''}</span>
                    <select className="select-input" value={typeof cur === 'string' ? cur : ''} onChange={(e) => { setFieldVal(f, e.target.value); }}>
                      <option value="">—</option>
                      {f.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                    </select>
                  </label>
                );
              }
              return (
                <label key={f.name} className="field">
                  <span>{f.name}{f.required ? ' *' : ''}</span>
                  <input type="text" dir="auto" maxLength={f.longest} className="text-input" value={typeof cur === 'string' ? cur : ''} onChange={(e) => { setFieldVal(f, e.target.value); }} />
                </label>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
