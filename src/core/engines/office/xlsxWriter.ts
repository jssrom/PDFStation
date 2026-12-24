import { readColumn, type CellValue } from './cellValues';
import { Links, OfficePackage, XML_HEAD, xmlEscape } from './officePackage';

/** Writes an Excel workbook: one sheet for each table, with real numbers and dates in it. */

export interface SheetCell {
  readonly row: number;
  readonly col: number;
  readonly rowSpan: number;
  readonly colSpan: number;
  readonly text: string;
  readonly bold: boolean;
}
export interface Sheet {
  readonly name: string;
  readonly rtl: boolean;
  readonly rows: number;
  /** In points. */
  readonly widths: readonly number[];
  readonly bordered: boolean;
  /** The first row names the columns: it stays in view while people scroll. */
  readonly heading: boolean;
  readonly cells: readonly SheetCell[];
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
/** The longest text Excel takes in one cell. */
const LONGEST = 32_767;

export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Excel allows 31 characters, some signs not at all, and every name once. */
function sheetNames(sheets: readonly Sheet[]): readonly string[] {
  const taken = new Set<string>();
  return sheets.map((s, i) => {
    const base = s.name.replace(/[\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 31) || `Sheet ${String(i + 1)}`;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 27)} ${String(n)}`;
    taken.add(name.toLowerCase());
    return name;
  });
}

export function writeXlsx(sheets: readonly Sheet[], title: string): Uint8Array {
  const pack = new OfficePackage('xl');
  const links = new Links();
  const strings = new Map<string, number>();
  let uses = 0;
  const formats = new Map<string, number>();
  const looks = new Map<string, number>([['0|0|0|0|', 0]]);

  const stringId = (text: string): number => {
    uses += 1;
    const known = strings.get(text);
    if (known !== undefined) return known;
    strings.set(text, strings.size);
    return strings.size - 1;
  };
  const lookId = (bold: boolean, bordered: boolean, wrap: boolean, format: string, side: '' | 'left' | 'right'): number => {
    let number = 0;
    if (format !== 'General') {
      number = formats.get(format) ?? 164 + formats.size;
      formats.set(format, number);
    }
    const key = [bold ? 1 : 0, bordered ? 1 : 0, wrap ? 1 : 0, number, side].join('|');
    const known = looks.get(key);
    if (known !== undefined) return known;
    looks.set(key, looks.size);
    return looks.size - 1;
  };

  const names = sheetNames(sheets);
  const entries = sheets.map((sheet, i) => {
    const path = `worksheets/sheet${String(i + 1)}.xml`;
    // The first row usually holds words, so it does not decide what a column is.
    const values = new Map<SheetCell, CellValue>();
    for (let col = 0; col < sheet.widths.length; col += 1) {
      const own = sheet.cells.filter((c) => c.col === col);
      readColumn(own.map((c) => c.text)).forEach((v, k) => { const cell = own[k]; if (cell !== undefined) values.set(cell, v); });
    }
    const numeric = new Set(sheet.widths.map((_, col) => col).filter((col) => {
      const own = sheet.cells.filter((c) => c.col === col && c.row > 0 && c.text.length > 0).map((c) => values.get(c));
      return own.length > 0 && own.filter((v) => v?.kind === 'number' && !v.format.includes('yyyy')).length > own.length / 2;
    }));
    const rows = new Map<number, string[][]>();
    const put = (row: number, col: number, xml: string): void => {
      const list = rows.get(row) ?? [];
      list.push([String(col), xml]);
      rows.set(row, list);
    };
    const merged: string[] = [];
    for (const c of sheet.cells) {
      const at = `${columnName(c.col)}${String(c.row + 1)}`;
      const value = values.get(c) ?? { kind: 'text', text: c.text };
      const room = sheet.widths.slice(c.col, c.col + c.colSpan).reduce((a, b) => a + b, 0) / 5.6;
      const wrap = value.kind === 'text' && (value.text.includes('\n') || value.text.length > room);
      const isDate = value.kind === 'number' && value.format.includes('yyyy');
      // The name of a column of numbers stands over the numbers; dates stand where text does.
      const side = numeric.has(c.col) && c.row === 0 && value.kind === 'text' && c.colSpan === 1 ? (sheet.rtl ? 'left' : 'right') : isDate ? (sheet.rtl ? 'right' : 'left') : '';
      const look = String(lookId(c.bold, sheet.bordered, wrap, value.kind === 'number' ? value.format : 'General', side));
      if (value.kind === 'number') put(c.row, c.col, `<c r="${at}" s="${look}"><v>${String(value.value)}</v></c>`);
      else if (value.text.length === 0) { if (sheet.bordered) put(c.row, c.col, `<c r="${at}" s="${look}"/>`); }
      else put(c.row, c.col, `<c r="${at}" s="${look}" t="s"><v>${String(stringId(value.text.slice(0, LONGEST)))}</v></c>`);
      if (c.rowSpan > 1 || c.colSpan > 1) {
        merged.push(`<mergeCell ref="${at}:${columnName(c.col + c.colSpan - 1)}${String(c.row + c.rowSpan)}"/>`);
        // Every cell under a merged one needs the border too.
        if (sheet.bordered) for (let r = c.row; r < c.row + c.rowSpan; r += 1) for (let k = c.col; k < c.col + c.colSpan; k += 1) if (r !== c.row || k !== c.col) put(r, k, `<c r="${columnName(k)}${String(r + 1)}" s="${look}"/>`);
      }
    }
    const data = [...rows.entries()].sort((a, b) => a[0] - b[0])
      .map(([row, list]) => `<row r="${String(row + 1)}">${list.sort((a, b) => Number(a[0]) - Number(b[0])).map((x) => x[1] ?? '').join('')}</row>`).join('');
    const longest = sheet.widths.map((_, col) => Math.max(0, ...sheet.cells.filter((c) => c.col === col && c.colSpan === 1).flatMap((c) => c.text.split('\n').map((t) => t.length))));
    const cols = sheet.widths.map((w, col) => `<col min="${String(col + 1)}" max="${String(col + 1)}" width="${String(Math.round(Math.min(60, Math.max(8, w / 5.6, Math.min(24, (longest[col] ?? 0) + 2))) * 10) / 10)}" customWidth="1"/>`).join('');
    const pane = sheet.heading && sheet.rows > 2 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>' : '';
    pack.part(`xl/${path}`, 'spreadsheetml.worksheet',
      `${XML_HEAD}<worksheet xmlns="${NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView${sheet.rtl ? ' rightToLeft="1"' : ''}${i === 0 ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${data}</sheetData>${merged.length > 0 ? `<mergeCells count="${String(merged.length)}">${merged.join('')}</mergeCells>` : ''}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="${sheet.widths.reduce((a, b) => a + b, 0) > 560 ? 'landscape' : 'portrait'}" fitToHeight="0"/></worksheet>`);
    return `<sheet name="${xmlEscape(names[i] ?? '')}" sheetId="${String(i + 1)}" r:id="${links.add('worksheet', path)}"/>`;
  });

