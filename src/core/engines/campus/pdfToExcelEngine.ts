import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { readOfficePages } from '../office/officeReader';
import { rowsOfTable, writeTable, type OfficeTable } from '../office/officeTable';
import { piecesInRows } from '../office/tableFinder';
import { isRtlText, textOfItems } from '../office/textLines';
import { writeXlsx, type Sheet } from '../office/xlsxWriter';
import type { ProgressCallback } from '../structural/structuralEngine';

/**
 * PDF tables to an Excel workbook (.xlsx): one sheet for each table, a table that goes on over
 * several pages on one sheet, right-to-left sheets for Arabic tables. A PDF without tables gives
 * one sheet for each page with its lines of text, so that nothing is lost.
 */

interface Found { readonly page: number; readonly pages: readonly number[]; readonly pageHeight: number; readonly edges: readonly number[]; readonly table: OfficeTable; readonly parts: readonly OfficeTable[] }

const headOf = (t: OfficeTable): string => (rowsOfTable(t)[0] ?? []).join('|');

/** Whether a table is the rest of the one before it: the same columns, at the top of the next page. */
function goesOn(last: Found, next: Found): boolean {
  const [a, b] = [last.parts.at(-1), next.table];
  if (a === undefined || last.pages.at(-1) !== next.page - 1 || a.rtl !== b.rtl || last.edges.length !== next.edges.length) return false;
  if (a.lines !== b.lines && headOf(a) !== headOf(b)) return false;
  const fits = next.edges.slice(1, -1).every((e, i) => {
    const [before = 0, own = 0, after = 0] = last.edges.slice(i, i + 3);
    return Math.abs(e - own) < Math.min(own - before, after - own) * 0.4 + 2;
  });
  // The same names over the columns say it plainly; without them the places have to match.
  if (headOf(last.table) === headOf(b)) return true;
  return fits && (a.box.y1 > last.pageHeight * 0.55 && b.box.y0 < next.pageHeight * 0.4);
}

function sheetOf(found: Found, name: string): Sheet {
  const [first] = found.parts;
  const head = first === undefined ? '' : headOf(first);
  const cells: Sheet['cells'][number][] = [];
  let rows = 0;
  found.parts.forEach((part, i) => {
    // The names of the columns are repeated on every page; one time is enough.
    const skip = i > 0 && headOf(part) === head ? 1 : 0;
    for (const c of part.cells) {
      if (c.row < skip) continue;
      cells.push({ row: rows + c.row - skip, col: c.col, rowSpan: c.rowSpan, colSpan: c.colSpan, bold: c.bold, text: c.paragraphs.map((p) => p.text).join('\n') });
    }
    rows += part.rows - skip;
  });
  const top = cells.filter((c) => c.row === 0 && c.text.length > 0);
  return {
    name, rtl: found.table.rtl, rows,
    widths: found.table.widths.map((w, i) => Math.max(w, ...found.parts.map((p) => p.widths[i] ?? 0))),
    bordered: found.table.lines === 'all',
    heading: top.length > 1 && top.every((c) => c.rowSpan === 1 && !/^[\d\u0660-\u0669.,\s]+$/.test(c.text)) && (top.every((c) => c.bold) || found.parts.length > 1),
    cells,
  };
}

export async function executePdfToExcel(
  op: Extract<CampusToolOperation, { readonly tool: 'extract-tables-csv' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  onProgress(10, 'loading-table-parser');
  const tables: Found[] = [];
  const texts: { readonly page: number; readonly rtl: boolean; readonly rows: readonly (readonly string[])[] }[] = [];
  let letters = 0;
  let arabic = 0;
  await readOfficePages(buf, (page, count) => {
    for (const it of page.items) {
      letters += (it.str ?? '').trim().length;
      if (isRtlText(it.str ?? '')) arabic += (it.str ?? '').trim().length;
    }
    for (const t of page.tables) {
      // One line of boxes, or boxes under each other, is a frame around text rather than a table.
      if (t.rows < 2 || t.edges.length < 3) continue;
      const table = writeTable(t, page);
      const next: Found = { page: page.index + 1, pages: [page.index + 1], pageHeight: page.height, edges: t.edges, table, parts: [table] };
      const last = tables.at(-1);
      const firstHere = last?.pages.at(-1) !== page.index + 1;
      if (last !== undefined && firstHere && goesOn(last, next)) tables[tables.length - 1] = { ...last, pages: [...last.pages, page.index + 1], pageHeight: page.height, edges: t.edges, parts: [...last.parts, table] };
      else tables.push(next);
    }
    if (tables.length === 0) {
      const lines = piecesInRows(page.items, page.height).map((r) => r.pieces.map((p) => textOfItems(p.items)).filter((t) => t.length > 0)).filter((r) => r.length > 0);
      const rtl = lines.flat().filter(isRtlText).length > lines.flat().length * 0.3;
      if (lines.length > 0) texts.push({ page: page.index + 1, rtl, rows: rtl ? lines.map((r) => [...r].reverse()) : lines });
    }
    onProgress(15 + Math.round(((page.index + 1) / Math.max(1, count)) * 75), 'extracting-tables');
  }, { art: false });
  if (letters === 0) {
    throw new PdfToolboxDomainError('NO_TEXT_LAYER', 'This PDF has no text, only page images (a scan). Run Extract Text (OCR) first, then move its tables to Excel.');
  }

  const isAr = arabic > letters * 0.4;
  const pagesOf = (f: Found): string => (f.pages.length === 1 ? String(f.page) : `${String(f.page)}-${String(f.pages.at(-1) ?? f.page)}`);
  const sheets: readonly Sheet[] = tables.length > 0
    ? tables.map((f, i) => sheetOf(f, isAr ? `جدول ${String(i + 1)} (ص ${pagesOf(f)})` : `Table ${String(i + 1)} (p ${pagesOf(f)})`))
    : texts.map((t): Sheet => {
      const columns = Math.max(...t.rows.map((r) => r.length));
      return {
        name: isAr ? `صفحة ${String(t.page)}` : `Page ${String(t.page)}`, rtl: t.rtl, rows: t.rows.length, bordered: false, heading: false,
        widths: Array.from({ length: columns }, () => 90),
        cells: t.rows.flatMap((r, row) => r.map((text, col) => ({ row, col, rowSpan: 1, colSpan: 1, text, bold: false }))),
      };
    });
  const bytes = writeXlsx(sheets, op.outputFileName.replace(/\.xlsx$/i, ''));
  const preview = tables.length > 0
    ? tables.map((f, i) => `--- ${sheets[i]?.name ?? ''} ---\n${f.parts.flatMap((p) => rowsOfTable(p)).slice(0, 60).map((r) => r.map((c) => c.replace(/\n/g, ' ')).join('\t')).join('\n')}`).join('\n\n')
    : [isAr ? 'لم نجد جدولاً، فوضعنا أسطر كل صفحة في ورقة.' : 'No table was found, so the lines of each page are on a sheet of their own.', ...texts.map((t) => t.rows.map((r) => r.join('\t')).join('\n'))].join('\n\n');
  onProgress(100, 'done');
  return {
    extractedText: preview.slice(0, 20_000),
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', byteLength: bytes.byteLength, buffer: bytes.slice().buffer }],
  };
}
