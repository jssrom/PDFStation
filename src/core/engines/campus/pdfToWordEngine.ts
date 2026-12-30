import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { heightOf, middleIn, widthOf, type Box } from '../office/boxes';
import { writeDocx, type WordPage, type WordPart, type WordPicture } from '../office/docxWriter';
import { readOfficePages, type OfficePage } from '../office/officeReader';
import { rowsOfTable, writeTable, type OfficeTable } from '../office/officeTable';
import { flowOfPage } from '../office/pageFlow';
import { besideEachOther, choosePictures, wordsOutside, type PagePicture } from '../office/pagePictures';
import { findLists } from '../office/wordLists';
import type { FoundTable } from '../office/tableFinder';
import { bodySizeOf, linesWithMetrics } from '../office/textLines';
import { boxOfItem, familyOf } from '../office/textStyles';
import type { ProgressCallback } from '../structural/structuralEngine';

/**
 * PDF to Word (.docx), with Arabic paragraphs that open right-to-left.
 *
 * Text comes from the same Arabic-aware reading as the Text Fixer (lines rebuilt from positions,
 * MuPDF for pages whose pdf.js text lost letters, reversed lines repaired). Lines are joined into
 * paragraphs by line spacing, large or bold short lines become headings, and every PDF page starts
 * a new Word page. Columns are read one after the other (see columnLayout.ts). Tables become Word
 * tables, and pictures and drawn charts stand where they stood between the paragraphs. The exact
 * layout is not kept: this is for getting something people can go on writing in.
 */

/** Fonts that come with Word. With any other, Word would choose one by itself. */
const WORD_FONTS = new Set(['Arial', 'Calibri', 'Cambria', 'Times New Roman', 'Segoe UI', 'Tahoma', 'Verdana', 'Georgia', 'Traditional Arabic', 'Simplified Arabic', 'Sakkal Majalla']);

type Thing = { readonly kind: 'table'; readonly table: FoundTable } | { readonly kind: 'picture'; readonly picture: PagePicture };

/** Counts how many letters use each font, so that the document can start with the usual one. */
function countFonts(page: OfficePage, fonts: Map<string, number>): void {
  for (const it of page.items) {
    const family = familyOf(page.lookOf(boxOfItem(it, page.height))?.font ?? '');
    fonts.set(family, (fonts.get(family) ?? 0) + (it.str ?? '').length);
  }
}

