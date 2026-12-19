import { parseCsvRows } from '@core/utils/csvUtils';
import { neutralizeCsvFormula } from '@core/utils/securityUtils';
import { useI18n } from '@i18n/I18nProvider';

export interface EditableCsvTableProps {
  readonly label: string;
  readonly csvValue: string;
  readonly onChangeCsv: (nextCsv: string) => void;
  readonly exampleCsv?: string;
  readonly columns: readonly string[];
  readonly maxEditableRows?: number;
}

function serializeCsvMatrix(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const esc = (v: string): string => {
    const safe = neutralizeCsvFormula(v);
    return safe.includes(',') || safe.includes('"') || safe.includes('\n') ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [
    headers.map(esc).join(','),
    ...rows.map((r) => headers.map((_, idx) => esc(r[idx] ?? '')).join(',')),
  ].join('\n');
}

/**
 * Suggestions #5 & #9: Inline editable table synced with CSV state, with + Add Row,
 * Delete Row, Load Example, Clear, and zero-DOM-input `.csv` file import.
 */
export function EditableCsvTable({
  label,
  csvValue,
  onChangeCsv,
  exampleCsv,
  columns,
  maxEditableRows = 25,
}: EditableCsvTableProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const parsed = parseCsvRows(csvValue);
  const headers = parsed[0] !== undefined && parsed[0].length >= columns.length ? parsed[0] : columns;
  const dataRows = parsed.length > 1 ? parsed.slice(1) : [];

  const updateCell = (rowIdx: number, colIdx: number, val: string): void => {
    const nextRows = dataRows.map((r, ri) => {
      if (ri !== rowIdx) return r;
      const copy = headers.map((_, ci) => r[ci] ?? '');
      copy[colIdx] = val;
      return copy;
    });
    onChangeCsv(serializeCsvMatrix(headers, nextRows));
  };

  const addRow = (): void => {
    const blank = headers.map(() => '');
    onChangeCsv(serializeCsvMatrix(headers, [...dataRows, blank]));
  };

  const removeRow = (rowIdx: number): void => {
    onChangeCsv(serializeCsvMatrix(headers, dataRows.filter((_, ri) => ri !== rowIdx)));
  };

  const triggerCsvFileImport = (): void => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.csv,text/csv';
    inp.onchange = () => {
      const f = inp.files?.[0];
      if (f !== undefined) {
        void f.text().then((txt) => { onChangeCsv(txt.replace(/^\uFEFF/, '').trim()); });
      }
    };
    inp.click();
  };

  return (
    <div className="editable-csv-box">
      <div className="editable-csv-header">
        <strong>{label}</strong>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <button type="button" className="btn btn--sm" onClick={triggerCsvFileImport}>
            ⬆ {isAr ? 'استيراد CSV' : 'Import .csv'}
          </button>
          {exampleCsv !== undefined && (
            <button type="button" className="btn btn--sm" onClick={() => { onChangeCsv(exampleCsv); }}>
              ✨ {isAr ? 'تعبئة بمثال' : 'Load example'}
            </button>
          )}
          {dataRows.length > 0 && (
            <button type="button" className="btn btn--sm" onClick={() => { onChangeCsv(headers.join(',')); }}>
              ↺ {isAr ? 'مسح' : 'Clear'}
            </button>
          )}
          <button type="button" className="btn btn--sm btn--primary" onClick={addRow}>
            + {isAr ? 'صف' : 'Add row'}
          </button>
        </div>
      </div>
      <div className="editable-csv-scroll">
        <table className="editable-csv-table">
          <thead>
            <tr>
              {headers.map((h, ci) => <th key={`h-${String(ci)}`}>{h}</th>)}
              <th aria-label={isAr ? 'حذف' : 'Delete'} />
            </tr>
          </thead>
          <tbody>
            {dataRows.slice(0, maxEditableRows).map((row, ri) => (
              <tr key={`r-${String(ri)}`}>
                {headers.map((h, ci) => (
                  <td key={`c-${String(ri)}-${String(ci)}`}>
                    <input
                      type="text"
                      className="text-input editable-csv-input"
                      aria-label={`${h} row ${String(ri + 1)}`}
                      value={row[ci] ?? ''}
                      onChange={(e) => { updateCell(ri, ci, e.target.value); }}
                    />
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={isAr ? `حذف الصف ${String(ri + 1)}` : `Delete row ${String(ri + 1)}`}
                    onClick={() => { removeRow(ri); }}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dataRows.length > maxEditableRows && (
        <small className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? `يُعرض أول ${String(maxEditableRows)} صفاً للتحرير السريع (الإجمالي ${String(dataRows.length)} صف محفوظ).`
            : `Showing first ${String(maxEditableRows)} rows inline (${String(dataRows.length)} total rows preserved).`}
        </small>
      )}
    </div>
  );
}
