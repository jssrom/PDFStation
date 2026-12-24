/** PDF to Word with tables and pictures, PDF to Excel, PDF to PowerPoint: the files are opened again and read. */
import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { executePdfToExcel } from '@core/engines/campus/pdfToExcelEngine';
import { executePdfToPowerPoint } from '@core/engines/campus/pdfToPowerPointEngine';
import { executePdfToWord } from '@core/engines/campus/pdfToWordEngine';
import { readCell, readColumn } from '@core/engines/office/cellValues';
import { familyOf } from '@core/engines/office/textStyles';
import { columnName, writeXlsx } from '@core/engines/office/xlsxWriter';
import { asDocumentId, type OutputArtifact } from '@core/types';

const ID = asDocumentId('o');
const LONG = { timeout: 60_000 };
const quiet = (): void => undefined;
const load = (name: string): Readonly<Record<string, ArrayBuffer>> => {
  const b = fs.readFileSync(path.resolve(__dirname, '../fixtures', name));
  return { [ID]: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
};
/** A small check that every tag is closed and every & is written out: Office refuses a file otherwise. */
function checkXml(name: string, xml: string): void {
  const open: string[] = [];
  const rest = xml.replace(/<[^>]*>/g, (tag) => {
    const id = /^<\/?([\w:]+)/.exec(tag)?.[1] ?? '';
    if (tag.startsWith('</')) expect(open.pop(), `${name}: ${tag}`).toBe(id);
    else if (!tag.startsWith('<?') && !tag.endsWith('/>')) open.push(id);
    expect(tag.replace(/&(?:amp|lt|gt|quot);/g, ''), name).not.toContain('&');
    return '';
  });
  expect(open, name).toEqual([]);
  expect(rest.replace(/&(?:amp|lt|gt|quot);/g, ''), name).not.toMatch(/[&<]/);
}
const unzip = (artifact: OutputArtifact | undefined): { readonly names: readonly string[]; readonly text: (name: string) => string } => {
  const files = unzipSync(new Uint8Array(artifact?.buffer ?? new ArrayBuffer(0)));
  for (const [name, bytes] of Object.entries(files)) if (/\.(xml|rels)$/.test(name)) checkXml(name, strFromU8(bytes));
  // Every part that is pointed to is there.
  for (const [name, bytes] of Object.entries(files)) {
    if (!name.endsWith('.rels')) continue;
    const folder = name.replace(/_rels\/[^/]+$/, '');
    for (const [, target = ''] of strFromU8(bytes).matchAll(/Target="([^"]+)"/g)) expect(Object.keys(files), name).toContain(path.posix.normalize(`${folder}${target}`));
  }
  return { names: Object.keys(files), text: (name) => strFromU8(files[name] ?? new Uint8Array()) };
};
const attr = (tag: string, name: string): string => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1]?.replace(/&quot;/g, '"') ?? '';
const tags = (xml: string, name: string): readonly string[] => xml.match(new RegExp(`<${name}\\b[^>]*/>|<${name}\\b[^>]*>.*?</${name}>`, 'gs')) ?? [];

const word = async (name: string): Promise<{ readonly xml: string; readonly names: readonly string[]; readonly preview: string }> => {
  const out = await executePdfToWord({ tool: 'pdf-to-word', documentId: ID, outputFileName: 'o.docx' }, load(name), quiet);
  const zip = unzip(out.artifacts[0]);
  return { xml: zip.text('word/document.xml'), names: zip.names, preview: out.extractedText };
};