  links.add('styles', 'styles.xml');
  links.add('sharedStrings', 'sharedStrings.xml');
  const line = (side: string): string => `<${side} style="thin"><color rgb="FFBFBFBF"/></${side}>`;
  const xfs = [...looks.keys()].map((key) => {
    const [bold, bordered, wrap, format, side] = key.split('|');
    return `<xf numFmtId="${format ?? '0'}" fontId="${bold ?? '0'}" fillId="0" borderId="${bordered ?? '0'}" xfId="0"${format === '0' ? '' : ' applyNumberFormat="1"'}${bold === '1' ? ' applyFont="1"' : ''}${bordered === '1' ? ' applyBorder="1"' : ''} applyAlignment="1"><alignment${side === undefined || side === '' ? '' : ` horizontal="${side}"`} vertical="top"${wrap === '1' ? ' wrapText="1"' : ''}/></xf>`;
  });
  pack.part('xl/styles.xml', 'spreadsheetml.styles',
    `${XML_HEAD}<styleSheet xmlns="${NS}">${formats.size > 0 ? `<numFmts count="${String(formats.size)}">${[...formats.entries()].map(([code, id]) => `<numFmt numFmtId="${String(id)}" formatCode="${xmlEscape(code)}"/>`).join('')}</numFmts>` : ''}<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${line('left')}${line('right')}${line('top')}${line('bottom')}<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${String(xfs.length)}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  pack.part('xl/sharedStrings.xml', 'spreadsheetml.sharedStrings',
    `${XML_HEAD}<sst xmlns="${NS}" count="${String(uses)}" uniqueCount="${String(strings.size)}">${[...strings.keys()].map((s) => `<si><t xml:space="preserve">${xmlEscape(s)}</t></si>`).join('')}</sst>`);
  pack.part('xl/workbook.xml', 'spreadsheetml.sheet.main',
    `${XML_HEAD}<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${entries.join('')}</sheets></workbook>`);
  pack.links('xl/workbook.xml', links);
  return pack.finish('xl/workbook.xml', title, sheets.some((s) => s.rtl) ? 'ar-OM' : 'en-US');
}