function readPage(page: OfficePage): { readonly page: WordPage; readonly preview: string; readonly words: boolean } {
  const { width, height, art, artist } = page;
  const chosen = art === null ? [] : choosePictures(art, page.items, page.tables);
  const tables = page.tables.filter((t) => !chosen.some((p) => p.source.kind === 'region' && middleIn(t.box, p.box)));
  const draw = (p: PagePicture): WordPicture | null => {
    const picture = artist === null ? null : p.source.kind === 'stored' ? artist.picture(p.source.picture) : artist.region(p.box);
    return picture === null ? null : { picture, width: widthOf(p.box), height: heightOf(p.box) };
  };
  // A picture in a table cell stays in its cell.
  const inTable = new Map<PagePicture, FoundTable>();
  for (const p of chosen) {
    const table = tables.find((t) => t.lines === 'all' && middleIn(p.box, t.box) && widthOf(p.box) < widthOf(t.box));
    if (table !== undefined) inTable.set(p, table);
  }
  const words = (art === null ? page.items : wordsOutside(page.items, chosen, art)).filter((it) => !tables.some((t) => middleIn(boxOfItem(it, height), t.box)));
  const things: { readonly box: Box; readonly thing: Thing }[] = [
    ...tables.map((table) => ({ box: table.box, thing: { kind: 'table' as const, table } })),
    ...chosen.filter((p) => !inTable.has(p)).map((picture) => ({ box: picture.box, thing: { kind: 'picture' as const, picture } })),
  ];

  const parts: WordPart[] = [];
  const preview: string[] = [];
  let lastPicture: Box | null = null;
  const centered = (box: Box): boolean => Math.abs((box.x0 + box.x1) / 2 - width / 2) < width * 0.03;
  for (const part of flowOfPage(words, things, page)) {
    if (part.kind === 'text') {
      parts.push({ kind: 'paragraph', paragraph: part.paragraph });
      preview.push(part.paragraph.heading > 0 ? `# ${part.paragraph.text}` : part.paragraph.text);
      lastPicture = null;
    } else if (part.thing.kind === 'table') {
      const found = part.thing.table;
      const table: OfficeTable = writeTable(found, page);
      const pictures = new Map<string, WordPicture[]>();
      for (const [p, owner] of inTable) {
        if (owner !== found) continue;
        const at = [(p.box.x0 + p.box.x1) / 2, (p.box.y0 + p.box.y1) / 2] as const;
        const column = found.edges.slice(1, -1).filter((e) => e < at[0]).length;
        const col = found.rtl ? table.widths.length - 1 - column : column;
        // The row is the one whose words or lines are nearest in height.
        const cell = table.cells.filter((c) => c.col <= col && c.col + c.colSpan > col)
          .find((c) => { const own = found.cells.find((f) => f.row === c.row && (found.rtl ? table.widths.length - f.col - f.colSpan : f.col) === c.col); return own?.box !== undefined && at[1] > own.box.y0 && at[1] < own.box.y1; });
        const drawn = draw(p);
        if (cell === undefined || drawn === null) continue;
        const key = `${String(cell.row)}|${String(cell.col)}`;
        pictures.set(key, [...(pictures.get(key) ?? []), drawn]);
      }
      parts.push({ kind: 'table', table, centered: centered(found.box) && widthOf(found.box) < width * 0.75, pictures });
      preview.push(rowsOfTable(table).map((row) => row.map((c) => c.replace(/\n/g, ' ')).join('\t')).join('\n'));
      lastPicture = null;
    } else {
      const { box } = part.thing.picture;
      const picture = draw(part.thing.picture);
      if (picture === null) continue;
      const last = parts.at(-1);
      if (last?.kind === 'pictures' && lastPicture !== null && besideEachOther(lastPicture, box)) {
        parts[parts.length - 1] = { ...last, pictures: [...last.pictures, picture], side: 'center' };
      } else {
        const side = centered(box) ? 'center' : (box.x0 + box.x1) / 2 < width / 2 ? 'left' : 'right';
        parts.push({ kind: 'pictures', pictures: [picture], side });
        preview.push(/\p{Script=Arabic}/u.test(preview.join('')) ? '[صورة]' : '[picture]');
      }
      lastPicture = box;
    }
  }
  return { page: { width, height, parts }, preview: preview.join('\n'), words: parts.some((p) => p.kind !== 'pictures') };
}

export async function executePdfToWord(
  op: Extract<CampusToolOperation, { readonly tool: 'pdf-to-word' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  onProgress(10, 'reading-text');
  const pages: WordPage[] = [];
  const previews: string[] = [];
  const fonts = new Map<string, number>();
  const sizes: number[] = [];
  const withWords: number[] = [];
  await readOfficePages(buf, (page, count) => {
    const read = readPage(page);
    pages.push(read.page);
    previews.push(`--- ${String(page.index + 1)} ---\n${read.preview}`);
    if (read.words) withWords.push(page.index);
    countFonts(page, fonts);
    const lines = linesWithMetrics(page.items);
    if (lines.length > 0) sizes.push(...lines.map(() => bodySizeOf(lines)));
    onProgress(10 + Math.round(((page.index + 1) / Math.max(1, count)) * 80), 'building-word-file');
  });
  if (withWords.length === 0) {
    throw new PdfToolboxDomainError(
      'NO_TEXT_LAYER',
      'This PDF has no text, only page images (a scan). Run Extract Text (OCR) first, then convert the result to Word.',
    );
  }
  // Lists can go on over the end of a page, so they are looked for in the whole document.
  const paragraphs = findLists(pages.flatMap((p) => p.parts.flatMap((part) => (part.kind === 'paragraph' ? [part.paragraph] : []))));
  let at = 0;
  const written = pages.map((p): WordPage => ({ ...p, parts: p.parts.map((part) => { if (part.kind !== 'paragraph') return part; const paragraph = paragraphs[at] ?? part.paragraph; at += 1; return { ...part, paragraph }; }) }));
  const usual = [...fonts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Arial';
  const size = sizes.sort((a, b) => a - b)[Math.floor(sizes.length / 2)] ?? 11;
  const bytes = writeDocx(written, op.outputFileName.replace(/\.docx$/i, ''), { font: WORD_FONTS.has(usual) ? usual : 'Arial', size: Math.min(14, Math.max(9.5, Math.round(size * 2) / 2)) });
  onProgress(100, 'done');
  return {
    extractedText: previews.join('\n\n').slice(0, 20000),
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        byteLength: bytes.byteLength,
        buffer: bytes.slice().buffer,
      },
    ],
  };
}