interface ReadCell { readonly value: string; readonly kind: 'text' | 'number' | 'empty'; readonly format: string }
const excel = async (name: string): Promise<{ readonly sheets: readonly { readonly name: string; readonly xml: string; readonly cell: (at: string) => ReadCell }[]; readonly preview: string }> => {
  const out = await executePdfToExcel({ tool: 'extract-tables-csv', documentId: ID, format: 'xlsx', outputFileName: 'o.xlsx' }, load(name), quiet);
  const zip = unzip(out.artifacts[0]);
  const strings = tags(zip.text('xl/sharedStrings.xml'), 'si').map((t) => t.replace(/<[^>]*>/g, ''));
  const styles = zip.text('xl/styles.xml');
  const formats = new Map(tags(styles, 'numFmt').map((f) => [attr(f, 'numFmtId'), attr(f, 'formatCode')]));
  const looks = tags(tags(styles, 'cellXfs')[0] ?? '', 'xf').map((x) => formats.get(attr(x, 'numFmtId')) ?? 'General');
  const sheets = tags(zip.text('xl/workbook.xml'), 'sheet').map((s, i) => {
    const part = `xl/worksheets/sheet${String(i + 1)}.xml`;
    const cells = new Map(tags(zip.text(part), 'c').map((c): [string, ReadCell] => {
      const value = /<v>(.*?)<\/v>/.exec(c)?.[1] ?? '';
      const kind = value === '' ? 'empty' : attr(c, 't') === 's' ? 'text' : 'number';
      return [attr(c, 'r'), { kind, value: kind === 'text' ? (strings[Number(value)] ?? '') : value, format: looks[Number(attr(c, 's'))] ?? '' }];
    }));
    return { name: attr(s, 'name'), xml: zip.text(part), cell: (at: string) => cells.get(at) ?? { kind: 'empty' as const, value: '', format: '' } };
  });
  return { sheets, preview: out.extractedText };
};

describe('PDF to Word keeps tables and pictures', () => {
  it('writes a real table with a joined cell between the paragraphs it stood between', LONG, async () => {
    const { xml, preview } = await word('office/report.pdf');
    expect(xml.match(/<w:tbl>/g)).toHaveLength(2);
    expect(xml).toContain('<w:gridSpan w:val="3"/>');
    // The heading of the table is bold and is repeated when the table goes over a page.
    expect(xml).toMatch(/<w:tblHeader\/>.*?<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">Product</s);
    // A wrapped name stays in one cell.
    expect(xml).toContain('Standing desk with a long name');
    const order = ['the total for each product.', 'Office chair\t1,250\t45.50\t56,875.00', 'This is the paragraph after the table.', '[picture]', 'Figure 1', 'Last paragraph'].map((s) => preview.indexOf(s));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('keeps the photo, the see-through logo and the drawn chart, whose words are not written twice', LONG, async () => {
    const { xml, names, preview } = await word('office/report.pdf');
    expect(xml.match(/<w:drawing>/g)).toHaveLength(3);
    expect(names.filter((n) => n.startsWith('word/media/')).map((n) => n.split('.').at(-1)).sort()).toEqual(['jpeg', 'png', 'png']);
    expect(preview).not.toContain('Feb');
  });

  it('gives a page that lies down a section of its own', LONG, async () => {
    const { xml } = await word('office/report.pdf');
    expect(xml.match(/<w:sectPr>/g)).toHaveLength(2);
    expect(xml.lastIndexOf('w:orient="landscape"')).toBeGreaterThan(xml.indexOf('Timetable'));
  });

  it('reads an Arabic table from the right', LONG, async () => {
    const { xml, preview } = await word('office/report-ar.pdf');
    expect(xml).toContain('<w:bidiVisual/>');
    expect(preview).toContain('المنتج\tالوحدات\tسعر الوحدة\tالإجمالي');
    expect(xml.match(/<w:drawing>/g)).toHaveLength(1);
  });
});

describe('PDF to Excel', () => {
  it('puts a table of two pages on one sheet, with real dates and numbers', LONG, async () => {
    const { sheets } = await excel('office/statement.pdf');
    expect(sheets.map((s) => s.name)).toEqual(['Table 1 (p 1-2)']);
    const [sheet] = sheets;
    expect(['A1', 'B1', 'C1', 'D1', 'E1'].map((at) => sheet?.cell(at).value)).toEqual(['Date', 'Description', 'Money out', 'Money in', 'Balance']);
    // 1 November 2026. The 13th and later days of the column show that the day comes first.
    expect(sheet?.cell('A2')).toEqual({ kind: 'number', value: '46327', format: 'dd\\/mm\\/yyyy' });
    expect(sheet?.cell('C2')).toEqual({ kind: 'number', value: '10.875', format: '0.000' });
    expect(sheet?.cell('D2').kind).toBe('empty');
    expect(sheet?.cell('E2')).toEqual({ kind: 'number', value: '1489.125', format: '#,##0.000' });
    // 28 rows and one heading: the heading of the second page is not repeated.
    expect(sheet?.cell('A29').kind).toBe('number');
    expect(sheet?.cell('A30').kind).toBe('empty');
    expect(sheet?.cell('A22').kind).toBe('number');
    expect(sheet?.xml).toContain('state="frozen"');
  });

  it('finds columns without lines, keeps codes with zeros and never writes a formula', LONG, async () => {
    const { sheets } = await excel('office/pricelist.pdf');
    expect(sheets).toHaveLength(1);
    const [sheet] = sheets;
    expect(sheet?.cell('A2')).toMatchObject({ kind: 'text', value: '0012' });
    expect(sheet?.cell('B6')).toMatchObject({ kind: 'text', value: '=SUM(A1:A9)' });
    expect(sheet?.cell('C6')).toEqual({ kind: 'number', value: '1000', format: '#,##0.000' });
    expect(sheet?.xml).not.toContain('<f>');
    // The paragraph under the table is not a row of it.
    expect(sheet?.cell('A7').kind).toBe('empty');
  });

  it('joins cells, reads money in brackets as less than zero, and opens Arabic tables from the right', LONG, async () => {
    const report = await excel('office/report.pdf');
    expect(report.sheets).toHaveLength(2);
    expect(report.sheets[0]?.xml).toContain('<mergeCell ref="A5:C5"/>');
    expect(report.sheets[0]?.cell('B4')).toEqual({ kind: 'number', value: '-40', format: '0;(0)' });
    const arabic = await excel('office/report-ar.pdf');
    expect(arabic.sheets[0]?.name).toBe('جدول 1 (ص 1)');
    expect(arabic.sheets[0]?.xml).toContain('rightToLeft="1"');
    expect(arabic.sheets[0]?.cell('A2').value).toBe('كرسي مكتب');
    expect(arabic.sheets[0]?.cell('C4')).toEqual({ kind: 'number', value: '12.75', format: '[$-2000401]0.00' });
  });

  it('gives the lines of a page when there is no table, and says that a scan needs OCR', LONG, async () => {
    const { sheets, preview } = await excel('arabic/libreoffice-fully-vowelled.pdf');
    expect(sheets).toHaveLength(1);
    expect(preview).toContain('لم نجد جدولاً');
    await expect(excel('arabic/scanned-report-page-1.pdf')).rejects.toThrow(/OCR/);
  });
});

describe('Cells of a table', () => {
  it('knows numbers from codes, telephone numbers and dates that could mean two days', () => {
    const number = (text: string): unknown => { const c = readCell(text); return c.kind === 'number' ? [c.value, c.format] : c.text; };
    expect(number('1,234.50')).toEqual([1234.5, '#,##0.00']);
    expect(number('1.234,56')).toEqual([1234.56, '#,##0.00']);
    expect(number('12.5%')).toEqual([0.125, '0.0%']);
    expect(number('\u2212 3')).toEqual([-3, 'General']);
    expect(number('OMR 12.500')).toEqual([12.5, '"OMR" 0.000']);
    expect(number('25.500 ر.ع.')).toEqual([25.5, '0.000 "ر.ع."']);
    expect(number('$1,200')).toEqual([1200, '"$"#,##0']);
    expect(number('١٬٢٥٠٫٥')).toEqual([1250.5, '[$-2000401]#,##0.0']);
    for (const text of ['0012', '+968 0000 0000', '4111111111111111', 'A-12', '8:00', '', '-', '12/13', '1,23']) expect(number(text)).toBe(text);
    expect(readColumn(['05/03/2026', '06/04/2026']).map((c) => c.kind)).toEqual(['text', 'text']);
    expect(readColumn(['05/03/2026', '25/04/2026']).map((c) => c.kind)).toEqual(['number', 'number']);
    expect(readColumn(['31/02/2026', '25/04/2026']).map((c) => c.kind)).toEqual(['text', 'number']);
    expect(readColumn(['0012', '120']).map((c) => c.kind)).toEqual(['text', 'text']);
  });

  it('gives sheets names that Excel accepts and names columns past Z', () => {
    const cell = { row: 0, col: 0, rowSpan: 1, colSpan: 1, bold: false };
    const sheet = { rtl: false, rows: 1, widths: [50], bordered: false, heading: false };
    const zip = unzipSync(writeXlsx([
      { ...sheet, name: 'Costs [2026]/a:b?', cells: [{ ...cell, text: 'a & <b>\u0001 \uD800' }] },
      { ...sheet, name: 'costs  2026  a b', cells: [{ ...cell, text: 'x' }] },
    ], 't'));
    expect(strFromU8(zip['xl/workbook.xml'] ?? new Uint8Array())).toMatch(/name="Costs 2026 a b".*name="costs 2026 a b 2"/);
    expect(strFromU8(zip['xl/sharedStrings.xml'] ?? new Uint8Array())).toContain('a &amp; &lt;b&gt; <');
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
  });
});

describe('PDF to PowerPoint', () => {
  const make = async (name: string): Promise<{ readonly names: readonly string[]; readonly slide: (n: number) => string; readonly text: (name: string) => string; readonly preview: string }> => {
    const out = await executePdfToPowerPoint({ tool: 'pdf-to-powerpoint', documentId: ID, outputFileName: 'o.pptx' }, load(name), quiet);
    const zip = unzip(out.artifacts[0]);
    return { names: zip.names, slide: (n) => zip.text(`ppt/slides/slide${String(n)}.xml`), text: zip.text, preview: out.extractedText };
  };

  it('makes a slide of every page, as large as the page, with the background color and a title', LONG, async () => {
    const { names, slide, text } = await make('office/slides.pdf');
    expect(names.filter((n) => /slides\/slide\d+\.xml$/.test(n))).toHaveLength(2);
    expect(text('ppt/presentation.xml')).toContain(`<p:sldSz cx="${String(960 * 12700)}" cy="${String(540 * 12700)}"/>`);
    // The colour is read from rendered pixels, so each channel may be one step off the exact value.
    const fill = /<p:bgPr><a:solidFill><a:srgbClr val="([0-9A-F]{6})"\/>/.exec(slide(1))?.[1] ?? '';
    const channels = [0, 2, 4].map((at) => parseInt(fill.slice(at, at + 2), 16));
    const exact = [0x12, 0x3c, 0x5a];
    expect(channels.every((v, i) => Math.abs(v - (exact[i] ?? 0)) <= 1)).toBe(true);
    expect(slide(1)).toMatch(/<p:ph type="title"\/>.*algn="ctr".*sz="4400" b="1".*<a:srgbClr val="FFFFFF"\/>.*<a:latin typeface="Arial"\/>.*Our plan for the new year/s);
  });

  it('keeps points apart, puts a wrapped point together, and turns text that runs up', LONG, async () => {
    const { slide } = await make('office/slides.pdf');
    const texts = [...slide(2).matchAll(/<a:t>(.*?)<\/a:t>/g)].map((m) => m[1]);
    expect(texts).toContain('• Launch the online store before the summer, with delivery to every part of the country');
    expect(texts).toContain('• Train forty new colleagues');
    expect(slide(2)).toMatch(/rot="16200000".*Draft/s);
  });

  it('lets the photo be moved and keeps the drawings as the background', LONG, async () => {
    const { slide, text } = await make('office/slides.pdf');
    expect(slide(2).match(/<p:pic>/g)).toHaveLength(1);
    expect(slide(2)).toContain('<p:bgPr><a:blipFill>');
    expect(text('ppt/slides/_rels/slide2.xml.rels').match(/relationships\/image"/g)).toHaveLength(2);
    const scan = await make('arabic/scanned-report-page-1.pdf');
    expect(scan.slide(1)).not.toContain('<a:t>');
    expect(scan.names.some((n) => n.startsWith('ppt/media/'))).toBe(true);
  });

  it('writes Arabic from right to left in the right order', LONG, async () => {
    const { slide, preview } = await make('office/report-ar.pdf');
    expect(slide(1)).toMatch(/<a:pPr algn="r" rtl="1">/);
    expect(preview).toContain('تقرير المبيعات');
    expect(preview).toContain('الإجمالي');
  });

  it('names fonts the way office programs do', () => {
    expect(['BCDEEE+Calibri-Bold', 'ArialMT', 'TimesNewRomanPSMT', 'AAAAAA+OpenSans-SemiBold', 'NotoSansArabic-Regular', 'CMR10', 'F1'].map(familyOf))
      .toEqual(['Calibri', 'Arial', 'Times New Roman', 'Open Sans', 'Noto Sans Arabic', 'Times New Roman', 'Arial']);
  });
});
